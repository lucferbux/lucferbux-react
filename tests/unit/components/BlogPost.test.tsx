import { describe, it, expect, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";

const { mermaidRender } = vi.hoisted(() => ({
  mermaidRender: vi.fn(async (id: string) => ({
    svg: `<svg data-testid="${id}"></svg>`,
  })),
}));

vi.mock("@mermaid-js/mermaid-base", () => ({
  default: {
    initialize: vi.fn(),
    registerPlugins: vi.fn(async () => {}),
    render: mermaidRender,
  },
}));

import BlogPost from "@/components/blog/BlogPost";
import { LanguageProvider } from "@/i18n/LanguageContext";

function renderPost(content: string, locale: "en" | "es" = "en") {
  return render(
    <MemoryRouter>
      <LanguageProvider locale={locale}>
        <BlogPost title="Post" date="2026-11-13" content={content} />
      </LanguageProvider>
    </MemoryRouter>
  );
}

const fence = "```";

describe("BlogPost", () => {
  it("turns a GitHub alert into a labelled callout", () => {
    const { container } = renderPost("> [!WARNING]\n> Rotate the key.", "es");
    const callout = container.querySelector('[data-callout="warning"]');
    expect(callout).not.toBeNull();
    expect(callout).toHaveTextContent("Atención");
    expect(callout).toHaveTextContent("Rotate the key.");
    expect(callout).not.toHaveTextContent("[!WARNING]");
  });

  it("keeps a plain blockquote as a pull quote", () => {
    const { container } = renderPost("> Just a quote.");
    expect(container.querySelector(".quote-blog")).toHaveTextContent(
      "Just a quote."
    );
    expect(container.querySelector("[data-callout]")).toBeNull();
  });

  it("renders a steps block as an ordered list, with inline code", () => {
    renderPost(
      `${fence}steps loop\nSpecify: Write \`AGENTS.md\` first.\nPlan: Correct the plan.\n${fence}`
    );
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("Specify");
    expect(screen.getByText("AGENTS.md").tagName).toBe("CODE");
    expect(screen.getByText(/Plan → Specify/)).toBeInTheDocument();
  });

  it("frames code with its file name, language and a copy button", () => {
    renderPost(`${fence}ts title="src/api.ts"\nconst a = 1;\n${fence}`, "es");
    expect(screen.getByText("src/api.ts")).toBeInTheDocument();
    expect(screen.getByText("TypeScript")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Copiar código" })
    ).toBeInTheDocument();
  });

  it("renders a Mermaid diagram for both colour schemes", async () => {
    const { container } = renderPost(
      `${fence}mermaid title="Flow"\nflowchart LR\n  A --> B\n${fence}`
    );
    const figure = container.querySelector("[data-diagram]");
    expect(figure).toHaveAttribute("data-diagram", "pending");

    await waitFor(() =>
      expect(figure).toHaveAttribute("data-diagram", "ready")
    );
    expect(container.querySelectorAll(".diagram-svg svg")).toHaveLength(2);
    expect(container.querySelector(".diagram-light svg")).toHaveAttribute(
      "aria-label",
      "Flow"
    );
    expect(mermaidRender).toHaveBeenCalledWith(
      expect.stringMatching(/-light$/),
      "flowchart LR\n  A --> B"
    );
    expect(screen.getByText("Flow")).toBeInTheDocument();
  });

  it("gives section headings an id and an anchor", () => {
    renderPost("## Why it matters");
    const heading = screen.getByRole("heading", { name: /Why it matters/ });
    expect(heading).toHaveAttribute("id", "why-it-matters");
    expect(heading.querySelector("a")).toHaveAttribute(
      "href",
      "#why-it-matters"
    );
  });

  it("keeps links to other articles in the tab and in the language", () => {
    renderPost(
      "[one](/blog/x) [two](#part) [three](https://example.com)",
      "es"
    );
    const one = screen.getByRole("link", { name: "one" });
    expect(one).toHaveAttribute("href", "/es/blog/x");
    expect(one).not.toHaveAttribute("target");
    expect(screen.getByRole("link", { name: "two" })).toHaveAttribute(
      "href",
      "#part"
    );
    const three = screen.getByRole("link", { name: "three" });
    expect(three).toHaveAttribute("target", "_blank");
    expect(three).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("drops script links and raw HTML", () => {
    const { container } = renderPost(
      "[x](javascript:alert(1))\n\n<img src=x onerror=alert(1)><script>alert(1)</script>"
    );
    expect(container.querySelector("script, [onerror]")).toBeNull();
    expect(container.querySelector('a[href^="javascript"]')).toBeNull();
  });

  it("gives headings a linkable, accent-free anchor", () => {
    const { container } = renderPost("## Qué es *esto*");
    expect(container.querySelector("h2#que-es-esto")).not.toBeNull();
  });

  it("embeds only real CodePen links, in a sandbox", () => {
    const { container } = renderPost(
      "https://codepen.io/me/pen/abc\n\nhttps://evil.example/codepen.io/me/pen/abc"
    );
    const frames = container.querySelectorAll("iframe");
    expect(frames).toHaveLength(1);
    expect(frames[0].src).toContain("https://codepen.io/me/embed/abc");
    expect(frames[0]).toHaveAttribute("sandbox");
  });

  it("copies a code block", async () => {
    const user = userEvent.setup();
    renderPost(`${fence}ts\nconst a = 1;\n${fence}`);
    await user.click(screen.getByRole("button", { name: "Copy code" }));
    expect(
      await screen.findByRole("button", { name: "Copied" })
    ).toBeInTheDocument();
  });
});
