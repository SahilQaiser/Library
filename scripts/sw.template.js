/* Service worker: lets the app open without a network and serves books saved for offline reading.
   Generated into dist/client/sw.js by scripts/gen-sw.mjs (which fills in PRECACHE and VERSION). */
const VERSION = "__VERSION__";
const PRECACHE = __PRECACHE__;
const SHELL = `shell-${VERSION}`;
const BOOKS = "offline-books"; // book files + covers the person chose to save (never evicted by an update)
const API = "api-cache"; // last good answer for read-only API calls, used only when the network is gone

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => Promise.all(PRECACHE.map((u) => c.add(u).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith("shell-") && k !== SHELL) await caches.delete(k);
    await self.clients.claim();
  })());
});

// try the network, but give up after `ms` so a dead connection ("lie-fi") falls back to what we have
const withTimeout = (p, ms) => new Promise((resolve, reject) => { const t = setTimeout(() => reject(new Error("timeout")), ms); p.then((r) => { clearTimeout(t); resolve(r); }, (e) => { clearTimeout(t); reject(e); }); });

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  const p = url.pathname;

  if ((p.startsWith("/files/") || p.startsWith("/covers/")) && !url.searchParams.has("download")) {
    e.respondWith((async () => {
      const hit = await (await caches.open(BOOKS)).match(p, { ignoreVary: true });
      return hit ?? fetch(req).catch(() => Response.error());
    })());
    return;
  }

  if (p.startsWith("/api/")) {
    if (p.startsWith("/api/admin") || p.startsWith("/api/invite") || p.startsWith("/api/lookup") || p.startsWith("/api/ai-cover") || p.startsWith("/api/guest") || (p.startsWith("/api/auth/") && p !== "/api/auth/me")) return;
    e.respondWith((async () => {
      const cache = await caches.open(API);
      try {
        const res = await withTimeout(fetch(req), 8000);
        if (res.ok) cache.put(req, res.clone());
        return res;
      } catch {
        return (await cache.match(req, { ignoreVary: true })) ?? Response.error();
      }
    })());
    return;
  }

  if (req.mode === "navigate") {
    e.respondWith((async () => {
      const cache = await caches.open(SHELL);
      try {
        const res = await withTimeout(fetch(req), 4000);
        if (res.ok) cache.put("/", res.clone());
        return res;
      } catch {
        return (await cache.match("/", { ignoreVary: true })) ?? Response.error();
      }
    })());
    return;
  }

  // built assets (hashed names never change) and everything else static: cache first, fill on first use
  e.respondWith((async () => {
    const cache = await caches.open(SHELL);
    const hit = await cache.match(req, { ignoreVary: true });
    if (hit) {
      if (!p.startsWith("/assets/")) fetch(req).then((r) => r.ok && cache.put(req, r)).catch(() => {}); // refresh unhashed files quietly
      return hit;
    }
    try {
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return res;
    } catch {
      // offline, blocked or cancelled: answer with a plain network error (say which file) instead of an uncaught exception
      console.warn("Library: couldn't fetch", req.url);
      return Response.error();
    }
  })());
});
