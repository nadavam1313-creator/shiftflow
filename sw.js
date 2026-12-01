// ShiftFlow service worker — makes the app installable. Network first, so updates always arrive;
// the cache is only a fallback when the phone is offline. Database calls (Supabase) are never cached.
// Every app file is re-checked with the server (no-cache) so a phone never mixes old and new files after an update.
const CACHE = "shiftflow-v2";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(
  caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
));
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    fetch(new Request(req.url, { cache: "no-cache", credentials: "same-origin" })).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req).then((r) => r || caches.match("/shiftflow/")))
  );
});
