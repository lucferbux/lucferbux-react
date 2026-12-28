/**
 * Checks on the production build that no unit test can make. Run after
 * `npm run build`. Each one guards a rule from AGENTS.md that a one-line
 * import would break without any visible symptom.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const failures = [];
const check = (ok, message) => ok || failures.push(message);

const html = readFileSync("dist/index.html", "utf8");
const assets = readdirSync("dist/assets").filter((f) => f.endsWith(".js"));
const code = assets.map((f) => readFileSync(join("dist/assets", f), "utf8"));

const csp = (
  html.match(/Content-Security-Policy" content="([^"]+)"/)?.[1] ?? ""
).replaceAll("&#39;", "'");
const scriptSrc = csp.match(/script-src ([^;]+)/)?.[1];
check(scriptSrc === "'self'", `script-src must be 'self', got: ${scriptSrc}`);
check(csp.includes("object-src 'none'"), "object-src 'none' is missing");
check(
  !/<script(?![^>]*\bsrc=)[^>]*>/.test(html),
  "index.html has an inline script, which the CSP blocks"
);

// A fixture build skips the admin's sign-in, so it must never be published.
check(
  !code.some((c) => c.includes("No fixture data for collection")),
  "This is a fixture build (VITE_FIXTURE_DATA=1): the admin has no sign-in"
);

// What every visitor downloads before anything renders.
const eager = [...html.matchAll(/(?:src|href)="\/assets\/([^"]+\.js)"/g)].map(
  (m) => m[1]
);
check(eager.length > 0, "Found no eager scripts in index.html");
for (const lazy of ["firebase-auth", "firebase-storage", "posts", "BlogPost"]) {
  check(
    !eager.some((f) => f.startsWith(`${lazy}-`)),
    `${lazy} is in every visitor's download; it must stay lazy`
  );
}

if (failures.length > 0) {
  console.error(failures.map((f) => `✗ ${f}`).join("\n"));
  process.exit(1);
}
console.log(`✓ Bundle checks passed (${eager.length} eager scripts)`);
