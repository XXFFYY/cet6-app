// CET-6 Master Service Worker (Local-First 离线秒开引擎)
const CACHE_NAME = 'cet6-master-cache-v1';
const AUDIO_CACHE_NAME = 'cet6-audio-cache-v1';
const MAX_AUDIO_CACHE_ENTRIES = 1000; // 最多缓存 1000 条音频
const AUDIO_EVICT_BATCH = 100; // 超限时一次清理最旧的条目数
const AUDIO_PROXY_PATH = '/api/audio-proxy';

// 核心预缓存资源列表 (相对路径适配 /files/)
const PRECACHE_ASSETS = [
  './cet6-app.html',
  './apple-touch-icon.png',
  './cet6-icon-192.png',
  './cet6-icon-512.png',
  './cet6-icon.svg',
  './manifest.json'
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(PRECACHE_ASSETS).catch((err) => {
        console.warn('[SW] Precache partial warning:', err);
      });
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME && key !== AUDIO_CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// 音频缓存裁剪：Cache.keys() 按写入顺序返回，超限后删除最旧的一批 (FIFO)
async function trimAudioCache(cache) {
  const keys = await cache.keys();
  if (keys.length <= MAX_AUDIO_CACHE_ENTRIES) return;
  await Promise.all(keys.slice(0, AUDIO_EVICT_BATCH).map((key) => cache.delete(key)));
}

// 音频代理 Cache-First：命中即离线秒播，未命中走网络并异步落盘；断网无缓存时抛出网络错误，前端降级到系统 TTS
async function audioCacheFirst(event, req) {
  const cache = await caches.open(AUDIO_CACHE_NAME);
  const cached = await cache.match(req);
  if (cached) return cached;

  const res = await fetch(req);
  if (res && res.status === 200) {
    event.waitUntil(
      cache.put(req, res.clone())
        .then(() => trimAudioCache(cache))
        .catch(() => {})
    );
  }
  return res;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // 0. 音频反代：Cache-First 持久化 (Range 请求无法安全复用整段缓存，直通网络)
  if (url.origin === self.location.origin && url.pathname === AUDIO_PROXY_PATH) {
    if (!req.headers.has('range')) {
      event.respondWith(audioCacheFirst(event, req));
    }
    return;
  }

  // 1. 其余 API 接口及动态状态直通网络，绝不缓存
  if (url.pathname.startsWith('/api/') || url.pathname.includes('/ask/')) {
    return;
  }

  // 2. 外部第三方协议/跨域请求放行
  if (url.origin !== self.location.origin) {
    return;
  }

  // 3. Stale-While-Revalidate 本地秒开策略
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      // 优先从 Cache 获取 (导航请求兜底到 cet6-app.html)
      let cached = await cache.match(req);
      if (!cached && req.mode === 'navigate') {
        cached = await cache.match('./cet6-app.html') || await cache.match('/files/cet6-app.html');
      }

      // 后台发起网络请求验证更新 (带 ETag 协商)，并刷新缓存
      const networkFetch = fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            cache.put(req, res.clone());
          }
          return res;
        })
        .catch(() => null);

      // 若有本地缓存，0 毫秒立即返回，消除任何网络等待与黑屏
      if (cached) {
        return cached;
      }

      // 无本地缓存时 (首次打开) 等待网络请求
      const liveRes = await networkFetch;
      if (liveRes) return liveRes;

      return new Response('Offline: CET-6 App resource not found in cache.', {
        status: 503,
        statusText: 'Service Unavailable',
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      });
    })
  );
});
