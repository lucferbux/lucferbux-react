---
slug: "/promises-async-await"
date: "2026-02-24"
title: "Promises and async/await: the mental model"
kicker: "JavaScript"
excerpt: "A promise isn't a function that waits — it's an object with state. Getting that right fixes most async bugs."
tags: [javascript, promises, async-await]
featuredImage: "/images/banners/promises-async-await.svg"
---

Most bugs in asynchronous code come from one wrong idea: thinking a promise *does* something. It doesn't. A promise is an object with state, representing a value that isn't there yet.

## Three states, one transition

A promise is in one of three states: **pending**, **fulfilled** or **rejected**. The transition happens **exactly once** and is irreversible.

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

The second `resolve` does nothing. The promise already settled. That's a useful guarantee: whoever consumes the promise knows the callback runs at most once.

And watch out for something surprising: **the executor runs synchronously**.

```js
console.log("before");
new Promise(() => console.log("inside"));
console.log("after");
// before, inside, after
```

Creating the promise isn't the asynchronous part. `.then` is.

## `.then` returns a new promise

This is what makes chaining work, and the part most often misread.

```js
fetchUser()
  .then((user) => user.id)        // a promise of an id
  .then((id) => fetchOrders(id))  // a promise of orders
  .then((orders) => orders.length);
```

Each `.then` creates a new promise. If the callback returns a value, the new promise fulfils with it. If it returns a promise, **that promise is awaited** before continuing. If it throws, the new promise rejects.

```mermaid title="What the next promise in the chain does"
flowchart TB
  C["Your .then callback runs"] --> Q{"What did it do?"}
  Q -- "returned a value" --> F["Next promise fulfils<br/>with that value"]
  Q -- "returned a promise" --> W["Next promise waits for it<br/>and copies its outcome"]
  Q -- "returned nothing" --> U["Next promise fulfils<br/>with undefined — immediately"]
  Q -- "threw" --> R["Next promise rejects<br/>with the error"]
```

Which produces the most common chaining bug: a missing `return`.

```diff
- .then((id) => { fetchOrders(id); })        // wrong: the chain doesn't wait
+ .then((id) => { return fetchOrders(id); }) // right
+ .then((id) => fetchOrders(id))             // also right: implicit return
```

Without `return` the callback yields `undefined`, the chain continues immediately, and the next `.then` gets `undefined` while the request is still in flight.

## `async/await` is the same machine

`async/await` adds no capability. It's syntax, and knowing that stops you expecting magic.

- An `async` function **always** returns a promise, even if you `return 1`.
- `await` doesn't block the thread. It pauses *that function*, hands control back to the event loop, and schedules the rest as a microtask.

```js
async function total() {
  const user = await fetchUser();
  const orders = await fetchOrders(user.id);
  return orders.length;
}
// equivalent to the .then chain above
```

```play title="What await actually does"
nodes: Caller | total
nodes: Event loop | API
Caller -> total (call) [Caller = waits for return; total = running]: `total()` starts at once and runs like any other function until its first `await`.
total -> API (fetchUser) [API = finding the user]: The request leaves. The work starts with this call, not with the `await`.
total -> Caller (promise) [total = paused, line 2; Caller = pending promise]: `await` pauses `total` and the caller gets a promise straight away. It has nothing in it yet.
Event loop [Event loop = runs other tasks]: The stack is free. Clicks, timers and painting go on as usual.
API -> Event loop (user) [API = idle; Event loop = resume total]: The user arrives and its promise fulfils. The rest of `total` is queued as a microtask.
Event loop -> total (microtask) [Event loop = empty queue; total = has the user]: `total` carries on from where it was, with its variables intact.
total -> API (fetchOrders) [total = paused, line 3; API = finding the orders]: Second `await`, second pause. The caller still holds the same promise.
API -> Event loop (orders) [API = idle; Event loop = resume total]: The orders arrive, and the last part is queued.
Event loop -> total, Caller (microtask) [Event loop = empty queue; total = returned; Caller = orders.length]: `return` does not hand over a value: it fulfils the promise from step 3.
```

The real win is that `try/catch` works again, and with it intermediate variables:

```js
try {
  const user = await fetchUser();
  const orders = await fetchOrders(user.id);
  // `user` is still in scope here, which is awkward with .then
} catch (error) {
  // catches a rejection from either
}
```

## The sequential `await` that shouldn't be

The most frequent performance mistake:

```js
// 600 ms: waits for one, then the other
const user = await fetchUser();     // 300 ms
const config = await fetchConfig(); // 300 ms
```

If `fetchConfig` doesn't depend on `user`, you're waiting for no reason. Start both:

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
> The difference is *when you call the function*, not where you put the `await`. `Promise.all` receives promises that have already started.

Mind the semantics: `Promise.all` **rejects as soon as one fails**, discarding the rest. When you want every result regardless, use `Promise.allSettled`:

```js
const results = await Promise.allSettled([a(), b(), c()]);
// [{status: "fulfilled", value}, {status: "rejected", reason}, ...]
```

And for races: `Promise.race` settles with the first to finish either way; `Promise.any` with the first to **succeed**.

| Combinator | Fulfils when | Rejects when | Use it for |
| --- | --- | --- | --- |
| **`Promise.all`** | All fulfil | The first one rejects | Independent requests you need every result of |
| **`Promise.allSettled`** | All settle, either way | Never | Batches where partial failure is fine |
| **`Promise.race`** | The first to settle fulfils | The first to settle rejects | Timeouts |
| **`Promise.any`** | The first one fulfils | All reject | Redundant sources, the fastest mirror |

## Unhandled rejections

A rejected promise with no `catch` is a silent failure in many environments, and an uncaught exception in modern Node. Two places where an error escapes your `catch`:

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
> `forEach` ignores its callback's return value, so the promises are orphaned: nothing awaits them and nothing catches their errors.

```quiz
`const a = loadA(); const b = loadB(); await a; await b;` Each takes 300 ms. How long in total?
- 600 ms, because there are two `await`
+ About 300 ms
- It depends on which finishes first
> Both requests started when the functions were called. But if `b` rejects while you wait for `a`, nobody is handling it yet: `Promise.all` covers that too.

A `.then` callback calls `save()` inside braces, without `return`. `save()` fails. What does the final `.catch` see?
+ Nothing
- The error from `save()`
- `undefined`, as an error
> The chain never knew about that promise, so it did not wait for it or hear about its failure. The rejection goes unhandled.

You send 20 emails and want to know which ones failed. Which combinator?
- `Promise.all`
- `Promise.any`
+ `Promise.allSettled`
> `Promise.all` rejects with the first failure and hides the rest. `allSettled` waits for all twenty and gives you the outcome of each.
```

## What to take away

A promise is **a future value**, not a running task. The task started when you called the function; the promise is just the receipt. Once you think of it that way, two things become obvious: why `Promise.all` is faster — the work was already under way — and why a missing `return` breaks the chain — you kept the receipt and then threw it out.
