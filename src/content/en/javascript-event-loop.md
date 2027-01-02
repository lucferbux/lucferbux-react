---
slug: "/javascript-event-loop"
date: "2026-02-10"
title: "The JavaScript engine, the call stack and the event loop"
kicker: "JavaScript"
excerpt: "Why JavaScript is single-threaded and still doesn't block: engine, call stack, task queue and microtasks."
tags: [javascript, fundamentals, event-loop]
featuredImage: "/images/banners/javascript-event-loop.svg"
---

There's a line that comes up in every front-end interview: "JavaScript is single-threaded." It's true, and it explains almost nothing. If there's only one thread, how can a network request take two seconds while the interface stays responsive? The answer isn't in the language. It's in the environment running it.

## The engine only knows how to execute code

A JavaScript engine — V8 in Chrome and Node, JavaScriptCore in Safari, SpiderMonkey in Firefox — has two pieces: the *heap*, where objects live, and the *call stack*, where function calls pile up.

The stack works exactly as the name suggests. Call a function and a frame is pushed. When it returns, the frame is popped.

```js
function third() {
  throw new Error("here");
}
function second() {
  third();
}
function first() {
  second();
}
first();
```

```mermaid title="The call stack at the moment of the throw"
flowchart TB
  T["third() — throws here"] --- S["second()"] --- F["first()"] --- G["(global script)"]
```

The stack trace you see in the console is literally the contents of the stack at the moment of the error, read top to bottom. It isn't a metaphor. It's the data structure.

And here's the key point: **the engine knows nothing about `setTimeout`, `fetch` or the DOM**. None of those are part of the language. They are APIs the environment provides.

## The environment is what waits

When you write `setTimeout(fn, 1000)`, the engine does one thing: call a function the browser hands it, and pop it immediately. The timer is the browser's problem, on another thread, out of your control.

A second later the browser can't just run `fn` — the stack might be busy, and JavaScript doesn't do two things at once. Instead it drops `fn` into the **task queue**.

```mermaid title="Where a callback waits before it runs"
flowchart TB
  S["Call stack<br/>(the engine)"] -- "setTimeout(fn)" --> A["Environment APIs<br/>timers · fetch · DOM"]
  S -- "promise settles" --> MQ["Microtask queue<br/>promise callbacks"]
  A -- "timer fires" --> TQ["Task queue<br/>timers · events · I/O"]
  MQ -- "first" --> L(("Event loop"))
  TQ -- "then" --> L
  L -. "only when the stack is empty" .-> S
```

The **event loop** is the loop watching both structures:

> If the call stack is empty, take the first task off the queue and push it.

That's the whole thing. A conceptual `while` with one condition. And it explains the behaviour everyone finds strange the first time:

```js
console.log("one");
setTimeout(() => console.log("two"), 0);
console.log("three");

// one
// three
// two
```

A 0 ms `setTimeout` doesn't mean "run this now". It means "queue this as soon as possible". The queue isn't touched until the stack empties, and the stack doesn't empty until the whole synchronous script has finished.

## Microtasks jump the queue

Promises don't use the task queue. They use the **microtask queue**, which has priority: the event loop drains it **completely** after each task, before taking the next one.

```mermaid title="One turn of the event loop"
flowchart TB
  T["Take the oldest task<br/>timer · event · I/O"] --> R["Run it until the stack is empty"]
  R --> M{"Microtask queue<br/>empty?"}
  M -- "no" --> MR["Run the next microtask"] --> M
  M -- "yes" --> P{"Time to paint?"}
  P -- "yes" --> F["requestAnimationFrame,<br/>style, layout, paint"] --> T
  P -- "no" --> T
```

```js {5}
console.log("script");

setTimeout(() => console.log("timeout"), 0);

Promise.resolve().then(() => console.log("promise"));

console.log("end");

// script
// end
// promise
// timeout
```

```play title="Who runs when"
nodes: Call stack | Environment
nodes: Microtasks | Tasks
nodes: Console
Call stack -> Console (log) [Call stack = script; Console = script]: The script itself is the first task. It goes on the stack and logs its first line.
Call stack -> Environment (setTimeout) [Environment = timer, 0 ms]: The engine hands the callback to the environment and moves on. It does not wait.
Environment -> Tasks (timer fires) [Environment =; Tasks = timeout callback]: The timer is up, so the callback joins the task queue. The stack is busy, and there it stays.
Call stack -> Microtasks (then) [Microtasks = promise callback]: The promise is already resolved, so its `.then` callback goes straight to the microtask queue.
Call stack -> Console (log) [Console = script, end]: Still the same script: it logs its last line. Two callbacks are waiting and neither has run.
Call stack [Call stack = empty]: The script returns and the stack empties. Only now does the event loop choose.
Microtasks -> Call stack (drained first) [Microtasks = empty; Call stack = promise callback; Console = script, end, promise]: Microtasks go first, all of them, even though this one was queued after the timer.
Tasks -> Call stack (next task) [Tasks = empty; Call stack = timeout callback; Console = … promise, timeout]: With no microtasks left, the loop takes one task. The 0 ms timer comes last.
```

`promise` comes out before `timeout` even though it was registered later. This has an uncomfortable practical consequence: a chain of microtasks that regenerates itself **blocks rendering indefinitely**, because the event loop never reaches the next task.

```js
// Don't do this: the page stops responding.
function loop() {
  Promise.resolve().then(loop);
}
loop();
```

> [!WARNING]
> The microtask queue has no "one per turn" limit. Anything that keeps queueing microtasks — a recursive `.then`, an `await` in a loop that never yields to a real task — starves painting and input just as surely as a `while (true)`.

With `setTimeout` the same loop would be harmless, because between tasks the browser gets to paint.

## Why this matters day to day

Three consequences you will actually feel while writing code:

**Heavy computation freezes the interface.** No magic: if your function takes 300 ms, the stack is busy for 300 ms and no click is processed. The fix isn't `setTimeout`, it's chunking the work or moving it to a *Web Worker*, which really is another thread.

**The position of `await` matters.** `await` splits a function in two: everything before it runs synchronously, everything after becomes a microtask.

```js {3-4}
async function demo() {
  console.log("a"); // synchronous
  await null;
  console.log("b"); // microtask
}
demo();
console.log("c");
// a, c, b
```

**Timers are not precise.** `setTimeout(fn, 100)` guarantees *at least* 100 ms, never exactly 100. If the stack is busy when the deadline passes, the task waits. For animation use `requestAnimationFrame`, which is synchronised with painting.

> [!TIP]
> When a timer fires late, the question isn't "what's wrong with the timer" but "what was on the stack". The Performance panel's long tasks (anything over 50 ms) are usually the answer.

```quiz
A click handler runs a 300 ms calculation. You wrap the same calculation in `setTimeout(fn, 0)`. What changes?
- The page stays responsive while it runs
+ The freeze starts a little later
- The browser runs it on the timer's thread
> The callback still needs the call stack, and it keeps it for 300 ms. To stay responsive, split the work or send it to a Web Worker.

A `.then` callback queues another `.then`, which queues another, without end. What happens to a click?
+ It waits forever
- It runs between two microtasks
- It runs on the next turn, as with `setTimeout`
> The microtask queue has to be empty before the loop takes another task, and a click is a task. Here it never empties.

You call an `async` function without `await`. When does the code before its first `await` run?
- After the current script ends
- In the next microtask
+ Immediately, before the call returns
> An `async` function runs synchronously until its first `await`. Only the rest becomes a microtask.
```

## The mental model

If you keep one picture, make it this one:

| Piece | What it holds | When it runs |
| --- | --- | --- |
| **Call stack** | What's running *now* — always one thing | Until it empties |
| **Environment APIs** | What waits on your behalf, off-thread | In parallel, outside JavaScript |
| **Microtask queue** | Promise callbacks, `await` continuations | Drained completely between tasks |
| **Task queue** | Timers, events, I/O | One per turn |
| **Event loop** | Nothing — it moves things from the queues to the stack | **Only when the stack is empty** |

JavaScript isn't asynchronous. JavaScript is synchronous and single-threaded, running inside an environment that does know how to wait. All the asynchrony you use daily is that boundary.
