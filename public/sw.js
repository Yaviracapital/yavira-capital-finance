/* Yavira service worker: makes the app installable and fast to reopen, without ever serving stale business data.
 *  - Only same-origin GET requests are handled. Firebase and /api/* are never touched, so figures are always live.
 *  - Built files (/assets/*, hashed names) and brand images: cache first (their names change when their content does).
 *  - Page navigations: network first; if the network is down, the cached offline page.
 *  - Push notifications (pending-collection reminders): the server sends a data-only message; this worker shows it, so it appears even when
 *    Yavira is closed. Tapping it opens (or focuses) the app on the pending-collections screen.
 * Bump CACHE when this file's caching behaviour changes; old caches are deleted on activate. */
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

/* ---------- Push notifications ---------- */
self.addEventListener('push', (event) => {
  let payload = {}
  try { payload = event.data ? event.data.json() : {} } catch (e) { payload = { data: { body: event.data ? event.data.text() : '' } } }
  // Firebase delivers { data: {...} } (and { notification, data } when sent as a notification message): accept either shape.
  const data = payload.data || payload
  const note = payload.notification || {}
  const title = note.title || data.title || 'Yavira Capital'
  event.waitUntil(self.registration.showNotification(title, {
    body: note.body || data.body || '',
    icon: '/brand/yavira-symbol-192.png',
    badge: '/brand/yavira-notification-badge.png', // Android draws the status-bar icon from this image's shape only: it must be one colour on transparent
    tag: data.tag || 'yavira', // same tag: each hourly reminder replaces the previous one instead of piling up
    renotify: true, // ...but still alerts again
    data: { url: data.url || '/collections/pending' },
  }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = new URL((event.notification.data && event.notification.data.url) || '/collections/pending', self.location.origin).href
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) {
      if (new URL(c.url).origin === self.location.origin && 'focus' in c) return c.focus().then((f) => ('navigate' in f ? f.navigate(target) : f))
    }
    return self.clients.openWindow(target)
  }))
})
