/* KASANE. service worker — Phase 5.1
 * Scope: the folder this file lives in (registered with scope './'), so other apps on the same
 * GitHub Pages origin are never intercepted. Cache names are prefixed "kasane-wardrobe-shell-"
 * and only those caches are ever deleted. IndexedDB (user data) is never touched by updates. */
const VERSION = '0.5.2';
const PREFIX = 'kasane-wardrobe-shell-';
const CACHE = PREFIX + VERSION;
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/v04-master.css',
  './css/app.css',
  './js/app.js',
  './js/state.js',
  './js/db.js',
  './js/models.js',
  './js/util.js',
  './js/ui.js',
  './js/image.js',
  './js/editor.js',
  './js/garment.js',
  './js/backup.js',
  './js/demo.js',
  './js/outfits.js',
  './js/archive.js',
  './js/insights.js',
  './js/autostyle.js',
  './js/analysis.js',
  './js/engine/color.js',
  './js/engine/rules.js',
  './js/engine/engine.js',
  './js/engine/gaps.js',
  './js/engine/client.js',
  './js/engine/worker.js',
  './js/smartimg.js',
  './js/styleestimate.js',
  './js/zhtw.js',
  './js/vendor/opencc-data/STCharacters.js',
  './js/vendor/opencc-data/TWVariants.js',
  './js/vendor/opencc-data/TWPhrases.js',
  './js/urlimport.js',
  './js/today.js',
  './js/inspire.js',
  './js/aisettings.js',
  './js/ai/manifest.js',
  './js/ai/store.js',
  './js/ai/client.js',
  './js/ai/worker.js',
  './js/ai/vision.js',
  './js/ai/imagenet-map.js',
  './js/weather/weather.js',
  './js/weather/today.js',
  './vendor/onnxruntime-web-1.20.1/ort.wasm.min.mjs',
  './vendor/onnxruntime-web-1.20.1/ort-wasm-simd-threaded.mjs',
  './js/vendor/fflate-0.8.2.esm.js',
  './assets/demo-garments.json',
  './assets/icons/icon.svg',
  './assets/icons/icon-180.png',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const scope = self.registration.scope;
  if (url.origin !== self.location.origin || !req.url.startsWith(scope)) return; // outside our folder
  // AI model / runtime binaries: never precached or runtime-cached here. They are downloaded only after the
  // user agrees, verified (SHA-256) and kept in their own cache by js/ai/store.js.
  if (/\/models\/[^/]+\.onnx$/.test(url.pathname) || /\/vendor\/onnxruntime-web-[^/]+\/[^/]+\.wasm$/.test(url.pathname)) return;
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match('./index.html');
      if (cached) return cached;
      try { return await fetch(req); } catch (_) { return new Response('離線中，且尚未快取 App。', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }); }
    })());
    return;
  }
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(req, { ignoreSearch: true });
    if (cached) return cached;
    try {
      const res = await fetch(req);
      if (res && res.ok && res.type === 'basic') cache.put(req, res.clone());
      return res;
    } catch (e) {
      return new Response('', { status: 504 });
    }
  })());
});
