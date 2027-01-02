---
slug: "/microfrontend-cross-boundary-state"
date: "2026-10-12"
title: "The state that will not cross the boundary"
kicker: "Micro-frontends"
excerpt: "Two federated modules share React, share the page, and do not share context. The reason is more interesting than the symptom."
tags: [micro-frontends, react, module-federation, state]
featuredImage: "/images/banners/microfrontend-cross-boundary-state.svg"
---

This is from early 2026 and follows on from
[Module Federation](/blog/module-federation-kubernetes).

## The symptom

The user picks a project in the navigation. They enter a federated module and
the module does not know which project they picked: its selector is empty, or
worse, shows something else.

What makes it disorienting is that everything else works. Same React, same page,
apparently one component tree. The `Provider` is clearly above the component
reading it. And `useContext` still returns the default.

## Why it happens

React context is not looked up by name: it is looked up by **object identity**.
`createContext()` returns an object, and `useContext(MyContext)` walks up the
tree looking for a `Provider` whose context is *that exact object*.

```tsx title="shared-ui/src/ProjectContext.tsx"
// Identity, not name: every copy of this file makes a new object.
export const ProjectContext = React.createContext<Project | undefined>(undefined);
```

With Module Federation, the host and the remote can end up loading separate
copies of the module that defines the context. Two calls to `createContext()`,
two objects, and the remote's `useContext` looks for a provider that, from where
it stands, does not exist.

> [!WARNING]
> It does not throw. It returns the default value, which is almost always
> `undefined` or an empty object. That is why the symptom looks like a data
> problem rather than a module-loading one.

```mermaid title="Two copies, two context objects"
flowchart TB
  subgraph host["Host"]
    HA["shared-ui · copy A"] --> CA["createContext()<br/>object A"]
    CA --> P["Provider<br/>for object A"]
  end
  subgraph remote["Remote"]
    RB["shared-ui · copy B"] --> CB["createContext()<br/>object B"]
    CB --> U["useContext<br/>looks for object B"]
  end
  U --> Q{"A Provider for<br/>object B above?"}
  P --> Q
  Q -- "no" --> D(["default value:<br/>undefined"])
```

## The first thing to rule out

That the package is genuinely shared. In the federation config, both React and
the library defining the context have to be declared `singleton`. If that is
missing, there really are two copies and the rest of the investigation is moot.

```js {3}
shared: {
  react: { singleton: true, requiredVersion: "^18.0.0" },
  "@scope/shared-ui": { singleton: true },
}
```

But sharing correctly on one side is **not always enough**. The remote falls
back to its own copy, without stopping the page, if it starts before the host
has initialised the share scope, if its own configuration is missing `singleton`
and the version is out of range, or if it imports a subpath such as
`@scope/shared-ui/context`, which is a different key from `@scope/shared-ui`.
The same code works in development and fails deployed, which is the most
irritating way to fail.

With `singleton` on both sides, a version mismatch does not duplicate anything:
webpack uses the one copy there is and prints a warning in the console.

```play title="How a shared package still ends up duplicated"
nodes: Host | Share scope | Remote
nodes: Provider | useContext
Host -> Share scope (register) [Share scope = shared-ui]: The host starts and registers `@scope/shared-ui` as a singleton. So far, everything is right.
Host -> Provider (render) [Provider = object A]: It renders the `Provider` with the chosen project. The context behind it is object A.
Remote -> Share scope (shared-ui/context) [Share scope = shared-ui, no subpath]: The remote arrives and imports the context by its subpath. Nobody shared that key.
Remote [Remote = bundled copy]: So it uses the copy in its own bundle. That file calls `createContext()` again and out comes object B.
useContext -> Provider (object B?) [useContext = undefined]: The component looks upwards for a provider of object B. There is one right above it, but it is for A. No error, just `undefined`.
Host -> Share scope (register) [Share scope = shared-ui + context; Remote =; useContext =]: The fix: both sides declare the subpath in `shared` too, and the host registers it.
Share scope -> Remote (host's copy) [Remote = object A]: The same import now gets the host's copy. `createContext()` has run only once.
useContext -> Provider (object A?) [useContext = the project]: Same component, same tree. What has changed is the identity of an object.
```

## The stopgap, and why it is not enough

The first thing we did was take the value out of context and put it in
`localStorage`, with an event to notify changes. It works, it unblocks, and it
has three problems worth saying out loud:

```ts
// The stopgap: global to the origin, text only, no owner.
localStorage.setItem("selectedProject", projectName);
window.dispatchEvent(new Event("selectedProject:changed"));
```

- **It is global to the origin.** Two tabs share the value, even when the user
  wants to be looking at two different projects.
- **It is text.** Everything passing through is serialised, and live objects —
  functions, instances — do not fit.
- **It has no owner.** Any module can write any key. A few months in, nobody
  knows who sets what.

It is an honest sticking plaster. The mistake would be calling it architecture.

## Where it goes

What actually resolves this is an explicit store for crossing boundaries: a
small object, created once by the host, hung somewhere every module can reach
without going through the module system. With a deliberately poor API — read,
write, subscribe — and a closed set of keys that are documented.

```ts
// A sketch of the shape, not a library.
type SharedKeys = {
  selectedProject: string | undefined;
  namespace: string;
};

interface BoundaryStore {
  get<K extends keyof SharedKeys>(key: K): SharedKeys[K];
  set<K extends keyof SharedKeys>(key: K, value: SharedKeys[K]): void;
  subscribe<K extends keyof SharedKeys>(key: K, fn: () => void): () => void;
}

// Created once by the host, reached without going through the module system.
window.__boundaryStore ??= createBoundaryStore();
```

| | Context | `localStorage` + event | Explicit store |
| --- | --- | --- | --- |
| **Survives two copies of the library** | No | Yes | Yes |
| **Scope** | One React tree | Whole origin, every tab | One page |
| **Live objects** | Yes | No, text only | Yes |
| **Who may write** | The provider | Anyone, any key | Anyone, documented keys |

> [!IMPORTANT]
> The important part is not technical. It is that **what crosses the boundary has
> to be a short, written-down list**. The moment any module can share anything,
> you have rebuilt the global state micro-frontends set out to avoid, only now
> distributed and untyped.

## What I take from it

That a module boundary is not only a deployment boundary. It is an identity
boundary: two copies of the same code are two different things to JavaScript,
even when they are byte-identical.

And that failures returning a default instead of throwing cost the most time. A
loud error takes you to the place; a silent `undefined` takes you to search in
the wrong place for two days.

```quiz
In a remote, `useContext` returns `undefined` although the `Provider` is clearly above. What do you look at first?
- Whether the API returned the project
+ Whether two copies of the library are loaded
- Whether the component renders too early
> The default value means that no provider was found for that exact object. Time and data come later.

Host and remote share `@scope/shared-ui` as a singleton. The remote imports `@scope/shared-ui/context`. What happens?
+ It may bundle its own copy
- It is shared, because it is the same package
- The build fails
> Federation compares the import with the keys in `shared`, and a subpath is another key. It has to be declared separately.

The chosen project is in `localStorage` and the user has two tabs with two projects. What happens?
- Each tab keeps its own
- The browser blocks the second write
+ The last one to write wins in both
> `localStorage` belongs to the whole origin. A store that hangs from the page lives and dies with its tab.
```
