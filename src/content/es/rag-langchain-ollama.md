---
slug: "/rag-langchain-ollama"
date: "2026-05-12"
title: "RAG con LangChain y Ollama, de principio a fin"
kicker: "IA"
excerpt: "Qué hace realmente un sistema RAG, dónde se rompe, y cómo montar uno entero en local sin pagar por tokens."
tags: [ia, rag, langchain, ollama, python]
featuredImage: "/images/banners/rag-langchain-ollama.svg"
---

RAG —*retrieval-augmented generation*— tiene una descripción engañosamente simple: busca fragmentos relevantes y pásalos al modelo como contexto. La parte difícil no es esa canalización; es que la calidad del resultado depende casi por completo de la recuperación, y la recuperación es un problema de búsqueda, no de modelos.

## Por qué RAG y no fine-tuning

Es la primera decisión y la que más se equivoca. Un ajuste fino enseña al modelo *cómo comportarse*: un tono, un formato, una tarea. RAG le da *qué saber*.

Si tu problema es «el modelo no conoce nuestra documentación interna», el fine-tuning es una forma cara y lenta de resolverlo, y además hay que repetirlo cada vez que la documentación cambia. RAG resuelve eso cambiando un documento en un índice.

| | Fine-tuning | RAG |
| --- | --- | --- |
| **Cambia** | Cómo se comporta el modelo: tono, formato, tarea | Lo que el modelo sabe en este momento |
| **Cuando cambia la documentación** | Volver a entrenar | Reindexar un documento |
| **Puede citar de dónde sale la respuesta** | No | Sí, el fragmento recuperado |
| **Coste de una iteración** | Horas de GPU | Segundos |

## Las cuatro piezas

```play title="Indexar una vez y responder a una pregunta"
nodes: Documents | Embedding model | Chroma
nodes: Your code | LLM
Documents -> Embedding model (chunks) [Documents = split in chunks]: Primero, indexar. Los documentos se trocean y cada fragmento se convierte en un vector.
Embedding model -> Chroma (vectors) [Chroma = 120 chunks]: Los vectores se guardan junto a su texto. Esto pasa una vez, y el LLM no ha intervenido.
Your code -> Embedding model (question) [Your code = has a question]: Ahora alguien pregunta cómo se despliega el servicio. La pregunta pasa por el mismo modelo de embeddings; si no, no se podrían comparar.
Embedding model -> Chroma (vector) [Chroma = finding nearest 4]: Chroma busca los fragmentos cuyos vectores están más cerca del de la pregunta.
Chroma -> Your code (4 chunks) [Chroma = 120 chunks; Your code = has 4 chunks]: Devuelve cuatro, siempre. Si ninguno tiene la respuesta, aquí nada te avisa.
Your code -> LLM (prompt) [LLM = reads 4 chunks]: El prompt lleva las instrucciones, los cuatro fragmentos con su fuente y la pregunta. Es todo lo que el LLM sabe de tus documentos.
LLM -> Your code (answer) [LLM = keeps nothing; Your code = answer + source]: Responde y cita. La siguiente pregunta empieza de cero.
Documents -> Embedding model (new version) [Documents = 1 page changed; Chroma = page re-indexed]: Cambia la página de despliegue. Vuelves a indexar esa página y la siguiente respuesta ya está al día. Nadie ha entrenado nada.
```

```python
# pip install langchain langchain-community langchain-chroma langchain-ollama
from langchain_community.document_loaders import DirectoryLoader, TextLoader
from langchain_text_splitters import RecursiveCharacterTextSplitter
from langchain_ollama import OllamaEmbeddings, ChatOllama
from langchain_chroma import Chroma
```

**1 · Cargar.** Traer los documentos a texto plano.

```python
docs = DirectoryLoader("./docs", glob="**/*.md", loader_cls=TextLoader).load()
```

**2 · Trocear.** Aquí es donde se gana o se pierde el sistema.

```python
splitter = RecursiveCharacterTextSplitter(
    chunk_size=1000,
    chunk_overlap=200,
)
chunks = splitter.split_documents(docs)
```

`RecursiveCharacterTextSplitter` intenta partir primero por párrafos, luego por líneas, después por palabras y sólo al final por caracteres, así que respeta la estructura. El solape de 200 no es decorativo: sin él, una frase que cae justo en la frontera pierde su contexto y deja de ser recuperable.

**3 · Indexar.** Convertir cada fragmento en un vector y guardarlo.

```python
embeddings = OllamaEmbeddings(model="nomic-embed-text")
store = Chroma.from_documents(chunks, embeddings, persist_directory="./chroma")
```

El modelo de *embeddings* no tiene por qué ser el mismo que genera la respuesta, y normalmente no debería serlo: uno pequeño y especializado es más rápido y suele recuperar mejor.

**4 · Recuperar y generar.**

```python {8-9,12-13,22}
from langchain_core.prompts import ChatPromptTemplate
from langchain_core.runnables import RunnablePassthrough
from langchain_core.output_parsers import StrOutputParser

retriever = store.as_retriever(search_kwargs={"k": 4})
llm = ChatOllama(model="llama3.1")

def format_docs(docs):
    return "\n\n".join(f"[{d.metadata['source']}]\n{d.page_content}" for d in docs)

prompt = ChatPromptTemplate.from_template("""
Answer using only the context. If the context does not contain the answer,
say you don't know. Cite the source for each claim.

Context:
{context}

Question: {question}
""")

chain = (
    {"context": retriever | format_docs, "question": RunnablePassthrough()}
    | prompt
    | llm
    | StrOutputParser()
)

print(chain.invoke("How is the service deployed?"))
```

Esa instrucción de «si el contexto no contiene la respuesta, di que no lo sabes» hace más por reducir alucinaciones que cualquier ajuste del modelo.

> [!TIP]
> Sin ella, el modelo rellenará el hueco con lo que le parezca plausible.

`format_docs` está por lo mismo: si la ruta de la fuente no va en el contexto, el modelo no tiene nada que citar.

## Dónde se rompe de verdad

Cuando un RAG da malas respuestas, el reflejo es cambiar de modelo. Casi nunca es el modelo.

```mermaid title="Bad answer: where to look"
flowchart TB
  B["Bad answer"] --> R{"Was the right chunk<br/>among the k retrieved?"}
  R -- "no" --> RET["Retrieval problem<br/>splitting · vocabulary · k"]
  R -- "yes" --> U{"Did the answer<br/>use it?"}
  U -- "no" --> PR["Prompt problem<br/>instructions · context format"]
  U -- "yes" --> MO["Now it might be the model"]
```

**El troceado no respeta el significado.** Si una tabla se parte por la mitad, ninguna de las dos mitades responde a nada. Para documentación estructurada, trocear por secciones (`MarkdownHeaderTextSplitter`) funciona mucho mejor que por número de caracteres.

```python
from langchain_text_splitters import MarkdownHeaderTextSplitter

splitter = MarkdownHeaderTextSplitter(
    headers_to_split_on=[("#", "h1"), ("##", "h2"), ("###", "h3")],
)
sections = []
for doc in docs:
    for section in splitter.split_text(doc.page_content):  # one chunk per section, headers kept as metadata
        section.metadata["source"] = doc.metadata["source"]  # format_docs needs it
        sections.append(section)
```

**La pregunta y el documento no usan las mismas palabras.** La búsqueda vectorial captura similitud semántica, pero falla con nombres propios, códigos de error y siglas. La solución práctica es la búsqueda híbrida: combinar vectores con BM25 y fusionar los resultados.

```mermaid title="Hybrid search"
flowchart LR
  Q["Question"] --> V["Vector search<br/>similar meaning"]
  Q --> B["BM25<br/>same words"]
  V --> F["Rank fusion"]
  B --> F
  F --> K["Top k chunks"]
```

```python {9}
from langchain_community.retrievers import BM25Retriever  # pip install rank_bm25

bm25 = BM25Retriever.from_documents(chunks, k=10)
vector = store.as_retriever(search_kwargs={"k": 10})

def hybrid(question: str, k: int = 4) -> list:
    scores, docs = {}, {}
    for results in (vector.invoke(question), bm25.invoke(question)):
        for rank, doc in enumerate(results):  # reciprocal rank fusion
            docs[doc.page_content] = doc
            scores[doc.page_content] = scores.get(doc.page_content, 0) + 1 / (60 + rank)
    best = sorted(scores, key=scores.get, reverse=True)[:k]
    return [docs[text] for text in best]
```

Envuelve `hybrid` en un `RunnableLambda` y entra en la cadena en lugar de `retriever`.

**`k` es demasiado bajo o demasiado alto.** Con `k=2` te falta contexto; con `k=20` el fragmento bueno se pierde entre ruido y encima pagas latencia. Cuatro a seis suele ser el punto razonable, y si necesitas más, reordena con un *re-ranker* en lugar de ampliar la ventana.

**No sabes si va bien.** Es el fallo más caro. Sin un conjunto de preguntas con respuestas esperadas, cada cambio es una opinión. Veinte pares pregunta-respuesta escritos a mano y medir «¿estaba el fragmento correcto entre los recuperados?» ya te dice más que cualquier impresión.

```python
def recall_at_k(questions, expected_sources, k=4):
    hits = 0
    for q, expected in zip(questions, expected_sources):
        got = [d.metadata["source"] for d in store.similarity_search(q, k=k)]
        hits += expected in got
    return hits / len(questions)
```

> [!IMPORTANT]
> Si ese número es bajo, el problema está en la recuperación y cambiar de LLM no va a arreglarlo.

```quiz
El bot dice que no lo sabe. Lo compruebas, y el fragmento correcto no estaba entre los cuatro recuperados. ¿Qué cambias?
- El LLM, por uno más grande
+ El troceado o la búsqueda
- El prompt, para que se esfuerce más
> El LLM no llegó a ver la respuesta. Empujarlo a contestar de todos modos es la forma de conseguir una inventada.

La gente busca `ERR_4012` y le salen páginas sobre errores en general. ¿Qué ayuda más?
- Subir `k` a 20
- Pedirle al LLM que ignore las páginas demasiado generales
+ Añadir BM25 y fusionar las dos listas
> Un código de error apenas tiene significado para un modelo de embeddings, pero es una palabra exacta. Y BM25 encuentra palabras exactas.

Cambias a un modelo de embeddings mejor. ¿Qué pasa con el índice?
+ Hay que construirlo otra vez, con todos los documentos
- Nada, un vector es un vector
- Solo necesitan el modelo nuevo los documentos que cambien desde ahora
> Cada modelo tiene su propio espacio. Comparar una pregunta de uno con fragmentos de otro da distancias que no significan nada.
```

## Por qué en local

Todo lo anterior corre con Ollama en un portátil. Eso importa por tres razones prácticas: los datos no salen de tu máquina, puedes iterar sobre el troceado docenas de veces sin mirar la factura, y cuando lo lleves a producción la canalización es la misma y sólo cambias el proveedor del modelo.

Empezar en local y medir la recuperación antes de tocar nada más es, con diferencia, el camino más corto a un RAG que funcione.
