import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseFrontmatter } from "../src/utils/parseFrontmatter.ts";
import { LOCALES, type Locale } from "../src/i18n/locales.ts";

export const SITE = "https://lucferbux.dev";

export interface Article {
  slug: string;
  locale: Locale;
  title: string;
  excerpt: string;
  date: string;
  tags: string[];
  url: string;
  markdownUrl: string;
  content: string;
}

/**
 * The blog, read from the Markdown files on disk. Used by the build (sitemap,
 * llms.txt, Markdown copies) and by the MCP function, where netlify.toml's
 * `included_files` ships the same files next to the bundle.
 *
 * The site itself reads them through `src/data/posts.ts`, which relies on
 * Vite's `import.meta.glob` and so cannot run here.
 */
export function loadArticles(root = process.cwd()): Article[] {
  const articles = LOCALES.flatMap((locale) => {
    const folder = join(root, "src/content", locale);
    return readdirSync(folder)
      .filter((file) => file.endsWith(".md"))
      .map((file): Article => {
        const { data, content } = parseFrontmatter(
          readFileSync(join(folder, file), "utf8")
        );
        const text = (key: string) =>
          typeof data[key] === "string" ? data[key] : "";
        const slug = text("slug").replace(/^\//, "");
        return {
          slug,
          locale,
          title: text("title"),
          excerpt: text("excerpt"),
          date: text("date"),
          tags: Array.isArray(data.tags) ? data.tags : [],
          url: `${SITE}/${locale}/blog/${slug}`,
          markdownUrl: `${SITE}/md/${locale}/${slug}.md`,
          content: content.trim(),
        };
      });
  });
  return articles.sort((a, b) => b.date.localeCompare(a.date));
}

/** One article as a self-contained Markdown document. */
export function articleMarkdown(article: Article): string {
  return [
    `# ${article.title}`,
    `Lucas Fernández · ${article.date} · ${article.url}`,
    article.content,
    "",
  ].join("\n\n");
}
