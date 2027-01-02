/**
 * The arithmetic and the state machines behind the simulators, apart from
 * their drawing so that tests can check them.
 */

/* ── workqueue: the de-duplicating, rate-limited queue of client-go ── */

export interface QueueState {
  /** Keys waiting for a worker, in order. */
  queue: string[];
  /** Keys a worker holds, with the ticks left. */
  processing: Record<string, number>;
  /** Keys that changed while a worker held them. */
  dirty: string[];
  /** Keys waiting out their back-off, with the ticks left. */
  waiting: Record<string, number>;
  failures: Record<string, number>;
  events: number;
  reconciles: number;
}

export const emptyQueue: QueueState = {
  queue: [],
  processing: {},
  dirty: [],
  waiting: {},
  failures: {},
  events: 0,
  reconciles: 0,
};

const without = <T>(record: Record<string, T>, key: string) =>
  Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));

function add(state: QueueState, key: string): QueueState {
  if (key in state.processing) {
    return state.dirty.includes(key)
      ? state
      : { ...state, dirty: [...state.dirty, key] };
  }
  return state.queue.includes(key)
    ? state
    : { ...state, queue: [...state.queue, key] };
}

export function queueEvent(state: QueueState, key: string): QueueState {
  return add({ ...state, events: state.events + 1 }, key);
}

export const WORK_TICKS = 3;

/** One tick: finish work, release back-offs, hand keys to free workers. */
export function queueTick(
  state: QueueState,
  workers: number,
  failing: (key: string) => boolean
): QueueState {
  let next = state;

  for (const [key, left] of Object.entries(state.processing)) {
    if (left > 1) {
      next = {
        ...next,
        processing: { ...next.processing, [key]: left - 1 },
      };
      continue;
    }
    const wasDirty = next.dirty.includes(key);
    next = {
      ...next,
      processing: without(next.processing, key),
      dirty: next.dirty.filter((k) => k !== key),
      reconciles: next.reconciles + 1,
    };
    if (failing(key)) {
      const failures = (next.failures[key] ?? 0) + 1;
      next = {
        ...next,
        failures: { ...next.failures, [key]: failures },
        waiting: { ...next.waiting, [key]: Math.min(2 ** failures, 32) },
      };
    } else {
      next = { ...next, failures: without(next.failures, key) };
    }
    if (wasDirty) next = add(next, key);
  }

  for (const [key, left] of Object.entries(state.waiting)) {
    if (left > 1) {
      next = { ...next, waiting: { ...next.waiting, [key]: left - 1 } };
    } else {
      next = add({ ...next, waiting: without(next.waiting, key) }, key);
    }
  }

  while (
    next.queue.length > 0 &&
    Object.keys(next.processing).length < workers
  ) {
    const [key, ...queue] = next.queue;
    next = {
      ...next,
      queue,
      processing: { ...next.processing, [key]: WORK_TICKS },
    };
  }
  return next;
}

export const queueBusy = (s: QueueState) =>
  s.queue.length > 0 ||
  Object.keys(s.processing).length > 0 ||
  Object.keys(s.waiting).length > 0;

/* ── gpu-fit: will the model fit, and how many requests ── */

export interface ModelShape {
  name: string;
  /** Billions of parameters. */
  params: number;
  layers: number;
  kvHeads: number;
  headDim: number;
}

/** From each model's published config.json. */
export const MODELS: ModelShape[] = [
  { name: "Llama 3.1 8B", params: 8.03, layers: 32, kvHeads: 8, headDim: 128 },
  { name: "Qwen2.5 32B", params: 32.8, layers: 64, kvHeads: 8, headDim: 128 },
  { name: "Llama 3.1 70B", params: 70.6, layers: 80, kvHeads: 8, headDim: 128 },
];

/** Keys and values, every layer, at 16 bits. */
export const kvBytesPerToken = (m: ModelShape) =>
  2 * m.layers * m.kvHeads * m.headDim * 2;

/** vLLM keeps a share of the card for itself and leaves the rest free. */
export const MEMORY_SHARE = 0.9;
/** Runtime and activations, per GPU, in GB. A round figure. */
export const OVERHEAD_GB = 2;

export function gpuFit(input: {
  model: ModelShape;
  bits: number;
  gpuGb: number;
  gpus: number;
  tokens: number;
}) {
  const total = input.gpuGb * input.gpus;
  const weights = (input.model.params * input.bits) / 8;
  const overhead = OVERHEAD_GB * input.gpus;
  const kv = total * MEMORY_SHARE - weights - overhead;
  const perRequest = (kvBytesPerToken(input.model) * input.tokens) / 1e9;
  return {
    total,
    weights,
    overhead,
    kv: Math.max(0, kv),
    reserve: total * (1 - MEMORY_SHARE),
    perRequest,
    requests: kv <= 0 ? 0 : Math.floor(kv / perRequest),
    fits: kv >= perRequest,
  };
}

/* ── batching: static against continuous ── */

/** Output length of each request, in steps of the GPU. */
export const LENGTHS = [3, 12, 4, 6, 2, 9, 5, 3, 8, 2];

/** `grid[slot][step]` is the request in that slot, or null when it idles. */
export function schedule(slots: number, continuous: boolean) {
  const grid: (number | null)[][] = Array.from({ length: slots }, () => []);
  if (continuous) {
    LENGTHS.forEach((length, request) => {
      const slot = grid.reduce(
        (best, row, i) => (row.length < grid[best].length ? i : best),
        0
      );
      for (let i = 0; i < length; i += 1) grid[slot].push(request);
    });
  } else {
    for (let start = 0; start < LENGTHS.length; start += slots) {
      const batch = LENGTHS.slice(start, start + slots);
      const longest = Math.max(...batch);
      grid.forEach((row, slot) => {
        for (let i = 0; i < longest; i += 1) {
          row.push(i < (batch[slot] ?? 0) ? start + slot : null);
        }
      });
    }
  }
  const steps = Math.max(...grid.map((row) => row.length));
  for (const row of grid) while (row.length < steps) row.push(null);
  const busy = LENGTHS.reduce((a, b) => a + b, 0);
  return { grid, steps, use: busy / (steps * slots) };
}

/* ── gang: who gets the GPUs ── */

export type GangPolicy = "pods" | "gang" | "backfill";
export const GPUS = 16;

const JOBS = [
  { id: "A", needs: 12, ticks: 4 },
  { id: "B", needs: 12, ticks: 4 },
  { id: "C", needs: 4, ticks: 3 },
] as const;
export type JobId = (typeof JOBS)[number]["id"];

export interface GangFrame {
  gpus: (JobId | null)[];
  running: JobId[];
  waiting: JobId[];
  done: JobId[];
}

/**
 * Three jobs on 16 GPUs. A job only makes progress with all of its pods up,
 * which is what makes placing them one at a time dangerous.
 */
export function gangFrames(policy: GangPolicy): GangFrame[] {
  const gpus: (JobId | null)[] = Array(GPUS).fill(null);
  const left: Record<JobId, number> = { A: 4, B: 4, C: 3 };
  const held = (id: JobId) => gpus.filter((g) => g === id).length;
  const place = (id: JobId, count: number) => {
    for (let i = 0; i < GPUS && count > 0; i += 1) {
      if (gpus[i] === null) {
        gpus[i] = id;
        count -= 1;
      }
    }
  };
  const frames: GangFrame[] = [];

  for (let tick = 0; tick < 10; tick += 1) {
    const pending = JOBS.filter((j) => left[j.id] > 0 && held(j.id) < j.needs);
    const free = () => gpus.filter((g) => g === null).length;
    if (policy === "pods") {
      // A's and B's pods reach the scheduler interleaved, two by two.
      for (let round = 0; round < 2; round += 1) {
        for (const job of pending) {
          if (tick < 2 && job.id !== "C") place(job.id, Math.min(2, free()));
        }
      }
    } else {
      for (const job of pending) {
        if (free() >= job.needs) place(job.id, job.needs);
        else if (policy === "gang") break; // strict order: nobody overtakes
      }
    }

    const running = JOBS.filter(
      (j) => left[j.id] > 0 && held(j.id) === j.needs
    ).map((j) => j.id);
    const done = JOBS.filter((j) => left[j.id] === 0).map((j) => j.id);
    frames.push({
      gpus: [...gpus],
      running,
      done,
      waiting: JOBS.map((j) => j.id).filter(
        (id) => !running.includes(id) && !done.includes(id)
      ),
    });
    if (done.length === JOBS.length) break;
    if (policy === "pods" && tick === 4) break; // nothing will ever change

    for (const id of running) {
      left[id] -= 1;
      if (left[id] === 0) {
        gpus.forEach((g, i) => {
          if (g === id) gpus[i] = null;
        });
      }
    }
  }
  return frames;
}

/* ── rollout: maxSurge and maxUnavailable ── */

export interface RolloutFrame {
  old: number;
  starting: number;
  ready: number;
}

/** Null when both limits are zero, which the API server rejects. */
export function rolloutFrames(
  replicas: number,
  surge: number,
  unavailable: number
): RolloutFrame[] | null {
  if (surge === 0 && unavailable === 0) return null;
  let state: RolloutFrame = { old: replicas, starting: 0, ready: 0 };
  const frames = [state];
  while (state.ready < replicas || state.old > 0) {
    // The pods created in the last frame pass their readiness probe.
    let { old, starting, ready } = state;
    ready += starting;
    starting = 0;
    old -= Math.min(old, Math.max(0, old + ready - (replicas - unavailable)));
    starting = Math.max(
      0,
      Math.min(replicas - ready, replicas + surge - old - ready)
    );
    state = { old, starting, ready };
    frames.push(state);
  }
  return frames;
}

/* ── context-window: what fills it ── */

export const WINDOW = 200_000;
export const COMPACT_AT = 0.8;
const PREFIX = 20_000;
const SUMMARY = 8_000;
const TALK = 600;
const READ = 6_000;
const READ_TRIMMED = 1_500;

/** An agent that reads something on every turn. All figures are examples. */
export function contextRun(
  turns: number,
  options: { trim: boolean; subagent: boolean }
) {
  let tools = 0;
  let talk = 0;
  let summary = 0;
  let compactions = 0;
  let sent = 0;
  for (let turn = 1; turn <= turns; turn += 1) {
    const read = options.trim ? READ_TRIMMED : READ;
    // With a sub-agent, two of every three reads happen in its own window.
    tools += options.subagent && turn % 3 !== 0 ? 300 : read;
    talk += TALK;
    const used = PREFIX + summary + tools + talk;
    sent += used;
    if (used > WINDOW * COMPACT_AT && turn < turns) {
      summary = SUMMARY;
      tools = 0;
      talk = 0;
      compactions += 1;
    }
  }
  const used = PREFIX + summary + tools + talk;
  return { prefix: PREFIX, summary, tools, talk, used, compactions, sent };
}

/* ── checkpoint: how often to save ── */

/** Hours between failures of the whole job: the more parts, the shorter. */
export const jobMtbf = (gpus: number, gpuMtbfHours: number) =>
  gpuMtbfHours / gpus;

/** Young's formula: the interval that wastes least, in minutes. */
export const bestInterval = (saveMin: number, mtbfMin: number) =>
  Math.sqrt(2 * saveMin * mtbfMin);

/**
 * Share of the time that ends up as useful training: what is left after
 * saving, redoing half an interval per failure, and restarting.
 */
export function goodput(
  interval: number,
  saveMin: number,
  restartMin: number,
  mtbfMin: number
) {
  const waste = saveMin / interval + (interval / 2 + restartMin) / mtbfMin;
  return Math.max(0, 1 - waste);
}

/* ── reliability: many steps, each almost right ── */

/** A check that catches a share of the mistakes and allows one retry. */
export const stepWithCheck = (p: number, caught: number) =>
  p + (1 - p) * caught * p;

export const chain = (p: number, steps: number) => p ** steps;
