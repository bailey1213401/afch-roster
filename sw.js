// 홈 화면 앱(PWA)용. 항상 인터넷의 최신 파일을 먼저 쓰고, 끊겼을 때만 저장본을 보여 줍니다.
// Supabase 등 다른 주소로 가는 요청은 건드리지 않습니다.
const CACHE = 'afch-roster-v2';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  // cache: 'no-cache' = 매번 서버에 "바뀌었나?" 물어봄 (안 바뀌었으면 다시 받지 않음). 올리자마자 모두에게 새 화면이 뜸
  e.respondWith(
    fetch(req, { cache: 'no-cache' })
      .then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: false }).then(r => r || caches.match(req, { ignoreSearch: true })))
  );
});
