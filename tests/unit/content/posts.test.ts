// @vitest-environment node
/**
 * Every article in `src/content/` must parse: frontmatter, ```mermaid diagrams,
 * and the ```steps, ```play, ```quiz and ```sim blocks. A broken diagram otherwise only shows up as a fallback
 * box on the live page. Authoring reference: docs/BLOG.md.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { loadMermaid } from "../../../src/components/blog/loadMermaid";
import { parsePlay } from "../../../src/components/blog/interactive/parsePlay";
import { parseQuiz } from "../../../src/components/blog/interactive/parseQuiz";
import { SIM_NAMES } from "../../../src/components/blog/interactive/simNames";
import { parseFrontmatter } from "../../../src/utils/parseFrontmatter";

const CONTENT = resolve(__dirname, "../../../src/content");

const files = readdirSync(CONTENT).flatMap((locale) =>
  readdirSync(join(CONTENT, locale))
    .filter((f) => f.endsWith(".md"))
    .map((f) => ({ locale, file: f, path: join(CONTENT, locale, f) }))
);

function blocks(markdown: string, language: string): string[] {
  const fence = new RegExp(
    "^```" + language + "(?:[ \\t][^\\n]*)?\\n([\\s\\S]*?)^```",
    "gm"
  );
  return Array.from(markdown.matchAll(fence), (m) => m[1]);
}

// With the types the site registers, so one that is not installed fails here.
const mermaid = await loadMermaid();

describe.each(files)("$locale/$file", ({ path }) => {
  const raw = readFileSync(path, "utf8");
  const { data, content } = parseFrontmatter<Record<string, unknown>>(raw);

  it("has the required frontmatter", () => {
    expect(data.slug).toMatch(/^\/[a-z0-9-]+$/);
    expect(data.title).toBeTruthy();
    expect(String(data.date)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  const diagrams = blocks(content, "mermaid");
  if (diagrams.length) {
    it.each(diagrams.map((d, i) => [i + 1, d]))(
      "mermaid diagram %i renders",
      async (i, source) => {
        const { svg } = await mermaid.render(`d${i}`, source as string);
        expect(svg).toContain("<svg");
      }
    );
  }

  const steps = blocks(content, "steps");
  if (steps.length) {
    it("steps blocks have at least two steps", () => {
      for (const block of steps) {
        const lines = block.split("\n").filter((l) => l.trim());
        expect(lines.length).toBeGreaterThanOrEqual(2);
      }
    });
  }

  const plays = blocks(content, "play");
  const quizzes = blocks(content, "quiz");
  const sims = Array.from(
    content.matchAll(/^```sim[ \t]+(\S+)[^\n]*\n([\s\S]*?)^```/gm)
  );
  if (plays.length + quizzes.length + sims.length) {
    it("interactive blocks parse", () => {
      for (const play of plays) {
        const { rows, steps } = parsePlay(play);
        // Node names and states are drawn in small boxes.
        for (const name of rows.flat()) {
          expect(name.length, name).toBeLessThanOrEqual(18);
        }
        for (const state of steps.flatMap((s) => Object.values(s.states))) {
          expect(state.length, state).toBeLessThanOrEqual(22);
        }
      }
      quizzes.forEach(parseQuiz);
      for (const [, name, intro] of sims) {
        expect(SIM_NAMES).toContain(name);
        expect(intro.trim()).not.toBe("");
      }
    });
  }
});
