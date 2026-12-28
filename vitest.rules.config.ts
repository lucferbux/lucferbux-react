import { defineConfig } from "vitest/config";

/**
 * Security-rules tests. They need the Firebase emulators, so they are not part
 * of `npm test`; run them with `npm run test:rules`.
 */
export default defineConfig({
  test: {
    include: ["tests/rules/**/*.test.ts"],
    environment: "node",
    // One emulator, shared state: files must not clear each other's data.
    fileParallelism: false,
  },
});
