import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
      // Tests mock "firebase/firestore" directly, so they exercise the real
      // Firestore data source rather than the fixture one.
      "@datasource": path.resolve(
        import.meta.dirname,
        "./src/data/source/firestore.ts"
      ),
    },
  },
  test: {
    globals: true,
    environment: "jsdom",
    setupFiles: ["./tests/setup.ts"],
    include: ["tests/{unit,integration}/**/*.test.{ts,tsx}"],
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov", "html"],
      include: ["src/**/*.{ts,tsx}", "server/**/*.ts"],
      exclude: ["src/main.tsx", "src/vite-env.d.ts", "src/**/*.d.ts"],
      // A floor just under today's numbers, so coverage cannot slide back
      // unnoticed. Raise it when it rises; do not lower it to pass CI.
      thresholds: { statements: 88, branches: 78, functions: 87, lines: 89 },
    },
    css: true,
  },
});
