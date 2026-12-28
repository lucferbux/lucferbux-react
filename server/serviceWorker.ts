import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";

const PRECACHED = /\.(?:js|css|html|ico|png|svg|woff2)$/;
/** Diagram code is stored on first use; the worker must not store itself. */
const EXCLUDED = /^\/(?:assets\/diagram\/|sw\.js$)/;

/**
 * Path -> cache key for every file the worker stores at install. The names in
 * `/assets/` already carry a content hash. The rest get one as a query, so a
 * changed file has a new key and an unchanged one is not downloaded again.
 */
export function precacheList(dir: string): Record<string, string> {
  const entries = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .map((file) => ({
      file,
      // Encoded, to compare equal to the pathname of a request's URL.
      url: encodeURI(`/${path.relative(dir, file).split(path.sep).join("/")}`),
    }))
    .filter(({ url }) => PRECACHED.test(url) && !EXCLUDED.test(url))
    .sort((a, b) => (a.url < b.url ? -1 : 1))
    .map(({ file, url }) => {
      if (url.startsWith("/assets/")) return [url, url];
      const hash = createHash("sha256").update(readFileSync(file));
      return [url, `${url}?v=${hash.digest("hex").slice(0, 16)}`];
    });
  return Object.fromEntries(entries);
}

export const serviceWorker: Plugin = {
  name: "service-worker",
  apply: "build",
  // After everything, `public/` included, is on disk.
  writeBundle({ dir }) {
    if (!dir) return;
    const source = readFileSync(
      path.resolve(import.meta.dirname, "sw.js"),
      "utf8"
    );
    // A function, because `$` is special in a replacement string.
    const list = JSON.stringify(precacheList(dir));
    writeFileSync(
      path.join(dir, "sw.js"),
      source.replace("__PRECACHE__", () => list)
    );
  },
};
