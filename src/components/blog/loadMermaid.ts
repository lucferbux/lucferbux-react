/**
 * Mermaid's core plus only the diagram types the articles use, each fetched the
 * first time one is drawn. An article with another type fails to render until
 * its `@mermaid-js/diagram-*` package is installed and listed here;
 * `posts.test.ts` draws every article's diagrams, so it says when.
 */
export const DIAGRAMS = [
  {
    id: "flowchart",
    loader: () =>
      import("@mermaid-js/diagram-flowchart").then((m) => m.flowchart),
  },
  {
    id: "sequence",
    loader: () =>
      import("@mermaid-js/diagram-sequence").then((m) => m.sequence),
  },
  {
    id: "state",
    loader: () => import("@mermaid-js/diagram-state").then((m) => m.state),
  },
  {
    id: "class",
    loader: () =>
      import("@mermaid-js/diagram-class").then((m) => m.classDiagram),
  },
  {
    id: "quadrantChart",
    loader: () =>
      import("@mermaid-js/diagram-quadrant").then((m) => m.quadrant),
  },
  {
    id: "timeline",
    loader: () =>
      import("@mermaid-js/diagram-timeline").then((m) => m.timeline),
  },
];

let loading: Promise<typeof import("@mermaid-js/mermaid-base").default> | null =
  null;

/** Its own chunk, fetched only by an article that has a diagram. */
export function loadMermaid() {
  loading ??= import("@mermaid-js/mermaid-base").then(
    async ({ default: mermaid }) => {
      await mermaid.registerPlugins(DIAGRAMS);
      return mermaid;
    }
  );
  // A failed download must not stick: the next diagram tries again.
  loading.catch(() => (loading = null));
  return loading;
}
