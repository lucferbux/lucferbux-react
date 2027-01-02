/** Parser for ```play blocks. Grammar and examples: docs/BLOG.md. */
export interface PlayStep {
  from: string;
  /** Empty when the step happens inside `from`. */
  to: string[];
  /** What travels along the arrow. */
  label?: string;
  /** Every node's state after this step, carried over from earlier ones. */
  states: Record<string, string>;
  /** Nodes whose state this step changed. */
  changed: string[];
  text: string;
}

export interface PlayScript {
  rows: string[][];
  steps: PlayStep[];
}

const STEP =
  /^([^:([\]>]+?)(?:\s*->\s*([^:([\]]+?))?(?:\s*\(([^)]*)\))?(?:\s*\[([^\]]*)\])?\s*:\s+(.+)$/;

export function parsePlay(source: string): PlayScript {
  const rows: string[][] = [];
  const steps: PlayStep[] = [];
  let states: Record<string, string> = {};

  for (const raw of source.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("nodes:")) {
      rows.push(
        line
          .slice("nodes:".length)
          .split("|")
          .map((n) => n.trim())
          .filter(Boolean)
      );
      continue;
    }

    const match = line.match(STEP);
    if (!match) throw new Error(`play: cannot read the step "${line}"`);
    const [, from, to, label, changes, text] = match;
    const targets = to ? to.split(",").map((n) => n.trim()) : [];
    const changed: string[] = [];
    if (changes) {
      states = { ...states };
      for (const change of changes.split(";")) {
        const at = change.indexOf("=");
        if (at === -1) {
          throw new Error(`play: a state is "Node = value", got "${change}"`);
        }
        const node = change.slice(0, at).trim();
        states[node] = change.slice(at + 1).trim();
        changed.push(node);
      }
    }
    for (const node of [from.trim(), ...targets, ...changed]) {
      if (!rows.some((row) => row.includes(node))) {
        throw new Error(`play: "${node}" is not in any nodes: line`);
      }
    }
    steps.push({
      from: from.trim(),
      to: targets,
      label: label?.trim() || undefined,
      states,
      changed,
      text,
    });
  }
  if (rows.length === 0) throw new Error("play: no nodes: line");
  if (steps.length < 2) throw new Error("play: needs at least two steps");
  return { rows, steps };
}
