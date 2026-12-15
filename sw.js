/* 掼蛋-Lab Service Worker：离线缓存（cache-first，断网可玩） */
const CACHE = 'guandan-lab-v2';

// 全量预缓存：应用运行所需的全部静态资源（不含 tests/、README 等）
const SHELL = [
  './',
  './index.html',
  './styles.css',
  './favicon.svg',
  './manifest.webmanifest',
  './migrate.html',
  './migrate.js',
  './js/app.js',
  './js/ai.js',
  './js/content-renderer.js',
  './js/demos.js',
  './js/game-view.js',
  './js/match-codec.js',
  './js/match-store.js',
  './js/match.js',
  './js/progress.js',
  './js/recording.js',
  './js/review-export.js',
  './js/review-view.js',
  './js/rules-content.js',
  './js/rules-view.js',
  './js/engine/cards.js',
  './js/engine/compare.js',
  './js/engine/identify.js',
  './js/engine/index.js',
  './js/engine/moves.js',
  './js/engine/patterns.js',
  './js/engine/table.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // 逐个添加，用 allSettled 避免单个失败导致整体回滚
    await Promise.allSettled(SHELL.map((url) => cache.add(url)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // 只缓存同源静态资源

  event.respondWith((async () => {
    const hit = await caches.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res && res.status === 200 && res.type === 'basic') {
        const cache = await caches.open(CACHE);
        cache.put(req, res.clone());
      }
      return res;
    } catch (err) {
      // 断网且未缓存：导航请求回退 index.html，其余给离线提示
      if (req.mode === 'navigate') {
        const cachedIndex = await caches.match('./index.html');
        if (cachedIndex) return cachedIndex;
      }
      return new Response('离线且此资源未缓存', { status: 503, statusText: 'Offline' });
    }
  })());
});
