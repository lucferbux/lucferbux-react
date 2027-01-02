# AGENTS.md — Lucferbux Personal Website

> Single source of truth for AI coding agents working in this repo.
> `CLAUDE.md` and `.github/copilot-instructions.md` are thin pointers at this file — keep the
> content here so they can't drift.

## Project Description

Personal website and PWA for Lucas Fernández Aragón (`lucferbux.dev`), built with Vite +
React 19 as a single-page application. Displays news, blog posts, projects, teaching material
and a résumé section. Dynamic data lives in Cloud Firestore; blog posts are static Markdown
files loaded at build time. Includes a Firebase Auth-protected admin section for CRUD on the
Firestore collections.

## Tech Stack

| Layer                  | Technology                                                                         |
| ---------------------- | ---------------------------------------------------------------------------------- |
| Build                  | Vite 8 (Rolldown), Node 24 (`.nvmrc`)                                              |
| UI                     | React 19, TypeScript 6 (strict)                                                    |
| Styling                | Tailwind CSS v4 (CSS-based `@theme` config — there is **no** `tailwind.config.js`) |
| Routing                | React Router v8 (import from `react-router`; `react-router-dom` is gone)           |
| Backend                | Firebase JS SDK v13 (modular imports only)                                         |
| Database               | Cloud Firestore                                                                    |
| Auth                   | Firebase Authentication (email/password)                                           |
| Blog                   | react-markdown + remark-gfm + rehype-prism-plus                                    |
| Unit/integration tests | Vitest 5 + React Testing Library                                                   |
| Visual regression      | Playwright (`tests/visual/`)                                                       |
| PWA                    | Own service worker (`server/sw.js`), manifest in `public/`                         |
| CI                     | GitHub Actions (`ci.yml`, `security.yml`)                                          |
| **Deploy**             | **Netlify** (`netlify.toml`) — _not_ Firebase Hosting                              |

---

## ⚠️ Landmines

Read this section before changing anything. Each item has bitten someone.

### 1. Tailwind breakpoints are redefined

`src/styles/globals.css` overrides the entire default scale:

```
xs 450 · sm 550 · md 650 · lg 750 · xl 1000 · 2xl 1234 · 3xl 1440 · 4xl 2500
```

`sm:` / `md:` / `lg:` / `xl:` mean **nothing like stock Tailwind**. Any snippet copied from
Tailwind docs, another project, or a model's memory will target the wrong viewport. Always
check the token list before writing a responsive class.

### 2. The codebase is desktop-first

~216 `max-*` usages versus ~84 min-width ones, plus ~35 one-off arbitrary breakpoints
(`max-[870px]`, `max-[948px]`, `min-[1700px]`, …). Roughly 25 distinct thresholds in a site
that declares 8. When editing responsive behaviour, match the surrounding direction — mixing
`max-` and `min-` in the same component produces overlap bugs that only appear at one width.

### 3. Home sections are fixed-height with `overflow-hidden`

`NewsSectionHome` (`h-[1000px]`), `PostsProjectSection` (`h-[1150px]`), `AboutMeSection`
(`h-[1000px]`), `Footer` (`h-[440px] pt-[250px]`) — each a `relative` box that must exactly
contain both its content and an absolutely-positioned stack of wave SVGs. **Adding content
does not grow the section; it clips silently.** If content must grow, the height ladder at
every breakpoint has to grow with it.

### 4. `MockupAnimation` is the most fragile component in the repo

`src/components/animations/MockupAnimation.tsx` has seven overlapping `max-[Npx]`
scale/translate rules in source order plus seven absolutely-positioned floating PNGs. The
declared intent and the actual cascade already diverge at small widths. Do not refactor it
casually; verify against the visual baseline at every width.

### 5. Dark mode is three cooperating mechanisms

There is **no `.dark` class and no toggle** — it is `prefers-color-scheme` only, implemented
three ways at once:

1. `dark:` utilities (~71 occurrences),
2. raw `@media (prefers-color-scheme: dark)` blocks in `globals.css` and `blog.css`,
3. CSS `content:` URL swaps to separate `-dark.svg` wave assets.

Changing one without the others desyncs the page. Introducing a manual theme toggle means
rewriting all three — treat it as its own project.

### 6. Firestore collection names are legacy and misleading

| UI concept    | Firestore collection |
| ------------- | -------------------- |
| News          | `intro`              |
| Posts         | `patent`             |
| Projects      | `project`            |
| Work / Résumé | `team`               |
| Teaching      | `teaching`           |

### 7. Bilingual field convention

Historically: **bare field = Spanish, `_en` suffix = English** (`title` / `title_en`).
Current target shape is nested per-locale objects: `{ title: { en, es } }`.
`src/utils/localized.ts` reads **both**, so legacy documents keep working. Never read
`item.title_en` directly in a component — go through the resolver.

### 8. Queries are descriptors, not `QueryConstraint[]`

`useFirestoreCollection(path, query)` takes a serializable `QueryDescriptor`
(`{ where?, orderBy?, limit? }` — see `src/data/source/types.ts`), **not** Firebase
constraint objects:

```ts
useFirestoreCollection<News>("intro", {
  orderBy: [["timestamp", "desc"]],
  limit: 6,
});
```

This is what lets the hook depend on the query honestly and re-subscribe when it changes. An
earlier version took `QueryConstraint[]`, which is a fresh object identity every render, so
it pinned its deps to `[collectionPath]` behind an `eslint-disable` and silently ignored
runtime query changes. Do not reintroduce raw constraints at call sites.

### 9. Prettier does not touch `src/content/`

The blog articles are authored prose. Prettier reflows their paragraphs **and reformats the
code samples inside fenced blocks**, which both edits the teaching material and changes the
rendered page height. `src/content` is in `.prettierignore`; keep it there.

### 10. `npm run preview` is served by a stale service worker

The service worker answers from its stored copy of the site, so after a
rebuild the browser keeps serving the **previous** bundle until the worker
updates. Verifying a change against `npm run preview` will silently show you the
old code. Either clear it first:

```js
(await navigator.serviceWorker.getRegistrations()).forEach((r) =>
  r.unregister()
);
(await caches.keys()).forEach((k) => caches.delete(k));
```

or use the visual suite, whose Playwright config sets `serviceWorkers: "block"`.

**In production this used to be permanent, not just a local annoyance.** The
registration was once a bare `register('/sw.js')`, and
`index.html` is precached — so a returning visitor got the previous build's HTML
pointing at the previous build's assets, with nothing to tell the page to
refresh. `src/registerServiceWorker.ts` replaces it: `updateViaCache: "none"`,
an `update()` on load, on an interval and on tab focus, and a reload when a
_new_ worker takes control. If you are debugging a report of
"the site is showing an old version", start there.

### 11. Deploying the rules before granting the admin claim locks you out

`firestore.rules` and `storage.rules` require an `admin` custom claim. Run
`npm run set-admin -- <email>` **before** `npm run deploy:rules`, and sign out and
in again afterwards — the claim only reaches the browser with a fresh token.

### 12. Never set a `background-color` on `html`

`body` is the canvas painter (`globals.css`). Giving `html` a background makes it paint the
entire viewport, including overscroll and everything below a short page's content. This was
tried in `70d92b1` and reverted in `88b2d24`. Safari also never reaches `html` while `body`
has a background, so it does not even achieve what it was for — see the page-tint notes
before touching `index.html`, `SEO.tsx` or the body background.

### 13. The navigation is two components switched at 650px, and the tint is the canvas

- `Header` — `absolute`, transparent, scrolls away with the page. It must not be in flow: the
  wave backgrounds are positioned from the top of `<main>`.
- `TabBar` — the phone's navigation, a fixed glass capsule at the bottom. `Layout` renders
  **either** the header or the tab bar from `useMediaQuery("(width < 650px)")`, never both.
- **The browser tint is `body`'s background**, not an element. On the public site the canvas
  is the colour of the page top (`--nav-from`: gold on the landing, teal elsewhere) and the
  pale page background lives on `.page-canvas`, the wrapper `Layout` renders. That is what
  shows behind the iPhone status bar, in Safari's toolbar and in the rubber-band bounce.
  `.page-canvas` needs its `isolation: isolate`, or the negative-z-index waves paint under it.

Do not bring back a fixed element at the top of the public pages to carry the tint. Safari
samples such an element (it must be opaque, full width, hit-testable and reach ~6px below the
top edge) and then holds the colour until it samples again; a strip that came and went left
the status bar pale over a gold page for a few frames on every partial scroll. The admin's
always-present fixed header still works that way and is fine. The story is in the "Page tint"
comment in `globals.css`; `tests/visual/page-tint.spec.ts` guards both.

The same 650px switches the spacing variables in `globals.css`: `--chrome-top` (header height
plus the status-bar inset; just the inset on a phone), `--page-gap`, and `--tabbar-clearance`
(what the footer leaves free under its last line). Pages take their top padding from the
`pt-page` utility and tune it with `[--page-gap:…]` — do not go back to hardcoded `pt-[150px]`.
If you change the breakpoint, change it in both `Layout.tsx` and `globals.css`.

### 14. The visual suite cannot see `backdrop-filter`

Playwright's headless Chromium computes `backdrop-filter` but does not paint it, so every
baseline shows glass as a flat tint. That hid a real bug for months: the build kept only the
`-webkit-` declaration and Chrome shipped with no blur at all. In `.glass-panel` the prefixed
declaration must come **first**. To check blur, use a real browser
(`chromium.launch({ channel: "chrome" })`), not the suite.

### 15. The Content-Security-Policy is a build-time `<meta>`, not a header

`vite.config.ts` injects it into the built `index.html` (`apply: "build"` — the dev server
needs an inline React refresh preamble, so `npm run dev` runs without it). `npm run preview`
and the visual suite **do** run under it. The other security headers (HSTS, `nosniff`,
`X-Frame-Options`, `Permissions-Policy`, COOP) are in `netlify.toml`.

It is a `<meta>` on purpose: as a header it would also bind `/sw.js`, and the service
worker's runtime image cache fetches cross-origin images, which `connect-src` would then
have to allow from everywhere.

When something stops loading in production, check the console for a CSP violation first:

- a new **API origin** (another Firebase product, analytics, an embed) goes in `connect-src`
  or `frame-src`;
- **never add `'unsafe-inline'` or `'unsafe-eval'` to `script-src`** — the build emits no
  inline script, and that is what makes injected markup inert;
- a Firebase Auth popup/redirect sign-in would need the auth domain in `frame-src` and a
  relaxed `Cross-Origin-Opener-Policy`.

External links that come from Firestore render through `safeHref()`
(`src/utils/safeHref.ts`), which drops anything that is not `http(s):`/`mailto:` — React
still renders `javascript:` URLs. Use it for any new link field.

### 16. The bundle is split, and three imports would quietly undo it

`routes.tsx` lazy-loads the admin, the article page and the legal pages; the listing pages
stay eager so moving between them never shows a fallback. Vendor code is grouped in
`vite.config.ts` (`react`, `firebase`, `firebase-auth`, `firebase-storage`). A visitor
downloads ~870 KB of JS instead of one ~2 MB chunk. Check `<link rel="modulepreload">` in
`dist/index.html` after touching any of these:

- **`src/firebase.ts` is app + Firestore only.** Auth is `src/firebaseAuth.ts`, Storage is
  `src/firebaseStorage.ts`. Importing either from public code puts that SDK back in every
  visitor's download. Tests mock all three modules.
- **`src/data/posts.ts` imports every article body eagerly.** Only lazily loaded code (the
  blog page, the admin) may import it.
- **The admin routes are static paths built from `data/schema/keys.ts`, not a lazy
  `/admin/*` tree.** React Router ranks `/:lang/news` above `/admin/*`, so `/admin/news`
  would render the public 404. `/admin/:collection` would tie with it.

---

## Directory Structure

```
├── netlify.toml              # Deploy config: SPA redirect + cache headers (the live one)
├── firebase.json             # Firestore/Storage rules + indexes (hosting block is legacy)
├── firestore.rules           # Public read, authenticated write
├── storage.rules             # Public read, authenticated write
├── vite.config.ts            # Vite + React + Tailwind + own build plugins
├── vitest.config.ts          # Unit/integration tests (jsdom, aliases, coverage thresholds)
├── playwright.config.ts      # Visual regression config
├── eslint.config.js          # ESLint 9 flat config (TS + React + jsx-a11y)
├── server/                   # Node code: MCP server, sitemap/llms.txt/Markdown generator
├── netlify/functions/mcp.mts # Thin Netlify entry for server/mcp.ts
├── src/
│   ├── main.tsx              # React entry point
│   ├── App.tsx               # BrowserRouter + routes
│   ├── routes.tsx            # Route definitions (locale-prefixed public + admin)
│   ├── firebase.ts           # Firebase init (app, db, auth, storage)
│   ├── i18n/                 # LocaleProvider, useT, typed en/es dictionaries
│   ├── components/
│   │   ├── admin/            # Auth guard + schema-driven CollectionEditor
│   │   ├── animations/       # MockupAnimation — see Landmine 4
│   │   ├── backgrounds/      # Wave SVG stacks (WaveHero, WaveBody, …)
│   │   ├── blog/             # BlogPost markdown renderer, CodePenEmbed
│   │   │   └── interactive/  # play / quiz / sim blocks; each simulator is its own chunk
│   │   ├── buttons/ cards/ common/ home/ layout/ news/ posts/ projects/ terms/ text/
│   ├── content/{en,es}/      # Markdown blog posts (YAML frontmatter)
│   ├── data/
│   │   ├── menuData.ts footerData.ts
│   │   ├── source/           # QueryDescriptor + Firestore/fixture data sources
│   │   ├── model/            # TypeScript interfaces
│   │   └── schema/           # CollectionSchema descriptors driving the admin
│   ├── hooks/                # useFirestoreCollection, useAuth, useActiveSection, useMediaQuery
│   ├── styles/               # globals.css (@theme + dark mode), blog.css, blog-interactive.css
│   └── utils/                # parseFrontmatter, localized
├── tests/
│   ├── setup.ts  unit/  integration/
│   └── visual/               # Playwright specs; __screenshots__ is gitignored
├── content/seed/             # Bilingual Firestore seed JSON — the content source of
│                             # truth, and the fixture data for tests and the
│                             # visual baseline. One corpus, three consumers.
├── scripts/                  # seed, set-admin, generate-banners, upload-banners
└── public/                   # favicons, PWA icons, images, wave SVGs
```

---

## Coding Conventions

### TypeScript

- Strict mode. No `any` — use `unknown` or proper generics.
- `export default function ComponentName()` for components; props `interface` above it.

### Components

- Functional only. `cx` (`src/utils/cx.ts`) for conditional classes (there is **no** `tailwind-merge`, so
  conflicting utilities resolve by CSS source order, not intent).

### Tailwind v4

- All theme config lives in `src/styles/globals.css` `@theme` blocks.
- Prefer utilities over `@apply`.
- Prefer the `@theme` tokens over hardcoded `style={{ background: "rgba(66,66,66,0.3)" }}`.
  That literal is the legacy "glass" colour and appears in several older components; new code
  should use the card tokens.

### Firebase (modular SDK)

- Always `import { getFirestore } from "firebase/firestore"`. Never compat or namespace imports.
- `useFirestoreCollection(collectionName, constraints)` — real-time subscription.
- `useAuth()` → `{ user, loading, error, signIn, signOut }`.
- Writes use `setDoc` with deterministic slug IDs where the schema says `idFrom: "slug"`, so
  the admin and `scripts/seed-firestore.mjs` agree on document identity.

### i18n

- All user-facing strings go through `useTranslation()` against the typed dictionaries in `src/i18n/`.
  A missing key is a compile error.
- Firestore text goes through `pick()` in `src/utils/localized.ts`.
- Dates format with `Intl.DateTimeFormat(locale)` — never raw frontmatter strings.

### Testing

Four suites, all in `tests/` (not co-located). All of them run in CI:

| Command              | What it proves                                                           |
| -------------------- | ------------------------------------------------------------------------ |
| `npm test`           | Units and pages in jsdom, with Firebase mocked. Coverage has a floor.    |
| `npm run test:e2e`   | Every route in Chromium under the production CSP: no errors, axe passes. |
| `npm run test:rules` | `firestore.rules` / `storage.rules` on the emulators (needs Java 21+).   |
| `npm run visual`     | Pixels, against a local baseline; in CI, against the target branch.      |

`npm run check:bundle`, after a build, guards the CSP and the lazy chunks (landmines 15, 16).

- **Any change to a rules file needs a test in `tests/rules/`.** Mocked tests cannot see rules: the
  admin's Delete button was denied for months while its unit test passed.
- Use `vi.hoisted()` for mock variables referenced in `vi.mock()` factories, and mock Firebase
  modules at the top of the file **before** importing the component under test.
- **A PR that changes how the site looks fails `visual` on purpose.** Check its `visual-report`
  artifact, add the `visual-ok` label and re-run the job.
- axe checks every page in both schemes at two widths, colour contrast and heading order included.
  A box that scrolls needs `ScrollRegion` (or `useScrollRegion`), or a keyboard cannot reach it.
- Render through `renderWithProviders` (`tests/helpers/render.tsx`): router + language.
- Shared fixtures come from `src/data/fixtures/`.
- MSW is **not** used — it cannot usefully intercept Firestore's WebChannel transport.

---

## Build & Run

```bash
npm install
npm run dev              # Dev server on :5173
npm run dev:fixtures     # Dev server with VITE_FIXTURES=1 (no Firebase credentials needed)
npm run build            # tsc --noEmit && vite build → dist/
npm run preview
npm test                 # Vitest
npm run test:coverage
npm run test:e2e         # Browser suite, production CSP
npm run test:rules       # Security rules, on the Firebase emulators
npm run visual           # Visual regression against your local baseline
npm run visual:baseline  # (Re)generate the baseline — required on a fresh clone
npm run lint
npm run type-check
npm run format
npm run format:check
```

## Agents: MCP server and Markdown

The site renders in the browser, so an agent that fetches a page gets an empty `<div>`. Two ways
in, both built from the same Markdown and Firestore data as the site:

- **`https://lucferbux.dev/mcp`** — MCP over Streamable HTTP, no authentication. Tools:
  `search_articles`, `read_article`, `list_news`, `list_projects`, `get_profile`. Code in
  `server/mcp.ts`, on the official SDK; `netlify/functions/mcp.mts` only adds the path and a rate
  limit (60 requests a minute per IP).
- **Static files written at build** by `server/agentFiles.ts`: `/llms.txt`, `/sitemap.xml`,
  `/robots.txt`, `/.well-known/security.txt`, and every article at `/md/{en,es}/<slug>.md`.

Rules for changing it:

- **Read-only, and no credentials.** It reads Firestore anonymously over REST, so the security
  rules bound what it can return. Never give it the Admin SDK or a service account.
- Articles come from disk: `included_files` in `netlify.toml` ships `src/content` with the function.
- A new article needs nothing: it appears in all of these on the next build.
- `server/` is not in the browser bundle. Do not import it from `src/`.

Try it with `claude mcp add --transport http lucferbux https://lucferbux.dev/mcp`.

## Deployment

Two providers, split by concern:

| What                     | Where                                                               |
| ------------------------ | ------------------------------------------------------------------- |
| Site hosting             | **Netlify** — project `lucferbux-webpage`, config in `netlify.toml` |
| Domain                   | `https://lucferbux.dev` (pointed at Netlify)                        |
| Firestore, Storage, Auth | **Firebase** — project `lucferbux-web-page`                         |

**Pushing to `main` deploys the site.** Netlify builds `npm run build` and
publishes `dist/`. There is no deploy workflow in `.github/workflows/`, and the
Firebase Hosting site on the same project is unused — do not add a `hosting`
block back to `firebase.json` or the site ends up served from two places.

`.github/workflows/ci.yml` runs `npm ci --ignore-scripts` → registry signature check →
format → lint → type-check → coverage → build on push and PR.

`.github/workflows/security.yml` runs gitleaks over the full history, OSV-Scanner on the lockfile and, on PRs, dependency review.
It also runs weekly, so a new advisory against an unchanged dependency still surfaces.
CodeQL runs as the repository's code-scanning default setup (extended query suite), not
from a workflow — GitHub rejects workflow CodeQL results while default setup is enabled.
Results are in the repository's **Security** tab. Every action is pinned to a commit SHA;
Dependabot (`.github/dependabot.yml`) bumps both npm packages and those pins.

**A PR fails only on vulnerabilities it introduces** (OSV-Scanner's PR mode and dependency
review). `main` and the weekly run scan the whole tree, with OSV-Scanner and `npm audit`. Do not
put a whole-tree audit back on PRs: with two advisories open, each Dependabot PR fixes one and
fails on the other, so none can merge. That blocked every update from mid-November to the end of
December 2026.

**The package manager is npm, not Bun, on purpose.** Measured in December 2026: Bun installs in
1 s instead of 7 s, but builds take the same time, Vitest does not run on Bun's runtime, and
Dependabot has no security updates for Bun. Nor is there a Bun equivalent of `npm audit
signatures`. `.npmrc` holds back releases younger than three days (`min-release-age`), like the
Dependabot cooldown; override it with `--min-release-age=0` for an urgent fix.

OSV-Scanner reads `osv-scanner.toml`: each ignored advisory carries a reason and an
`ignoreUntil` date, after which the scan fails again until someone re-checks it. Never ignore
one without both.

**Dependabot PRs merge themselves.** `.github/workflows/dependabot-auto-merge.yml` approves
patch and minor updates (security fixes included) and enables auto-merge. `main` requires
the `build`, `e2e`, `rules`, `visual`, `Secret scan (gitleaks)` and `OSV-Scanner / osv-scan`
checks, so GitHub merges only once they pass, and a broken update stays open. A major is
approved too when it fixes a high or critical advisory; any other gets a comment and waits
for a person. Dependabot rebases its own PRs when they conflict, so do not push to a Dependabot
branch: it stops rebasing one that someone else has touched. An auto-merge deploys the site
like any other merge to `main`. Majors that cannot land yet are in the `ignore` list in
`dependabot.yml`, each with its blocker.

Dependency install scripts are off: `package.json` `allowScripts` denies the two packages
that have one, and nothing needs them. Approve a new one with
`npm install-scripts approve <pkg>` only after reading what it runs.

Firestore and Storage rules deploy separately, and **the order matters**:

```bash
npm run set-admin -- <your-email>   # grant the admin custom claim FIRST
npm run deploy:rules                # firestore rules + indexes + storage rules
```

Run `npm run test:rules` before deploying them. The rules require `request.auth.token.admin == true`. Deploying them before the
claim exists denies every write, including from the admin UI. The claim only
reaches the browser after a fresh sign-in.

Environment variables (`.env`, see `.env.example`):
`VITE_FIREBASE_API` (note: not `_API_KEY`), `VITE_FIREBASE_AUTH_DOMAIN`,
`VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`,
`VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`.
Optional: `VITE_FIXTURES=1` to run entirely off local fixtures.
