import { expect, test, type Page } from "@playwright/test";

test.use({ serviceWorkers: "allow" });

/** Opens a page and waits until the worker has stored the site. */
async function install(page: Page, path = "/en/terms") {
  await page.goto(path);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (navigator.serviceWorker.controller) return;
    await new Promise((resolve) =>
      navigator.serviceWorker.addEventListener("controllerchange", resolve, {
        once: true,
      })
    );
  });
}

test("the site opens offline, on a page never visited", async ({
  page,
  context,
}) => {
  await install(page);
  await context.setOffline(true);
  await page.goto("/en/blog/react-solid");
  await expect(page.locator("h1")).toContainText("SOLID");
  await page.goto("/es/teaching");
  await expect(page.locator("h1")).toHaveText("Cursos y docencia");
});

test("files for agents come from the network, not from the app", async ({
  page,
}) => {
  await install(page);
  await page.goto("/llms.txt");
  await expect(page.locator("body")).toContainText("# Lucferbux");
  await page.goto("/sitemap.xml");
  await expect(page.locator("#root")).toHaveCount(0);
});

test("diagram code is stored on first use only", async ({ page }) => {
  await install(page);
  const stored = () =>
    page.evaluate(async () => {
      const urls: string[] = [];
      for (const name of await caches.keys()) {
        const keys = await (await caches.open(name)).keys();
        urls.push(...keys.map((k) => k.url));
      }
      return urls.filter((u) => u.includes("/assets/diagram/")).length;
    });
  expect(await stored()).toBe(0);
  await page.goto("/en/blog/mcp-vs-a2a");
  await expect(page.locator('[data-diagram="ready"]').first()).toBeVisible();
  await expect.poll(stored).toBeGreaterThan(0);
});

test("it replaces the previous worker and its caches", async ({ page }) => {
  // The state a returning visitor arrives with: caches left by Workbox, and a
  // stored copy of a file that the new build no longer has.
  await page.goto("/llms.txt");
  await page.evaluate(async () => {
    await caches.open("workbox-precache-v2-http://localhost/");
    await caches.open("images-v2");
    const cache = await caches.open("static-v1");
    await cache.put("/assets/gone-abc.js", new Response("old"));
  });
  await install(page);
  await expect
    .poll(() => page.evaluate(() => caches.keys()))
    .toEqual(["static-v1"]);
  const gone = await page.evaluate(() => caches.match("/assets/gone-abc.js"));
  expect(gone).toBeUndefined();
});
