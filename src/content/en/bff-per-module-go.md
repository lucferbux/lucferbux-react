---
slug: "/bff-per-module-go"
date: "2026-10-12"
title: "One BFF per module, written in Go"
kicker: "Architecture"
excerpt: "If every module in a console talks to Kubernetes from the browser, you end up handing out permissions you should not. A backend per module changes that conversation."
tags: [go, bff, kubernetes, architecture, security]
featuredImage: "/images/banners/bff-per-module-go.svg"
---

This describes the pattern we used through 2025, documented in the open in
[`mod-arch-library`](https://github.com/opendatahub-io/mod-arch-library).

## Why a backend when you already have an API

The temptation, building a console on top of Kubernetes, is to talk to the
cluster API directly from the browser. It exists, it is REST, it has
authentication. Why put a service in between?

Three reasons, and they all arrive together:

**Permissions.** For the browser to list some resources, the user's token has to
be able to list them. That means granting permissions over cluster objects to
anyone who opens the console, and those permissions cannot be narrowed to "only
for drawing this table".

**The shape of the data.** A screen almost never corresponds to one resource. A
model view needs the object, its deployment, its status and two or three other
things. Making five calls from the browser and stitching them there is slow and
brittle.

**What leaks.** The API response carries fields the user does not need and
sometimes should not see. Filtering in the client is filtering after you already
sent it.

A BFF — backend for frontend — is a small service whose only client is one
specific interface. It is not a general-purpose API: it is that screen's
backend.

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

## The central piece: a client per user

This is the decision that most defines the design, and the one most often got
wrong.

The BFF does **not** hold a broadly-privileged service account it serves
everybody with. Every request arrives with the user's token, and the BFF builds
an ephemeral Kubernetes client from that token, for that request:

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

The consequence is the one that matters: **the BFF cannot do anything the user
could not do themselves.** If they lack permission to read a resource, the
request fails at the API server, not at a check of ours. We are not implementing
authorisation; we are letting the component that already has it do its job.

```play title="Same code, two users, two answers"
nodes: User A | User B
nodes: Module BFF | API server
User A -> Module BFF (GET + token A) [User A = waiting]: User A, who may list models, opens the screen. The browser makes one call, `GET /api/v1/models`, with their token.
Module BFF [Module BFF = client for A]: `secure` builds a Kubernetes client from that token. It did not exist before this request.
Module BFF -> API server (list as A) [API server = RBAC says yes]: As far as the API server can tell, it is user A who is asking. The BFF does not check anything.
Module BFF -> User A (data) [User A = sees the table; Module BFF = no client]: The BFF keeps only the fields the screen needs and answers. The client is thrown away with the request.
User B -> Module BFF (GET + token B) [User B = waiting; API server =]: User B opens the same screen without that permission. Same route, same handler.
Module BFF -> API server (list as B) [Module BFF = client for B; API server = RBAC says no]: A new client, from a different token. The API server answers `403 Forbidden`.
Module BFF -> User B (error) [User B = sees an error; Module BFF = no client]: The BFF puts the error in the envelope. Nobody wrote an `if` to decide this: it came out of the cluster's own rules.
```

> [!WARNING]
> That highlighted `BearerTokenFile = ""` is a detail that costs an
> afternoon to find: if the pod has its service account token mounted and you do
> not explicitly clear it from the copied config, the client uses the file and you
> find yourself serving requests with the pod's permissions. Which is exactly what
> you set out to avoid, working apparently fine.

## `App` as the dependency container

Go ships no dependency injection and does not need any. A struct holding what
the service needs, built at startup, is enough:

```go
type App struct {
    config     Config
    logger     *slog.Logger
    baseConfig *rest.Config
    repos      Repositories   // interfaces, not implementations
}
```

`repos` being interfaces is what allows the service to run in mock mode, with no
cluster and fake data. That is not a luxury for tests: it is what lets someone
on the UI team work from a laptop without provisioning anything.

```go {2-4}
func NewRepositories(cfg Config) Repositories {
    if cfg.MockK8sClient {
        return mocks.NewRepositories() // fake data, no cluster
    }
    return k8s.NewRepositories()
}
```

## Tiered middleware

Different routes need different guarantees, and it helps if that reads in the
routing rather than inside each handler:

```go
router.GET("/healthcheck",            app.public(app.HealthHandler))
router.GET("/api/v1/models",          app.secure(app.ListModelsHandler))
router.POST("/api/v1/settings",       app.admin(app.UpdateSettingsHandler))
```

`public` asks for no identity. `secure` requires a valid token and builds the
user's client. `admin` additionally checks admin group membership. They are
three short wrappers, and their value is not technical: reading the routes file
tells you the access level of every endpoint without opening anything else.

| Wrapper | Identity | Builds the user's client | Extra check |
| --- | --- | --- | --- |
| **`public`** | None | No | — |
| **`secure`** | Valid token | Yes | — |
| **`admin`** | Valid token | Yes | Admin group membership |

## An envelope for responses

Every response is wrapped:

```go
type Envelope[T any] struct {
    Data  T      `json:"data"`
    Error *Error `json:"error,omitempty"`
}
```

It looks like ceremony and it saves arguments. The client has one way to tell
success from failure, and adding metadata later — pagination, warnings — breaks
nobody.

```json
{ "data": [{ "name": "fraud-detector", "status": "Ready" }] }
{ "data": null, "error": { "code": "403", "message": "cannot list models in project-a" } }
```

## What it cost

**One BFF per module is a lot of BFFs.** Ten modules are ten services, ten
deployments, ten images to patch when a Go CVE lands. The shared library exists
for that reason: without it every team reinvents the middleware and half of them
get it wrong.

**Mock mode rots if it is not used.** If the fake-data path is not in CI, it
stops working within a month and nobody notices until a new colleague tries to
start the project.

If I had to keep one idea:

> The BFF is not there to add logic. It is there so the browser does not need
> permissions.

```quiz
A user with no permission to list models opens the models screen. What do they get?
- The table, because the BFF reads it with its own account
- An empty table, because the BFF filters the rows
+ An error that comes from the API server
> The client carries the user's token, so it is the API server that says no. The BFF neither adds permissions nor checks them.

You delete the `BearerTokenFile` line and try the service with your admin account. What do you notice?
+ Nothing, everything seems to work
- Every request fails with a 401
- The API server complains about two tokens
> The pod's identity is now doing the reading, but an admin can see it all anyway. The test that catches this is a user who should be refused.

Two fields of a resource should not reach the user. Where do you remove them?
- In the component that draws the table
+ In the BFF, before it answers
- In the browser, when the response is parsed
> Once the response leaves the server, anyone can read it in the network tab. Hiding it on screen changes nothing.
```
