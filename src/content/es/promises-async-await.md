---
slug: "/promises-async-await"
date: "2026-02-24"
title: "Promesas y async/await: el modelo mental"
kicker: "JavaScript"
excerpt: "Una promesa no es una función que espera: es un objeto con estado. Entender eso arregla la mayoría de los bugs asíncronos."
tags: [javascript, promesas, async-await]
featuredImage: "/images/banners/promises-async-await.svg"
---

La mayoría de los errores con código asíncrono vienen de una idea equivocada: pensar que una promesa *hace* algo. No hace nada. Una promesa es un objeto con estado que representa un valor que todavía no está.

## Tres estados, una transición

Una promesa está en uno de tres estados: **pendiente**, **cumplida** o **rechazada**. La transición ocurre **una sola vez** y es irreversible.

```js {3}
const p = new Promise((resolve, reject) => {
  setTimeout(() => resolve(42), 1000);
  setTimeout(() => resolve(99), 2000); // ignored entirely
});
```

```mermaid title="A promise settles exactly once"
stateDiagram-v2
  [*] --> Pending: new Promise(executor)
  Pending --> Fulfilled: resolve(value)
  Pending --> Rejected: reject(reason) or throw
  Fulfilled --> [*]
  Rejected --> [*]
  note right of Fulfilled: settled — later calls are ignored
```

La segunda llamada a `resolve` no hace nada. La promesa ya resolvió. Esto es una garantía útil: quien consuma la promesa sabe que el callback se ejecutará como mucho una vez.

Y ojo con algo que sorprende: **el ejecutor se ejecuta de forma síncrona**.

```js
console.log("before");
new Promise(() => console.log("inside"));
console.log("after");
// before, inside, after
```

Lo asíncrono no es crear la promesa. Es el `.then`.

## `.then` devuelve una promesa nueva

Esta es la parte que hace que el encadenado funcione, y la que más se malinterpreta.

```js
fetchUser()
  .then((user) => user.id)        // a promise of an id
  .then((id) => fetchOrders(id))  // a promise of orders
  .then((orders) => orders.length);
```

Cada `.then` crea una promesa nueva. Si el callback devuelve un valor, la nueva promesa se cumple con ese valor. Si devuelve una promesa, **se espera a esa promesa** antes de continuar. Si lanza, la nueva promesa se rechaza.

```mermaid title="What the next promise in the chain does"
flowchart TB
  C["Your .then callback runs"] --> Q{"What did it do?"}
  Q -- "returned a value" --> F["Next promise fulfils<br/>with that value"]
  Q -- "returned a promise" --> W["Next promise waits for it<br/>and copies its outcome"]
  Q -- "returned nothing" --> U["Next promise fulfils<br/>with undefined — immediately"]
  Q -- "threw" --> R["Next promise rejects<br/>with the error"]
```

De ahí sale el error más común del encadenado: olvidar el `return`.

```diff
- .then((id) => { fetchOrders(id); })        // wrong: the chain doesn't wait
+ .then((id) => { return fetchOrders(id); }) // right
+ .then((id) => fetchOrders(id))             // also right: implicit return
```

Sin `return`, el callback devuelve `undefined`, la cadena continúa inmediatamente y el siguiente `.then` recibe `undefined` mientras la petición sigue en vuelo.

## `async/await` es la misma máquina

`async/await` no añade capacidades. Es azúcar sintáctico, y saberlo evita esperar magia.

- Una función `async` **siempre** devuelve una promesa, aunque hagas `return 1`.
- `await` no bloquea el hilo. Pausa *esa función*, devuelve el control al event loop, y programa el resto como microtarea.

```js
async function total() {
  const user = await fetchUser();
  const orders = await fetchOrders(user.id);
  return orders.length;
}
// equivalent to the .then chain above
```

```play title="Lo que hace await en realidad"
nodes: Caller | total
nodes: Event loop | API
Caller -> total (call) [Caller = waits for return; total = running]: `total()` arranca en el acto y se ejecuta como cualquier función hasta su primer `await`.
total -> API (fetchUser) [API = finding the user]: Sale la petición. El trabajo empieza con esta llamada, no con el `await`.
total -> Caller (promise) [total = paused, line 2; Caller = pending promise]: `await` pausa `total` y quien llamó recibe una promesa al momento. Todavía no tiene nada dentro.
Event loop [Event loop = runs other tasks]: La pila está libre. Los clics, los temporizadores y el pintado siguen como siempre.
API -> Event loop (user) [API = idle; Event loop = resume total]: Llega el usuario y su promesa se cumple. El resto de `total` se encola como microtarea.
Event loop -> total (microtask) [Event loop = empty queue; total = has the user]: `total` sigue donde se quedó, con sus variables intactas.
total -> API (fetchOrders) [total = paused, line 3; API = finding the orders]: Segundo `await`, segunda pausa. Quien llamó sigue teniendo la misma promesa.
API -> Event loop (orders) [API = idle; Event loop = resume total]: Llegan los pedidos y se encola la última parte.
Event loop -> total, Caller (microtask) [Event loop = empty queue; total = returned; Caller = orders.length]: `return` no entrega un valor: cumple la promesa del paso 3.
```

La ganancia real es que `try/catch` vuelve a funcionar, y con él las variables intermedias:

```js
try {
  const user = await fetchUser();
  const orders = await fetchOrders(user.id);
  // `user` is still in scope here, which is awkward with .then
} catch (error) {
  // catches a rejection from either
}
```

## El `await` secuencial que no debería serlo

El error de rendimiento más frecuente:

```js
// 600 ms: waits for one, then the other
const user = await fetchUser();     // 300 ms
const config = await fetchConfig(); // 300 ms
```

Si `fetchConfig` no depende de `user`, estás esperando de más. Lánzalas a la vez:

```js
// 300 ms: both in flight
const [user, config] = await Promise.all([fetchUser(), fetchConfig()]);
```

```mermaid title="Same two calls, half the wait"
sequenceDiagram
  participant C as Your code
  participant U as fetchUser
  participant K as fetchConfig
  Note over C,K: Sequential await — 600 ms
  C->>U: call
  U-->>C: user (300 ms)
  C->>K: call
  K-->>C: config (300 ms)
  Note over C,K: Promise.all — 300 ms
  par both in flight
    C->>U: call
  and
    C->>K: call
  end
  U-->>C: user
  K-->>C: config
```

> [!TIP]
> La diferencia es *cuándo llamas a la función*, no dónde pones el `await`. `Promise.all` recibe promesas ya iniciadas.

Atención a la semántica: `Promise.all` **rechaza en cuanto una falla**, descartando el resto. Cuando quieras el resultado de todas pase lo que pase, usa `Promise.allSettled`:

```js
const results = await Promise.allSettled([a(), b(), c()]);
// [{status: "fulfilled", value}, {status: "rejected", reason}, ...]
```

Y para carreras: `Promise.race` resuelve con la primera que termine, sea éxito o fallo; `Promise.any` con la primera que **tenga éxito**.

| Combinador | Se cumple cuando | Se rechaza cuando | Para qué |
| --- | --- | --- | --- |
| **`Promise.all`** | Se cumplen todas | Falla la primera | Peticiones independientes de las que necesitas todos los resultados |
| **`Promise.allSettled`** | Terminan todas, como sea | Nunca | Lotes en los que un fallo parcial es aceptable |
| **`Promise.race`** | La primera en terminar se cumple | La primera en terminar falla | *Timeouts* |
| **`Promise.any`** | Se cumple la primera | Fallan todas | Fuentes redundantes, el *mirror* más rápido |

## Rechazos sin capturar

Una promesa rechazada sin `catch` es un error silencioso en muchos entornos, y una excepción no capturada en Node moderno. Dos sitios donde un error se escapa de tu `catch`:

```js {3,8,12}
// The catch covers nothing: the error happens later
try {
  setTimeout(() => { throw new Error("lost"); }, 0);
} catch { }

// forEach waits for nothing
items.forEach(async (item) => {
  await save(item); // the rejection goes nowhere
});

// Instead
await Promise.all(items.map((item) => save(item)));
```

> [!WARNING]
> `forEach` ignora el valor de retorno del callback, así que las promesas quedan huérfanas: ni se esperan ni se capturan sus errores.

```quiz
`const a = loadA(); const b = loadB(); await a; await b;` Cada una tarda 300 ms. ¿Cuánto tardan en total?
- 600 ms, porque hay dos `await`
+ Unos 300 ms
- Depende de cuál termine antes
> Las dos peticiones arrancaron al llamar a las funciones. Pero si `b` se rechaza mientras esperas a `a`, todavía no la atiende nadie: `Promise.all` también cubre eso.

Un callback de `.then` llama a `save()` entre llaves, sin `return`. `save()` falla. ¿Qué ve el `.catch` del final?
+ Nada
- El error de `save()`
- `undefined`, como error
> La cadena nunca supo de esa promesa, así que ni la esperó ni se enteró del fallo. El rechazo queda sin capturar.

Envías 20 correos y quieres saber cuáles han fallado. ¿Qué combinador usas?
- `Promise.all`
- `Promise.any`
+ `Promise.allSettled`
> `Promise.all` se rechaza con el primer fallo y te oculta el resto. `allSettled` espera a los veinte y te da el resultado de cada uno.
```

## Lo que hay que llevarse

Una promesa es **un valor futuro**, no una tarea en ejecución. La tarea ya arrancó cuando llamaste a la función; la promesa sólo es el recibo. En cuanto piensas así, dos cosas se vuelven obvias: por qué `Promise.all` va más rápido —las tareas ya estaban en marcha— y por qué olvidar un `return` rompe la cadena —te has quedado con el recibo pero lo has tirado.
