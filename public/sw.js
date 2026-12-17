/* Yavira service worker: makes the app installable and fast to reopen, without ever serving stale business data.
 *  - Only same-origin GET requests are handled. Firebase and /api/* are never touched, so figures are always live.
 *  - Built files (/assets/*, hashed names) and brand images: cache first (their names change when their content does).
 *  - Page navigations: network first; if the network is down, the cached offline page.
 * Bump CACHE when this file's behaviour changes; old caches are deleted on activate. */
const CACHE = 'yavira-static-v1'
const PRECACHE = ['/offline.html', '/manifest.webmanifest', '/brand/yavira-symbol-192.png', '/brand/yavira-symbol-512.png']

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()))
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return

  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match('/offline.html')))
    return
  }
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/brand/')) {
    event.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)) }
        return res
      })),
    )
  }
})
