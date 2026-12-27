/**
 * ひとこと（Hitokoto）：Service Worker 离线缓存（联网优先刷新，断网秒回缓存）
 */
const CACHE_NAME = 'shadow-pitch-lab-v35';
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
  './icons/icon.svg',
  './icons/favicon.svg',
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
  './packs/tatoeba/audio/3169535.mp3',
  './packs/tatoeba/audio/3169741.mp3',
  './packs/tatoeba/audio/3714591.mp3',
  './packs/tatoeba/audio/3523976.mp3',
  './packs/tatoeba/audio/2960834.mp3',
  './packs/tatoeba/audio/3562101.mp3',
  './packs/tatoeba/audio/201726.mp3',
  './packs/tatoeba/audio/224884.mp3',
  './packs/tatoeba/audio/171591.mp3',
  './packs/tatoeba/audio/2562842.mp3',
  './packs/tatoeba/audio/4751207.mp3',
  './packs/tatoeba/audio/3643242.mp3',
  './packs/tatoeba/audio/4265918.mp3',
  './packs/tatoeba/audio/2499122.mp3',
  './packs/tatoeba/audio/398975.mp3',
  './packs/tatoeba/audio/4769900.mp3',
  './packs/tatoeba/audio/3024516.mp3',
  './packs/tatoeba/audio/81557.mp3',
  './packs/tatoeba/audio/3454112.mp3',
  './packs/tatoeba/audio/3836789.mp3',
  './packs/tatoeba/audio/3635215.mp3',
  './packs/tatoeba/audio/3698231.mp3',
  './packs/tatoeba/audio/2309936.mp3',
  './packs/tatoeba/audio/2456854.mp3',
  './packs/tatoeba/audio/3615494.mp3',
  './packs/tatoeba/audio/3596349.mp3',
  './packs/tatoeba/audio/2992030.mp3',
  './packs/tatoeba/audio/2993260.mp3',
  './packs/tatoeba/audio/126656.mp3',
  './packs/tatoeba/audio/3023122.mp3',
  './packs/tatoeba/audio/3715087.mp3',
  './packs/tatoeba/audio/3616403.mp3',
  './packs/tatoeba/audio/4272099.mp3',
  './packs/tatoeba/audio/3782782.mp3',
  './packs/tatoeba/audio/4715763.mp3',
  './packs/tatoeba/audio/3652135.mp3',
  './packs/tatoeba/audio/3839688.mp3',
  './packs/tatoeba/audio/2948351.mp3',
  './packs/tatoeba/audio/3569901.mp3',
  './packs/tatoeba/audio/2237946.mp3',
  './packs/tatoeba/audio/78697.mp3',
  './kana/audio/a.mp3',
  './kana/audio/ba.mp3',
  './kana/audio/be.mp3',
  './kana/audio/bi.mp3',
  './kana/audio/bo.mp3',
  './kana/audio/bu.mp3',
  './kana/audio/cha.mp3',
  './kana/audio/chi.mp3',
  './kana/audio/da.mp3',
  './kana/audio/de.mp3',
  './kana/audio/do.mp3',
  './kana/audio/e.mp3',
  './kana/audio/fu.mp3',
  './kana/audio/ga.mp3',
  './kana/audio/ge.mp3',
  './kana/audio/gi.mp3',
  './kana/audio/go.mp3',
  './kana/audio/gu.mp3',
  './kana/audio/ha.mp3',
  './kana/audio/he.mp3',
  './kana/audio/hi.mp3',
  './kana/audio/ho.mp3',
  './kana/audio/i.mp3',
  './kana/audio/ji.mp3',
  './kana/audio/ka.mp3',
  './kana/audio/ke.mp3',
  './kana/audio/ki.mp3',
  './kana/audio/ko.mp3',
  './kana/audio/ku.mp3',
  './kana/audio/ma.mp3',
  './kana/audio/me.mp3',
  './kana/audio/mi.mp3',
  './kana/audio/mo.mp3',
  './kana/audio/mu.mp3',
  './kana/audio/n.mp3',
  './kana/audio/na.mp3',
  './kana/audio/ne.mp3',
  './kana/audio/ni.mp3',
  './kana/audio/no.mp3',
  './kana/audio/nu.mp3',
  './kana/audio/o.mp3',
  './kana/audio/pa.mp3',
  './kana/audio/pe.mp3',
  './kana/audio/pi.mp3',
  './kana/audio/po.mp3',
  './kana/audio/pu.mp3',
  './kana/audio/ra.mp3',
  './kana/audio/re.mp3',
  './kana/audio/ri.mp3',
  './kana/audio/ro.mp3',
  './kana/audio/ru.mp3',
  './kana/audio/sa.mp3',
  './kana/audio/se.mp3',
  './kana/audio/shi.mp3',
  './kana/audio/so.mp3',
  './kana/audio/su.mp3',
  './kana/audio/ta.mp3',
  './kana/audio/te.mp3',
  './kana/audio/to.mp3',
  './kana/audio/tsu.mp3',
  './kana/audio/u.mp3',
  './kana/audio/wa.mp3',
  './kana/audio/wo.mp3',
  './kana/audio/ya.mp3',
  './kana/audio/yo.mp3',
  './kana/audio/yu.mp3',
  './kana/audio/za.mp3',
  './kana/audio/ze.mp3',
  './kana/audio/zo.mp3',
  './kana/audio/zu.mp3',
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
