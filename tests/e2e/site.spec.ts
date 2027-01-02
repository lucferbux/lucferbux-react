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
  page.route(/^https:\/\/firestore\.googleapis\.com\//, (route) =>
    route.fulfill({
      json: [
        {
          result: { aggregateFields: { aggregate_0: { integerValue: "3" } } },
          readTime: "2026-01-01T00:00:00.000000Z",
        },
      ],
    })
  );

/** Every WCAG A/AA rule, colour contrast included, plus axe's best practices. */
async function accessibilityProblems(page: Page): Promise<string[]> {
  const { violations } = await new AxeBuilder({ page })
    // The description of a news card scrolls inside a card that is one link,
    // and a link may not contain anything focusable. The arrow keys scroll it
    // instead: see "the arrow keys scroll a news description" below.
    .exclude("a .scroll-mask")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"])
    .analyze();
  return violations.map(
    (v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" | ")}`
  );
}

for (const colorScheme of ["light", "dark"] as const) {
  for (const width of [390, 1280]) {
    test.describe(`${colorScheme} ${width}px`, () => {
      test.use({ colorScheme, viewport: { width, height: 900 } });

      for (const route of ROUTES) {
        test(`${route.name} loads cleanly and is accessible`, async ({
          page,
        }) => {
          const problems = collectProblems(page);
          await preparePage(page);
          await stubCounts(page);
          await page.goto(route.path);
          await settle(page, route.ready);
          expect(problems).toEqual([]);
          expect(await accessibilityProblems(page)).toEqual([]);
          // Nothing sticks out sideways, which on a phone hides it.
          const overflow = await page.evaluate(
            () =>
              document.documentElement.scrollWidth -
              document.documentElement.clientWidth
          );
          expect(overflow).toBe(0);
        });
      }
    });
  }
}

test("the arrow keys scroll a news description", async ({ page }) => {
  await preparePage(page);
  await page.goto("/en/news");
  await settle(page, "text=Latest News");
  const card = page.locator("a:has(.scroll-mask)").first();
  const text = card.locator(".scroll-mask");
  await card.focus();
  await page.keyboard.press("ArrowDown");
  expect(await text.evaluate((e) => e.scrollTop)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test("code that does not fit can be scrolled with the keyboard", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await preparePage(page);
  await page.goto("/en/blog/react-solid");
  await settle(page, "text=SOLID");
  const blocks = await page.locator(".code-blog pre").evaluateAll((all) =>
    all.map((e) => ({
      overflows: e.scrollWidth > e.clientWidth,
      focusable: (e as HTMLElement).tabIndex === 0,
    }))
  );
  expect(blocks.some((b) => b.overflows)).toBe(true);
  expect(blocks.filter((b) => b.overflows !== b.focusable)).toEqual([]);
});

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

/**
 * Every kind of interactive block, in the real build and under the real CSP:
 * the simulators are separate chunks and they set inline styles from React.
 */
test("the interactive blocks of an article work", async ({ page }) => {
  const problems = collectProblems(page);
  await preparePage(page);
  await page.goto("/en/blog/vllm-from-the-inside");
  await settle(page, ".ix-quiz-options");

  const next = page.getByRole("button", { name: "Next step" }).first();
  await next.click();
  await expect(page.getByText("The prompt is cut into blocks")).toBeVisible();

  await page
    .getByRole("button", { name: "Whether the GPU is at 100%" })
    .click();
  await expect(page.getByText("Not quite.").first()).toBeVisible();

  // The larger model does not fit on the card that is chosen at the start.
  await page.getByText("Llama 3.1 70B", { exact: true }).click();
  await expect(
    page.getByText("Requests at once", { exact: true }).first()
  ).toBeVisible();

  expect(problems).toEqual([]);
  expect(await accessibilityProblems(page)).toEqual([]);
});
