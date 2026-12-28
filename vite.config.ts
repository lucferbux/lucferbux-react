import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";
import { agentFiles } from "./server/agentFiles.ts";
import { serviceWorker } from "./server/serviceWorker.ts";

/**
 * `VITE_FIXTURE_DATA=1` swaps the Firestore data source for the in-memory seed
 * corpus. Aliasing (rather than branching at runtime) guarantees the fixture
 * module and its JSON never reach a production bundle.
 */
const dataSourceImpl =
  process.env.VITE_FIXTURE_DATA === "1"
    ? "./src/data/source/fixture.ts"
    : "./src/data/source/firestore.ts";

/**
 * Content-Security-Policy, injected into the built `index.html` as a <meta>.
 *
 * Build-only: the dev server relies on an inline React refresh preamble. As a
 * <meta> rather than a Netlify header it binds the document but not `/sw.js`,
 * whose runtime image cache must fetch images from any https origin (see the
 * note in netlify.toml). `frame-ancestors` is not honoured in a <meta>, so
 * X-Frame-Options carries that rule.
 *
 * - script-src has no 'unsafe-inline': the build emits no inline script, and
 *   that is what makes an injected <script> or `on*=` attribute inert.
 * - style-src needs 'unsafe-inline': Mermaid injects a <style> per diagram.
 * - img-src allows any https origin: post bodies embed images from dev.to,
 *   GitHub and Firebase Storage, and admins can paste image URLs.
 * - connect-src lists exactly what the Firebase SDK talks to (Firestore,
 *   Storage uploads, email/password Auth and token refresh).
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' https://firestore.googleapis.com https://firebasestorage.googleapis.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com",
  "frame-src https://codepen.io",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "upgrade-insecure-requests",
].join("; ");

const contentSecurityPolicy: Plugin = {
  name: "content-security-policy",
  apply: "build",
  transformIndexHtml: () => [
    {
      tag: "meta",
      attrs: { "http-equiv": "Content-Security-Policy", content: CSP },
      injectTo: "head-prepend",
    },
  ],
};

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    contentSecurityPolicy,
    agentFiles,
    serviceWorker,
  ],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
      "@datasource": path.resolve(import.meta.dirname, dataSourceImpl),
    },
  },
  build: {
    outDir: "dist",
    // "hidden" emits maps for error reporting without advertising them to
    // visitors via a sourceMappingURL comment.
    sourcemap: "hidden",
    rolldownOptions: {
      output: {
        // Mermaid and everything only it pulls in (ELK, Cytoscape, KaTeX, d3…)
        // is ~5 MB across ~90 chunks, loaded by an article that has a diagram.
        // It goes under assets/diagram/ so the service worker can leave it out
        // of what it stores at install and cache it on first use instead.
        chunkFileNames: (chunk) =>
          chunk.moduleIds.length > 0 &&
          chunk.moduleIds.every(
            (id) =>
              id.includes("node_modules") &&
              !/node_modules[\\/](react|react-dom|scheduler|react-router|firebase|@firebase|react-markdown|remark-|rehype-|refractor|prismjs)/.test(
                id
              )
          )
            ? "assets/diagram/[name]-[hash].js"
            : "assets/[name]-[hash].js",
        // Vendor code changes far less often than the app, so separate chunks
        // keep it cached across deploys. Auth and Storage get their own groups
        // so that they stay with the lazily loaded admin instead of riding
        // along with Firestore into every visitor's download.
        //
        // A group also captures its dependencies, so the core group must claim
        // the shared Firebase modules (app, util, component) first — hence the
        // priorities. Otherwise the auth chunk swallows them, Firestore imports
        // from it, and Auth is back in the eager graph.
        codeSplitting: {
          groups: [
            {
              name: "react",
              priority: 30,
              test: /node_modules[\\/](react|react-dom|scheduler|react-router)[\\/]/,
            },
            {
              name: "firebase",
              priority: 20,
              test: /node_modules[\\/](@firebase[\\/](?!auth|storage)|firebase[\\/](?!auth|storage))/,
            },
            {
              name: "firebase-auth",
              priority: 10,
              test: /node_modules[\\/](@firebase[\\/]auth|firebase[\\/]auth)[\\/]/,
            },
            {
              name: "firebase-storage",
              priority: 10,
              test: /node_modules[\\/](@firebase[\\/]storage|firebase[\\/]storage)[\\/]/,
            },
          ],
        },
      },
    },
  },
  server: {
    port: 5173,
  },
});
