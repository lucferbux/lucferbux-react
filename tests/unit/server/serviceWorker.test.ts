import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { precacheList } from "../../../server/serviceWorker";

let dir: string;
const write = (file: string, content = file) => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), content);
};

beforeEach(() => (dir = mkdtempSync(path.join(tmpdir(), "sw-"))));
afterEach(() => rmSync(dir, { recursive: true }));

describe("precacheList", () => {
  it("lists the site's files, without diagrams, maps, text or itself", () => {
    for (const file of [
      "index.html",
      "sw.js",
      "llms.txt",
      "images/a b.svg",
      "assets/index-abc.js",
      "assets/index-abc.js.map",
      "assets/diagram/flow-abc.js",
    ]) {
      write(file);
    }
    const list = precacheList(dir);
    expect(Object.keys(list)).toEqual([
      "/assets/index-abc.js",
      "/images/a%20b.svg",
      "/index.html",
    ]);
    // Already hashed by name, so the key is the path itself.
    expect(list["/assets/index-abc.js"]).toBe("/assets/index-abc.js");
  });

  it("changes a file's key only when its content changes", () => {
    write("index.html", "one");
    write("favicon.svg", "same");
    const before = precacheList(dir);
    write("index.html", "two");
    const after = precacheList(dir);
    expect(after["/index.html"]).not.toBe(before["/index.html"]);
    expect(after["/favicon.svg"]).toBe(before["/favicon.svg"]);
  });
});
