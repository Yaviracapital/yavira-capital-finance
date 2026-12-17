#!/usr/bin/env node
// Real-browser smoke test of the main money flow through the actual UI, against the Firebase emulators.
// Run:  npm run e2e:smoke      (needs Java for the emulators and a Chromium; not part of CI)
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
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
// Optional: SHOTS_DIR=/some/dir npm run e2e:smoke also saves full-page screenshots of every screen at desktop, tablet and phone widths.
const SHOTS = process.env.SHOTS_DIR
const VIEWPORTS = { desktop: { width: 1440, height: 900 }, tablet: { width: 820, height: 1180 }, mobile: { width: 390, height: 844 } }
async function shoot(page, name, vps = Object.keys(VIEWPORTS)) {
  if (!SHOTS) return
  // Size the viewport to the whole page instead of using fullPage, so sticky/fixed parts (sidebar, bottom bar) are drawn as a user sees them.
  for (const vp of vps) {
    await page.setViewportSize(VIEWPORTS[vp]); await page.waitForTimeout(350)
    const h = await page.evaluate(() => Math.max(document.documentElement.scrollHeight, innerHeight))
    await page.setViewportSize({ width: VIEWPORTS[vp].width, height: Math.min(h, 6000) }); await page.waitForTimeout(250)
    await page.screenshot({ path: `${SHOTS}/${vp}-${name}.png` })
  }
  await page.setViewportSize(VIEWPORTS.desktop)
}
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
  await shoot(p, 'auth-set-password')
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
  const receiptUrl = p.url()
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
  await a.locator('button:has-text("Reverse")').click()
  await a.keyboard.press('Escape')
  check('Escape closes the confirmation without reversing anything', (await a.locator('.modal').count()) === 0 && (await a.locator('td:has-text("RCPT-000001")').count()) > 0)
  await a.locator('button:has-text("Reverse")').click()
  await a.click('.modal button:has-text("Reverse payment")')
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
  await a.goto(`${BASE}/cash-ledger`)
  await a.waitForSelector('text=Owner drawing for travel')
  await a.locator('tr:has-text("Owner drawing for travel") button:has-text("Reverse")').click()
  check('Reversing a ledger entry asks for a reason before anything happens', await a.locator('.modal button:has-text("Reverse entry")').isDisabled())
  await a.fill('#dlg-input', 'entered by mistake')
  await a.click('.modal button:has-text("Reverse entry")')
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
  await a.click('.modal button:has-text("Delete user")')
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

  // 10. Reports and exports
  await m.goto(`${BASE}/reports`)
  await m.waitForSelector('h1:has-text("Reports")')
  check('Reports index lists the 7 reports', (await m.locator('a.report-card').count()) === 7)
  await m.goto(`${BASE}/reports/loans`)
  await m.waitForSelector('td:has-text("LOAN-000001")')
  check('Loans report shows the loan with outstanding 36,000', (await m.textContent('tr:has-text("LOAN-000001")')).includes('36,000.00'))
  const [download] = await Promise.all([m.waitForEvent('download'), m.click('button:has-text("Download Excel")')])
  const bytes = readFileSync(await download.path())
  const asText = bytes.toString('latin1')
  check('Excel download is a real .xlsx (zip) containing the loan code and the outstanding as a number', bytes.slice(0, 2).toString() === 'PK' && download.suggestedFilename().endsWith('.xlsx') && asText.includes('LOAN-000001') && asText.includes('36000'), download.suggestedFilename())
  await m.goto(`${BASE}/reports/outstanding`)
  await m.waitForSelector('td:has-text("LOAN-000001")')
  check('Outstanding report lists the loan', true)
  await m.goto(`${BASE}/reports/dues`)
  await m.waitForSelector('td:has-text("Smoke Customer")')
  check('Dues report (today) lists the installment due today: 10,000', (await m.textContent('tr:has-text("Smoke Customer")')).includes('10,000.00'))
  await m.selectOption('#view', 'overdue')
  await m.waitForSelector('text=Nothing is overdue')
  check('Overdue view is empty when nothing is past due', true)
  await m.goto(`${BASE}/reports/payments`)
  await m.waitForSelector('text=No payments in this period')
  check('Payments report excludes the reversed payment', true)
  await m.goto(`${BASE}/reports/collection-summary`)
  await m.waitForSelector('text=Scheduled')
  await m.waitForSelector('text=Customers to follow up')
  check('Collection summary shows this month\'s scheduled amount and the customer to follow up', (await m.textContent('body')).includes('10,000.00') && (await m.textContent('body')).includes('Smoke Customer'))
  await m.goto(`${BASE}/reports/expenses`)
  await m.waitForSelector('td:has-text("Smoke rent")')
  check('Expenses report shows the Staff expense and its category total', (await m.textContent('body')).includes('2,500.00') && (await m.textContent('body')).includes('Office Rent'))
  await m.goto(`${BASE}/reports/customers`)
  await m.waitForSelector('td:has-text("Smoke Customer")')
  check('Customers report shows the customer with 1 loan', (await m.textContent('tr:has-text("Smoke Customer")')).includes('36,000.00'))
  await s2.goto(`${BASE}/reports/loans`)
  await s2.waitForSelector('td:has-text("LOAN-000001")')
  check('Staff can open reports', true)

  // 11. Penalties, WhatsApp buttons, cash ledger export
  await m.goto(loanUrl)
  await m.waitForSelector('h1:has-text("LOAN-000001")')
  await m.locator('tr:has-text("₹16,000.00") button:has-text("Set")').first().click()
  await m.fill('#dlg-input', '300')
  await m.click('.modal button:has-text("Save penalty")')
  await m.waitForSelector('text=Penalties recorded')
  const loanText = await m.textContent('body')
  check('A Manager records a penalty of 300; it is shown but outstanding stays 36,000', loanText.includes('Penalties recorded') && loanText.includes('300.00') && loanText.includes('36,000.00'))
  await s2.goto(loanUrl)
  await s2.waitForSelector('h1:has-text("LOAN-000001")')
  check('Staff sees the penalty but has no Set/Edit button', (await s2.locator('button:has-text("Set")').count()) === 0 && (await s2.textContent('body')).includes('300.00'))
  // The test network cannot reach wa.me, so capture the link the app asks the browser to open instead of following it.
  await m.evaluate(() => { window.__opened = []; window.open = (u) => { window.__opened.push(String(u)); return {} } })
  await m.click('button:has-text("Send on WhatsApp")')
  const waUrl = decodeURIComponent((await m.evaluate(() => window.__opened))[0] ?? '')
  check('Loan "Send on WhatsApp" opens a chat link to the customer (+91) with the loan details', waUrl.includes('wa.me/919876543210') && waUrl.includes('LOAN-000001') && waUrl.includes('36,000.00'), waUrl.slice(0, 120))
  await m.goto(`${BASE}/reports/dues`)
  await m.waitForSelector('td:has-text("Smoke Customer")')
  const href = decodeURIComponent((await m.locator('a:has-text("WhatsApp")').first().getAttribute('href')) ?? '')
  check('Dues report has a per-customer WhatsApp reminder addressed to the customer', href.includes('wa.me/919876543210') && href.includes('Smoke Customer') && href.includes('10,000.00'), href.slice(0, 160))
  await m.goto(`${BASE}/cash-ledger`)
  await m.waitForSelector('h1:has-text("Cash ledger")')
  await m.waitForSelector('button:has-text("Download Excel")')
  const [ledgerDl] = await Promise.all([m.waitForEvent('download'), m.click('button:has-text("Download Excel")')])
  const ledgerBytes = readFileSync(await ledgerDl.path()).toString('latin1')
  check('Cash ledger downloads as Excel with its columns', ledgerDl.suggestedFilename().endsWith('.xlsx') && ledgerBytes.includes('Owner drawings') && ledgerBytes.includes('Closing'), ledgerDl.suggestedFilename())

  // 12. Schedule correction (Manager+), with history
  await m.goto(loanUrl)
  await m.waitForSelector('h1:has-text("LOAN-000001")')
  check('Staff has no "Correct schedule" button', (await s2.locator('a:has-text("Correct schedule")').count()) === 0)
  await m.click('a:has-text("Correct schedule")')
  await m.waitForSelector('h1:has-text("Correct schedule")')
  const dateInputs = m.locator('input[type="date"]')
  const lastIdx = (await dateInputs.count()) - 1
  const oldDate = await dateInputs.nth(lastIdx).inputValue()
  const newDate = new Date(Date.parse(oldDate + 'T00:00:00Z') + 5 * 86400000).toISOString().slice(0, 10)
  check('Paid / part-paid installments are shown as fixed, not editable', (await m.textContent('body')).includes('Fixed'))
  await dateInputs.nth(lastIdx).fill(newDate)
  await m.fill('#reason', 'Customer asked for five more days on the last installment')
  check('A change that keeps the total shows no difference', !(await m.textContent('body')).includes('difference'))
  await m.fill(`input[aria-label="Amount ${lastIdx + 1}"]`, '1')
  await m.waitForSelector('text=difference')
  check('Breaking the total disables Save and shows the difference', await m.locator('button:has-text("Save corrected schedule")').isDisabled())
  // restore the amount from the page's own installment value
  await m.reload()
  await m.waitForSelector('h1:has-text("Correct schedule")')
  await m.locator('input[type="date"]').nth(lastIdx).fill(newDate)
  await m.fill('#reason', 'Customer asked for five more days on the last installment')
  await m.click('button:has-text("Save corrected schedule")')
  await m.waitForSelector('h2:has-text("Schedule history")')
  const histText = await m.textContent('body')
  check('Saved: loan page shows schedule history with the reason', histText.includes('v2') && histText.includes('five more days'))
  await s2.goto(loanUrl)
  await s2.waitForSelector('h1:has-text("LOAN-000001")')
  check('Staff does not see the schedule history', (await s2.locator('h2:has-text("Schedule history")').count()) === 0)

  // 13. Settings: business details on receipts (DB_Admin only)
  check('Manager and Staff have no Settings link', (await m.locator('nav a:has-text("Settings")').count()) === 0 && (await s2.locator('nav a:has-text("Settings")').count()) === 0)
  await a.goto(`${BASE}/settings`)
  await a.waitForSelector('h1:has-text("Settings")')
  await a.fill('#displayName', 'Smoke Finance Pvt')
  await a.fill('#address', '1 Test Street, Chennai')
  await a.fill('#phone', '+91 99999 11111')
  await a.fill('#receiptFooter', 'Thank you for paying on time')
  await a.click('button:has-text("Save details")')
  await a.waitForSelector('text=Saved.')
  await s2.goto(receiptUrl)
  await s2.waitForSelector('text=Payment Receipt')
  const rText = await s2.textContent('body')
  check('Receipt now shows the saved business name, address, phone and footer', ['Smoke Finance Pvt', '1 Test Street, Chennai', '+91 99999 11111', 'Thank you for paying on time'].every((t) => rText.includes(t)))
  await m.goto(`${BASE}/settings`)
  await m.waitForTimeout(800)
  check('A Manager opening /settings does not get the form', (await m.locator('#displayName').count()) === 0)
  await a.fill('#phone', 'call me')
  await a.click('button:has-text("Save details")')
  await a.waitForSelector('[role="alert"]')
  check('A phone number with letters is refused with a message', true)

  // 14. Branding and responsive shell
  await a.setViewportSize({ width: 1440, height: 900 })
  await a.goto(loanUrl)
  await a.waitForSelector('h1:has-text("LOAN-000001")')
  const brand = await a.evaluate(async () => {
    const px = (sel) => document.querySelector(sel)
    const logo = px('.brand-wordmark'); await (logo.decode?.().catch(() => {}))
    const btn = [...document.querySelectorAll('.page button, .page a.btn')].find((b) => !b.classList.contains('secondary'))
    return {
      sidebarW: Math.round(px('.sidebar').getBoundingClientRect().width),
      logoOk: logo.naturalWidth > 0, logoRatio: +(logo.getBoundingClientRect().width / logo.getBoundingClientRect().height).toFixed(2), logoNatRatio: +(logo.naturalWidth / logo.naturalHeight).toFixed(2),
      bodyBg: getComputedStyle(document.body).backgroundColor, sidebarBg: getComputedStyle(px('.sidebar')).backgroundImage.slice(0, 40),
      h1Font: getComputedStyle(px('h1')).fontFamily, bodyFont: getComputedStyle(document.body).fontFamily,
      primaryBg: getComputedStyle(btn).backgroundColor, title: document.title,
      icons: [...document.querySelectorAll('link[rel~=icon], link[rel=apple-touch-icon]')].map((l) => l.getAttribute('href')),
    }
  })
  check('Sidebar keeps its full width on a long page at desktop width', brand.sidebarW === 248, String(brand.sidebarW))
  check('Official logo loads in the sidebar and keeps its aspect ratio', brand.logoOk && Math.abs(brand.logoRatio - brand.logoNatRatio) < 0.05, JSON.stringify([brand.logoRatio, brand.logoNatRatio]))
  check('Page background is Chai Cream (#FFF6EA)', brand.bodyBg === 'rgb(255, 246, 234)', brand.bodyBg)
  check('Primary buttons are Terracotta (#C4532D)', brand.primaryBg === 'rgb(196, 83, 45)', brand.primaryBg)
  check('Headings use Lexend and body text uses Hind', brand.h1Font.includes('Lexend') && brand.bodyFont.includes('Hind'), `${brand.h1Font} | ${brand.bodyFont}`)
  check('Browser tab has the Yavira title and the official symbol as its icon', brand.title === 'Yavira Capital Finance' && brand.icons.every((h) => h.startsWith('/brand/yavira') || h.startsWith('/brand/favicon')) && brand.icons.length >= 2, JSON.stringify([brand.title, brand.icons]))
  await a.click('.sidebar-collapse')
  await a.waitForTimeout(400)
  check('The sidebar collapses to an icon rail and remembers it after a reload', (await a.evaluate(() => Math.round(document.querySelector('.sidebar').getBoundingClientRect().width))) === 72)
  await a.reload(); await a.waitForSelector('.sidebar')
  check('Collapsed state persists across reloads', (await a.evaluate(() => Math.round(document.querySelector('.sidebar').getBoundingClientRect().width))) === 72)
  await a.click('.sidebar-foot .sidebar-collapse'); await a.waitForTimeout(400)
  await a.setViewportSize({ width: 390, height: 844 })
  await a.waitForTimeout(300)
  const phone = await a.evaluate(() => ({ nav: getComputedStyle(document.querySelector('.bottom-nav')).display, side: Math.round(document.querySelector('.sidebar').getBoundingClientRect().right), overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth }))
  check('Phone: bottom navigation shows, the sidebar is off-screen, and nothing scrolls sideways', phone.nav === 'flex' && phone.side <= 0 && !phone.overflowX, JSON.stringify(phone))
  await a.click('.bottom-nav button:has-text("Menu")')
  await a.waitForTimeout(350)
  check('Phone: the Menu button opens the full navigation drawer with the logo', (await a.evaluate(() => Math.round(document.querySelector('.sidebar').getBoundingClientRect().left))) === 0 && (await a.locator('.sidebar .nav-label:has-text("Cash ledger")').isVisible()))
  await a.setViewportSize({ width: 1440, height: 900 })

  // 16. Collection calendar
  await m.setViewportSize({ width: 1440, height: 900 })
  await m.goto(`${BASE}/collections/calendar`)
  await m.waitForSelector('.cal-day.is-today.is-selected')
  const monthNow = await m.textContent('.cal-title')
  check('Calendar opens on the current month with today selected', /\d{4}$/.test(monthNow.trim()) && (await m.locator('.cal-day.is-today.is-selected').count()) === 1, monthNow)
  const panel = await m.textContent('.cal-detail')
  check('Today\'s panel lists the installment due today with its customer, loan and amount', panel.includes('Smoke Customer') && panel.includes('LOAN-000001') && panel.includes('10,000.00') && panel.includes('Due today'))
  const waHref = decodeURIComponent((await m.locator('.cal-detail a:has-text("WhatsApp")').first().getAttribute('href')) ?? '')
  check('The calendar WhatsApp reminder is addressed to the customer and names the amount', waHref.includes('wa.me/919876543210') && waHref.includes('Smoke Customer') && waHref.includes('10,000.00'), waHref.slice(0, 140))
  check('Month cards show only this month\'s installment (10,000), not the whole loan', (await m.textContent('.stat-grid')).includes('10,000.00') && !(await m.textContent('.stat-grid')).includes('36,000.00'))
  await m.click('button[aria-label="Next month"]')
  await m.waitForFunction((prev) => document.querySelector('.cal-title')?.textContent !== prev, monthNow)
  check('Next month changes the month and the address, and shows a Today shortcut', m.url().includes('month=') && (await m.locator('button:has-text("Today")').count()) === 1)
  await m.click('button:has-text("Today")')
  await m.waitForFunction((prev) => document.querySelector('.cal-title')?.textContent === prev, monthNow)
  await m.locator('.cal-day:not(.is-today):not(.status-none)').first().click().catch(() => {})
  await m.click('.cal-detail a:has-text("Collect")')
  await m.waitForSelector('h1:has-text("LOAN-000001")')
  check('Collect on the calendar opens the loan to record the payment', true)
  await s2.goto(`${BASE}/collections/calendar`)
  await s2.waitForSelector('.cal-detail')
  check('Staff can use the calendar', (await s2.textContent('.cal-detail')).includes('Smoke Customer'))

  // 15. Every screen, every role: permissions are enforced in the UI, nothing crashes, and no page scrolls sideways on tablet or phone
  const ALL = ['/', '/customers', '/customers/new', '/loans', '/loans/new', '/collections', '/collections/calendar', '/expenses', '/expenses/new', '/cash-ledger', '/reports', '/reports/collection-summary', '/reports/payments', '/reports/dues', '/reports/loans', '/reports/outstanding', '/reports/customers', '/reports/expenses', '/users', '/users/new', '/audit-logs', '/settings']
  const STAFF_DENIED = new Set(['/customers/new', '/loans/new', '/cash-ledger', '/users', '/users/new', '/audit-logs', '/settings'])
  const roles = [['DB_Admin', a, () => true], ['Manager', m, (r) => r !== '/settings'], ['Staff', s2, (r) => !STAFF_DENIED.has(r)]]
  const problems = []
  for (const [roleName, page, allowedFn] of roles) {
    const errors = []
    const onErr = (e) => errors.push(String(e.message ?? e).slice(0, 120))
    page.on('pageerror', onErr)
    await page.setViewportSize({ width: 1280, height: 800 })
    for (const route of ALL) {
      await page.goto(`${BASE}${route}`)
      const allowed = allowedFn(route)
      await page.waitForSelector(allowed ? 'main h1, main h2' : '.denied', { timeout: 15000 }).catch(() => problems.push(`${roleName} ${route}: nothing rendered`))
      await page.waitForTimeout(250)
      const denied = (await page.locator('.denied').count()) > 0
      const body = await page.textContent('body')
      if (denied === allowed) problems.push(`${roleName} ${route}: expected ${allowed ? 'access' : 'denial'}`)
      if (/Missing or insufficient permissions|Something went wrong|undefined|NaN/.test(body)) problems.push(`${roleName} ${route}: error/garbage text on page`)
    }
    const navLabels = await page.locator('nav[aria-label="Main"] .nav-label').allTextContents()
    const expectNav = roleName === 'Staff' ? ['Dashboard', 'Customers', 'Loans', 'Collections', 'Collection calendar', 'Expenses', 'Reports'] : roleName === 'Manager' ? ['Dashboard', 'Customers', 'Loans', 'Collections', 'Collection calendar', 'Expenses', 'Cash ledger', 'Reports', 'Users', 'Audit log'] : ['Dashboard', 'Customers', 'Loans', 'Collections', 'Collection calendar', 'Expenses', 'Cash ledger', 'Reports', 'Users', 'Audit log', 'Settings']
    if (JSON.stringify(navLabels) !== JSON.stringify(expectNav)) problems.push(`${roleName} sidebar shows ${navLabels.join(', ')}`)
    if (roleName === 'DB_Admin') {
      for (const w of [820, 390]) {
        await page.setViewportSize({ width: w, height: 900 })
        for (const route of ALL) {
          await page.goto(`${BASE}${route}`); await page.waitForSelector('main h1, main h2'); await page.waitForTimeout(150)
          if (await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)) problems.push(`${w}px ${route}: page scrolls sideways`)
        }
      }
      await page.setViewportSize({ width: 1440, height: 900 })
    }
    page.off('pageerror', onErr)
    if (errors.length) problems.push(`${roleName}: uncaught errors ${errors.join(' | ')}`)
  }
  check(`All ${ALL.length} screens as DB_Admin, Manager and Staff: correct access, correct sidebar, no errors, no sideways scrolling on tablet or phone`, problems.length === 0, problems.slice(0, 6).join(' ;; '))

  // Screenshots (opt-in)
  if (SHOTS) {
    const fresh = await newPage()
    await fresh.goto(BASE); await fresh.waitForSelector('#username')
    await shoot(fresh, 'auth-login')
    await fresh.fill('#username', 'admin'); await fresh.fill('#password', 'wrong-password-1'); await fresh.click('button:has-text("Sign in")')
    await fresh.waitForSelector('[role="alert"]'); await shoot(fresh, 'auth-login-error', ['desktop'])
    const view = async (page, name, path, ready, vps) => { await page.goto(`${BASE}${path}`); if (ready) await page.waitForSelector(ready); await shoot(page, name, vps) }
    console.log('DEBUG sidebar', JSON.stringify(await a.evaluate(() => { const e = document.querySelector('.sidebar'); const c = getComputedStyle(e); return { w: e.getBoundingClientRect().width, width: c.width, flex: c.flex, pos: c.position, collapsed: document.querySelector('.app').className, ls: localStorage.length, vw: innerWidth } })))
    await view(a, 'dashboard', '/', 'h2:has-text("Welcome back")')
    await view(a, 'customers', '/customers', 'td:has-text("Smoke Customer")')
    await view(a, 'customer-new', '/customers/new', '#name')
    await a.goto(`${BASE}/customers`); await a.click('a:has-text("Smoke Customer")'); await a.waitForSelector('h1:has-text("Smoke Customer")'); await shoot(a, 'customer-detail')
    await view(a, 'loans', '/loans', 'td:has-text("LOAN-000001")')
    await view(a, 'loan-new', '/loans/new', '#customerId')
    await view(a, 'loan-detail', new URL(loanUrl).pathname, 'h1:has-text("LOAN-000001")')
    await view(a, 'loan-correct-schedule', `${new URL(loanUrl).pathname}/correct-schedule`, 'h1:has-text("Correct schedule")')
    await view(a, 'collections', '/collections', 'h1:has-text("Collections")')
    await view(a, 'collection-calendar', '/collections/calendar', '.cal-detail')
    await view(a, 'receipt', new URL(receiptUrl).pathname, 'text=Payment Receipt')
    await view(a, 'expenses', '/expenses', 'h1:has-text("Expenses")')
    await view(a, 'expense-new', '/expenses/new', 'h1')
    await view(a, 'cash-ledger', '/cash-ledger', 'h1:has-text("Cash ledger")')
    await view(a, 'reports', '/reports', 'h1:has-text("Reports")')
    for (const r of ['collection-summary', 'payments', 'dues', 'loans', 'outstanding', 'customers', 'expenses']) await view(a, `report-${r}`, `/reports/${r}`, 'h1')
    await view(a, 'users', '/users', 'h1:has-text("Users")')
    await view(a, 'user-new', '/users/new', 'h1')
    await a.goto(`${BASE}/users`); await a.locator('tbody a').first().click(); await a.waitForSelector('h1'); await shoot(a, 'user-edit')
    await view(a, 'audit-logs', '/audit-logs', 'h1:has-text("Audit")')
    await view(a, 'settings', '/settings', 'h1:has-text("Settings")')
    await view(a, 'not-found', '/nope', 'h1')
    await view(s2, 'staff-dashboard', '/', 'h2:has-text("Welcome back")')
    await view(s2, 'staff-customers', '/customers', 'h1:has-text("Customers")')
    await view(s2, 'staff-denied', '/users', 'text=Not allowed')
    await view(m, 'manager-dashboard', '/', 'h2:has-text("Welcome back")')
    // Interactive states
    await a.goto(`${BASE}/`); await a.waitForSelector('h2:has-text("Welcome back")')
    await a.click('button[aria-label="Account menu"]'); await a.waitForSelector('.account-menu'); await a.screenshot({ path: `${SHOTS}/desktop-account-menu.png` })
    await a.keyboard.press('Escape')
    await a.goto(loanUrl); await a.waitForSelector('h1:has-text("LOAN-000001")')
    await a.locator('tr:has-text("16,000.00") button:has-text("Edit")').first().click(); await a.waitForSelector('.modal'); await a.waitForTimeout(400); await a.screenshot({ path: `${SHOTS}/desktop-dialog-prompt.png` })
    await a.keyboard.press('Escape')
    await a.locator('button:has-text("Delete loan")').click(); await a.waitForSelector('.modal'); await a.waitForTimeout(400); await a.screenshot({ path: `${SHOTS}/desktop-dialog-confirm.png` })
    await a.keyboard.press('Escape')
    await a.click('.sidebar-collapse'); await a.waitForTimeout(350); await a.screenshot({ path: `${SHOTS}/desktop-sidebar-collapsed.png` })
    await a.click('.sidebar-foot .sidebar-collapse'); await a.waitForTimeout(300)
    await a.setViewportSize(VIEWPORTS.mobile); await a.goto(`${BASE}/`); await a.waitForSelector('h2:has-text("Welcome back")')
    await a.click('.bottom-nav button:has-text("Menu")'); await a.waitForTimeout(350); await a.screenshot({ path: `${SHOTS}/mobile-drawer.png` })
    await a.setViewportSize(VIEWPORTS.desktop)
  }
} catch (e) {
  check('smoke run completed without an unexpected error', false, e instanceof Error ? e.message.split('\n')[0] : String(e))
} finally {
  await browser?.close()
  vite.kill()
}
const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
if (failed.length) { console.log(serverLog.split('\n').slice(-15).join('\n')); process.exit(1) }
