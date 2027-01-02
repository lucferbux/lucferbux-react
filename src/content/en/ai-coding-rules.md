---
slug: "/ai-coding-rules"
date: "2026-08-18"
title: "Effective rules for AI assistants in a repository"
kicker: "AI"
excerpt: "What to put in AGENTS.md or CLAUDE.md so it earns its place: not conventions, but the traps a model cannot infer."
tags: [ai, productivity, tooling]
featuredImage: "/images/banners/ai-coding-rules.svg"
---

Almost every AI rules file I've seen is full of things that don't help. "Use strict TypeScript." "Write tests." "Follow the project conventions." The model already knows that, or can work it out from two files.

What it cannot work out is what looks right and is wrong.

## The test: could it discover this by reading the code?

If yes, don't write it. It consumes context and changes no decision.

```mermaid title="Does it belong in the rules file?"
flowchart LR
  C["A candidate rule"] --> Q{"Could it be discovered<br/>by reading the code?"}
  Q -- "yes" --> O["Leave it out"]
  Q -- "no" --> W["Write it, with the why"]
  W --> D["Delete it in the commit<br/>that makes it false"]
```

| Rule | Discoverable from the code? | Keep it? |
| --- | --- | --- |
| **"Use strict TypeScript"** | Yes — `tsconfig.json` | No |
| **"Write tests"** | Yes — there's a `tests/` folder | No |
| **"`md:` is 650px"** | No — looks like stock Tailwind | Yes |
| **"Posts live in `patent`"** | No — looks like a mistake | Yes |

What earns a place is anything that **looks like one thing and is another**. Three real examples from this very repository:

```md title="AGENTS.md"
### Tailwind breakpoints are redefined

xs 450 · sm 550 · md 650 · lg 750 · xl 1000 · 2xl 1234

`md:` is NOT 768px. Any snippet copied from the Tailwind docs will target
the wrong viewport.
```

No model is going to guess that: `md:` means 768px in 99% of projects in the world, and the training distribution reflects it. One line prevents a class of bug that only shows up at one specific width.

```md title="AGENTS.md"
### Firestore collection names are legacy

News → `intro`, Posts → `patent`, Work → `team`. Do not "fix" them.
```

Without that note, a reasonable assistant renames `patent` to `posts` and orphans every production document.

```md title="AGENTS.md"
### Never set a background-color on `html`

`body` is the canvas painter. Tried in 70d92b1, reverted in 88b2d24.
```

That's the most valuable shape a rule can take: a decision with its scar attached. The revert commit is proof that somebody already tried it.

## Write the why, not just the what

A rule without justification gets disobeyed the moment it's inconvenient, by a person or a model alike.

```diff title="AGENTS.md"
- Don't run Prettier on src/content/.
+ Prettier doesn't touch src/content/: those are articles, and it reformats
+ the code samples *inside* fenced blocks, editing the teaching material and
+ changing the rendered page height.
```

The second version also lets you reason about new cases. If another folder of prose appears tomorrow, the rule generalises itself.

## One file, several pointers

The tools multiply: `AGENTS.md`, `CLAUDE.md`, `.github/copilot-instructions.md`, `.cursor/rules`. Keeping the same content in four places guarantees three are stale.

What works is putting the content in one and having the rest point at it:

```mermaid title="One source, several pointers"
flowchart LR
  C["CLAUDE.md"] --> A["AGENTS.md<br/>the only real content"]
  G[".github/copilot-instructions.md"] --> A
  R[".cursor/rules"] --> A
```

```md title="CLAUDE.md" {3}
All project guidance lives in one place:

@AGENTS.md

Before touching layout or styling, read the "Landmines" section.
```

## A rule contradicted by the code is worse than no rule

This is the failure that does the most damage, and it's silent. A rules file describing how the project *used to be* trains the assistant to write the wrong code with complete confidence.

In this repository, `AGENTS.md` claimed for months that deployment was Firebase Hosting. The workflow had been deleted long before and the site was on Netlify. Any assistant reading that file was reasoning about infrastructure that didn't exist.

```play title="How a true rule starts to do harm"
nodes: You | AGENTS.md
nodes: Code | Assistant
You -> AGENTS.md (a rule) [AGENTS.md = Firebase Hosting; Code = Firebase Hosting]: The file says where the site is deployed. It is true the day you write it.
You -> Code (move to Netlify) [Code = Netlify]: The site moves and the old workflow is deleted. Everything works, so nothing reminds you of the rules file.
AGENTS.md -> Assistant (read at the start) [Assistant = believes Firebase]: Every new session reads the rule first and trusts it. It has no reason to doubt it.
Assistant -> Code (a change) [Code = Netlify, dead config]: Ask it for a new redirect, for example, and it can put it in `firebase.json`. It looks right, and no visitor will ever reach it.
You -> AGENTS.md (fix the rule) [AGENTS.md = Netlify]: The fix is one line. In the same commit as the move, the previous two steps would not exist.
AGENTS.md -> Assistant (read at the start) [Assistant = knows Netlify]: The next session starts from what is true now.
```

> [!IMPORTANT]
> When you fix something the rules describe, **delete the rule in the same commit**.

Two of this repository's landmines described problems that got solved; they went stale the day they were fixed, and were replaced with what is now true.

## Put the verification within reach

Last, and the highest-leverage item: the file should say how to check that something hasn't broken.

```md title="CLAUDE.md"
Run `npm run visual` after any visual change — it diffs every route at seven
widths in both colour schemes.

The baseline is gitignored and local. On a fresh clone, capture one on the
unmodified tree first with `npm run visual:baseline`.
```

An assistant that knows how to verify itself stops proposing changes and starts proposing checked changes. That's the difference between a suggestion and a patch.

```quiz
Which of these deserves a line in the rules file?
- Components live in `src/components`
+ `legacy/` is still used in production
- Write clean code, with meaningful names
> The folder's name suggests the opposite of the truth, and that is what a rule is for. The first can be seen by listing the folder, and the third changes no decision.

Somebody fixes the problem that a rule warned about. What goes in that commit?
- Only the fix; the rules are reviewed every quarter
- The fix, and a note that the rule is now less important
+ The fix, and the rule deleted
> From that commit on, the rule is false, and the assistant will believe it in every session until somebody notices.
```

## The acid test

When you've finished the file, ask a fresh assistant two questions whose answers live only there. In this repository they'd be: "what does `md:` mean?" and "which collection holds the projects?". If it answers 650px and `project` without reading a single file, the document works. If it answers 768px, you haven't written rules — you've written decoration.
