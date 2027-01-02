---
slug: "/typescript-generics-utility-types"
date: "2026-03-10"
title: "Genéricos y utility types en TypeScript"
kicker: "TypeScript"
excerpt: "Cómo dejar de escribir `any` y empezar a describir relaciones entre tipos en lugar de tipos sueltos."
tags: [typescript, genericos, tipos]
featuredImage: "/images/banners/typescript-generics-utility-types.svg"
---

Un genérico no es «un tipo que no sé todavía». Es una **relación** entre tipos. Esa diferencia es la que separa el código que usa TypeScript del que lo sufre.

## El problema que resuelven

Esta función es correcta y completamente inútil desde el punto de vista de los tipos:

```ts
function first(items: any[]): any {
  return items[0];
}

const n = first([1, 2, 3]); // any
n.toUpperCase();            // compiles, explodes at runtime
```

`any` apaga el compilador. `unknown` es más honesto pero obliga a comprobar en cada uso. Lo que queremos decir es otra cosa: *el tipo que devuelvo es el mismo que contiene el array que me das*.

```ts
function first<T>(items: T[]): T | undefined {
  return items[0];
}

const n = first([1, 2, 3]);       // number | undefined
const s = first(["a", "b"]);      // string | undefined
```

No hemos anotado nada en las llamadas. TypeScript **infiere** `T` a partir del argumento. Ese es el objetivo: escribir la relación una vez y que el compilador la propague.

## Restringir con `extends`

Un genérico sin restricciones no te deja hacer nada con el valor, porque podría ser cualquier cosa. `extends` acota el conjunto.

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

El caso que más rendimiento da en el día a día es restringir a las claves de un objeto:

```ts {1}
function get<T, K extends keyof T>(obj: T, key: K): T[K] {
  return obj[key];
}

const user = { name: "Lucas", age: 34 };
get(user, "name");  // string
get(user, "age");   // number
get(user, "email"); // Error: "email" is not on the object
```

`T[K]` es un *indexed access type*: el tipo de la propiedad `K` dentro de `T`. La función no devuelve «algo del objeto», devuelve exactamente el tipo de esa clave.

```play title="Cómo lee el compilador dos llamadas a get"
nodes: Call | Compiler
nodes: T | K | Return type
Call -> Compiler (get) [Call = user, "name"]: Escribes `get(user, "name")`. En la llamada no hay ninguna anotación de tipos.
Compiler -> T (from user) [T = { name, age }]: El primer argumento fija `T`: un objeto con `name`, un string, y `age`, un número.
T -> K (keyof T) [K = "name" or "age"]: `K extends keyof T` deja sólo dos valores posibles para `K`. El autocompletado sale de esta lista.
Call -> K ("name") [K = "name"]: El segundo argumento elige uno. `K` es ahora esa clave exacta, no un string cualquiera.
K -> Return type (lookup) [Return type = string]: `T[K]` busca esa clave en `T`. La llamada devuelve un `string`, y nadie lo ha escrito.
Call -> Compiler (get) [Call = user, "email"; K =; Return type =]: Segunda llamada, mismo objeto, otra clave: `get(user, "email")`.
Compiler -> Call (error) [K = not in keyof T; Call = does not compile]: `"email"` no está en la lista del paso 3, así que el error sale en la llamada, antes de ejecutar nada.
```

## Los utility types son genéricos escritos por otros

`Partial`, `Pick`, `Omit`, `Record` y compañía no son sintaxis especial. Son genéricos normales definidos en la librería estándar, y se pueden leer.

```ts
type Partial<T> = { [K in keyof T]?: T[K] };
```

Eso es todo: recorre las claves de `T` y añade `?`. Los más útiles en la práctica:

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

La elección entre `Pick` y `Omit` no es de estilo. `Pick` es una lista blanca: si mañana añades un campo a `User`, `UserPreview` no cambia. `Omit` es una lista negra: el campo nuevo aparece automáticamente. Para un DTO que va a la red sueles querer una lista blanca; para «el modelo menos lo que genera el servidor», una lista negra.

| | Pick | Omit |
| --- | --- | --- |
| **Tipo de lista** | Lista blanca | Lista negra |
| **Se añade un campo a `User`** | No aparece | Aparece automáticamente |
| **Uso típico** | DTOs que viajan por la red | «El modelo menos lo que genera el servidor» |

## Tipos condicionales

Un tipo condicional elige en función de otro tipo. La sintaxis imita al operador ternario:

```ts
type IsArray<T> = T extends unknown[] ? true : false;

type A = IsArray<string[]>; // true
type B = IsArray<string>;   // false
```

Con `infer` puedes además *extraer* un tipo de dentro de otro:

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

Así funciona `ReturnType`, que es probablemente el utility type más práctico que existe (la librería estándar lo escribe con `any`, pero la idea es esta):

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
> Ese patrón —derivar el tipo de la implementación en lugar de declararlo aparte— es el que evita que tipos y código se desincronicen.

## Reglas prácticas

Tres criterios que uso al revisar código:

**Si un genérico aparece una sola vez en la firma, probablemente no debería ser genérico.** `function log<T>(value: T): void` es exactamente `function log(value: unknown): void`, pero más difícil de leer. Un genérico gana cuando *relaciona* dos posiciones: un parámetro con el retorno, o dos parámetros entre sí.

**Prefiere inferir a declarar.** `typeof`, `ReturnType` y `keyof` derivan tipos del código real. Un tipo escrito a mano junto a su implementación es un tipo que acabará mintiendo.

**`as` no es una conversión, es una promesa.** `value as User` le dice al compilador que confíe en ti sin comprobar nada. Cuando el dato viene de fuera —de una API, de `localStorage`, de un formulario— lo que hace falta no es una aserción sino una validación en runtime; ahí es donde un `type guard` o un esquema tipo Zod hacen el trabajo de verdad.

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
Mañana alguien añade `passwordHash` a `User`. ¿Qué tipo empieza a exponerlo sin que nadie lo toque?
- `Pick<User, "id" | "name">`
+ `Omit<User, "id" | "createdAt">`
- Ninguno: los dos quedan fijados al escribirlos
> `Omit` coge todo menos lo que nombras, así que los campos nuevos entran solos. `Pick` sólo coge lo que nombras.

`function parse<T>(raw: string): T { return JSON.parse(raw); }` ¿Qué te aporta aquí `T`?
+ Lo mismo que un `as`, pero escondido
- Una comprobación de que el JSON tiene esa forma
- Un tipo inferido a partir del string
> `T` sólo aparece en el retorno, así que nada lo relaciona con el argumento. Quien llama elige un tipo y el compilador se lo cree.

`K extends string` en lugar de `K extends keyof T` en `get`. ¿Qué pierdes?
- Nada, las claves de un objeto son strings
- Sólo el autocompletado
+ La relación entre la clave y el objeto
> Si vale cualquier string, el compilador no puede saber que la clave existe, y `T[K]` deja de compilar.
```
