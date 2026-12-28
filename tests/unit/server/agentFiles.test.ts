// @vitest-environment node
import { describe, expect, it } from "vitest";
import { buildAgentFiles } from "../../../server/agentFiles";
import { loadArticles } from "../../../server/articles";

const articles = loadArticles();
const files = buildAgentFiles(articles, Date.parse("2026-01-01T00:00:00Z"));

describe("files for readers without JavaScript", () => {
  it("has every article in the sitemap, llms.txt and as Markdown", () => {
    expect(articles.length).toBeGreaterThan(80);
    for (const article of articles) {
      expect(files["sitemap.xml"]).toContain(`<loc>${article.url}</loc>`);
      expect(files["llms.txt"]).toContain(`(${article.markdownUrl})`);
      const markdown = files[`md/${article.locale}/${article.slug}.md`];
      expect(markdown).toContain(`# ${article.title}`);
      expect(markdown).not.toMatch(/^---/);
    }
  });

  it("does not announce a translation that does not exist", () => {
    expect(files["sitemap.xml"]).toContain("/es/blog/react-solid<");
    expect(files["sitemap.xml"]).not.toContain("/en/blog/react-solid");
  });

  it("dates security.txt a year ahead, as RFC 9116 requires", () => {
    expect(files[".well-known/security.txt"]).toContain(
      "Expires: 2027-01-01T00:00:00.000Z"
    );
  });

  it("keeps crawlers out of the admin", () => {
    expect(files["robots.txt"]).toContain("Disallow: /admin");
  });
});
