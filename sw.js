/* QHSE 360 service worker - app shell + static asset caching only.
 * API traffic is never cached: offline submissions live in IndexedDB.
 * All paths are resolved against the registration scope so the same build
 * works at "/" (LAN server) and "/report360/" (GitHub Pages).
 */
const VERSION = "report360-v100";
const SHELL_CACHE = `${VERSION}-shell`;
const ASSET_CACHE = `${VERSION}-assets`;
const BASE = new URL(self.registration.scope).pathname; // "/" or "/report360/"
const CORE = [
  BASE,
  `${BASE}index.html`,
  `${BASE}manifest.webmanifest`,
  `${BASE}icon.svg`,
  `${BASE}icon-192.png`,
  `${BASE}icon-512.png`,
  `${BASE}assets/logo-qhse360.png`,
  `${BASE}assets/bg/front-bg-desktop.jpg`,
  `${BASE}assets/bg/front-bg-mobile.jpg`,
  `${BASE}assets/bg/plate-1280.webp`,
  `${BASE}front.html`,
  `${BASE}vendor/three-r128.min.js`,
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      await cache.addAll(CORE).catch(() => undefined);
      // Cache the hashed JS/CSS referenced by the current index so the very
      // first install also works offline.
      try {
        const response = await fetch(BASE, { cache: "no-store" });
        if (response.ok) {
          const markup = await response.clone().text();
          await cache.put(BASE, response);
          const matches = Array.from(
            markup.matchAll(/(?:src|href)="([^"]*assets\/[^"]+)"/g),
            (match) => match[1],
          );
          if (matches.length) {
            await cache.addAll([...new Set(matches)]).catch(() => undefined);
          }
        }
      } catch {
        // The next online visit will fill the cache.
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => !key.startsWith(VERSION))
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

async function networkFirst(request) {
  const shell = await caches.open(SHELL_CACHE);
  const url = new URL(request.url);
  try {
    const response = await fetch(request);
    if (response.ok) {
      // Cache each navigation under its own URL (the standalone front page
      // lives at front.html) and keep the app shell under BASE as the SPA
      // offline fallback.
      shell.put(request, response.clone()).catch(() => undefined);
      if (url.pathname === BASE || url.pathname === `${BASE}index.html`) {
        shell.put(BASE, response.clone()).catch(() => undefined);
      }
    }
    return response;
  } catch {
    return (
      (await shell.match(request)) ||
      (await shell.match(BASE)) ||
      (await shell.match(`${BASE}index.html`)) ||
      new Response("SAFE360 is offline. Reopen the app from the home screen.", {
        status: 200,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      })
    );
  }
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    const cache = await caches.open(ASSET_CACHE);
    cache.put(request, response.clone()).catch(() => undefined);
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  // Cross-origin calls (the LAN API when hosted on GitHub Pages) pass through.
  if (url.origin !== self.location.origin) return;
  if (
    url.pathname.startsWith(`${BASE}api/`) ||
    url.pathname === `${BASE}health` ||
    url.pathname.startsWith(`${BASE}docs`) ||
    url.pathname.startsWith(`${BASE}openapi`)
  ) {
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request));
    return;
  }

  if (
    url.pathname.startsWith(`${BASE}assets/`) ||
    url.pathname.startsWith(`${BASE}vendor/`) ||
    url.pathname === `${BASE}manifest.webmanifest` ||
    url.pathname === `${BASE}icon.svg` ||
    url.pathname === `${BASE}icon-192.png` ||
    url.pathname === `${BASE}icon-512.png`
  ) {
    event.respondWith(cacheFirst(request));
  }
});
