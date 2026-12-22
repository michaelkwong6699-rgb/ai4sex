// 知音 Attune service worker: makes the site installable and opens instantly.
// - pages: network first, cached app shell when offline
// - /assets/* (hashed build files): cache first
// - API, media, websocket, widget, manifest: never cached
const SHELL = 'attune-shell-v1';
const ASSETS = 'attune-assets-v1';
const SKIP = /^\/(api|media|ws|widget\.js|sw\.js|manifest\.webmanifest)/;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll([new Request('/', { cache: 'reload' }), '/favicon.svg', '/brand/attune-app-icon-192.png'])).catch(() => {}));
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => ![SHELL, ASSETS].includes(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

async function trim(cache, max) {
  const keys = await cache.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - max))) await cache.delete(k);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || SKIP.test(url.pathname)) return;

  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res.ok) { const c = await caches.open(SHELL); c.put('/', res.clone()); }
        return res;
      } catch {
        return (await caches.match('/')) || new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      }
    })());
    return;
  }

  if (url.pathname.startsWith('/assets/')) {
    e.respondWith((async () => {
      const hit = await caches.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok && !/text\/html/.test(res.headers.get('content-type') || '')) { const c = await caches.open(ASSETS); await c.put(req, res.clone()); trim(c, 80); }
      return res;
    })());
    return;
  }

  // icons, favicon, other static files: serve cached copy, refresh in background
  e.respondWith((async () => {
    const c = await caches.open(SHELL);
    const hit = await c.match(req);
    const net = fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => hit);
    return hit || net;
  })());
});
