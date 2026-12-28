import { defineConfig, devices } from "@playwright/test";

const PORT = 4174;

/**
 * Behaviour in a real browser, against a production build under its real CSP.
 * Unlike the visual suite it needs no baseline, so it runs in CI.
 *
 * It builds with fixture data into its own folder, so it never leaves a
 * fixture build (whose admin has no sign-in) in `dist/`.
 */
export default defineConfig({
  testDir: "./tests/e2e",
  outputDir: "./test-results/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  use: {
    ...devices["Desktop Chrome"],
    baseURL: `http://localhost:${PORT}`,
    locale: "en-US",
    timezoneId: "UTC",
    serviceWorkers: "block",
    trace: "retain-on-failure",
  },
  webServer: {
    command: `npx vite build --outDir dist-e2e && npx vite preview --outDir dist-e2e --port ${PORT} --strictPort`,
    env: { VITE_FIXTURE_DATA: "1" },
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
