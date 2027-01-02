---
slug: "/bff-per-module-go"
date: "2026-10-12"
title: "Un BFF por módulo, escrito en Go"
kicker: "Arquitectura"
excerpt: "Si cada módulo de una consola habla con Kubernetes desde el navegador, acabas repartiendo permisos que no deberías. Un backend por módulo cambia esa conversación."
tags: [go, bff, kubernetes, arquitectura, seguridad]
featuredImage: "/images/banners/bff-per-module-go.svg"
---

Esto describe el patrón que usamos durante 2025 y que está documentado en
abierto en [`mod-arch-library`](https://github.com/opendatahub-io/mod-arch-library).

## Por qué un backend si ya tienes una API

La tentación, cuando construyes una consola sobre Kubernetes, es hablar con la
API del clúster directamente desde el navegador. Existe, es REST, tiene
autenticación. ¿Para qué meter un servicio en medio?

Por tres razones que aparecen todas a la vez:

**Los permisos.** Para que el navegador liste unos recursos, el token del
usuario tiene que poder listarlos. Eso significa dar permisos sobre objetos del
clúster a cualquiera que abra la consola, y esos permisos no se pueden acotar a
«solo para pintar esta tabla».

**La forma de los datos.** Una pantalla casi nunca se corresponde con un
recurso. Una vista de un modelo necesita el objeto, su despliegue, su estado y
dos o tres cosas más. Hacer cinco peticiones desde el navegador y juntarlas allí
es lento y frágil.

**Lo que se filtra.** La respuesta de la API lleva campos que el usuario no
necesita y a veces no debería ver. Filtrar en el cliente es filtrar después de
haberlo enviado.

Un BFF —*backend for frontend*— es un servicio pequeño cuyo único cliente es una
interfaz concreta. No es una API de propósito general: es el backend de esa
pantalla.

```mermaid title="Where the stitching happens"
flowchart TB
  subgraph withbff["With a BFF per module"]
    B2["Browser"] -- "one call" --> F["Module BFF"]
    F -- "five calls" --> K2["Kubernetes API"]
    F -- "only the fields<br/>the screen needs" --> B2
  end
  subgraph direct["Without a BFF"]
    B1["Browser"] -- "five calls,<br/>full objects" --> K1["Kubernetes API"]
  end
```

## La pieza central: un cliente por usuario

Esta es la decisión que más define el diseño, y la que más se hace mal.

El BFF **no** tiene una cuenta de servicio con permisos amplios con la que
atiende a todo el mundo. Cada petición llega con el token del usuario, y el BFF
construye con ese token un cliente de Kubernetes efímero para esa petición:

```go {8}
func (a *App) clientFor(r *http.Request) (client.Client, error) {
    token := bearerToken(r)
    if token == "" {
        return nil, errNoIdentity
    }
    cfg := rest.CopyConfig(a.baseConfig)
    cfg.BearerToken = token
    cfg.BearerTokenFile = ""   // otherwise the file wins over the token
    return client.New(cfg, client.Options{Scheme: a.scheme})
}
```

La consecuencia es la que importa: **el BFF no puede hacer nada que el usuario
no pudiera hacer por su cuenta.** Si no tiene permiso para leer un recurso, la
petición falla en el servidor de la API, no en una comprobación nuestra. No
estamos implementando autorización; estamos dejando que la implemente quien ya
la tiene.

```play title="El mismo código, dos usuarios, dos respuestas"
nodes: User A | User B
nodes: Module BFF | API server
User A -> Module BFF (GET + token A) [User A = waiting]: El usuario A, que puede listar modelos, abre la pantalla. El navegador hace una sola llamada, `GET /api/v1/models`, con su token.
Module BFF [Module BFF = client for A]: `secure` construye un cliente de Kubernetes con ese token. Antes de esta petición no existía.
Module BFF -> API server (list as A) [API server = RBAC says yes]: Para el servidor de la API, quien pregunta es el usuario A. El BFF no comprueba nada.
Module BFF -> User A (data) [User A = sees the table; Module BFF = no client]: El BFF se queda solo con los campos que necesita la pantalla y responde. El cliente se descarta con la petición.
User B -> Module BFF (GET + token B) [User B = waiting; API server =]: El usuario B abre la misma pantalla sin ese permiso. Misma ruta, mismo manejador.
Module BFF -> API server (list as B) [Module BFF = client for B; API server = RBAC says no]: Un cliente nuevo, con otro token. El servidor de la API responde `403 Forbidden`.
Module BFF -> User B (error) [User B = sees an error; Module BFF = no client]: El BFF mete el error en el sobre. Nadie escribió un `if` para decidirlo: sale de las reglas del propio clúster.
```

> [!WARNING]
> Ese `BearerTokenFile = ""` resaltado es un detalle que cuesta una tarde
> descubrir: si el pod tiene montado el token de su cuenta de servicio y no lo
> borras explícitamente de la copia de la configuración, el cliente usa el fichero
> y te encuentras atendiendo peticiones con los permisos del pod. Es decir,
> exactamente lo que querías evitar, y funcionando aparentemente bien.

## El `App` como contenedor de dependencias

Go no trae inyección de dependencias y tampoco hace falta. Una estructura con lo
que el servicio necesita, construida en el arranque, llega:

```go
type App struct {
    config     Config
    logger     *slog.Logger
    baseConfig *rest.Config
    repos      Repositories   // interfaces, not implementations
}
```

Que `repos` sean interfaces es lo que permite levantar el servicio en modo
simulado, sin clúster, con datos de mentira. Eso no es un lujo para los tests:
es lo que permite que alguien del equipo de interfaz trabaje en su portátil sin
tener que provisionar nada.

```go {2-4}
func NewRepositories(cfg Config) Repositories {
    if cfg.MockK8sClient {
        return mocks.NewRepositories() // fake data, no cluster
    }
    return k8s.NewRepositories()
}
```

## Middleware por niveles

Rutas distintas necesitan garantías distintas, y conviene que eso se lea en el
enrutado y no dentro de cada manejador:

```go
router.GET("/healthcheck",            app.public(app.HealthHandler))
router.GET("/api/v1/models",          app.secure(app.ListModelsHandler))
router.POST("/api/v1/settings",       app.admin(app.UpdateSettingsHandler))
```

`public` no pide identidad. `secure` exige un token válido y construye el
cliente del usuario. `admin` además comprueba pertenencia al grupo
administrador. Son tres envoltorios de pocas líneas, y su valor no es técnico:
es que al leer el fichero de rutas ves el nivel de acceso de cada endpoint sin
abrir nada más.

| Envoltorio | Identidad | Construye el cliente del usuario | Comprobación extra |
| --- | --- | --- | --- |
| **`public`** | Ninguna | No | — |
| **`secure`** | Token válido | Sí | — |
| **`admin`** | Token válido | Sí | Pertenencia al grupo administrador |

## Un sobre para las respuestas

Todas las respuestas van envueltas:

```go
type Envelope[T any] struct {
    Data  T      `json:"data"`
    Error *Error `json:"error,omitempty"`
}
```

Parece ceremonia y ahorra discusiones. El cliente tiene una única forma de
distinguir éxito de error, y añadir metadatos —paginación, avisos— más adelante
no rompe a nadie.

```json
{ "data": [{ "name": "fraud-detector", "status": "Ready" }] }
{ "data": null, "error": { "code": "403", "message": "cannot list models in project-a" } }
```

## Lo que costó

**Un BFF por módulo son muchos BFF.** Diez módulos son diez servicios, diez
despliegues, diez imágenes que parchear cuando sale un CVE de Go. La librería
compartida existe por eso: sin ella, cada equipo reinventa el middleware y la
mitad lo hace mal.

**El modo simulado se degrada si no se usa.** Si la ruta de datos falsos no está
en la integración continua, deja de funcionar en un mes y nadie se entera hasta
que un compañero nuevo intenta arrancar el proyecto.

Si tuviera que quedarme con una idea:

> El BFF no está ahí para añadir lógica. Está para que el navegador no tenga que
> tener permisos.

```quiz
Un usuario sin permiso para listar modelos abre la pantalla de modelos. ¿Qué recibe?
- La tabla, porque el BFF la lee con su propia cuenta
- Una tabla vacía, porque el BFF filtra las filas
+ Un error que viene del servidor de la API
> El cliente lleva el token del usuario, así que quien dice que no es el servidor de la API. El BFF ni añade permisos ni los comprueba.

Borras la línea de `BearerTokenFile` y pruebas el servicio con tu cuenta de administrador. ¿Qué notas?
+ Nada, todo parece funcionar
- Todas las peticiones fallan con un 401
- El servidor de la API se queja de que hay dos tokens
> Ahora quien lee es la identidad del pod, pero un administrador puede verlo todo igualmente. La prueba que lo caza es un usuario al que habría que decirle que no.

Hay dos campos de un recurso que no deberían llegar al usuario. ¿Dónde los quitas?
- En el componente que pinta la tabla
+ En el BFF, antes de responder
- En el navegador, al procesar la respuesta
> En cuanto la respuesta sale del servidor, cualquiera puede leerla en la pestaña de red. Ocultarla en pantalla no cambia nada.
```
