import type { Plugin } from "vite";
import { LOCALES } from "../src/i18n/locales.ts";
import {
  SITE,
  articleMarkdown,
  loadArticles,
  type Article,
} from "./articles.ts";

const PAGES = ["", "/news", "/posts", "/projects", "/teaching"];
const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

function sitemap(articles: Article[]): string {
  const entry = (path: string, locales: readonly string[], date?: string) =>
    locales.map((locale) => {
      const alternates = locales.map(
        (l) =>
          `<xhtml:link rel="alternate" hreflang="${l}" href="${SITE}/${l}${path}"/>`
      );
      const lastmod = date ? `<lastmod>${date}</lastmod>` : "";
      return `<url><loc>${SITE}/${locale}${path}</loc>${lastmod}${alternates.join("")}</url>`;
    });

  const slugs = new Map<string, Article[]>();
  for (const article of articles) {
    slugs.set(article.slug, [...(slugs.get(article.slug) ?? []), article]);
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...PAGES.flatMap((path) => entry(path, LOCALES)),
    ...[...slugs].flatMap(([slug, versions]) =>
      entry(
        `/blog/${slug}`,
        versions.map((v) => v.locale),
        versions[0].date
      )
    ),
    "</urlset>",
    "",
  ].join("\n");
}

function llmsTxt(articles: Article[]): string {
  const list = (locale: string) =>
    articles
      .filter((a) => a.locale === locale)
      .map((a) => `- [${a.title}](${a.markdownUrl}): ${a.excerpt || a.date}`);

  return [
    "# Lucferbux",
    "> Personal site of Lucas Fernández Aragón, software engineer: articles on agents, Kubernetes, front-end architecture and native apps, plus projects, news and teaching. In English and Spanish.",
    `The site is a client-rendered app, so fetching a page returns no content. Use the Markdown files below, or the read-only MCP server at ${SITE}/mcp (Streamable HTTP, no authentication), which also has the news, projects, experience and teaching.`,
    "## Articles",
    list("en").join("\n"),
    "## Artículos en español",
    list("es").join("\n"),
    "",
  ].join("\n\n");
}

function securityTxt(now: number): string {
  return [
    "Contact: https://github.com/lucferbux/lucferbux-react/security/advisories/new",
    // Required by RFC 9116. Every deploy renews it.
    `Expires: ${new Date(now + YEAR_MS).toISOString()}`,
    "Preferred-Languages: en, es",
    `Canonical: ${SITE}/.well-known/security.txt`,
    "Policy: https://github.com/lucferbux/lucferbux-react/blob/main/SECURITY.md",
    "",
  ].join("\n");
}

const ROBOTS = `User-agent: *
Disallow: /admin

Sitemap: ${SITE}/sitemap.xml
`;

/** Path in `dist/` -> contents, for readers that do not run JavaScript. */
export function buildAgentFiles(
  articles = loadArticles(),
  now = Date.now()
): Record<string, string> {
  return {
    "robots.txt": ROBOTS,
    "sitemap.xml": sitemap(articles),
    "llms.txt": llmsTxt(articles),
    ".well-known/security.txt": securityTxt(now),
    ...Object.fromEntries(
      articles.map((a) => [`md/${a.locale}/${a.slug}.md`, articleMarkdown(a)])
    ),
  };
}

export const agentFiles: Plugin = {
  name: "agent-files",
  apply: "build",
  generateBundle() {
    for (const [fileName, source] of Object.entries(buildAgentFiles())) {
      this.emitFile({ type: "asset", fileName, source });
    }
  },
};
