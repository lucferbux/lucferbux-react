---
slug: "/gpu-data-center-basics"
date: "2027-01-02"
title: "De un rack a un nodo con GPU: el centro de datos que debería conocer quien hace software"
kicker: "Infraestructura"
excerpt: "Cómo un servidor sin sistema operativo acaba siendo un nodo de Kubernetes, por qué tiene cuatro redes, y la raíz cuadrada que dice cada cuánto guardar un entrenamiento."
tags: [gpu, infraestructura, bare-metal, redes, entrenamiento, kubernetes]
featuredImage: "/images/banners/gpu-data-center-basics.svg"
---

Yo vengo del software. Para mí un nodo era algo que aparecía en `kubectl get nodes`. Pero en infraestructura de IA la abstracción hace agua por todas partes: el cable del que cuelga una GPU afecta a lo rápido que entrenas, y una tarjeta que se rompe de madrugada afecta a tu factura.

Así que he estado estudiando lo que hay debajo. No llevo un centro de datos, y esto no es una guía para montar uno. Es la parte que creo que debería conocer cualquiera que ejecute modelos encima.

## El ordenador dentro del ordenador

Primera sorpresa: un servidor lleva dentro otro, diminuto. Se llama **BMC**, tiene su propio procesador y su propio puerto de red, y está encendido mientras haya corriente, aunque el servidor esté apagado.

Si lo piensas, tiene sentido. ¿Cómo instalas un sistema operativo en una máquina que no tiene, y a la que nadie va a acercarse con un USB? Se lo pides al BMC: enciende, arranca desde esta imagen, enséñame la consola.

Encima de eso, [Metal3](https://metal3.io) convierte servidores físicos en objetos de Kubernetes. Declaras un `BareMetalHost`, y un controlador hace el resto:

```play title="Un servidor físico se convierte en nodo"
nodes: Operator | Metal3 | BMC
nodes: Server | Switch | Kubernetes
Operator -> Metal3 (register) [Metal3 = Registering]: Alguien declara el servidor: la dirección de su BMC y las credenciales. Para Kubernetes es un objeto más, con su estado deseado.
Metal3 -> BMC (power on) [BMC = on; Metal3 = Inspecting]: El BMC enciende el servidor y arranca un Linux mínimo que vive solo en memoria.
Server -> Metal3 (inventory) [Server = 8 GPUs, 8 NICs; Metal3 = Available]: Ese Linux cuenta procesadores, GPU y discos, y apunta a qué puerto del switch va cada cable. El servidor entra en el grupo de los libres.
Metal3 -> Server (write the image) [Metal3 = Provisioning; Server = OS installed]: Cuando alguien necesita un nodo, se escribe en el disco la imagen del sistema.
Operator -> Switch (move the port) [Switch = customer network]: Sus cables pasan a la red de quien lo va a usar. Nadie los toca: cambia la configuración del switch.
Server -> Kubernetes (join) [Kubernetes = node, no GPUs]: Arranca el kubelet y se registra. El nodo existe, pero Kubernetes todavía no ve sus GPU.
Kubernetes -> Server (GPU Operator) [Kubernetes = 8 GPUs ready; Metal3 = Provisioned]: El GPU Operator instala el driver y anuncia las tarjetas. Ahora sí hay dónde planificar.
```

Es un bucle de reconciliación, con ventiladores. Retirar un servidor es la misma idea al revés, y más delicada: quien lo usó era root en hardware de verdad. No basta con borrar el `Node`. Hay que limpiar los discos, reiniciar las GPU, devolver los puertos a su red y comprobar que nadie ha cambiado el firmware.

## Un servidor, cuatro redes

La segunda sorpresa fue contar cables. Un servidor con GPU suele tener cuatro tipos de red, y lo útil es preguntarse quién puede llegar a cada una:

| Red | Para qué sirve | Quién debería llegar |
| --- | --- | --- |
| **Gestión** | El BMC: encendido, consola | Solo quien lleva el hardware |
| **Aprovisionamiento** | Instalar el sistema | El proveedor, durante la instalación |
| **Datos** | La API, el almacenamiento, internet | El cliente |
| **Red de GPU** | Que hablen GPU de servidores distintos | El cliente, y solo entre sus propios servidores |

Y una regla que me gustó por lo clara que es: **si el cliente es root, la pared no puede estar dentro del servidor**. Cualquier cortafuegos que pongas ahí lo puede quitar. El aislamiento va en el switch, donde no tiene acceso.

### Por qué la red de las GPU va aparte

Las GPU hablan entre ellas a dos velocidades muy distintas. Dentro de un servidor con H100 usan NVLink, a unos 900 GB/s por GPU. Para salir a otro servidor, cada una tiene una tarjeta de red de unos 50 GB/s. Dieciocho veces menos.

Ese número explica decisiones que desde arriba parecían arbitrarias:

- Repartir *cada capa* de un modelo entre varias GPU las hace hablar sin parar, así que tienen que estar en el mismo servidor.
- Repartir por *grupos de capas*, o entrenar con copias del modelo, habla menos y puede cruzar la red.
- Por eso un trabajo con dos mitades en racks lejanos va más lento con exactamente las mismas GPU, y por eso a [las colas](/blog/gpu-scheduling-kueue-slurm) les importa la topología.

La propia red tiene un truco bonito, los *rails*: la tarjeta número 3 de todos los servidores va al mismo switch. Como las GPU con el mismo número son las que más hablan entre sí, quedan a un solo salto.

## Con suficientes máquinas, siempre hay algo roto

Esta es la parte que más me ha cambiado la idea. Meta publicó lo que pasó mientras entrenaba Llama 3 405B en 16.384 GPU: en 54 días hubo [419 interrupciones inesperadas](https://arxiv.org/abs/2407.21783). Una cada tres horas. Algo más de la mitad eran una GPU o su memoria.

No son máquinas malas. Si repartes esas paradas, a cada GPU le toca una cada cinco años o más. Pero hay dieciséis mil, y el trabajo se para cuando falla *cualquiera*. El tiempo entre fallos se divide entre el número de piezas.

Así que la pregunta no es cómo evitar los fallos. Es cuánto pierdes con cada uno, y eso depende de cuándo guardaste por última vez.

```sim checkpoint title="Cada cuánto guardar"
Mueve «Guardar cada» y busca lo más alto de la curva. Luego pasa de 8 GPU a 16.384 y mira cuánto se mueve el mejor punto. Supone un fallo cada 50.000 horas de GPU, más o menos lo que sale de esas cifras de Llama 3, y 15 minutos para volver a arrancar.
```

Guardar tiene un coste, porque las GPU se paran. No guardar tiene otro, porque repites lo perdido. El mejor punto está donde los dos se igualan, y tiene una fórmula de los años setenta, la de **Young**:

```text
best interval = √(2 × time to save × time between failures)
```

Me gusta la raíz cuadrada por lo que dice sobre dónde poner el esfuerzo. Si guardar va cuatro veces más rápido, puedes guardar el doble de a menudo y pierdes la mitad entre las dos cosas. Por eso los sistemas grandes copian el estado a la memoria de la CPU en segundos, siguen entrenando y lo escriben a disco por detrás.

Y cuando guardar ya es barato, lo que queda es volver a arrancar: detectar el fallo, cambiar el nodo, cargar el estado. Con una máquina de repuesto encendida y probada son minutos. Sin ella, lo que tarde alguien en despertarse.

```quiz
Un cliente tuvo acceso root a un servidor físico y lo devuelve. ¿Qué falta si solo borras el `Node` de Kubernetes?
- Nada: sin nodo no hay acceso
+ Limpiar discos y memoria de las GPU, devolver su red y comprobar el firmware
- Reiniciarlo antes de dárselo a otro
> El `Node` es un registro en una base de datos. Lo que tocó el cliente está en el hardware, y el firmware sobrevive a un reinicio y a una reinstalación.

¿Dónde pones el aislamiento entre dos clientes que tienen cada uno servidores enteros?
- En el cortafuegos de cada servidor
- En las NetworkPolicies de Kubernetes
+ En la configuración del switch
> Root puede cambiar cualquier cosa dentro del servidor, y eso incluye las otras dos. El switch no lo puede tocar.

Duplicas las GPU de un trabajo. ¿Qué le pasa al mejor intervalo entre checkpoints?
- Se queda igual, porque guardar tarda lo mismo
- Se reduce a la mitad
+ Se acorta alrededor de un 30 %
> El tiempo entre fallos baja a la mitad, y el intervalo va con su raíz cuadrada: 1 ÷ √2 ≈ 0,71.
```

## Lo que me llevo

Sigo sin saber llevar un centro de datos, y ahora respeto mucho más a quien lo hace. Pero se me han quedado tres ideas para el trabajo de cada día:

- Un nodo es el final de un proceso largo, no el principio. Cuando tarda veinte minutos en aparecer, no es que «la nube vaya lenta».
- La topología no es un detalle del equipo de redes. Decide qué formas de repartir un modelo tienen sentido.
- A gran escala, recuperarse rápido vale más que fallar poco.

La última sirve igual para el software que no lleva ninguna GPU.

## Para seguir leyendo

- [The Llama 3 Herd of Models](https://arxiv.org/abs/2407.21783) — la sección 3.3 habla de infraestructura y fallos, con números.
- [Revisiting Reliability in Large-Scale ML Research Clusters](https://arxiv.org/abs/2410.21680) — qué se rompe, y cada cuánto, en dos clústeres reales.
- [Metal3: estados de un host](https://book.metal3.io/bmo/state_machine.html) — la máquina de estados de un servidor físico.
- [NVIDIA GPU Operator](https://docs.nvidia.com/datacenter/cloud-native/gpu-operator/latest/index.html) — todo lo que necesita una GPU antes de que Kubernetes la vea.
