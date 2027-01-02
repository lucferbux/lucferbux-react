---
slug: "/python-for-ai-colab"
date: "2026-09-08"
title: "Python for AI: from a notebook to a tool someone uses"
kicker: "Python"
excerpt: "The jump almost nobody teaches: what changes when the notebook stops being yours and starts having users."
tags: [python, ai, colab, gradio]
featuredImage: "/images/banners/python-for-ai-colab.svg"
---

A notebook is a lab book: mutable state, out-of-order execution, everything on display. It's an excellent tool for exploring and a terrible one for delivering. The jump between the two is where almost every Python-for-AI course gets stuck, mine included for a while.

## What the notebook lets you do and later charges you for

Three habits that are convenient while exploring and are bugs in production:

**Out-of-order execution.** A cell defines a variable, you delete the cell, and the code keeps working because the value lives in the kernel.

```play title="Why the notebook still works"
nodes: You | Notebook | Kernel
You -> Notebook (run cell 3) [Notebook = cell 3, cell 7; Kernel = empty]: Cell 3 says `model = load()`. Cell 7 uses `model`.
Notebook -> Kernel (load) [Kernel = has model]: The value does not live in the cell. It lives in the kernel, which is another process.
You -> Notebook (delete cell 3) [Notebook = cell 7]: You tidy up and delete the cell. Nobody tells the kernel.
Notebook -> Kernel (run cell 7) [Kernel = has model, predicts]: It works. From here on, what you see on screen can no longer produce the result you get.
You -> Kernel (restart) [Kernel = empty]: The next day you open it again, or a colleague does. The kernel starts with nothing.
Notebook -> Kernel (run all) [Kernel = NameError]: `name 'model' is not defined`. The error is from yesterday, when you deleted the cell. You are only seeing it now.
```

> [!TIP]
> Restart and run top to bottom before trusting anything: it's the only way to know whether the notebook is reproducible.

**Implicit global state.** `df` gets transformed across fourteen different cells. When something goes wrong there's no way to tell where. The discipline that fixes it is writing transformations as pure functions, even inside the notebook:

```python
def clean(df: pd.DataFrame) -> pd.DataFrame:
    return (
        df.dropna(subset=["text"])
          .assign(text=lambda d: d["text"].str.strip().str.lower())
          .drop_duplicates(subset=["text"])
    )

clean_df = clean(raw_df)  # raw_df is untouched
```

This isn't purism: it's what lets you test the transformation and re-run it without fear.

**Secrets in plain sight.** The classic `API_KEY = "sk-..."` pasted into a cell and then committed. Colab has a secrets manager; use it:

```python
from google.colab import userdata
api_key = userdata.get("GOOGLE_API_KEY")
```

And outside Colab, environment variables. Never a literal.

```python
import os
api_key = os.environ["GOOGLE_API_KEY"]  # a KeyError beats a key in the repo
```

> [!WARNING]
> A key that reached a commit is leaked, even after you delete the cell. Revoke it and issue a new one.

## From notebook to interface in twenty lines

The moment the project changes character is when someone else can use it without reading the code. Gradio makes that nearly free:

```python {12}
import gradio as gr

def classify(text: str) -> dict[str, float]:
    scores = model.predict(text)
    return {label: float(score) for label, score in scores.items()}

demo = gr.Interface(
    fn=classify,
    inputs=gr.Textbox(lines=4, label="Text"),
    outputs=gr.Label(num_top_classes=3),
    title="Sentiment classifier",
    examples=["I loved it", "Nothing works properly"],
)

demo.launch()
```

Those `examples` matter more than they look. An empty interface forces the user to invent a valid input; with examples, they understand what the tool does in two seconds.

## What breaks once it has users

As soon as someone else uses it, problems appear that the notebook never had.

```mermaid title="One request, once it has users"
flowchart TB
  U["User input"] --> V{"Empty?"}
  V -- "yes" --> E["gr.Error — ask again"]
  V -- "no" --> T["Truncate to MAX_CHARS"]
  T --> C{"In the lru_cache?"}
  C -- "yes" --> R(["Answer"])
  C -- "no" --> M["Model or paid API"]
  M --> R
```

**Unexpected input.** Empty text, 50,000 characters, another language, emoji. A notebook explodes; a tool answers something reasonable.

```python
MAX_CHARS = 5_000

def classify(text: str) -> dict[str, float]:
    text = (text or "").strip()
    if not text:
        raise gr.Error("Please enter some text.")
    if len(text) > MAX_CHARS:
        text = text[:MAX_CHARS]
    ...
```

**The model reloads on every call.** The most common performance mistake. Load it once at module level, not inside the function.

```diff
+model = load_model("sentiment")  # once, when the module is imported
+
 def classify(text: str) -> dict[str, float]:
-    model = load_model("sentiment")  # reads the weights on every request
     scores = model.predict(text)
```

**Unbounded cost.** If a paid API sits behind it, every user spends your money. A length limit and elementary caching handle most of it:

```python
from functools import lru_cache

@lru_cache(maxsize=512)
def embed(text: str) -> tuple[float, ...]:
    return tuple(client.embed(text))
```

`lru_cache` only needs its arguments to be hashable. The tuple is for another reason: every caller gets the same cached object, and if it were a list, one of them could change it for the rest.

## Measure before you have opinions

The last habit, and the one separating a class project from a real one: keep a set of test cases from the start. Nothing sophisticated is required.

```python {7-9}
CASES = [
    ("I loved the service", "positive"),
    ("I've been waiting three days", "negative"),
    ("The order arrived on Tuesday", "neutral"),
]

def predicted_label(text: str) -> str:
    scores = classify(text)
    return max(scores, key=scores.get)

def accuracy() -> float:
    ok = sum(predicted_label(text) == expected for text, expected in CASES)
    return ok / len(CASES)
```

`classify` returns a score per label, so the check takes the highest one. Twenty hand-written cases turn "I think it's better now" into a number. Without them, every prompt or model change is an opinion, and opinions can't be compared to each other.

```quiz
Your notebook works. A colleague opens it, runs everything and gets a `NameError`. What is the most likely cause?
- They have another version of Python
+ Your kernel still holds a value that no cell creates any more
- They ran the cells too fast
> Restart and run all on your machine, and you will see the same error. Do it before sharing.

A prediction takes 50 ms, but every request takes eight seconds. What do you look at first?
+ Whether the model is loaded inside the function
- Whether you need a GPU
- Whether the text should be shorter
> The prediction is fast. The eight seconds go on something that is repeated in each request, and reading the weights is the usual one.

You change the prompt and the three examples you try look better. Do you keep it?
- Yes, three out of three is clear enough
- Yes, if a colleague agrees
+ Not yet: you run the same twenty cases before and after
> You chose those three examples after the change, and you wanted them to work. Fixed cases also show what got worse.
```

## The summary

| | In the notebook | In the tool |
| --- | --- | --- |
| **State** | A global `df`, changed in fourteen cells | Pure functions |
| **Input** | Whatever you typed | Validated and bounded |
| **Model** | Loaded wherever it was convenient | Loaded once, at import |
| **Secrets** | Pasted into a cell | `userdata` or the environment |
| **"Is it better?"** | An impression | A number from the test cases |

The notebook is for finding out **what** you want to build. Once you know, the work is different: pure functions instead of global state, input validation, the model loaded once, secrets out of the code, and a handful of test cases. None of it is advanced, and it's exactly what separates a lab book from a tool.
