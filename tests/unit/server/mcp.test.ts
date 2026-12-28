// @vitest-environment node
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import project from "../../../content/seed/project.json";
import { clearCache } from "../../../server/firestoreRest";
import { handleMcp } from "../../../server/mcp";

const ENDPOINT = "https://lucferbux.dev/mcp";

/** Plain JSON -> Firestore's REST encoding. */
function encode(value: unknown): Record<string, unknown> {
  if (value === null) return { nullValue: null };
  if (Array.isArray(value))
    return { arrayValue: { values: value.map(encode) } };
  if (typeof value === "object") return { mapValue: { fields: fields(value) } };
  if (typeof value === "number") return { integerValue: String(value) };
  if (typeof value === "boolean") return { booleanValue: value };
  return { stringValue: value };
}
const fields = (row: object) =>
  Object.fromEntries(Object.entries(row).map(([k, v]) => [k, encode(v)]));

const HOSTILE = {
  title: { en: "Hostile", es: "Hostil" },
  description: { en: "x", es: "x" },
  timestamp: "2030-01-01T00:00:00Z",
  url: "javascript:alert(1)",
};
const ROWS: Record<string, object[]> = {
  project,
  intro: [HOSTILE],
  team: [{ name: { en: "Tech Lead" }, job: { en: "2024" }, importance: 1 }],
  teaching: [{ title: { en: "JS course" }, importance: 1, period: "2024" }],
};

const firestore = vi.fn(async (input: string | URL | Request) => {
  const name = new URL(String(input)).pathname.split("/").pop()!;
  const documents = ROWS[name].map((row) => ({ fields: fields(row) }));
  return Response.json({ documents });
});

async function connect(mode: "auto" | "legacy" = "auto") {
  const client = new Client(
    { name: "test", version: "1" },
    { versionNegotiation: { mode } }
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL(ENDPOINT), {
      fetch: (url, init) => handleMcp(new Request(url, init)),
    })
  );
  return client;
}

async function call(name: string, args: Record<string, unknown> = {}) {
  const client = await connect();
  const result = await client.callTool({ name, arguments: args });
  const [block] = result.content as { type: string; text: string }[];
  return { text: block.text, isError: result.isError === true };
}

describe("MCP server", () => {
  beforeEach(() => {
    clearCache();
    firestore.mockClear();
    vi.stubGlobal("fetch", firestore);
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each(["auto", "legacy"] as const)(
    "offers only read-only tools to a client negotiating %s",
    async (mode) => {
      const { tools } = await (await connect(mode)).listTools();
      expect(tools.map((t) => t.name)).toEqual([
        "search_articles",
        "read_article",
        "list_news",
        "list_projects",
        "get_profile",
      ]);
      for (const tool of tools) {
        expect(tool.annotations).toMatchObject({
          readOnlyHint: true,
          destructiveHint: false,
        });
      }
    }
  );

  it("finds an article and reads it in the language asked for", async () => {
    const found = await call("search_articles", { query: "MCP A2A" });
    expect(found.text).toContain("slug: mcp-vs-a2a");

    const article = { slug: "mcp-vs-a2a" };
    const en = await call("read_article", article);
    const es = await call("read_article", { ...article, language: "es" });
    expect(en.text).toContain("Model Context Protocol");
    expect(en.text).toContain("https://lucferbux.dev/en/blog/mcp-vs-a2a");
    expect(es.text).toContain("https://lucferbux.dev/es/blog/mcp-vs-a2a");
    expect(firestore).not.toHaveBeenCalled();
  });

  it("falls back to the language an article exists in", async () => {
    const { text } = await call("read_article", { slug: "react-solid" });
    expect(text).toContain("https://lucferbux.dev/es/blog/react-solid");
  });

  it("lists newest first, filters by tag and says when nothing matches", async () => {
    const { text } = await call("search_articles", { tag: "MCP", limit: 50 });
    const dates = [...text.matchAll(/^slug: \S+ · (\S+)$/gm)].map((m) => m[1]);
    expect(dates.length).toBeGreaterThan(0);
    expect(dates).toEqual([...dates].sort().reverse());
    expect((await call("search_articles", { query: "zzzqq" })).text).toBe(
      "No articles match."
    );
  });

  it("only looks articles up by slug, never by path", async () => {
    for (const slug of ["../../package", "/etc/passwd", "../en/mcp-vs-a2a"]) {
      expect((await call("read_article", { slug })).isError).toBe(true);
    }
  });

  it("refuses arguments outside the schema", async () => {
    for (const args of [{ limit: 5000 }, { language: "fr" }]) {
      const attempt = await call("search_articles", args).catch(() => null);
      expect(attempt === null || attempt.isError).toBe(true);
    }
  });

  it("reads projects and the profile, one request per collection", async () => {
    const projects = await call("list_projects", { limit: 50 });
    expect(projects.text).toContain("## Embalse San Juan");
    await call("list_projects", { featured: true });
    expect(firestore).toHaveBeenCalledTimes(1);

    const profile = await call("get_profile");
    expect(profile.text).toContain("### Tech Lead");
    expect(profile.text).toContain("### JS course");
  });

  it("leaves out links that are not http(s)", async () => {
    const { text } = await call("list_news");
    expect(text).toContain("## Hostile");
    expect(text).not.toContain("javascript:");
  });

  it("reports a database failure without details, and does not cache it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    firestore.mockResolvedValueOnce(new Response("secret", { status: 500 }));
    const failed = await call("list_news");
    expect(failed.isError).toBe(true);
    expect(failed.text).not.toMatch(/secret|500|Firestore/);
    expect((await call("list_news")).isError).toBe(false);
  });

  it("answers other methods, preflights and oversized bodies", async () => {
    const send = (init: RequestInit) => handleMcp(new Request(ENDPOINT, init));
    const get = await send({ method: "GET" });
    expect(get.status).toBe(405);
    expect(get.headers.get("Allow")).toContain("POST");
    const preflight = await send({ method: "OPTIONS" });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("Access-Control-Allow-Origin")).toBe("*");
    const big = await send({ method: "POST", body: "x".repeat(70_000) });
    expect(big.status).toBe(413);
    const junk = await send({ method: "POST", body: "not json" });
    expect(junk.status).toBeGreaterThanOrEqual(400);
    expect(junk.status).toBeLessThan(500);
  });
});
