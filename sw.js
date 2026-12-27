/**
 * ひとこと（Hitokoto）：Service Worker 离线缓存（联网优先刷新，断网秒回缓存）
 */
const CACHE_NAME = 'shadow-pitch-lab-v21';
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/style.css',
  './js/vendor/ts-fsrs-6.0.1.umd.js',
  './js/pitch-core.js',
  './js/demo-synth.js',
  './js/canvas-view.js',
  './js/qr.js',
  './js/curated-sentences.js',
  './js/jp-core.js',
  './js/audio-session.js',
  './js/audio-store.js',
  './js/study-core.js',
  './js/study-store.js',
  './js/app.js',
  './js/jp-ui.js',
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './packs/tatoeba/pack.json',
  './packs/tatoeba/audio/3845893.mp3',
  './packs/tatoeba/audio/3549611.mp3',
  './packs/tatoeba/audio/3623504.mp3',
  './packs/tatoeba/audio/3978901.mp3',
  './packs/tatoeba/audio/3565442.mp3',
  './packs/tatoeba/audio/886077.mp3',
  './packs/tatoeba/audio/1656230.mp3',
  './packs/tatoeba/audio/4517157.mp3',
  './packs/tatoeba/audio/3699925.mp3',
  './packs/tatoeba/audio/3562101.mp3',
  './packs/tatoeba/audio/3169535.mp3',
  './packs/tatoeba/audio/3169741.mp3',
  './packs/tatoeba/audio/3714591.mp3',
  './packs/tatoeba/audio/3523976.mp3',
  './packs/tatoeba/audio/2960834.mp3',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.pathname.includes('/api/')) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});
