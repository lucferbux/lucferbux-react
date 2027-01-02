/** The simulators a ```sim <name> block can show. */
export const SIM_NAMES = [
  "workqueue",
  "gpu-fit",
  "batching",
  "gang",
  "rollout",
  "context-window",
  "checkpoint",
  "reliability",
] as const;
export type SimName = (typeof SIM_NAMES)[number];
