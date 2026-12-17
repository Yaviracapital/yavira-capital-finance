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
  browser = await chromium.launch()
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
} catch (e) {
  check('PWA check ran without an unexpected error', false, e instanceof Error ? e.message.split('\n')[0] : String(e))
} finally {
  await browser?.close()
  server.kill()
}
const failed = results.filter((r) => !r).length
console.log(`\n${results.length - failed}/${results.length} checks passed`)
process.exit(failed ? 1 : 0)
