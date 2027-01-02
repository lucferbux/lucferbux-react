---
slug: "/go-for-typescript-developers"
date: "2026-06-09"
title: "Go para desarrolladores de TypeScript"
kicker: "Go"
excerpt: "Las cuatro ideas de Go que chocan con lo que ya sabes, y por qué acaban resultando cómodas."
tags: [go, typescript, backend]
featuredImage: "/images/banners/go-for-typescript-developers.svg"
---

Si vienes de TypeScript, Go te va a parecer al principio un lenguaje incompleto. No hay excepciones, no hay clases, no hay `null` seguro, y el gestor de paquetes no se parece a npm. Casi todas esas ausencias son decisiones, y entenderlas es lo que hace que el lenguaje encaje.

| En TypeScript | En Go | Sección |
| --- | --- | --- |
| **`throw` / `try…catch`** | Un `error` devuelto y `if err != nil` | 1 |
| **`class Foo implements Bar`** | Nada: basta con tener los métodos | 2 |
| **`Promise.all`** | Goroutines más `errgroup` | 3 |
| **`AbortController`** | `context.Context`, primer parámetro por convención | 3 |
| **`undefined` frente a `0`** | El valor cero, o un puntero cuando importa «no informado» | 4 |
| **`finally`** | `defer`, junto a la adquisición del recurso | — |

## 1 · Los errores son valores

Lo primero que choca. En Go no se lanza: se devuelve.

```go {3-5,8-10}
func readConfig(path string) (Config, error) {
    data, err := os.ReadFile(path)
    if err != nil {
        return Config{}, fmt.Errorf("reading %s: %w", path, err)
    }

    var cfg Config
    if err := json.Unmarshal(data, &cfg); err != nil {
        return Config{}, fmt.Errorf("parsing %s: %w", path, err)
    }

    return cfg, nil
}
```

Sí, hay mucho `if err != nil`. A cambio, **cada punto de fallo es visible en el sitio donde ocurre**. En TypeScript, una función que puede lanzar tiene exactamente la misma firma que una que no; sólo lo descubres leyendo la implementación o en producción.

El `%w` de `fmt.Errorf` envuelve el error original, y `errors.Is` y `errors.As` permiten recorrerlo después:

```go
if errors.Is(err, os.ErrNotExist) {
    // fallback path
}
```

```mermaid title="What errors.Is walks"
flowchart LR
  W["fmt.Errorf %w<br/>reading config.json: …"] -- "Unwrap()" --> P["*fs.PathError<br/>open config.json"]
  P -- "Unwrap()" --> E["syscall.ENOENT<br/>Is(os.ErrNotExist) = true"]
  I(["errors.Is(err, os.ErrNotExist)"]) -. "checks each link" .-> W
```

Es el equivalente a comprobar el tipo de una excepción, sin el salto de control.

## 2 · Las interfaces se satisfacen solas

En TypeScript declaras `class Foo implements Bar`. En Go no existe esa declaración: si un tipo tiene los métodos, cumple la interfaz.

```go
type Store interface {
    Get(ctx context.Context, id string) (Item, error)
}

// No "implements". Having the method is enough.
type PostgresStore struct{ db *sql.DB }

func (s *PostgresStore) Get(ctx context.Context, id string) (Item, error) {
    // ...
}
```

La consecuencia cultural: **las interfaces se definen donde se consumen, no donde se implementan**. El paquete que necesita leer declara la interfaz pequeña que necesita, y cualquier implementación encaja sin saberlo. Es lo contrario a la costumbre de Java de exportar la interfaz junto al servicio.

```mermaid title="The consumer owns the interface"
classDiagram
  class Store {
    <<interface>>
    Get(ctx, id) (Item, error)
  }
  class PostgresStore {
    db *sql.DB
    Get(ctx, id) (Item, error)
  }
  class fakeStore {
    items map[string]Item
    Get(ctx, id) (Item, error)
  }
  Store <|.. PostgresStore : satisfies, never says so
  Store <|.. fakeStore : satisfies, in the test file
```

En la práctica esto hace los tests triviales: un struct de cinco líneas en el propio fichero de test ya es un doble válido.

> [!TIP]
> Mantén las interfaces del consumidor en el método o dos que de verdad llama. Cuanto más pequeña es la interfaz, más tipos la satisfacen sin proponérselo, y de eso se trata.

## 3 · Concurrencia con goroutines

Una goroutine no es un hilo del sistema: es una corrutina que el runtime multiplexa sobre unos pocos hilos reales. Arrancar diez mil es normal.

```go {2,6,16}
func fetchAll(ctx context.Context, urls []string) ([]Result, error) {
    g, ctx := errgroup.WithContext(ctx)
    results := make([]Result, len(urls))

    for i, url := range urls {
        g.Go(func() error {
            r, err := fetch(ctx, url)
            if err != nil {
                return err
            }
            results[i] = r
            return nil
        })
    }

    if err := g.Wait(); err != nil {
        return nil, err
    }
    return results, nil
}
```

> [!NOTE]
> En código más antiguo verás una línea `i, url := i, url` dentro del bucle para que cada goroutine tenga su propia copia. Desde Go 1.22 cada iteración tiene sus propias variables de bucle, así que ya no hace falta.

Eso es `Promise.all` con cancelación: si una goroutine devuelve error, `errgroup` cancela el contexto y el resto abandonan.

```play title="errgroup: el primer error cancela al resto"
nodes: fetchAll | errgroup
nodes: goroutine 1 | goroutine 2 | goroutine 3
fetchAll -> goroutine 1, goroutine 2, goroutine 3 (g.Go) [goroutine 1 = fetching; goroutine 2 = fetching; goroutine 3 = fetching]: Un `g.Go` por URL. El bucle no espera: las tres peticiones salen a la vez.
fetchAll -> errgroup (g.Wait) [fetchAll = blocked]: `g.Wait()` bloquea esta goroutine, no el hilo. No hay `await` ni funciones de dos colores.
goroutine 1 -> errgroup (nil) [goroutine 1 = done]: La primera termina y escribe `results[0]`. Cada goroutine tiene su propio índice, así que no hace falta ningún bloqueo.
goroutine 2 -> errgroup (error) [goroutine 2 = failed; errgroup = keeps first error]: La segunda falla. `errgroup` se queda con este error; los siguientes se ignoran.
errgroup -> goroutine 3 (ctx cancelled) [errgroup = ctx cancelled]: Además cancela el contexto. Con `Promise.all`, la tercera petición seguiría en marcha para nada.
goroutine 3 -> errgroup (ctx.Err) [goroutine 3 = gave up]: La tercera se para porque `fetch` recibió ese `ctx` y le hace caso. Si lo ignorase, `Wait` tendría que esperar a que terminara.
errgroup -> fetchAll (first error) [fetchAll = returns the error]: Solo cuando han vuelto las tres termina `Wait`, con el primer error. No queda ninguna goroutine suelta.
```

Y esa es la pieza que a un desarrollador de JavaScript le falta sin saberlo: **`context.Context` es un mecanismo de cancelación que atraviesa toda la pila**. En JavaScript existe `AbortController`, pero casi nadie lo propaga. En Go, `ctx` es el primer parámetro por convención precisamente para que se propague siempre.

## 4 · El valor cero es útil

Go no tiene constructores. Cada tipo tiene un valor cero válido, y las librerías bien diseñadas hacen que ese valor cero funcione:

```go
var buf bytes.Buffer     // ready to use
buf.WriteString("hello")

var mu sync.Mutex        // ready to use
mu.Lock()
```

La excepción que pilla a todo el mundo es el mapa: de uno a `nil` puedes leer, pero escribir en él provoca un *panic*. Créalo con `make` o con un literal.

El corolario incómodo: no hay distinción entre «cero» y «no informado». Un `int` a 0 puede ser un valor legítimo o un campo que nadie rellenó. Cuando esa diferencia importa —típicamente al deserializar JSON— se usa un puntero:

```go
type Settings struct {
    Retries *int `json:"retries"` // nil means "not provided"
}
```

Es el mismo problema que `undefined` frente a `0` en TypeScript, resuelto de forma más explícita y más ruidosa.

## Lo que se traduce directo

No todo es diferente. `slices` y `maps` se comportan como arrays y objetos; `defer` es un `finally` que se lee mejor porque está junto a la adquisición del recurso; los genéricos, desde Go 1.18, funcionan como esperas:

```go
func Map[T, U any](items []T, fn func(T) U) []U {
    out := make([]U, len(items))
    for i, item := range items {
        out[i] = fn(item)
    }
    return out
}
```

## Por dónde empezar

Un servicio HTTP pequeño. La librería estándar es suficiente —`net/http` con el enrutado de Go 1.22 cubre casi todo— y en un backend-for-frontend vas a tocar exactamente las cuatro ideas de arriba: errores como valores en cada llamada, interfaces para los clientes que necesitas simular, goroutines para paralelizar peticiones, y `context` para propagar la cancelación cuando el usuario cierra la pestaña.

Después de un par de semanas, el `if err != nil` deja de parecer ruido y empieza a parecer información.

```quiz
En un `errgroup`, una goroutine falla y otra no hace caso a su `ctx`. ¿Cuándo termina `Wait`?
- En cuanto falla la primera
+ Cuando han terminado todas
- Cuando se cancela el contexto
> Cancelar es avisar, no matar. `Wait` espera siempre a todas, así que una goroutine que no escucha hace que el error llegue tarde.

El campo es `Retries int` y el JSON no lo trae. ¿Qué ves después de `Unmarshal`?
+ Un 0, igual que si hubieran mandado un 0
- Un `nil`
- Un error por el campo que falta
> El campo se queda en su valor cero y no hay rastro de la ausencia. Si necesitas distinguirlos, usa `*int`.

Declaras `var m map[string]int` y ejecutas `m["a"] = 1`. ¿Qué pasa?
- Funciona, como `bytes.Buffer`
- No compila
+ Provoca un panic al ejecutarse
> El valor cero de un mapa es `nil`: se puede leer, pero no hay dónde escribir. Hace falta `make`.
```
