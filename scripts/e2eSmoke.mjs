#!/usr/bin/env node
// Real-browser smoke test of the main money flow through the actual UI, against the Firebase emulators.
// Run:  npm run e2e:smoke      (needs Java for the emulators and a Chromium; not part of CI)
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')
const PORT = 5199
const BASE = `http://127.0.0.1:${PORT}`
const DOMAIN = 'login.yavira-capital-finance.internal'
const PASSWORD = 'Smoke-Test-Pass-1'

initializeApp({ projectId: 'demo-yavira-capital' })
async function seed(username, role, extra = {}) {
  const user = await getAuth().createUser({ email: `${username}@${DOMAIN}`, password: PASSWORD, displayName: username })
  const now = new Date().toISOString()
  await getFirestore().collection('profiles').doc(user.uid).set({ id: user.uid, username, full_name: `${username} user`, role, phone: null, active: true, last_login_at: null, created_at: now, updated_at: now, created_by: null, deleted_at: null, deleted_by: null, must_change_password: false, ...extra })
}
await seed('admin', 'DB_Admin'); await seed('manager', 'Manager'); await seed('staff', 'Staff', { must_change_password: true })

const vite = spawn('npx', ['vite', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], {
  env: { ...process.env, VITE_FIREBASE_API_KEY: 'smoke', VITE_FIREBASE_AUTH_DOMAIN: 'demo-yavira-capital.firebaseapp.com', VITE_FIREBASE_PROJECT_ID: 'demo-yavira-capital', VITE_FIREBASE_APP_ID: '1:0:web:0', VITE_USE_FIREBASE_EMULATOR: 'true' },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let serverLog = ''
vite.stdout.on('data', (d) => (serverLog += d)); vite.stderr.on('data', (d) => (serverLog += d))
for (let i = 0; i < 60 && !serverLog.includes('Local'); i++) await new Promise((r) => setTimeout(r, 500))

const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  -> ${detail}`}`) }
let browser
try {
  browser = await chromium.launch()
  const newPage = async () => { const ctx = await browser.newContext(); const p = await ctx.newPage(); p.setDefaultTimeout(15000); return p }
  const login = async (p, user, pass = PASSWORD) => { await p.goto(BASE); await p.fill('#username', user); await p.fill('#password', pass); await p.click('button:has-text("Sign in")') }

  // 1. Staff: forced password change on first login
  let p = await newPage()
  await login(p, 'staff')
  await p.waitForSelector('text=Set your password')
  check('Staff with a setup code is forced to the Change Password screen', true)
  await p.fill('#np', 'MyOwn-Password-9'); await p.fill('#cp', 'MyOwn-Password-9'); await p.click('button:has-text("Save password")')
  await p.waitForSelector('text=Please sign in with your new password')
  check('After choosing a password Staff is signed out with a clear notice', true)
  await login(p, 'staff', 'MyOwn-Password-9')
  await p.waitForSelector('text=Welcome')
  check('Staff signs in again with the NEW password', true)
  const stale = await newPage()
  await login(stale, 'staff', PASSWORD)
  await stale.waitForSelector('text=Incorrect Login ID or password')
  check('The old one-time setup code no longer works', true)
  await p.goto(`${BASE}/customers`)
  await p.waitForSelector('h1:has-text("Customers")')
  check('E-2: Staff sees NO "Add customer" button', (await p.locator('text=Add customer').count()) === 0)
  await p.goto(`${BASE}/customers/new`)
  await p.waitForSelector('text=Not allowed')
  check('E-2: Staff is blocked from the add-customer route', true)

  // 2. Manager: customer -> loan (preview, confirm)
  const m = await newPage()
  await login(m, 'manager')
  await m.waitForSelector('text=Welcome')
  await m.goto(`${BASE}/customers/new`)
  await m.fill('#name', 'Smoke Customer'); await m.fill('#mobile', '9876543210'); await m.click('button:has-text("Save customer")')
  await m.waitForSelector('h1:has-text("Smoke Customer")')
  check('Manager creates a customer (CUST-000001)', (await m.textContent('body')).includes('CUST-000001'))
  await m.goto(`${BASE}/loans/new`)
  await m.selectOption('#customerId', { label: 'Smoke Customer (CUST-000001)' })
  await m.fill('#loanAmount', '30000'); await m.fill('#interestAmount', '6000'); await m.fill('#installments', '3')
  await m.click('button:has-text("Preview schedule")')
  await m.waitForSelector('text=Schedule preview')
  check('Preview shows total repayment 36,000', (await m.textContent('body')).includes('36,000.00'))
  await m.fill('[aria-label="Amount 1"]', '10000.00'); await m.fill('[aria-label="Amount 2"]', '10000.00')
  check('Editing amounts to a wrong sum blocks confirmation', await m.locator('button:has-text("Confirm and create loan")').isDisabled())
  await m.fill('[aria-label="Amount 3"]', '16000.00')
  await m.click('button:has-text("Confirm and create loan")')
  await m.waitForSelector('h1:has-text("LOAN-000001")')
  check('Loan LOAN-000001 is created from the edited schedule', (await m.textContent('body')).includes('16,000.00'))
  const loanUrl = m.url()

  // 3. Staff records a payment on that loan; receipt appears
  await p.goto(loanUrl)
  await p.waitForSelector('h1:has-text("LOAN-000001")')
  check('Staff cannot see "Delete loan"', (await p.locator('text=Delete loan').count()) === 0)
  await p.locator('button:has-text("Record payment")').first().click()
  await p.fill('#payAmount', '4000')
  await p.click('button:has-text("Save payment")')
  await p.waitForSelector('text=Payment Receipt')
  const receiptText = await p.textContent('body')
  check('Receipt RCPT-000001 shows outstanding 36,000 -> 32,000', receiptText.includes('RCPT-000001') && receiptText.includes('36,000.00') && receiptText.includes('32,000.00'))
  await p.goto(loanUrl)
  await p.waitForSelector('text=Outstanding')
  check('Loan page now shows partial status and 32,000 outstanding', (await p.textContent('body')).includes('32,000.00') && (await p.locator('.badge-warn').count()) > 0)
  await p.goto(`${BASE}/`)
  await p.waitForSelector('text=Outstanding')
  check('Dashboard shows outstanding 32,000', (await p.textContent('body')).includes('32,000.00'))

  // 4. Overpayment is refused with a readable message
  await p.goto(loanUrl)
  await p.waitForSelector('h1:has-text("LOAN-000001")')
  await p.locator('button:has-text("Record payment")').first().click()
  await p.fill('#payAmount', '999999')
  await p.click('button:has-text("Save payment")')
  await p.waitForSelector('text=exceeds the remaining amount')
  check('Overpayment is refused with a clear message', true)

  // 5. DB_Admin reverses it
  const a = await newPage()
  await login(a, 'admin')
  await a.waitForSelector('text=Welcome')
  await a.goto(loanUrl)
  await a.waitForSelector('h1:has-text("LOAN-000001")')
  a.on('dialog', (d) => d.accept())
  await a.locator('button:has-text("Reverse")').click()
  await a.waitForSelector('text=No payments yet')
  check('DB_Admin reverses the payment; outstanding returns to 36,000', (await a.textContent('body')).includes('36,000.00'))

  // 6. Expenses and the cash ledger
  await m.goto(`${BASE}/cash-ledger`)
  await m.waitForSelector('h1:has-text("Cash ledger")')
  await m.selectOption('#kind', 'owner_capital')
  await m.fill('#entryAmount', '100000'); await m.fill('#entryDescription', 'Opening capital')
  await m.click('button:has-text("Save entry")')
  const seen70 = await m.waitForSelector('text=70,000.00', { timeout: 8000 }).then(() => true, () => false)
  check('Manager records owner capital; Business Cash shows 100000 - loan 30000 = 70,000', seen70, (await m.textContent('body')).replace(/\s+/g, ' ').slice(0, 300))
  await m.goto(`${BASE}/expenses`)
  await m.waitForSelector('h1:has-text("Expenses")')
  await m.waitForSelector('text=Office Rent') // starter categories seeded on first visit
  check('Starter expense categories are seeded on first visit by a Manager', true)
  const s2 = await newPage()
  await login(s2, 'staff', 'MyOwn-Password-9')
  await s2.waitForSelector('text=Welcome')
  await s2.goto(`${BASE}/expenses/new`)
  await s2.waitForSelector('h1:has-text("Add expense")')
  await s2.selectOption('#categoryId', { label: 'Office Rent' })
  await s2.fill('#amount', '2500'); await s2.fill('#description', 'Smoke rent')
  await s2.click('button:has-text("Save expense")')
  await s2.waitForSelector('text=Smoke rent')
  check('Staff can add an expense, but sees no Edit/Delete actions', (await s2.locator('text=Edit').count()) === 0 && (await s2.locator('button:has-text("Delete")').count()) === 0)
  await s2.goto(`${BASE}/cash-ledger`)
  await s2.waitForSelector('text=Not allowed')
  check('Staff is blocked from the cash ledger', true)
  await m.goto(`${BASE}/cash-ledger`)
  await m.waitForSelector('h1:has-text("Cash ledger")')
  const seen675 = await m.waitForSelector('text=67,500.00', { timeout: 8000 }).then(() => true, () => false)
  check('Cash ledger reflects the Staff expense: 70,000 - 2,500 = 67,500', seen675, (await m.textContent('body')).replace(/\s+/g, ' ').slice(0, 300))

  // 7. Owner drawing and its reversal
  await m.goto(`${BASE}/cash-ledger`)
  await m.waitForSelector('h1:has-text("Cash ledger")')
  await m.waitForSelector('text=67,500.00')
  await m.selectOption('#kind', 'owner_drawing')
  await m.fill('#entryAmount', '10000'); await m.fill('#entryDescription', 'Owner drawing for travel')
  await m.click('button:has-text("Save entry")')
  const seen575 = await m.waitForSelector('text=57,500.00', { timeout: 8000 }).then(() => true, () => false)
  check('Owner drawing of 10,000 lowers Business Cash to 57,500', seen575)
  await m.reload()
  await m.waitForSelector('text=Owner drawing for travel')
  check('A Manager sees the manual entry but no Reverse button', (await m.locator('button:has-text("Reverse")').count()) === 0)
  a.removeAllListeners('dialog')
  a.on('dialog', (d) => d.accept('entered by mistake'))
  await a.goto(`${BASE}/cash-ledger`)
  await a.waitForSelector('text=Owner drawing for travel')
  await a.locator('tr:has-text("Owner drawing for travel") button:has-text("Reverse")').click()
  await a.waitForSelector('tr:has-text("Owner drawing for travel") .badge:has-text("reversed")')
  const back675 = await a.waitForSelector('text=67,500.00', { timeout: 8000 }).then(() => true, () => false)
  check('DB_Admin reverses the drawing; Business Cash returns to 67,500', back675)

  // 8. User management through the UI
  await a.goto(`${BASE}/users/new`)
  await a.waitForSelector('h1:has-text("Add user")')
  await a.fill('#fullName', 'New Helper'); await a.fill('#username', 'helper1'); await a.selectOption('#role', 'Staff')
  await a.click('button:has-text("Create user")')
  await a.waitForSelector('.setup-code')
  const issued = (await a.textContent('.setup-code')).trim()
  check('DB_Admin creates a user and is shown a 10-character one-time code', /^[A-HJ-NP-Z2-9]{10}$/.test(issued), issued)
  const h = await newPage()
  await login(h, 'helper1', issued)
  await h.waitForSelector('text=Set your password')
  check('The new user signs in with the code and is forced to choose a password', true)
  await m.goto(`${BASE}/users/new`)
  await m.waitForSelector('h1:has-text("Add user")')
  check('A Manager can only pick the Staff role when adding a user', (await m.locator('#role option').count()) === 1)
  await m.goto(`${BASE}/users`)
  await m.waitForSelector('text=New Helper')
  check('A Manager sees the user list but no Manage links', (await m.locator('a:has-text("Manage")').count()) === 0)
  await a.goto(`${BASE}/users`)
  await a.waitForSelector('text=New Helper')
  await a.locator('tr:has-text("New Helper") a:has-text("Manage")').click()
  await a.waitForSelector('button:has-text("Reset password")')
  await a.click('button:has-text("Delete user")')
  await a.waitForSelector('h1:has-text("Users")')
  check('DB_Admin deletes the user; they disappear from the list', (await a.locator('tr:has-text("New Helper")').count()) === 0)

  // 9. Audit log screen
  await a.goto(`${BASE}/audit-logs`)
  await a.waitForSelector('h1:has-text("Audit log")')
  await a.waitForSelector('text=Created loan LOAN-000001 for ₹30,000.00')
  check('Audit log shows the loan creation in plain language', true)
  const body = await a.textContent('body')
  check('Audit log shows the payment and its reversal, and who did them', body.includes('Recorded payment RCPT-000001 of ₹4,000.00') && body.includes('Reversed payment RCPT-000001') && body.includes('staff user') && body.includes('admin user'))
  await a.selectOption('#module', 'collections')
  await a.waitForFunction(() => !document.body.textContent.includes('Created loan LOAN-000001'))
  check('Filtering by area "Payments" hides the other entries', (await a.textContent('body')).includes('Recorded payment RCPT-000001'))
  await a.locator('tr:has-text("Recorded payment RCPT-000001") button:has-text("Details")').click()
  await a.waitForSelector('tr.audit-detail >> text=payment_amount')
  check('Details shows exactly which fields were set', (await a.textContent('tr.audit-detail')).includes('4000.00'))
  await a.fill('#search', 'zzz-no-such-thing')
  await a.waitForSelector('text=No entries match')
  check('Search with no match says so', true)
  await m.goto(`${BASE}/audit-logs`)
  await m.waitForSelector('h1:has-text("Audit log")')
  check('A Manager can read the audit log', true)
  await s2.goto(`${BASE}/audit-logs`)
  await s2.waitForSelector('text=Not allowed')
  check('Staff cannot open the audit log', true)
} catch (e) {
  check('smoke run completed without an unexpected error', false, e instanceof Error ? e.message.split('\n')[0] : String(e))
} finally {
  await browser?.close()
  vite.kill()
}
const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
if (failed.length) { console.log(serverLog.split('\n').slice(-15).join('\n')); process.exit(1) }
