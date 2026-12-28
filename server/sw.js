/**
 * The service worker. `server/serviceWorker.ts` fills in the list below and
 * writes the result to `dist/sw.js`; `src/registerServiceWorker.ts` registers
 * it and reloads the page when a new one takes over.
 *
 * - Everything in PRECACHE is stored at install, so the site opens offline.
 *   Only files whose content changed are downloaded on an update.
 * - Page navigations get the stored index.html.
 * - Diagram code (~5 MB) and other images are stored the first time they are
 *   used. Everything else, Firestore included, goes straight to the network.
 */

/** @type {Record<string, string>} path -> cache key, which has the revision */
const PRECACHE = __PRECACHE__;

const STATIC = "static-v1";
const DIAGRAMS = "diagrams-v1";
const IMAGES = "images-v3";
const LIMITS = { [DIAGRAMS]: 150, [IMAGES]: 100 };

const BATCH = 8;
/** Real files rather than app routes, so the network has to answer these. */
const NOT_A_PAGE = /^\/(?:mcp$|md\/|\.well-known\/)|\.(?:txt|xml)$/;
const IMAGE = /\.(?:png|jpg|jpeg|svg|gif|webp)$/i;

const isHtml = (response) =>
  (response.headers.get("content-type") ?? "").startsWith("text/html");

async function store(cache, path, key) {
  // "reload" skips the browser's HTTP cache, which may hold the old version.
  const response = await fetch(path, { cache: "reload" });
  // A missing file can be answered with the app's HTML; never keep that.
  if (!response.ok || (isHtml(response) && path !== "/index.html")) {
    throw new Error(`Cannot precache ${path}: ${response.status}`);
  }
  // A redirected response cannot answer a navigation, so store a plain copy.
  const copy = response.redirected
    ? new Response(response.body, { headers: response.headers })
    : response;
  await cache.put(key, copy);
}

async function install() {
  const cache = await caches.open(STATIC);
  const have = new Set(
    (await cache.keys()).map(({ url }) =>
      url.slice(self.location.origin.length)
    )
  );
  const missing = Object.entries(PRECACHE).filter(([, key]) => !have.has(key));
  for (let i = 0; i < missing.length; i += BATCH) {
    await Promise.all(
      missing.slice(i, i + BATCH).map(([path, key]) => store(cache, path, key))
    );
  }
  await self.skipWaiting();
}

async function activate() {
  // Also removes the caches of the Workbox worker this one replaced.
  const keep = [STATIC, DIAGRAMS, IMAGES];
  for (const name of await caches.keys()) {
    if (!keep.includes(name)) await caches.delete(name);
  }
  const current = new Set(Object.values(PRECACHE));
  const cache = await caches.open(STATIC);
  for (const request of await cache.keys()) {
    if (!current.has(request.url.slice(self.location.origin.length))) {
      await cache.delete(request);
    }
  }
  await self.clients.claim();
}

async function fromPrecache(request, path) {
  const cache = await caches.open(STATIC);
  return (await cache.match(PRECACHE[path])) ?? fetch(request);
}

/** Store a response, dropping the oldest entries beyond the cache's limit. */
async function keepCopy(name, request, response) {
  // An opaque cross-origin response cannot be inspected, only trusted.
  if (response.type !== "opaque" && (!response.ok || isHtml(response))) return;
  const cache = await caches.open(name);
  await cache.put(request, response);
  const keys = await cache.keys();
  const excess = keys.slice(0, Math.max(0, keys.length - LIMITS[name]));
  await Promise.all(excess.map((key) => cache.delete(key)));
}

/** Content-hashed files: a stored copy is never stale. */
async function cacheFirst(event, name) {
  const cached = await (await caches.open(name)).match(event.request);
  if (cached) return cached;
  const response = await fetch(event.request);
  event.waitUntil(
    keepCopy(name, event.request, response.clone()).catch(() => {})
  );
  return response;
}

/** Answer from the cache at once and refresh the copy for next time. */
async function staleWhileRevalidate(event, name) {
  const cached = await (await caches.open(name)).match(event.request);
  const fresh = fetch(event.request).then((response) => {
    event.waitUntil(
      keepCopy(name, event.request, response.clone()).catch(() => {})
    );
    return response;
  });
  if (!cached) return fresh;
  event.waitUntil(fresh.catch(() => {}));
  return cached;
}

self.addEventListener("install", (event) => event.waitUntil(install()));
self.addEventListener("activate", (event) => event.waitUntil(activate()));

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  const local = url.origin === self.location.origin;

  if (local && Object.hasOwn(PRECACHE, url.pathname)) {
    event.respondWith(fromPrecache(request, url.pathname));
  } else if (request.mode === "navigate") {
    if (local && !NOT_A_PAGE.test(url.pathname)) {
      event.respondWith(fromPrecache(request, "/index.html"));
    }
  } else if (local && url.pathname.startsWith("/assets/diagram/")) {
    event.respondWith(cacheFirst(event, DIAGRAMS));
  } else if (IMAGE.test(url.href)) {
    event.respondWith(staleWhileRevalidate(event, IMAGES));
  }
});
