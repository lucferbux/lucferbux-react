---
slug: "/integration-testing-supertest-msw"
date: "2026-04-07"
title: "Integration testing: where the real value is"
kicker: "Testing"
excerpt: "Unit tests miss the most common failure: two correct pieces that don't fit together. That's what integration covers."
tags: [testing, supertest, msw, node]
featuredImage: "/images/banners/integration-testing-supertest-msw.svg"
---

The testing pyramid is usually drawn with a huge base of unit tests and a thin band of integration. In my experience that thin band is where most of the bugs that reach production actually live, because the typical failure isn't a wrong function: it's two correct functions holding different ideas about the contract between them.

```mermaid title="The layers, and what each one can see"
flowchart LR
  U["Unit<br/>one function<br/>ms per test"] -- "more layers<br/>at once" --> I["Integration<br/>route to database<br/>tens of ms"]
  I -- "leave the<br/>process" --> E["End-to-end<br/>browser to database<br/>seconds"]
```

## What an integration test is here

Not "a slow test". It's a test that exercises **more than one layer at once** without leaving the process: the HTTP route, validation, the controller and data access. What gets replaced is what lives outside the process — the external network, the clock, the filesystem.

```play title="Three Supertest requests through the real app"
nodes: Supertest | Router
nodes: Auth | Validation
nodes: Controller | MongoDB
Supertest -> Router (POST + token) [Supertest = waiting]: The test sends a real HTTP request. Everything below is your code, in the same process.
Router -> Auth (request) [Auth = token valid]: The auth middleware runs because `app.js` registers it. A unit test of the controller never comes through here.
Auth -> Validation (user) [Validation = has a title]: The body reaches the schema. It has a title, so it goes on.
Validation -> Controller (body) [Controller = creating]: Only now does the controller start, with a user and a body that it can trust.
Controller -> MongoDB (insert) [MongoDB = 1 project]: A real `mongod` stores it, with its real indexes.
Controller -> Supertest (201) [Supertest = 201 and an id; Controller =]: One assertion on the status has checked five pieces and how they fit together.
Supertest -> Router, Auth, Validation (no title) [Validation = rejects it; Supertest = 400]: Second test. The request stops at validation: the controller does not run and the database does not change.
Supertest -> Router, Auth (no token) [Auth = no token; Validation =; Supertest = 401]: Third. It stops one step earlier. If Auth were registered after the route, this would be a 201.
```

In an Express backend, that's Supertest.

```js title="tests/projects.test.js" {6-9}
import request from "supertest";
import { app } from "../src/app.js";

describe("POST /api/projects", () => {
  it("rejects a body with no title", async () => {
    const res = await request(app)
      .post("/api/projects")
      .set("Authorization", `Bearer ${token}`)
      .send({ description: "no title" });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/title/i);
  });

  it("creates the project and returns it with an id", async () => {
    const res = await request(app)
      .post("/api/projects")
      .set("Authorization", `Bearer ${token}`)
      .send({ title: "New", description: "..." });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ title: "New" });
    expect(res.body.id).toEqual(expect.any(String));
  });
});
```

Supertest starts the app on a temporary port, inside the test process, and makes a real request: through the real router, the real middleware and the real validation. No unit test of the controller would have caught that the auth middleware was registered *after* the route:

```diff title="src/app.js"
- app.use("/api/projects", projectsRouter);
- app.use(requireAuth); // too late: Express already answered
+ app.use(requireAuth);
+ app.use("/api/projects", projectsRouter);
```

The controller's unit tests pass either way. The Supertest request without a token gets a 201 instead of a 401, and that is the whole point.

## The database: neither mocked nor production

The most-argued point. Three options and their real consequences:

| Option | Speed | Catches a missing unique index? | Cost |
| --- | --- | --- | --- |
| **Mock the model** | Fastest | No | Blind to the errors that matter |
| **Real database in Docker** | Slow to start | Yes | A nuisance locally |
| **In-memory database** | Fast | Yes | One dev dependency |

**Mock the model.** Fast, and completely blind to the errors that matter: a missing unique index, a schema validation that never fires, a query that returns `null` in Mongo rather than throwing.

**A real database in Docker.** Faithful, but slow to start and a nuisance locally.

**An in-memory database.** For MongoDB, `mongodb-memory-server` starts a real `mongod` against a temporary directory. That's the balance I use:

```js title="tests/setup/db.js" {11-15}
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

let mongod;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});

afterEach(async () => {
  // Isolation between tests without restarting the server.
  const { collections } = mongoose.connection;
  await Promise.all(Object.values(collections).map((c) => c.deleteMany({})));
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
```

```steps
beforeAll: Start one mongod and connect. Paid once per file.
Test: Writes whatever it needs.
afterEach: Empty every collection. The next test starts clean.
afterAll: Disconnect and stop mongod.
```

> [!IMPORTANT]
> That `afterEach` is what prevents the most frustrating failure mode in an integration suite: tests that pass alone and fail together because they share state.

## On the front end: MSW

Client-side, the equivalent is intercepting the network rather than mocking the module that calls it. Mock Service Worker intercepts at the `fetch` level, so the component, the hook and the HTTP client all really run.

```mermaid title="Where each approach cuts the request"
flowchart TB
  C["ProjectList component"] --> H["useProjects hook"]
  H --> CL["HTTP client"]
  CL --> F["fetch"]
  F --> NET[("Real API")]
  VM["vi.mock('api/client')"] -. "replaces" .-> CL
  MSW["MSW handler"] -. "answers at" .-> F
```

With `vi.mock` the client never runs; with MSW everything above `fetch` is your real code.

```jsx title="tests/ProjectList.test.jsx" {10,15-17}
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";

const server = setupServer(
  http.get("/api/projects", () =>
    HttpResponse.json([{ id: "1", title: "One" }])
  )
);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

it("shows an error state when the API fails", async () => {
  server.use(
    http.get("/api/projects", () => new HttpResponse(null, { status: 500 }))
  );

  render(<ProjectList />);
  expect(await screen.findByRole("alert")).toBeInTheDocument();
});
```

Two details make the difference. `onUnhandledRequest: "error"` turns a request you didn't expect into a loud failure rather than a silent `undefined`. And `server.use` inside a test overrides a handler for that case only, which is how you exercise error paths without polluting the rest.

> [!WARNING]
> MSW helps when you can describe the request and its answer. The Firestore SDK, for instance, speaks WebChannel in the browser, its own streaming protocol over HTTP, and gRPC in Node: no handler you would want to write can answer that, and you have to mock the module instead. Worth checking before building a whole layer of handlers that are no use.

## What to test here, and what not to

Integration is expensive per test, so be selective. What pays off:

- **Contracts**: response shape, status codes, error shape.
- **Authorization**: that someone else's resource returns 404 rather than 200, with a real user through real middleware.
- **Error paths**: database down, invalid input, expired token. Nobody exercises these by hand.
- **Schema migrations**: that an old document still reads.

The authorization case is the one I'd write first, because it's the one a unit test can't express:

```js
it("returns 404 for another user's project", async () => {
  const theirs = await Project.create({ title: "Theirs", ownerId: "someone-else" });

  const res = await request(app)
    .get(`/api/projects/${theirs.id}`)
    .set("Authorization", `Bearer ${token}`);

  expect(res.status).toBe(404);
});
```

What doesn't: permutations of pure logic. That's a unit test, it costs milliseconds, and it tells you exactly what broke.

```quiz
Two users sign up with the same email at the same time and both get in. Which test could have caught it?
- One with the model mocked
+ One against a real `mongod`
- A unit test of the email validation
> What is missing is a unique index, and only a database can enforce one. The mock says yes to everything, and each email is valid on its own.

You rename a field in the client's JSON parsing, with a typo. The tests use `vi.mock("api/client")`. What happens?
- They fail in the component
- They fail with an unhandled request
+ They pass
> The mock replaces the client, so the broken line never runs. With MSW the client is real and the test fails.

Every test passes alone, and two fail when the whole file runs. Where do you look first?
+ In what one test leaves for the next
- In the timeouts
- In the order of the middleware
> Passing alone and failing together means shared state: rows that nobody deleted, or a handler override that nobody reset.
```

## The sign that it's working

When an internal refactor — renaming a service, splitting a controller, swapping the ORM — breaks not a single integration test, but changing a response's status code breaks one immediately. That means you're testing the contract rather than the implementation, which is exactly what lets a suite survive a year of change.
