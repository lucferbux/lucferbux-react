---
slug: "/angular-flask-to-react-fastapi"
date: "2026-10-12"
title: "From Angular and Flask to React and FastAPI"
kicker: "Retrospective"
excerpt: "A team's default stack changed completely between 2018 and 2021. The interesting part is not what got picked, but why the old choice stopped being picked."
tags: [retrospective, angular, react, flask, fastapi]
featuredImage: "/images/banners/angular-flask-to-react-fastapi.svg"
---

This covers 2018 to 2021, on a team that was constantly starting prototypes. I
am writing it up because the whole arc is documented in the code I still have
from both ends of it.

```mermaid title="The team's default stack, 2018 to 2021"
timeline
  2018 : Angular front end : Flask API : a hand-rolled deploy.sh per project
  2018–2021 : The team starts rotating : Prototypes start calling slow models
  2021 : React + TypeScript : FastAPI + Pydantic : Poetry, Alembic, Celery : Jenkins pipelines
```

## The starting point: Angular and Flask

In 2018 every new project was Angular in front and Flask behind. And it was a
good decision, even if it sounds dated now.

**Angular** came with everything: routing, forms, an HTTP client, dependency
injection, a CLI that generated the structure. For a team starting a prototype
every few weeks, not having to choose twelve libraries is a real saving. The
architecture arguments were already settled by the framework.

**Flask** was the opposite and fit just as well: one decorator and you have an
endpoint. To wrap a model or a script in an API, nothing more was needed.

What failed was neither of them on its own.

## What stopped working

**Angular's entry curve.** For someone arriving to contribute for six weeks,
modules, decorators, RxJS and zones are a lot to learn before being useful. When
a team rotates, the ramp costs more than the framework saves.

**Flask's contract did not exist.** The API lived in the head of whoever wrote
it, and in the code. With no schema, the front end guessed, and every silent key
rename broke something far away.

**Asynchrony.** More and more prototypes called models that take time, and
Flask's synchronous model pushes you into workers and queues for things that
should just be a wait.

```mermaid title="Each pain point, and what answered it"
flowchart LR
  P1["Team rotates every<br/>few weeks"] --> C1["Long on-ramp<br/>modules · RxJS · zones"] --> S1["React + TypeScript"]
  P2["No schema"] --> C2["Silent key renames<br/>break the front end"] --> S2["FastAPI + Pydantic"]
  P3["Prototypes call<br/>slow models"] --> C3["Sync workers<br/>and queues"] --> S3["async endpoints<br/>Celery where needed"]
```

## Where it went

**React with TypeScript** instead of Angular. Less framework, more library: you
have to pick a router and a state approach, but what you must learn to be
productive is far less. And TypeScript, which is what actually changed things:
what Angular provided as structure, types now provided instead.

**FastAPI** instead of Flask. The difference that matters is not speed, it is
that **the schema is the code**. You declare input and output types with
Pydantic and you get validation, documentation and a generated OpenAPI spec for
free. The contract that used to live in somebody's head became an artifact.

This is the difference in miniature. In Flask, the shape of the response is whatever the dictionary happens to contain:

```python title="app.py — Flask"
@app.route("/projects/<int:project_id>")
def get_project(project_id):
    project = db.get_project(project_id)
    return jsonify({"id": project.id, "name": project.name})  # this dict is the contract
```

In FastAPI the shape is declared, validated and published as OpenAPI at `/docs`:

```python title="main.py — FastAPI" {1-3,5}
class Project(BaseModel):
    id: int
    name: str

@app.get("/projects/{project_id}", response_model=Project)
async def get_project(project_id: int):
    project = await db.get_project(project_id)
    return Project(id=project.id, name=project.name)
```

The asynchrony part is easier to see with two people using the same API:

```play title="One process, one slow model, two users"
nodes: User 1 | User 2
nodes: API process | Slow model
User 1 -> API process (POST /predict) [API process = Flask, sync]: Flask with one synchronous worker. User 1 asks for a prediction.
API process -> Slow model (request) [API process = blocked; User 1 = waiting]: The process calls the model and stays still until it answers. It is not working: it is waiting.
User 2 -> API process (GET /projects) [User 2 = waiting too]: User 2 only wants a list that takes milliseconds. There is nobody free to serve it.
Slow model -> API process (answer) [API process = Flask, sync; User 1 = answered; User 2 = answered late]: The model answers and the queue moves. More workers help, but each slow call still takes up a whole one.
User 1 -> API process (POST /predict) [API process = FastAPI, async; User 1 = waiting; User 2 =]: The same, with an `async` endpoint.
API process -> Slow model (await) [API process = free while it waits]: At the `await` the process lets go of this request and can take another.
User 2 -> API process (GET /projects) [User 2 = answered at once]: User 2 gets the list in the middle of somebody else's prediction.
Slow model -> API process (answer) [User 1 = answered]: This works because the model runs somewhere else. If it ran inside the process, it would block it just the same, and that is work for Celery.
```

And around them, the parts that show up most day to day: Poetry instead of
`requirements.txt`, Alembic for migrations, Celery where genuine background work
was needed, and Jenkins. Before 2021, every project had its own hand-rolled
`deploy.sh` with an `scp` and an nginx config. Going from that to a pipeline
mattered more than any framework change.

| | 2018 | 2021 | Why |
| --- | --- | --- | --- |
| **Front end** | Angular | React + TypeScript | Shorter on-ramp; types instead of framework structure |
| **API** | Flask | FastAPI | The schema is the code; async |
| **Dependencies** | `requirements.txt` | Poetry | A lockfile |
| **Deploy** | `deploy.sh`, `scp`, nginx | Jenkins pipeline | One repeatable path instead of one script per project |

## What I learned about migrating stacks

**A stack is not chosen once.** It is chosen by default, and the default gets
revisited when it hurts. What changed was not an architectural decision: it was
accumulating evidence that the on-ramp cost us more than the framework gave us.

**Old projects do not get migrated.** The ones on Angular stayed on Angular.
Rewriting something that works so it matches the new default is one of the worst
justified expenses there is. A default applies to what comes next.

> [!TIP]
> **Templates are how a default actually changes.** While starting in the new
> stack was more work than copying the previous project, nobody moved. The moment
> there was a template with authentication, i18n, Docker and CI already solved,
> the change happened on its own. A team does not adopt what you recommend; it
> adopts whatever has least friction at the start.

## What I would not change

The 2018 decision was not bad for having been overtaken. Angular and Flask were
the right answer to the question being asked then: a small, stable team with
short, synchronous projects. When the team started rotating and the projects
started calling models, the question was a different one.

The mistake would have been keeping the answer after the question changed.
