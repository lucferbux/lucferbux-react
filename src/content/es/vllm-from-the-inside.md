---
slug: "/vllm-from-the-inside"
date: "2027-01-02"
title: "vLLM por dentro: un planificador con una GPU enganchada"
kicker: "IA"
excerpt: "Servir un modelo de lenguaje es sobre todo un problema de memoria. La KV cache, la memoria paginada, el lote continuo y las pocas opciones que importan, con simuladores para jugar con los números."
tags: [ia, inferencia, vllm, gpu, kubernetes]
featuredImage: "/images/banners/vllm-from-the-inside.svg"
---

En [el post sobre servir LLM en Kubernetes](/blog/llm-inference-kubernetes) traté vLLM como una caja: entran peticiones y salen tokens. Bastaba para hablar de gateways y de autoescalado. No bastaba para contestar la pregunta que hace todo el mundo: *¿cuántos usuarios caben en esta GPU?*

Para eso hay que abrir la caja. Lo que encontré dentro se parecía menos al *machine learning* de lo que esperaba, y más a un sistema operativo: páginas de memoria, un planificador y una cola.

## Escribir es lento porque leer es lento

Un modelo responde en dos fases que no se parecen en nada.

- **Prefill** lee tu prompt entero de una vez. Hay muchas cuentas por cada byte que lee, así que el límite es el cálculo de la GPU.
- **Decode** escribe la respuesta token a token. Para cada uno, la GPU tiene que leer de memoria *todos los pesos* y hacer muy poco con ellos. El límite es el ancho de banda de la memoria.

Con números. Un modelo de 70B a 8 bits pesa unos 70 GB. Una H100 lee su memoria a unos 3,35 TB/s. Leer los pesos una vez lleva unos 21 ms, así que un usuario solo recibe como mucho unos 48 tokens por segundo, en una tarjeta que en ese tiempo podría hacer billones de operaciones y se pasa casi todo el rato esperando.

La salida es compartir el viaje. Si hay cincuenta peticiones en el lote, una lectura de los pesos produce cincuenta tokens. **Casi todo lo que hace vLLM busca meter más peticiones en cada lectura.**

## La KV cache decide cuántas caben

Para escribir el siguiente token, el modelo mira todos los anteriores. Recalcularlos cada vez sería absurdo, así que guarda dos vectores por token y capa, la *key* y el *value*. Eso es la KV cache, y su tamaño es una multiplicación:

```text
bytes per token = 2 × layers × KV heads × head size × 2 bytes

Llama 3.1 8B:   2 × 32 × 8 × 128 × 2 = 128 KiB per token
Llama 3.1 70B:  2 × 80 × 8 × 128 × 2 = 320 KiB per token
```

320 KiB por *token*. Una conversación de 4.000 ocupa 1,3 GB, para un solo usuario. Así que la cuenta es: la memoria de la tarjeta, menos los pesos, menos un margen. Lo que quede, dividido entre lo que ocupa cada conversación, es tu número de usuarios.

```sim gpu-fit title="¿Cabe? ¿Y para cuántos?"
Empieza con el modelo de 70B en una tarjeta de 80 GB a 16 bits. Busca la forma más barata de que quepa y mira qué le hace cada una al número de peticiones. Es una estimación: no cuenta la fragmentación ni lo que reserva cada versión.
```

Aquí me sorprendieron dos cosas. Cuantizar los pesos no sirve solo para que el modelo quepa: cada giga que ahorras es sitio para usuarios. Y la longitud del contexto es el ajuste más caro de todos. Si la doblas, caben la mitad de usuarios en el mismo hardware.

## Memoria en páginas

Antes de vLLM, lo habitual era reservar un trozo contiguo de memoria por petición, para la respuesta más larga posible. Casi todas son cortas, así que la mayor parte no se usaba nunca. Los autores de vLLM [midieron](https://vllm.ai/blog/2023-06-20-vllm) entre un 60 % y un 80 % de memoria de KV desperdiciada.

Su idea, **PagedAttention**, es la que ya tenían los sistemas operativos hace décadas: cortar la memoria en bloques pequeños (hoy de 64 tokens por defecto, durante mucho tiempo de 16), repartirlos según crece la respuesta y llevar una tabla de qué bloque va dónde. El desperdicio baja del 4 %, porque solo puede quedar a medias el último bloque de cada petición.

Y cuando tienes páginas, las puedes compartir.

```play title="Dos peticiones, un mismo prompt de sistema"
nodes: Request A | Request B
nodes: Scheduler | Block table
nodes: GPU memory
Request A -> Scheduler (prompt) [Request A = 800 tokens]: A llega con un prompt de sistema de 640 tokens y una pregunta de 160.
Scheduler -> Block table (hash the blocks) [Block table = nothing cached]: El prompt se corta en bloques de 64. El hash de cada bloque incluye el anterior, así que significa «exactamente este principio».
Block table -> GPU memory (new blocks) [GPU memory = 13 blocks; Block table = A has 13]: No coincide nada, así que se calcula y se guarda todo.
Request B -> Scheduler (prompt) [Request B = same system]: B trae el mismo prompt de sistema con otra pregunta.
Scheduler -> Block table (hash the blocks) [Block table = 10 blocks match]: Los 10 primeros hashes ya están. Esos 640 tokens no hay que volver a calcularlos.
Block table -> GPU memory (3 new) [GPU memory = 16, not 26; Request B = starts sooner]: B apunta a los bloques de A y añade los suyos. Menos memoria, y el primer token llega antes.
```

Esto es el **prefix caching**, y viene activado. Tiene una consecuencia práctica para quien escribe prompts: pon al principio lo que nunca cambia. Una fecha en la primera línea cambia el primer hash, y con él todos los siguientes.

> [!NOTE]
> Una caché compartida también cuenta cosas: un primer token muy rápido te dice que alguien ya mandó ese principio. Entre clientes que no se fían unos de otros, vLLM puede separar las cachés con una *salt* por petición.

## Lote continuo

Agrupar peticiones no era nuevo. El problema era la espera: si juntas ocho y una escribe una novela, las otras siete acaban y sus sitios se quedan vacíos hasta el final.

vLLM rehace el lote **en cada paso**, es decir, en cada token. Quien acaba sale, y el siguiente de la cola ocupa su sitio.

```sim batching title="Lo que cuesta esperar al más lento"
Dale a Reproducir y mira los dos a la vez. Cada fila es un sitio en la GPU, cada color una petición y cada columna un paso. Después cambia cuántas caben.
```

Cada paso tiene un presupuesto de tokens (`--max-num-batched-tokens`). Primero van las peticiones en marcha, a un token cada una, y lo que sobra se usa para leer prompts nuevos. Un prompt muy largo se lee a trozos, en varios pasos, para no congelar a quien ya está recibiendo su respuesta.

¿Y si se acaban los bloques a mitad? El planificador saca una petición, libera su memoria y la vuelve a calcular más tarde. No falla, pero pagas ese trabajo dos veces. Si ves *preemptions* en las métricas, has dejado entrar a más gente de la que cabe.

## Las opciones que miraría primero

Hay más de cien. Estas son las que cambian las cuentas de arriba:

| Opción | Qué cambia | Cuándo tocarla |
| --- | --- | --- |
| `--max-model-len` | El contexto más largo permitido | La primera. Pon lo que necesitan tus usuarios, no el máximo del modelo |
| `--quantization` | Bytes por peso | Cuando te ahorra una GPU o necesitas más usuarios |
| `--tensor-parallel-size` | Cuántas GPU se reparten cada capa | Cuando los pesos y la caché no caben en una |
| `--gpu-memory-utilization` | Cuánta tarjeta se queda vLLM | Si en esa GPU vive algo más |
| `--max-num-seqs` | Peticiones a la vez | Abajo para latencia, arriba para rendimiento |
| `--max-num-batched-tokens` | Presupuesto de tokens por paso | Arriba para prompts largos, abajo para un ritmo más regular |

Y cuatro métricas que dicen si has acertado: `vllm:num_requests_waiting` (la cola, la mejor señal para escalar), `vllm:kv_cache_usage_perc`, `vllm:time_to_first_token_seconds` y `vllm:inter_token_latency_seconds`. La utilización de la GPU no está en la lista a propósito: marca 100 % con un usuario y con cincuenta.

```quiz
El modelo cabe de sobra, pero solo corren seis peticiones a la vez. ¿Qué miras primero?
- Si la GPU está al 100 %
+ El contexto máximo, y cuánto miden las conversaciones reales
- Si el modelo está cuantizado a 4 bits
> El número de peticiones es la memoria libre entre lo que ocupa cada una. Si el contexto es cuatro veces el que necesitas, es lo más barato de arreglar.

¿Por qué un usuario solo va casi a la misma velocidad que con otros veinte?
+ El límite es leer los pesos, y una lectura sirve a todo el lote
- vLLM da a cada usuario una parte de los núcleos de la GPU
- Los otros veinte esperan en la cola
> Hasta que se agota el cálculo o la memoria de KV, añadir peticiones sale casi gratis. Por eso es tan caro servir a un usuario por GPU.

Pones la fecha y la hora al principio del prompt de sistema. ¿Qué le pasa a la caché de prefijos?
- Nada, son muy pocos tokens
- Solo falla en el primer bloque
+ Falla casi entera, porque el hash de cada bloque incluye los anteriores
> Un bloque significa «exactamente este principio». Si cambias el principio, todos los bloques que siguen son otros.
```

## Lo que no dicen las cuentas

Dan el tamaño de la memoria, y la memoria es solo el primer muro. Lo que tarda el primer token depende de la cola y de lo largos que sean los prompts. La decodificación especulativa ayuda con pocos usuarios y puede estorbar con muchos. Los modelos de mezcla de expertos no siguen la regla simple de los pesos. Y cada versión de vLLM mueve algo.

Así que usaría la calculadora para elegir el hardware, y luego mediría con prompts tan largos como los reales. Un benchmark con prompts de 100 tokens dice muy poco de un servicio en el que la gente pega documentos enteros.

## Para seguir leyendo

- [Efficient Memory Management for LLM Serving with PagedAttention](https://arxiv.org/abs/2309.06180) — el artículo de vLLM, muy legible.
- [Orca](https://www.usenix.org/conference/osdi22/presentation/yu) — de dónde viene rehacer el lote en cada paso.
- [Optimization and tuning](https://docs.vllm.ai/en/latest/configuration/optimization.html) — *preemption*, prefill a trozos y los ajustes, en la documentación de vLLM.
- [Servir LLM en Kubernetes](/blog/llm-inference-kubernetes) — lo que va alrededor de este motor.
