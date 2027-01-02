export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const MAX_NODE = 176;
const MIN_NODE = 88;
const GAP = 10;
const ROW_GAP = 62;
const TOP = 46;

/** Rows that would squeeze their nodes below a readable width are split. */
function fit(rows: string[][], width: number): string[][] {
  const perRow = Math.max(1, Math.floor((width + GAP) / (MIN_NODE + GAP)));
  return rows.flatMap((row) => {
    if (row.length <= perRow) return [row];
    const size = Math.ceil(row.length / Math.ceil(row.length / perRow));
    const out: string[][] = [];
    for (let i = 0; i < row.length; i += size) out.push(row.slice(i, i + size));
    return out;
  });
}

export function layout(rows: string[][], width: number, nodeHeight: number) {
  const boxes: Record<string, Box> = {};
  const fitted = fit(rows, width);
  fitted.forEach((row, r) => {
    const cell = width / row.length;
    const w = Math.min(MAX_NODE, cell - GAP);
    row.forEach((node, i) => {
      boxes[node] = {
        x: cell * i + (cell - w) / 2,
        y: TOP + r * (nodeHeight + ROW_GAP),
        w,
        h: nodeHeight,
      };
    });
  });
  return {
    boxes,
    height: TOP + fitted.length * nodeHeight + (fitted.length - 1) * ROW_GAP,
  };
}

/** A curve between two boxes, and where its label goes. */
export function route(a: Box, b: Box) {
  const ax = a.x + a.w / 2;
  const bx = b.x + b.w / 2;
  if (a.y === b.y) {
    // Side by side: over the top, so the label has room at any width.
    const lift = a.y - 40;
    return {
      d: `M ${ax} ${a.y} C ${ax} ${lift}, ${bx} ${lift}, ${bx} ${b.y}`,
      x: (ax + bx) / 2,
      y: a.y - 30,
    };
  }
  const down = b.y > a.y;
  const ay = down ? a.y + a.h : a.y;
  const by = down ? b.y : b.y + b.h;
  const mid = (ay + by) / 2;
  return {
    d: `M ${ax} ${ay} C ${ax} ${mid}, ${bx} ${mid}, ${bx} ${by}`,
    x: (ax + bx) / 2,
    y: mid,
  };
}
