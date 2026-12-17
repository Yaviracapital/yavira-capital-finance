#!/usr/bin/env node
// Checks the BUILT app's service worker in a real browser (the dev server never registers one): `npm run build && npm run check:pwa`.
// Needs no Firebase: the "not configured" screen is enough to prove registration, caching rules and the offline page.
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require('playwright')
const PORT = 5188
const BASE = `http://127.0.0.1:${PORT}`
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], { stdio: ['ignore', 'pipe', 'pipe'] })
let log = ''
server.stdout.on('data', (d) => (log += d)); server.stderr.on('data', (d) => (log += d))
for (let i = 0; i < 60 && !log.includes('Local'); i++) await new Promise((r) => setTimeout(r, 500))

const results = []
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  -> ${detail}`}`) }
let browser
try {
  browser = await chromium.launch({ channel: 'chromium' }) // the new headless mode: the old one never allows notifications
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  await page.goto(BASE, { waitUntil: 'networkidle' })
  const ready = await page.evaluate(async () => { const reg = await navigator.serviceWorker.ready; return { scope: reg.scope, state: reg.active?.state } })
  check('The service worker registers and activates', ready.state === 'activated' && ready.scope === `${BASE}/`, JSON.stringify(ready))
  await page.reload({ waitUntil: 'networkidle' })
  const cached = await page.evaluate(async () => { const keys = await caches.keys(); const c = await caches.open(keys[0]); return { keys, urls: (await c.keys()).map((r) => new URL(r.url).pathname) } })
  check('The offline page, manifest and icons are cached at install', ['/offline.html', '/manifest.webmanifest', '/brand/yavira-symbol-192.png'].every((u) => cached.urls.includes(u)), cached.urls.join(','))
  check('Built files are cached after first use', cached.urls.some((u) => u.startsWith('/assets/')))
  const apiCached = await page.evaluate(async () => { await fetch('/api/command', { method: 'POST', body: '{}' }).catch(() => undefined); const c = await caches.open((await caches.keys())[0]); return (await c.keys()).some((r) => r.url.includes('/api/')) })
  check('API calls are never cached', !apiCached)
  await ctx.setOffline(true)
  await page.goto(`${BASE}/loans`).catch(() => undefined)
  await page.waitForSelector('h1:has-text("You are offline")', { timeout: 8000 }).then(() => check('Offline, opening any page shows the branded offline page', true), () => check('Offline, opening any page shows the branded offline page', false, 'not shown'))
  await ctx.setOffline(false)
  await page.goto(BASE, { waitUntil: 'networkidle' })
  check('Back online, the app loads normally again', (await page.locator('h1:has-text("You are offline")').count()) === 0)

  // Push notifications with the app CLOSED: close every page of the app, then have the browser deliver a push message to the service worker
  // (the same thing the push service does when Firebase Cloud Messaging sends a reminder) and look at the notification it shows.
  await ctx.grantPermissions(['notifications'], { origin: BASE })
  const finder = await ctx.newPage()
  const cdp = await ctx.newCDPSession(finder)
  const regs = []
  cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => regs.push(...e.registrations))
  await cdp.send('ServiceWorker.enable')
  for (let i = 0; i < 20 && !regs.length; i++) await finder.waitForTimeout(250)
  const reg = regs.find((r) => r.scopeURL === `${BASE}/`)
  await page.close() // Yavira is now closed: only the service worker remains
  check('Found the registered service worker to deliver a push to', !!reg, JSON.stringify(regs))
  const push = (data) => cdp.send('ServiceWorker.deliverPushMessage', { origin: BASE, registrationId: reg.registrationId, data: JSON.stringify(data) })
  const shown = async () => {
    for (let i = 0; i < 40; i++) {
      const sw = ctx.serviceWorkers().find((w) => w.url().endsWith('/sw.js'))
      if (sw) { const list = await sw.evaluate(async () => (await self.registration.getNotifications()).map((n) => ({ title: n.title, body: n.body, tag: n.tag, url: n.data && n.data.url, icon: n.icon, badge: n.badge }))).catch(() => []); if (list.length) return list }
      await finder.waitForTimeout(250)
    }
    return []
  }
  await push({ data: { title: 'Yavira Capital – Pending Collection Reminder', body: 'You have 2 pending collections.\nPending Amount: ₹3,000\nTap to view pending collection tasks.', url: '/collections/pending', tag: 'yavira-pending-collections' }, from: '1', fcmMessageId: 'm1' })
  const first = await shown()
  check('With the app closed, a push message shows the reminder notification (title, amount text, icon)', first.length === 1 && first[0].title === 'Yavira Capital – Pending Collection Reminder' && first[0].body.includes('You have 2 pending collections.') && first[0].body.includes('₹3,000') && first[0].icon.endsWith('/brand/yavira-symbol-192.png'), JSON.stringify(first))
  const badgeInfo = await ctx.request.get(first[0]?.badge ?? BASE).then(async (r) => ({ ok: r.ok(), type: r.headers()['content-type'] }))
  check('The status-bar icon is the one-colour Yavira symbol, served as an image', !!first[0]?.badge?.endsWith('/brand/yavira-notification-badge.png') && badgeInfo.ok && badgeInfo.type === 'image/png', JSON.stringify([first[0]?.badge, badgeInfo]))
  check('Tapping it is set to open the pending-collections screen', first[0]?.url === '/collections/pending', JSON.stringify(first))
  await push({ data: { title: 'Yavira Capital – Pending Collection Reminder', body: 'You have 1 pending collection.', url: '/collections/pending', tag: 'yavira-pending-collections' } })
  await finder.waitForTimeout(1200)
  const second = await shown()
  check('The next hourly reminder replaces the previous one on the phone instead of stacking', second.length === 1 && second[0].body.includes('You have 1 pending collection.'), JSON.stringify(second))
  await push({ notification: { title: 'Plain shape', body: 'Notification-style payload' }, data: { tag: 'other' } })
  await finder.waitForTimeout(1200)
  check('A notification-style push payload is shown too', (await shown()).some((n) => n.title === 'Plain shape'))
} catch (e) {
  check('PWA check ran without an unexpected error', false, e instanceof Error ? e.message.split('\n')[0] : String(e))
} finally {
  await browser?.close()
  server.kill()
}
const failed = results.filter((r) => !r).length
console.log(`\n${results.length - failed}/${results.length} checks passed`)
process.exit(failed ? 1 : 0)
