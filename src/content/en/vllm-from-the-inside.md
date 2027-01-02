---
slug: "/vllm-from-the-inside"
date: "2027-01-02"
title: "vLLM from the inside: a scheduler with a GPU attached"
kicker: "AI"
excerpt: "Serving a language model is mostly a memory problem. The KV cache, paged memory, continuous batching and the handful of flags that matter, with simulators to play with the numbers."
tags: [ai, inference, vllm, gpu, kubernetes]
featuredImage: "/images/banners/vllm-from-the-inside.svg"
---

In [the post about serving LLMs on Kubernetes](/blog/llm-inference-kubernetes) I treated vLLM as a box: requests go in, tokens come out. It was enough to talk about gateways and autoscaling. It wasn't enough to answer the question everybody asks: *how many users fit on this GPU?*

To answer that you have to open the box. What I found inside looked less like machine learning than I expected, and more like an operating system: pages of memory, a scheduler, and a queue.

## Writing is slow because reading is slow

A model answers in two phases, and they are nothing alike.

- **Prefill** reads your whole prompt in one go. There's a lot of arithmetic for each byte it reads, so the GPU's compute is the limit.
- **Decode** writes the answer one token at a time. For each token the GPU has to read *all the weights* from memory and do very little with them. Memory bandwidth is the limit.

Some numbers. A 70B model at 8 bits weighs about 70 GB. An H100 reads its memory at about 3.35 TB/s. Reading the weights once takes about 21 ms, so a single user gets at most around 48 tokens per second, on a card that does trillions of operations in that time and spends most of it waiting.

The way out is to share the trip. If fifty requests are in the batch, one read of the weights produces fifty tokens. **Nearly everything vLLM does is meant to fit more requests into each read.**

## The KV cache decides how many fit

To write the next token, the model looks back at all the previous ones. Computing them again every time would be absurd, so it keeps two vectors per token and layer, the *key* and the *value*. That's the KV cache, and its size is a multiplication:

```text
bytes per token = 2 × layers × KV heads × head size × 2 bytes

Llama 3.1 8B:   2 × 32 × 8 × 128 × 2 = 128 KiB per token
Llama 3.1 70B:  2 × 80 × 8 × 128 × 2 = 320 KiB per token
```

320 KiB for a *token*. A conversation of 4,000 takes 1.3 GB, for one user. So the sum is: the card's memory, minus the weights, minus a margin. Whatever is left, divided by what each conversation takes, is your number of users.

```sim gpu-fit title="Will it fit, and for how many?"
Start with the 70B model on one 80 GB card at 16 bits. Then look for the cheapest way to make it fit, and see what each way does to the number of requests. It is an estimate: it leaves out fragmentation and what each version reserves.
```

Two things surprised me here. Quantizing the weights isn't only about making the model fit: every gigabyte you save becomes room for users. And the context length is the most expensive setting of all. Doubling it halves the users, on the same hardware.

## Memory in pages

Before vLLM, the usual approach was to reserve one contiguous piece of memory per request, for the longest answer it could give. Most answers are short, so most of it was never used. The vLLM authors [measured](https://vllm.ai/blog/2023-06-20-vllm) between 60% and 80% of the KV memory wasted.

Their idea, **PagedAttention**, is the one operating systems had decades ago: cut the memory into small blocks (64 tokens by default today, 16 for a long time), hand them out as the answer grows, and keep a table of which block goes where. Waste falls below 4%, because only the last block of each request can be half empty.

And once you have pages, you can share them.

```play title="Two requests, one system prompt"
nodes: Request A | Request B
nodes: Scheduler | Block table
nodes: GPU memory
Request A -> Scheduler (prompt) [Request A = 800 tokens]: A arrives with a system prompt of 640 tokens and a question of 160.
Scheduler -> Block table (hash the blocks) [Block table = nothing cached]: The prompt is cut into blocks of 64. Each block's hash includes the one before, so it means "this exact beginning".
Block table -> GPU memory (new blocks) [GPU memory = 13 blocks; Block table = A has 13]: Nothing matches, so all of it is computed and stored.
Request B -> Scheduler (prompt) [Request B = same system]: B brings the same system prompt with another question.
Scheduler -> Block table (hash the blocks) [Block table = 10 blocks match]: The first 10 hashes are already there. Those 640 tokens don't have to be computed again.
Block table -> GPU memory (3 new) [GPU memory = 16, not 26; Request B = starts sooner]: B points to A's blocks and adds its own. Less memory, and the first token arrives earlier.
```

This is **prefix caching**, and it's on by default. It has a practical consequence for anyone who writes prompts: put what never changes at the beginning. A date in the first line changes the first hash, and with it all the ones after.

> [!NOTE]
> A shared cache also leaks a little: a fast first token tells you that someone sent that beginning before. Between customers who don't trust each other, vLLM can separate the caches with a salt per request.

## Continuous batching

Batching was nothing new. The problem was waiting: if you group eight requests and one of them writes a novel, the other seven finish and their places stay empty until it ends.

vLLM rebuilds the batch **at every step**, that is, for every token. Whoever finishes leaves, and the next in the queue takes the place.

```sim batching title="The price of waiting for the slowest"
Press Play and watch the two at once. Each row is a place on the GPU, each colour a request, each column a step. Then change how many requests fit.
```

Each step has a budget of tokens (`--max-num-batched-tokens`). Running requests go first, at one token each, and what is left goes to reading new prompts. A very long prompt is read in pieces, over several steps, so that it doesn't freeze the people who are already receiving their answer.

And if the blocks run out in the middle? The scheduler takes one request out, frees its memory and computes it again later. It doesn't fail, but you pay for that work twice. Preemptions in your metrics mean you've let in more people than fit.

## The flags I'd look at first

There are more than a hundred. These are the ones that change the sums above:

| Flag | What it changes | When to touch it |
| --- | --- | --- |
| `--max-model-len` | The longest context allowed | First. Set what your users need, not the model's maximum |
| `--quantization` | Bytes per weight | When it saves you a GPU, or you need more users |
| `--tensor-parallel-size` | How many GPUs share each layer | When the weights and the cache don't fit on one |
| `--gpu-memory-utilization` | How much of the card vLLM takes | If something else lives on that GPU |
| `--max-num-seqs` | Requests at once | Down for latency, up for throughput |
| `--max-num-batched-tokens` | Token budget per step | Up for long prompts, down for a steadier stream |

And four metrics that say whether you got it right: `vllm:num_requests_waiting` (the queue, the best signal to scale on), `vllm:kv_cache_usage_perc`, `vllm:time_to_first_token_seconds` and `vllm:inter_token_latency_seconds`. GPU utilization isn't on the list on purpose: it reads 100% with one user or with fifty.

```quiz
The model fits with room to spare, but only six requests run at once. What is the first thing to check?
- Whether the GPU is at 100%
+ The maximum context length, and how long the real conversations are
- Whether the model is quantized to 4 bits
> The number of requests is the free memory divided by what each one takes. If the context is four times what you need, that is the cheapest thing to fix.

Why does a user get almost the same speed with twenty others as alone?
+ The limit is reading the weights, and one read serves the whole batch
- vLLM gives each user a share of the GPU's cores
- The other twenty wait in the queue
> Until compute or the KV memory run out, adding requests is nearly free. That is why serving one user per GPU is so expensive.

You put the date and time at the start of the system prompt. What happens to the prefix cache?
- Nothing, it is only a few tokens
- It only misses in the first block
+ It misses almost completely, because each block's hash includes the previous ones
> A block means "this exact beginning". Change the beginning and every block after it is a different one.
```

## What the sums don't tell you

They size the memory, and memory is only the first wall. How long the first token takes depends on the queue and on the length of the prompts. Speculative decoding helps with few users and can hurt with many. Mixture-of-experts models don't follow the simple rule of weights. And every vLLM release moves something.

So I'd use the calculator to choose the hardware, and then measure with prompts as long as the real ones. A benchmark with 100-token prompts says very little about a service where people paste in whole documents.

## Further reading

- [Efficient Memory Management for LLM Serving with PagedAttention](https://arxiv.org/abs/2309.06180) — the vLLM paper, very readable.
- [Orca](https://www.usenix.org/conference/osdi22/presentation/yu) — where batching at every step comes from.
- [Optimization and tuning](https://docs.vllm.ai/en/latest/configuration/optimization.html) — preemption, chunked prefill and the knobs, in vLLM's documentation.
- [Serving LLMs on Kubernetes](/blog/llm-inference-kubernetes) — what goes around this engine.
