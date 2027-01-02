---
slug: "/typescript-generics-utility-types"
date: "2026-03-10"
title: "Generics and utility types in TypeScript"
kicker: "TypeScript"
excerpt: "How to stop writing `any` and start describing relationships between types rather than isolated types."
tags: [typescript, generics, types]
featuredImage: "/images/banners/typescript-generics-utility-types.svg"
---

A generic isn't "a type I don't know yet". It's a **relationship** between types. That distinction separates code that uses TypeScript from code that merely endures it.

## The problem they solve

This function is correct and, type-wise, completely useless:

```ts
function first(items: any[]): any {
  return items[0];
}

const n = first([1, 2, 3]); // any
n.toUpperCase();            // compiles, explodes at runtime
```

`any` switches the compiler off. `unknown` is more honest but forces a check at every use. What we actually want to say is something else: *the type I return is the same one the array you gave me holds*.

```ts
function first<T>(items: T[]): T | undefined {
  return items[0];
}

const n = first([1, 2, 3]);       // number | undefined
const s = first(["a", "b"]);      // string | undefined
```

Nothing was annotated at the call sites. TypeScript **infers** `T` from the argument. That's the goal: write the relationship once and let the compiler propagate it.

## Constraining with `extends`

An unconstrained generic lets you do nothing with the value, because it could be anything. `extends` narrows the set.

```ts {1,7}
function longest<T extends { length: number }>(a: T, b: T): T {
  return a.length >= b.length ? a : b;
}

longest("hello", "goodbye");  // string
longest([1, 2], [1, 2, 3]);   // number[]
longest(1, 2);                // Error: number has no length
```

```mermaid title="extends narrows the set of types T can be"
flowchart TB
  subgraph all["Any type"]
    N["number"]
    B["boolean"]
    subgraph ok["T extends { length: number }"]
      S["string"]
      A["number[]"]
      F["(a, b) => void"]
    end
  end
  C["longest(a, b)"] -- "accepts" --> ok
  C -. "rejects" .-> N
```

The variant that pays off most day to day is constraining to an object's keys:

```ts {1}
function get<T, K extends keyof T>(obj: T, key: K): T[K] {
  return obj[key];
}

const user = { name: "Lucas", age: 34 };
get(user, "name");  // string
get(user, "age");   // number
get(user, "email"); // Error: "email" is not on the object
```

`T[K]` is an *indexed access type*: the type of property `K` within `T`. The function doesn't return "something from the object", it returns exactly that key's type.

```play title="How the compiler reads two calls to get"
nodes: Call | Compiler
nodes: T | K | Return type
Call -> Compiler (get) [Call = user, "name"]: You write `get(user, "name")`. There is no type annotation in the call.
Compiler -> T (from user) [T = { name, age }]: The first argument fixes `T`: an object with a `name` string and an `age` number.
T -> K (keyof T) [K = "name" or "age"]: `K extends keyof T` leaves only two possible values for `K`. Autocomplete uses this list.
Call -> K ("name") [K = "name"]: The second argument picks one. `K` is now that exact key, not any string.
K -> Return type (lookup) [Return type = string]: `T[K]` looks up that key in `T`. The call returns a `string`, and nobody wrote it.
Call -> Compiler (get) [Call = user, "email"; K =; Return type =]: Second call, same object, another key: `get(user, "email")`.
Compiler -> Call (error) [K = not in keyof T; Call = does not compile]: `"email"` is not in the list from step 3, so the error is in the call, before anything runs.
```

## Utility types are generics someone else wrote

`Partial`, `Pick`, `Omit`, `Record` and friends aren't special syntax. They're ordinary generics defined in the standard library, and you can read them.

```ts
type Partial<T> = { [K in keyof T]?: T[K] };
```

That's the whole thing: walk `T`'s keys and add `?`. The ones that earn their keep:

```ts
interface User {
  id: string;
  name: string;
  email: string;
  createdAt: Date;
}

// Everything optional — the classic for an edit form
type UserPatch = Partial<User>;

// Only some keys
type UserPreview = Pick<User, "id" | "name">;

// Everything but some — better for fields the client doesn't send
type NewUser = Omit<User, "id" | "createdAt">;

// A dictionary: any string key, always a User
type UsersById = Record<string, User>;

// Strip null and undefined
type Defined = NonNullable<string | null>; // string
```

```mermaid title="Four types derived from one interface"
classDiagram
  class User {
    id: string
    name: string
    email: string
    createdAt: Date
  }
  class UserPatch {
    id?: string
    name?: string
    email?: string
    createdAt?: Date
  }
  class UserPreview {
    id: string
    name: string
  }
  class NewUser {
    name: string
    email: string
  }
  User --> UserPatch : Partial
  User --> UserPreview : Pick id, name
  User --> NewUser : Omit id, createdAt
```

Choosing between `Pick` and `Omit` isn't a style question. `Pick` is an allowlist: add a field to `User` tomorrow and `UserPreview` is unchanged. `Omit` is a denylist: the new field appears automatically. For a DTO going over the wire you usually want an allowlist; for "the model minus what the server generates", a denylist.

| | Pick | Omit |
| --- | --- | --- |
| **Kind of list** | Allowlist | Denylist |
| **A field is added to `User`** | Not included | Included automatically |
| **Typical use** | DTOs that go over the wire | "The model minus what the server generates" |

## Conditional types

A conditional type picks based on another type. The syntax mirrors the ternary operator:

```ts
type IsArray<T> = T extends unknown[] ? true : false;

type A = IsArray<string[]>; // true
type B = IsArray<string>;   // false
```

With `infer` you can also *extract* a type from inside another:

```ts
type ElementOf<T> = T extends (infer U)[] ? U : never;

type C = ElementOf<string[]>; // string
```

```mermaid title="How the compiler evaluates ElementOf<T>"
flowchart LR
  I["ElementOf&lt;string[]&gt;"] --> Q{"Does T match<br/>(infer U)[] ?"}
  Q -- "yes, U = string" --> U["string"]
  Q -- "no" --> N["never"]
```

That's how `ReturnType` works, probably the most practical utility type there is (the standard library writes it with `any`, but the idea is this):

```ts
type ReturnType<T extends (...args: never[]) => unknown> =
  T extends (...args: never[]) => infer R ? R : never;

function buildConfig() {
  return { retries: 3, timeout: 5_000 };
}

type Config = ReturnType<typeof buildConfig>;
// { retries: number; timeout: number }
```

> [!TIP]
> That pattern — deriving the type from the implementation rather than declaring it separately — is what stops types and code drifting apart.

## Practical rules

Three things I look for in review:

**If a generic appears only once in the signature, it probably shouldn't be generic.** `function log<T>(value: T): void` is exactly `function log(value: unknown): void`, just harder to read. A generic earns its place when it *relates* two positions: a parameter to the return type, or two parameters to each other.

**Prefer inferring to declaring.** `typeof`, `ReturnType` and `keyof` derive types from real code. A type hand-written next to its implementation is a type that will eventually lie.

**`as` is not a conversion, it's a promise.** `value as User` tells the compiler to trust you and check nothing. When the data comes from outside — an API, `localStorage`, a form — what you need isn't an assertion but a runtime validation; that's where a type guard or a schema library like Zod does the real work.

```ts {1,3}
const user = JSON.parse(raw) as UserPreview; // checks nothing at runtime

function isUserPreview(value: unknown): value is UserPreview {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Record<string, unknown>).id === "string" &&
    typeof (value as Record<string, unknown>).name === "string"
  );
}
```

```quiz
Tomorrow someone adds `passwordHash` to `User`. Which type starts to expose it without anyone touching it?
- `Pick<User, "id" | "name">`
+ `Omit<User, "id" | "createdAt">`
- Neither: both are fixed when they are written
> `Omit` takes everything except what you name, so new fields come in on their own. `Pick` only takes what you name.

`function parse<T>(raw: string): T { return JSON.parse(raw); }` What does `T` give you here?
+ The same as an `as`, but hidden
- A check that the JSON has that shape
- A type inferred from the string
> `T` appears only in the return, so nothing relates it to the argument. The caller picks a type and the compiler believes it.

`K extends string` instead of `K extends keyof T` in `get`. What do you lose?
- Nothing, object keys are strings
- Only the autocomplete
+ The link between the key and the object
> With any string allowed, the compiler cannot know that the key exists, and `T[K]` no longer compiles.
```
