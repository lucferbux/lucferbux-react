---
slug: "/agent-harness-trust"
date: "2027-01-02"
title: "The boring half of an agent: endings, approvals and crashes"
kicker: "AI"
excerpt: "The loop takes an afternoon. What makes an agent safe to leave alone is knowing why it stopped, what exactly a person approved, and what to do when it dies halfway through a payment."
tags: [ai, agents, architecture, reliability, security]
featuredImage: "/images/banners/agent-harness-trust.svg"
---

In [Harness engineering](/blog/harness-engineering) I drew the map of everything around the model. Since then I've been writing small loops by hand, without a framework, to understand each part. The loop itself is thirty lines and it works the first day.

Then come the questions that don't show up in a demo. It stopped: did it finish, or did it give up? I said yes to a refund: to *that* refund? It died in the middle: did it pay or not?

None of them is about the model. All three are about the code around it, and all three have known answers.

## An agent can end in eight ways, and one is success

The usual loop ends when the model stops asking for tools. It's tempting to call that "finished". But the model stopping only means that it stopped.

| How it ended | What the caller should do |
| --- | --- |
| **Finished and checked** | Use the result |
| **Says it finished, the check fails** | Send it back with the error, or hand it over |
| **Step, token or money limit** | Look at what it did; don't just raise the limit |
| **No progress**: same call, same arguments, three times | Stop, and say so |
| **Waiting for a person** | Save everything and free the machine |
| **The model declined** | Show it. Don't retry with other words |
| **A tool or the API is down** | Try again later from where it was |
| **Cancelled** | Leave things clean |

If your loop returns only text, those eight look the same. So the reason is part of the result:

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
      // The model says it is done. Ask something that cannot be persuaded.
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

The `verify` call is the important one. Tests that pass, a row in the database, a file that parses: something with an answer that doesn't depend on how convincing the model is.

> [!WARNING]
> Set both limits, steps and money, yourself. Some SDKs come with neither. An agent that goes round in circles doesn't get tired, and each lap is a bit more expensive because the conversation has grown.

## A yes is for one exact thing

The second problem is subtler. The agent proposes "refund order 812", a person presses *Approve*, and the refund goes out. Where is the hole?

In the time between the two. If what runs is whatever the agent asks for *after* the yes, the person approved an idea. And between the preview and the click the order may have changed.

```play title="An approval that can't be stretched"
nodes: Agent | Gate | Person
nodes: Shop
Agent -> Gate (refund 812) [Agent = cannot execute]: The agent proposes. It doesn't have the permission to run it, whatever it says.
Gate -> Shop (dry run) [Shop = order v7]: The gate, and not the agent, works out what would happen: €40 to Ana, for an order that is at version 7.
Gate [Gate = hash 9f3a]: It makes a hash of all of it: tool, arguments, preview and version. That is what will be approved.
Gate -> Person (preview) [Person = reads €40, Ana]: The person sees the real effect in their own words, and not a block of JSON.
Person -> Gate (yes to 9f3a) [Gate = 9f3a, one use]: The yes is for that hash. It works once, and for a few minutes.
Gate -> Shop (still v7?) [Shop = still v7]: Before running, it checks that the world is the same. If the order had changed, it would ask again.
Gate -> Shop (refund) [Shop = refunded; Gate = hash used]: It runs exactly what was shown, and the hash is used up.
```

It isn't much code. The hash is one line, and the other check is the optimistic concurrency that any database has had for decades.

```ts title="gate.ts"
const fingerprint = (p: Proposal) =>
  sha256(canonicalJson([p.tool, p.args, p.preview, p.resourceVersion]));
```

What takes more thought is asking *little*. Anthropic [published](https://www.anthropic.com/engineering/claude-code-auto-mode) that people accepted 93% of the permission prompts in Claude Code. A question that is nearly always answered yes stops being read, and then it protects nothing. So I sort actions by what it costs to undo them:

| If it goes wrong… | For example | What I'd do |
| --- | --- | --- |
| Nothing happens | Read code, run tests in a sandbox | Let it, and keep a log |
| It can be undone | Edit on a branch, open a draft PR | One review, at the end |
| Undoing it is expensive | Send an email, refund | Approve the exact change |
| There's no way back | Delete data, rotate keys | Two people, or not available to agents |

If a question is in the wrong row, the fix isn't a better dialog. It's a rule or a sandbox that makes the question unnecessary.

## Dying between the action and the note

A run of two minutes can live in memory. One that lasts hours is going to meet a deploy, a rate limit or a laptop that closes. The answer is a **journal**: write down the result of each step before going on, and when you come back, read the ones already done instead of repeating them.

```play title="A crash at the worst moment"
nodes: Worker 1 | Worker 2
nodes: Journal | Payments
Worker 1 -> Journal (step 1 done) [Journal = step 1]: Each result is written down before going on to the next one.
Worker 1 -> Payments (pay, key run81:3) [Journal = step 1, starting 3; Payments = €40 paid]: The payment goes out with a key made from the run and the step. The bank does its part.
Worker 1 [Worker 1 = dead]: And here the machine dies, after paying and before writing it down. The journal says that it started, and not how it ended.
Worker 2 -> Journal (read) [Worker 2 = resumes at 3]: Another worker picks the run up. It doesn't ask the model again for what is done: it would answer something else, and it would cost twice.
Worker 2 -> Payments (pay, key run81:3): It tries the same payment with the same key. It has no way of knowing whether the first one arrived.
Payments -> Worker 2 (already done) [Payments = €40 paid, once]: The key is known, so the first result comes back. One payment.
Worker 2 -> Journal (step 3 done) [Journal = steps 1 to 3; Worker 2 = carries on]: Now it's written down, and the run goes on as if nothing had happened.
```

Everything depends on the key being the same both times. That's why it's made from the run and the step, and never from the time or from something random.

Not every system accepts a key. Then there are two ways left, and a limit:

1. **Look before repeating.** Is there already a pull request for issue 123? It works for anything with a name you can search for.
2. **Keep the effect in your own database**, in the same transaction as the note.
3. If neither is possible, **don't retry**: stop and ask a person.

I like to have that written in the definition of each tool, as one more field: safe to repeat, with a key, or never. The loop then decides without consulting the model, which is not who should be deciding this.

> The conversation is only half of the state. The other half is the disk.

If the agent was editing files, recovering the messages and not the files gives you an agent that remembers changes that aren't there. A commit on a branch at each checkpoint is enough.

```quiz
The model answers without asking for more tools. What do you know?
- The task is finished
+ It has decided to stop; whether it is finished has to be checked
- It has run out of tokens
> It may have finished, given up or convinced itself. A test or a query on the final state doesn't depend on its opinion.

A worker dies just after calling a payment API. What lets you retry safely?
- Waiting long enough for the first payment to arrive
- Asking the model whether it paid
+ Sending the same key as the first time
> With the same key, the second call returns the first result. A new key would be a second payment.

Your team accepts 98% of the agent's approval requests. What does that suggest?
+ Most of those questions should be rules or a sandbox
- The agent is ready to work without approvals
- The dialog needs a clearer button
> A yes that is almost automatic checks nothing, and hides the 2% that mattered. Ask less, and only where undoing is expensive.
```

## When all this is too much

For a script you run while watching it, it is. You are the limit, the approval and the journal. I'd add things in this order, each one when it starts to hurt: the reason for ending, from the first day, because it costs nothing; money and step limits, before leaving it alone for the first time; approvals, with the first action that leaves your machine; and the journal, when a run lasts longer than your patience for starting again.

And if runs last hours and there are many of them, don't write the journal: [workflow engines](/blog/workflows-vs-agents) such as Temporal have been doing exactly this for years.

None of it is new. They are idempotency keys, optimistic concurrency and write-ahead logs, the usual tools of anyone who has worked with payments or databases. I find that reassuring. The model is new. Distrusting what runs in the middle of the night isn't.

## Further reading

- [Effective harnesses for long-running agents](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents) — Anthropic, on state that survives between sessions.
- [Claude Code auto mode](https://www.anthropic.com/engineering/claude-code-auto-mode) — where the 93% comes from, and what they built because of it.
- [Idempotent requests](https://docs.stripe.com/api/idempotent_requests) — how Stripe explains keys, and a good model to copy.
- [Evaluating agents](/blog/evaluating-agents) — how to know whether it works, and how often.
