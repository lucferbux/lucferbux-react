import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import * as z from "zod";
import { localizedField } from "../src/i18n/localized.ts";
import { LOCALES } from "../src/i18n/locales.ts";
import { isSafeUrl } from "../src/utils/safeHref.ts";
import {
  SITE,
  articleMarkdown,
  loadArticles,
  type Article,
} from "./articles.ts";
import { readCollection, type Row } from "./firestoreRest.ts";

const MAX_BODY_BYTES = 64 * 1024;

const language = z
  .enum(LOCALES)
  .default("en")
  .describe("Language of the content: en (English) or es (Spanish)");
const limit = z.number().int().min(1).max(50).default(10);

const READ_ONLY = {
  readOnlyHint: true,
  idempotentHint: true,
  destructiveHint: false,
  openWorldHint: false,
};

const text = (value: string) => ({
  content: [{ type: "text" as const, text: value }],
});
const failure = (value: string) => ({ ...text(value), isError: true });

const fold = (value: string) =>
  value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

const day = (value: unknown) => String(value ?? "").slice(0, 10);
const newestFirst = (field: string) => (a: Row, b: Row) =>
  String(b[field] ?? "").localeCompare(String(a[field] ?? ""));
const byImportance = (a: Row, b: Row) =>
  Number(a.importance) - Number(b.importance);

/** `- Label: url` lines for the links that are present and http(s). */
function linkLines(links: [label: string, url: unknown][]): string[] {
  return links
    .filter(([, url]) => typeof url === "string" && isSafeUrl(url))
    .map(([label, url]) => `- ${label}: ${String(url)}`);
}

function extraLinks(row: Row): [string, unknown][] {
  const links = Array.isArray(row.links) ? (row.links as Row[]) : [];
  return links.map((link) => [String(link.label), link.url]);
}

const tagText = (tags: unknown) =>
  Array.isArray(tags) ? tags.join(", ") : String(tags ?? "");

const section = (...lines: (string | false)[]) =>
  lines.filter((line) => line !== false && line !== "").join("\n");

/** How well an article matches: title and tags count more than the body. */
function score(article: Article, words: string[]): number {
  const title = fold(article.title);
  const about = fold(`${article.tags.join(" ")} ${article.excerpt}`);
  const body = fold(article.content);
  let total = 0;
  for (const word of words) {
    const hit =
      (title.includes(word) ? 10 : 0) +
      (about.includes(word) ? 5 : 0) +
      (body.includes(word) ? 1 : 0);
    // Every word has to appear somewhere.
    if (hit === 0) return 0;
    total += hit;
  }
  return total;
}

let articles: Article[] | undefined;
const allArticles = () => (articles ??= loadArticles());

function createServer(): McpServer {
  const server = new McpServer(
    { name: "lucferbux", version: "1.0.0" },
    {
      instructions:
        "Read-only access to lucferbux.dev, the personal site of Lucas Fernández Aragón, software engineer. Find an article with search_articles, then read it in full with read_article. Link people to the page URLs in the results.",
    }
  );

  server.registerTool(
    "search_articles",
    {
      title: "Search articles",
      description:
        "Search the blog's articles, or list the newest when there is no query. Returns title, date, slug, tags, summary and URL. Read one in full with read_article.",
      inputSchema: z.object({
        query: z
          .string()
          .max(200)
          .optional()
          .describe("Words to look for; all of them must appear"),
        tag: z.string().max(50).optional().describe("Only this tag"),
        language,
        limit,
      }),
      annotations: READ_ONLY,
    },
    ({ query, tag, language, limit }) => {
      const words = fold(query ?? "")
        .split(/\s+/)
        .filter(Boolean);
      const found = allArticles()
        .filter((a) => a.locale === language)
        .filter((a) => !tag || a.tags.some((t) => fold(t) === fold(tag)))
        .map((article) => ({ article, score: score(article, words) }))
        .filter((r) => words.length === 0 || r.score > 0)
        // Stable, so equal scores stay newest first.
        .sort((a, b) => b.score - a.score);
      if (found.length === 0) return text("No articles match.");
      return text(
        [
          `${found.length} found, showing ${Math.min(limit, found.length)}.`,
          ...found
            .slice(0, limit)
            .map(({ article: a }) =>
              section(
                `## ${a.title}`,
                `slug: ${a.slug} · ${a.date}`,
                a.tags.length > 0 && `tags: ${a.tags.join(", ")}`,
                a.excerpt,
                a.url
              )
            ),
        ].join("\n\n")
      );
    }
  );

  server.registerTool(
    "read_article",
    {
      title: "Read an article",
      description:
        "The full text of one article, in Markdown, by its slug from search_articles.",
      inputSchema: z.object({ slug: z.string().max(200), language }),
      annotations: READ_ONLY,
    },
    ({ slug, language }) => {
      const versions = allArticles().filter((a) => a.slug === slug);
      const article =
        versions.find((a) => a.locale === language) ?? versions.at(0);
      return article
        ? text(articleMarkdown(article))
        : failure("There is no article with that slug. Use search_articles.");
    }
  );

  /** A tool backed by Firestore, which can be unreachable. */
  const fromDatabase = async (build: () => Promise<string>) => {
    try {
      return text(await build());
    } catch (error) {
      console.error("MCP: Firestore read failed", error);
      return failure("The site's database is not answering. Try again later.");
    }
  };

  server.registerTool(
    "list_news",
    {
      title: "List news",
      description:
        "Announcements, newest first: launches, talks and press, with links.",
      inputSchema: z.object({ language, limit }),
      annotations: READ_ONLY,
    },
    ({ language, limit }) =>
      fromDatabase(async () =>
        [...(await readCollection("intro"))]
          .sort(newestFirst("timestamp"))
          .slice(0, limit)
          .map((row) =>
            section(
              `## ${localizedField(row, "title", language)}`,
              day(row.timestamp),
              localizedField(row, "description", language),
              ...linkLines([["Link", row.url]])
            )
          )
          .join("\n\n")
      )
  );

  server.registerTool(
    "list_projects",
    {
      title: "List projects",
      description:
        "Apps, libraries and other projects, newest first, with tags and links.",
      inputSchema: z.object({
        language,
        limit,
        featured: z.boolean().optional().describe("Only the featured ones"),
      }),
      annotations: READ_ONLY,
    },
    ({ language, limit, featured }) =>
      fromDatabase(async () =>
        (await readCollection("project"))
          .filter((row) => !featured || row.featured === true)
          .sort(newestFirst("date"))
          .slice(0, limit)
          .map((row) =>
            section(
              `## ${localizedField(row, "title", language)}`,
              `${day(row.date)} · ${tagText(row.tags)}`,
              localizedField(row, "description", language),
              ...linkLines([["Project", row.link], ...extraLinks(row)])
            )
          )
          .join("\n\n")
      )
  );

  server.registerTool(
    "get_profile",
    {
      title: "Experience and teaching",
      description:
        "Who Lucas Fernández Aragón is: work experience and courses taught.",
      inputSchema: z.object({ language }),
      annotations: READ_ONLY,
    },
    ({ language }) =>
      fromDatabase(async () => {
        const [work, teaching] = await Promise.all([
          readCollection("team"),
          readCollection("teaching"),
        ]);
        return [
          `# Lucas Fernández Aragón\n${SITE}/${language}`,
          "## Experience",
          ...[...work]
            .sort(byImportance)
            .map((row) =>
              section(
                `### ${localizedField(row, "name", language)}`,
                localizedField(row, "job", language),
                localizedField(row, "description", language)
              )
            ),
          "## Teaching",
          ...[...teaching]
            .sort(byImportance)
            .map((row) =>
              section(
                `### ${localizedField(row, "title", language)}`,
                `${localizedField(row, "institution", language)} · ${String(row.period ?? "")}`,
                localizedField(row, "description", language),
                ...linkLines([
                  ["Course", row.siteUrl],
                  ["Code", row.repoUrl],
                  ...extraLinks(row),
                ])
              )
            ),
        ].join("\n\n");
      })
  );

  return server;
}

const handler = createMcpHandler(createServer);

/**
 * Any origin may call this. The Origin check the MCP spec asks for protects
 * servers that hold something a hostile page could reach through the browser:
 * local ones, or ones with a session. This one has neither, and everything it
 * returns is already public.
 */
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Accept, MCP-Protocol-Version, Mcp-Method, Mcp-Name",
  "Access-Control-Max-Age": "86400",
};

const plain = (status: number, body: string, headers = {}) =>
  new Response(body, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      ...CORS,
      ...headers,
    },
  });

export async function handleMcp(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS });
  }
  if (request.method !== "POST") {
    return plain(
      405,
      `This is an MCP server for AI agents (Streamable HTTP). Add ${SITE}/mcp to an MCP client, or read ${SITE}/llms.txt.\n`,
      { Allow: "POST, OPTIONS" }
    );
  }

  const body = await request.arrayBuffer();
  if (body.byteLength > MAX_BODY_BYTES)
    return plain(413, "Request too large\n");

  const response = await handler.fetch(
    new Request(request.url, {
      method: "POST",
      headers: request.headers,
      body,
    })
  );
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(CORS)) headers.set(name, value);
  return new Response(response.body, { status: response.status, headers });
}
