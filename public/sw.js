// The shell is the page, its local scripts and styles, and the icon.
// A refresh stores the network copy. An offline open uses that copy.
// /api/ and every other origin are left to the browser, so live data is never stored.

const CACHE = "small-sg-shell";
const SHELL = [
  "/",
  "/index.html",
  "/style.css",
  "/app.js",
  "/bus.js",
  "/bus-load.js",
  "/cameras.js",
  "/carparks.js",
  "/data/camera-names.js",
  "/data/erp-gantries.json",
  "/data/expressway-starts.json",
  "/erp-schedule.js",
  "/erp.js",
  "/ev-charging.js",
  "/favourite-stops.js",
  "/flood-alerts.js",
  "/follow.js",
  "/geo.js",
  "/near.js",
  "/night.js",
  "/pace.js",
  "/planes.js",
  "/rail.js",
  "/replay.js",
  "/ships.js",
  "/sprites.js",
  "/station-crowding.js",
  "/taxis.js",
  "/traffic.js",
  "/travel-times.js",
  "/ui.js",
  "/vehicle-layer.js",
  "/weather-observations.js",
  "/weather.js",
  "/icon.svg",
  "/icon-192.png",
];
const SHELL_SET = new Set(SHELL);

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name)));
    const cache = await caches.open(CACHE);
    for (const req of await cache.keys()) {
      if (!SHELL_SET.has(new URL(req.url).pathname)) await cache.delete(req);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;
  if (!SHELL_SET.has(url.pathname)) return;
  event.respondWith(shell(req));
});

async function shell(req) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(req);
    if (res.ok && res.type === "basic") await cache.put(req, res.clone());
    return res;
  } catch {
    const hit = await cache.match(req);
    if (hit) return hit;
    if (req.mode === "navigate") {
      const home = (await cache.match("/")) || (await cache.match("/index.html"));
      if (home) return home;
    }
    return Response.error();
  }
}
