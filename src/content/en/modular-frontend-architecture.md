---
slug: "/modular-frontend-architecture"
date: "2026-07-07"
title: "Modular front-end architecture: what pays off and what doesn't"
kicker: "Architecture"
excerpt: "Micro-frontends solve an organisational problem, not a technical one. Worth being clear which before adopting them."
tags: [architecture, micro-frontends, react, kubernetes]
featuredImage: "/images/banners/modular-frontend-architecture.svg"
---

A front-end monolith doesn't fail for technical reasons. It fails when eight teams share one repository, one release pipeline and one deployment window, and any of them can block the rest. If that isn't your problem, micro-frontends will cost you more than they give.

## The signal that it's time

Three symptoms show up together:

- One team's failing test blocks a deployment from another team that changed nothing.
- Release cadence is set by the slowest team rather than by the product.
- Adding a new feature means modifying code that isn't yours.

What matters is that none of the three is a performance or bundle-size problem. They're problems of **organisational coupling**, and the fix is isolating the lifecycle, not the code.

## What to decide first

Before choosing a tool, three contracts determine whether this works at all.

**When composition happens.** At build time, each module is an npm package: simple, shared types, with the drawback that publishing requires rebuilding the container. At runtime (Module Federation, import maps) each module deploys on its own, at the cost of integration errors surfacing in production rather than CI.

The deciding question is simple: *does a team need to deploy without coordinating with the others?* If the answer is no, build-time composition is cheaper in every dimension.

```mermaid title="Choosing when composition happens"
flowchart TB
  Q{"Does a team need to deploy<br/>without coordinating?"}
  Q -- "no" --> B["Build time<br/>modules as npm packages"]
  Q -- "yes" --> R["Runtime<br/>Module Federation, import maps"]
  B --> B1["Integration errors caught in CI<br/>publishing rebuilds the container"]
  R --> R1["Each module ships alone<br/>integration errors surface in production"]
```

| | Build time | Runtime |
| --- | --- | --- |
| **Deploy a module** | Publish a package, rebuild the container | Deploy the module, nothing else |
| **Types across modules** | Shared at compile time | Need a published contract |
| **Integration errors** | In CI | In production |
| **Cost** | Low | Versioning, contract tests, runtime loading |

**What is shared.** This causes the most trouble. React, the router and the design system must be singletons: two copies of React on the same page break hooks, and two routers fight over the URL.

```js
// Module Federation: one instance, shared
shared: {
  react: { singleton: true, requiredVersion: "^18.3.0" },
  "react-dom": { singleton: true, requiredVersion: "^18.3.0" },
  "react-router-dom": { singleton: true },
}
```

Everything else should be private to each module. The temptation to share utilities "to avoid duplication" is exactly what reintroduces the coupling you were removing.

**How they communicate.** The boring answer is the right one: through the URL and through events, not shared state. A module reading another module's store is a monolith with extra steps.

```ts
// The URL carries what can be bookmarked…
navigate(`/projects/${projectName}/models`);

// …and an event carries what just happened. Nobody imports anybody.
window.dispatchEvent(
  new CustomEvent("project:selected", { detail: { projectName } }),
);
```

## The shared library is the product

If one piece decides whether this scales, it's the common library. Not for the components — for the scaffolding.

When the library provides routing, authentication, data fetching and error handling, a new module is a `package.json` and a route. When it doesn't, every team reimplements its own version, you end up with eight different ways of showing a network error, and someone from the platform team sits in on every onboarding.

```mermaid title="Who writes what in a new module"
flowchart LR
  subgraph lib["Common library — written once"]
    direction TB
    L1["Routing"]
    L2["Authentication"]
    L3["Data fetching"]
    L4["Error handling"]
  end
  subgraph mod["New module — written by the team"]
    direction TB
    M1["package.json"]
    M2["Route + screens"]
  end
  lib --> mod
```

> [!TIP]
> The real measure of success isn't the number of modules. It's **how many platform engineers it takes to add one**. When that number reaches zero, the architecture is working.

## What it costs

Worth being honest about the price, because it isn't small.

**The bundle grows.** Even with React shared, each module brings its own dependencies. Without a size budget measured in CI, this degrades on its own.

**Debugging crosses boundaries.** A failure visible in one module can come from the version of the common library another module loaded. Source maps and a visible version in the UI stop being a luxury.

**Versioning becomes real.** In a monolith, a breaking change is fixed in the same commit. With separately deployed modules you have two versions coexisting in production and you need a compatibility window.

**You need contract tests.** Each module's unit tests say nothing about integration. You need a layer — contract tests, or an end-to-end smoke run of the container with the real modules — that does.

```play title="A renamed field, with both modules in production"
nodes: Team B CI
nodes: Module B | Module A
Module B -> Module A (project:selected) [Module B = v1; Module A = reads projectName]: B announces the chosen project with an event and A reads `detail.projectName`. That field is a contract, even if nobody wrote it down.
Team B CI [Team B CI = green]: Team B renames the field to `project`. Its unit tests pass, because none of them knows that A is listening.
Team B CI -> Module B (deploy) [Module B = v2, renamed]: B ships without asking anyone. It is exactly what the architecture was for.
Module B -> Module A (project:selected) [Module A = gets undefined]: A breaks without having changed a line, and it breaks in production.
Team B CI -> Module B (deploy) [Module B = v3, sends both]: The repair is a compatibility window: for a while the event carries the old field and the new one.
Module B -> Module A (project:selected) [Module A = works, on project]: A recovers at once, and its team moves to the new field when it suits them. Only then can B drop the old one.
Team B CI [Team B CI = red, contract test]: With a contract test that says what A reads, the rename would have stopped here, before the first deploy.
```

## The pattern that has worked best

On the platform I work on, the combination that has proved sustainable is:

- **A thin container**: layout, authentication, top-level routing. No business logic.
- **Modules with their own backend-for-frontend**, each deployed in its own pod. Isolating the front-end deployment without isolating the backend leaves the coupling exactly where it was.
- **A versioned common library** carrying the scaffolding, not just components.
- **A Kubernetes operator** deciding which modules exist in a given installation, so enabling one is a configuration change rather than a rebuild.

```mermaid title="The shape that has held up"
flowchart TB
  subgraph browser["In the browser"]
    C["Thin container<br/>layout · auth · top-level routing"]
    MA["Module A"]
    MB["Module B"]
  end
  subgraph cluster["In the cluster"]
    OP["Kubernetes operator<br/>decides which modules exist"]
    BA["BFF A<br/>own pod"]
    BB["BFF B<br/>own pod"]
  end
  C --> MA
  C --> MB
  MA --> BA
  MB --> BB
  OP -. "enables" .-> BA
  OP -. "enables" .-> BB
```

> [!IMPORTANT]
> Isolating the front-end deployment without isolating the backend leaves the coupling exactly where it was. Each module gets its own BFF, or it isn't really independent.

That last piece is what turns "we deploy together" into "they deploy themselves", and it's also the one that takes longest to build.

## The prior question

Before any of this: how many teams touch the front end today? If the answer is one or two, a well-structured monolith — clear folder boundaries and a lint rule forbidding imports across them — gives you nearly all the benefits and none of the costs. And if real modules are ever needed, those boundaries are exactly where you cut.

```js title="eslint.config.js"
// A boundary in a monolith: features may not reach into each other.
rules: {
  "no-restricted-imports": ["error", {
    patterns: [{
      group: ["@/features/*/*"],
      message: "Import a feature only through its public index.",
    }],
  }],
}
```

```quiz
Two teams share the front end and nobody is blocking anybody. What do you choose?
- Module Federation, to be ready for more teams
+ One application with folder boundaries and a lint rule
- One npm package per team, composed in the build
> The problem that modules solve is not there yet. If it arrives one day, those boundaries are where you will cut.

A module needs to know which project was chosen in another one. Where does it read it?
- From the other module's store
- From a store in the common library
+ From the URL
> Reading another module's store ties the two together again. The URL is public, can be bookmarked and survives a reload.

You rename a field of an event. The unit tests of both modules pass. Can you deploy?
+ No, neither suite tests what travels between them
- Yes, continuous integration is green
- Yes, if both use the same version of the library
> Each suite checks its own side. What is broken lives in between, and only a contract test or a smoke run with the real modules looks there.
```
