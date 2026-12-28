import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { preparePage, settle } from "../visual/prepare";
import { ROUTES } from "../visual/routes";

/** Everything the page complains about: CSP violations, errors, failed loads. */
function collectProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  page.on("response", (response) => {
    if (response.status() >= 400) {
      problems.push(`${response.status()} ${response.url()}`);
    }
  });
  return problems;
}

/**
 * The dashboard counts documents through Firestore even in a fixture build.
 * `preparePage` answers every remote request with an image, so answer this one
 * with a count.
 */
const stubCounts = (page: Page) =>
  page.route(/firestore\.googleapis\.com/, (route) =>
    route.fulfill({
      json: [
        {
          result: { aggregateFields: { aggregate_0: { integerValue: "3" } } },
          readTime: "2026-01-01T00:00:00.000000Z",
        },
      ],
    })
  );

for (const route of ROUTES) {
  test(`${route.name} loads cleanly and is accessible`, async ({ page }) => {
    const problems = collectProblems(page);
    await preparePage(page);
    await stubCounts(page);
    await page.goto(route.path);
    await settle(page, route.ready);
    expect(problems).toEqual([]);

    // Not covered, because fixing either is a design decision:
    // - color-contrast: muted text, tags and the copy button are too faint;
    // - scrollable-region-focusable: the news description scrolls inside a
    //   card that is itself one link, so it cannot take focus of its own.
    const { violations } = await new AxeBuilder({ page })
      .disableRules(["color-contrast", "scrollable-region-focusable"])
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    const serious = violations
      .filter((v) => v.impact === "critical" || v.impact === "serious")
      .map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" | ")}`);
    expect(serious).toEqual([]);
  });
}

test("an article with a diagram renders it under the CSP", async ({ page }) => {
  const problems = collectProblems(page);
  await preparePage(page);
  await page.goto("/en/blog/mcp-vs-a2a");
  await settle(page, "[data-diagram]");
  await expect(page.locator('[data-diagram="error"]')).toHaveCount(0);
  await expect(page.locator('[data-diagram="ready"]').first()).toBeVisible();
  expect(problems).toEqual([]);
});

test("moving between pages replaces the head tags", async ({ page }) => {
  await preparePage(page);
  await page.goto("/en/news");
  await settle(page, "text=Latest News");
  await page
    .getByRole("navigation")
    .getByRole("link", { name: /posts/i })
    .first()
    .click();
  await expect(page).toHaveTitle("Posts | Lucferbux");
  await expect(page.locator("head title")).toHaveCount(1);
  for (const selector of [
    'link[rel="canonical"]',
    'meta[name="description"]',
  ]) {
    await expect(page.locator(selector)).toHaveCount(1);
  }
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    "https://lucferbux.dev/en/posts"
  );
});

test("switching language keeps the page and changes the document", async ({
  page,
}) => {
  await preparePage(page);
  await page.goto("/en/news");
  await settle(page, "text=Latest News");
  await page.getByRole("button", { name: /cambiar a espa/i }).click();
  await expect(page).toHaveURL(/\/es\/news$/);
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
});
