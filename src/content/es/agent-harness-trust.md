---
slug: "/agent-harness-trust"
date: "2027-01-02"
title: "La mitad aburrida de un agente: finales, permisos y caídas"
kicker: "IA"
excerpt: "El bucle se hace en una tarde. Lo que permite dejar solo a un agente es saber por qué ha parado, qué aprobó exactamente una persona y qué hacer cuando se muere a mitad de un pago."
tags: [ia, agentes, arquitectura, fiabilidad, seguridad]
featuredImage: "/images/banners/agent-harness-trust.svg"
---

En [Harness engineering](/blog/harness-engineering) dibujé el mapa de todo lo que rodea al modelo. Desde entonces he ido escribiendo bucles pequeños a mano, sin framework, para entender cada pieza. El bucle en sí son treinta líneas y funciona el primer día.

Después llegan las preguntas que no salen en una demo. Ha parado: ¿ha terminado o se ha rendido? Dije que sí a una devolución: ¿a *esa* devolución? Se murió a la mitad: ¿pagó o no?

Ninguna va del modelo. Las tres van del código que lo rodea, y las tres tienen respuestas conocidas.

## Un agente puede acabar de ocho maneras, y solo una es un éxito

El bucle típico acaba cuando el modelo deja de pedir herramientas. Es tentador llamar a eso «terminado». Pero que el modelo pare solo significa que ha parado.

| Cómo acabó | Qué hace quien lo llamó |
| --- | --- |
| **Terminado y comprobado** | Usar el resultado |
| **Dice que ha terminado y la comprobación falla** | Devolvérselo con el error, o pasárselo a alguien |
| **Límite de pasos, tokens o dinero** | Mirar qué ha hecho; no subir el límite sin más |
| **Sin avance**: misma llamada, mismos argumentos, tres veces | Parar y decirlo |
| **Esperando a una persona** | Guardarlo todo y liberar la máquina |
| **El modelo se ha negado** | Enseñarlo. No reintentar con otras palabras |
| **Una herramienta o la API no responden** | Volver a probar más tarde desde donde estaba |
| **Cancelado** | Dejarlo todo limpio |

Si tu bucle devuelve solo texto, las ocho parecen iguales. Así que el motivo forma parte del resultado:

```ts title="run.ts" {2-6,19,26}
type Ending =
  | { kind: "done"; answer: string }
  | { kind: "check_failed" | "no_progress" | "declined"; detail: string }
  | { kind: "unavailable" | "cancelled"; detail: string }
  | { kind: "limit"; which: "steps" | "money" }
  | { kind: "waiting"; approvalId: string };

export async function run(task: Task, journal: Journal): Promise<Ending> {
  for (let step = journal.length; step < task.maxSteps; step++) {
    if (journal.cost() > task.maxCost) return { kind: "limit", which: "money" };
    const reply = await journal.once(`model:${step}`, () => askModel(journal));

    if (reply.stop === "refusal") return { kind: "declined", detail: reply.text };
    if (journal.repeats(reply.calls) >= 3) {
      return { kind: "no_progress", detail: describe(reply.calls) };
    }
    if (reply.calls.length === 0) {
      // El modelo dice que ha terminado. Pregunta a algo que no se deje convencer.
      const check = await task.verify();
      return check.ok
        ? { kind: "done", answer: reply.text }
        : { kind: "check_failed", detail: check.output };
    }
    for (const call of reply.calls) {
      const outcome = await runTool(call, journal);
      if (outcome.pending) return { kind: "waiting", approvalId: outcome.id };
    }
  }
  return { kind: "limit", which: "steps" };
}
```

La llamada a `verify` es la importante. Tests que pasan, una fila en la base de datos, un fichero que se puede leer: algo cuya respuesta no dependa de lo convincente que sea el modelo.

> [!WARNING]
> Pon tú los dos límites, el de pasos y el de dinero. Algunos SDK no traen ninguno. Un agente que da vueltas no se cansa, y cada vuelta sale un poco más cara porque la conversación ha crecido.

## Un sí vale para una cosa exacta

El segundo problema es más sutil. El agente propone «devolver el pedido 812», una persona pulsa *Aprobar* y sale la devolución. ¿Dónde está el agujero?

En el rato que pasa entre las dos cosas. Si lo que se ejecuta es lo que pida el agente *después* del sí, la persona ha aprobado una idea. Y entre la vista previa y el clic, el pedido puede haber cambiado.

```play title="Un permiso que no se puede estirar"
nodes: Agent | Gate | Person
nodes: Shop
Agent -> Gate (refund 812) [Agent = cannot execute]: El agente propone. No tiene permiso para ejecutarlo, diga lo que diga.
Gate -> Shop (dry run) [Shop = order v7]: La puerta, y no el agente, calcula qué pasaría: 40 € a Ana, por un pedido que va por la versión 7.
Gate [Gate = hash 9f3a]: Hace un hash de todo: herramienta, argumentos, vista previa y versión. Eso es lo que se va a aprobar.
Gate -> Person (preview) [Person = reads €40, Ana]: La persona ve el efecto real en sus propias palabras, y no un bloque de JSON.
Person -> Gate (yes to 9f3a) [Gate = 9f3a, one use]: El sí es para ese hash. Sirve una vez, y durante unos minutos.
Gate -> Shop (still v7?) [Shop = still v7]: Antes de ejecutar, comprueba que el mundo sigue igual. Si el pedido hubiera cambiado, volvería a preguntar.
Gate -> Shop (refund) [Shop = refunded; Gate = hash used]: Se ejecuta exactamente lo que se enseñó, y el hash queda gastado.
```

No es mucho código. El hash es una línea, y la otra comprobación es la concurrencia optimista que tiene cualquier base de datos desde hace décadas.

```ts title="gate.ts"
const fingerprint = (p: Proposal) =>
  sha256(canonicalJson([p.tool, p.args, p.preview, p.resourceVersion]));
```

Lo que hay que pensar más es cómo preguntar *poco*. Anthropic [publicó](https://www.anthropic.com/engineering/claude-code-auto-mode) que la gente aceptaba el 93 % de los permisos que pedía Claude Code. Una pregunta a la que casi siempre se contesta que sí deja de leerse, y entonces ya no protege nada. Por eso ordeno las acciones por lo que cuesta deshacerlas:

| Si sale mal… | Por ejemplo | Qué haría |
| --- | --- | --- |
| No pasa nada | Leer código, pasar tests en un sandbox | Dejarle, y guardar un registro |
| Se puede deshacer | Editar en una rama, abrir una PR en borrador | Una revisión, al final |
| Deshacerlo es caro | Mandar un correo, devolver dinero | Aprobar el cambio exacto |
| No hay vuelta atrás | Borrar datos, rotar claves | Dos personas, o fuera del alcance de los agentes |

Si una pregunta está en la fila que no es, el arreglo no es un diálogo mejor. Es una regla o un sandbox que la haga innecesaria.

## Morirse entre la acción y la nota

Una ejecución de dos minutos puede vivir en memoria. Una que dura horas se va a encontrar con un despliegue, un límite de peticiones o un portátil que se cierra. La respuesta es un **diario**: apunta el resultado de cada paso antes de seguir y, al volver, lee los que ya están hechos en vez de repetirlos.

```play title="Una caída en el peor momento"
nodes: Worker 1 | Worker 2
nodes: Journal | Payments
Worker 1 -> Journal (step 1 done) [Journal = step 1]: Cada resultado se apunta antes de pasar al siguiente.
Worker 1 -> Payments (pay, key run81:3) [Journal = step 1, starting 3; Payments = €40 paid]: Sale el pago, con una clave hecha con la ejecución y el paso. El banco hace su parte.
Worker 1 [Worker 1 = dead]: Y aquí se muere la máquina, después de pagar y antes de apuntarlo. El diario dice que empezó, y no cómo acabó.
Worker 2 -> Journal (read) [Worker 2 = resumes at 3]: Otro worker recoge la ejecución. No vuelve a preguntar al modelo por lo ya hecho: contestaría otra cosa, y lo pagarías dos veces.
Worker 2 -> Payments (pay, key run81:3): Intenta el mismo pago con la misma clave. No tiene forma de saber si llegó el primero.
Payments -> Worker 2 (already done) [Payments = €40 paid, once]: La clave ya se conoce, así que vuelve el primer resultado. Un solo pago.
Worker 2 -> Journal (step 3 done) [Journal = steps 1 to 3; Worker 2 = carries on]: Ahora sí queda apuntado, y la ejecución sigue como si nada.
```

Todo depende de que la clave sea la misma las dos veces. Por eso se hace con la ejecución y el paso, y nunca con la hora ni con algo aleatorio.

No todos los sistemas aceptan una clave. Entonces quedan dos caminos, y un límite:

1. **Mirar antes de repetir.** ¿Hay ya una pull request para la issue 123? Sirve para todo lo que tenga un nombre que se pueda buscar.
2. **Dejar el efecto en tu propia base de datos**, en la misma transacción que la nota.
3. Si no se puede ninguna de las dos, **no reintentes**: para y pregunta a una persona.

Me gusta tenerlo escrito en la definición de cada herramienta, como un campo más: se puede repetir, con clave, o nunca. Así el bucle decide sin consultar al modelo, que no es quien debería decidir esto.

> La conversación es solo la mitad del estado. La otra mitad es el disco.

Si el agente estaba editando ficheros, recuperar los mensajes y no los ficheros te da un agente que recuerda cambios que no están. Basta con un commit en una rama en cada punto de guardado.

```quiz
El modelo responde sin pedir más herramientas. ¿Qué sabes?
- Que la tarea está terminada
+ Que ha decidido parar; si está terminada hay que comprobarlo
- Que se ha quedado sin tokens
> Puede haber terminado, haberse rendido o haberse convencido solo. Un test o una consulta sobre el estado final no depende de su opinión.

Un worker se muere justo después de llamar a una API de pagos. ¿Qué te permite reintentar sin peligro?
- Esperar lo suficiente a que llegue el primer pago
- Preguntarle al modelo si pagó
+ Mandar la misma clave que la primera vez
> Con la misma clave, la segunda llamada devuelve el primer resultado. Una clave nueva sería un segundo pago.

Tu equipo acepta el 98 % de los permisos que pide el agente. ¿Qué te sugiere?
+ Que casi todas esas preguntas deberían ser reglas o un sandbox
- Que el agente está listo para trabajar sin permisos
- Que al diálogo le falta un botón más claro
> Un sí casi automático no comprueba nada, y esconde el 2 % que importaba. Pregunta menos, y solo donde deshacer es caro.
```

## Cuándo todo esto sobra

Para un script que ejecutas mientras lo miras, sobra. Tú eres el límite, el permiso y el diario. Yo lo añadiría en este orden, cada cosa cuando empiece a doler: el motivo del final, desde el primer día, porque no cuesta nada; los límites de dinero y de pasos, antes de dejarlo solo por primera vez; los permisos, con la primera acción que salga de tu máquina; y el diario, cuando una ejecución dure más que tu paciencia para empezar de nuevo.

Y si las ejecuciones duran horas y son muchas, no escribas tú el diario: los [motores de workflows](/blog/workflows-vs-agents) como Temporal llevan años haciendo justo esto.

Nada de esto es nuevo. Son claves de idempotencia, concurrencia optimista y registros de escritura anticipada, las herramientas de siempre de quien ha trabajado con pagos o bases de datos. Me tranquiliza. Lo nuevo es el modelo. Desconfiar de lo que se ejecuta de madrugada no lo es.

## Para seguir leyendo

- [Effective harnesses for long-running agents](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents) — Anthropic, sobre el estado que sobrevive entre sesiones.
- [Claude Code auto mode](https://www.anthropic.com/engineering/claude-code-auto-mode) — de dónde sale el 93 %, y qué construyeron por eso.
- [Peticiones idempotentes](https://docs.stripe.com/api/idempotent_requests) — cómo explica Stripe las claves, un buen modelo que copiar.
- [Evaluar agentes](/blog/evaluating-agents) — cómo saber si funciona, y cada cuánto.
