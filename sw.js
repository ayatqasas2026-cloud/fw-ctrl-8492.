/* =========================================================================
 * Service Worker — فاتورتك AI (لوحة الإدارة والتطبيق)
 * يخزّن الملفات الساكنة فقط — يمنع تخزين أي طلبات API أو بيانات حساسة أو توكن
 * ========================================================================= */
'use strict';

const CACHE_VERSION = 'fawateerak-ai-v1.0.1';
const PRECACHE_URLS = [
  './',
  './index.html',
  './admin.html',
  './manifest-admin.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png'
];

const BLOCKED_HOSTS = new Set([
  'script.google.com',
  'script.googleusercontent.com'
]);

const SENSITIVE_QUERY_KEYS = new Set([
  'token',
  'admintoken',
  'pin',
  'secret',
  'auth',
  'password',
  'key',
  'licensekey'
]);

function isSensitiveUrl(url) {
  if (BLOCKED_HOSTS.has(url.hostname.toLowerCase())) {
    return true;
  }
  if (url.pathname.toLowerCase().indexOf('/api/') !== -1) {
    return true;
  }
  for (const key of url.searchParams.keys()) {
    if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
      return true;
    }
  }
  return false;
}

function isCacheableResponse(response) {
  if (!response || !response.ok || response.status !== 200 || response.type !== 'basic') {
    return false;
  }
  const cacheControl = (response.headers.get('Cache-Control') || '').toLowerCase();
  if (cacheControl.indexOf('no-store') !== -1 || cacheControl.indexOf('private') !== -1) {
    return false;
  }
  return true;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then(async (cache) => {
      // تخزين كل ملف على حدة حتى لا يفشل التثبيت إذا كان أحد ملفات الأيقونات غير مرفوع بعد
      await Promise.allSettled(
        PRECACHE_URLS.map(async (assetUrl) => {
          try {
            const req = new Request(assetUrl, { cache: 'reload', credentials: 'same-origin' });
            const res = await fetch(req);
            if (isCacheableResponse(res)) {
              await cache.put(assetUrl, res.clone());
            }
          } catch (_err) {
            // تجاهل المورد غير المتوفر أثناء التثبيت
          }
        })
      );
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_VERSION) {
            return caches.delete(key);
          }
          return Promise.resolve(false);
        })
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;

  // لا نعترض أو نخزّن أي طلب غير GET (مثل POST إلى Google Apps Script)
  if (request.method !== 'GET') {
    return;
  }

  // لا نخزّن أي طلب يحمل ترويسة مصادقة
  if (request.headers.has('Authorization')) {
    return;
  }

  let url;
  try {
    url = new URL(request.url);
  } catch (_err) {
    return;
  }

  // قصر التخزين المؤقت على نفس النطاق وبروتوكول http/https فقط
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return;
  }
  if (url.origin !== self.location.origin) {
    return;
  }
  if (isSensitiveUrl(url)) {
    return;
  }

  const accept = (request.headers.get('Accept') || '').toLowerCase();
  const isNavigation = request.mode === 'navigate' || accept.indexOf('text/html') !== -1;

  if (isNavigation) {
    // الشبكة أولاً لصفحات HTML لضمان وصول التحديثات الأمنية فوراً
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (isCacheableResponse(response)) {
            const copy = response.clone();
            caches.open(CACHE_VERSION).then((cache) => {
              cache.put(request, copy).catch(() => {});
            });
          }
          return response;
        })
        .catch(async () => {
          const cachedExact = await caches.match(request, { ignoreSearch: true });
          if (cachedExact) return cachedExact;
          if (url.pathname.toLowerCase().indexOf('admin.html') !== -1) {
            const cachedAdmin = await caches.match('./admin.html');
            if (cachedAdmin) return cachedAdmin;
          }
          const cachedIndex = await caches.match('./index.html');
          if (cachedIndex) return cachedIndex;
          return new Response('الاتصال غير متوفر حالياً. يُرجى التحقق من الشبكة وإعادة المحاولة.', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' }
          });
        })
    );
    return;
  }

  // الموارد الساكنة (مثل manifest و الأيقونات): الكاش مع تحديث بالخلفية عند توفر الشبكة
  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((response) => {
          if (isCacheableResponse(response)) {
            const copy = response.clone();
            caches.open(CACHE_VERSION).then((cache) => {
              cache.put(request, copy).catch(() => {});
            });
          }
          return response;
        })
        .catch(() => cached || Response.error());

      return cached || networkFetch;
    })
  );
});
