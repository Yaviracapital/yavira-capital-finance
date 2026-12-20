// Google Calendar sync against the real Firestore emulator and a fake Google server that speaks the real OAuth / Calendar protocol over HTTP.
// (A real Google account is not involved: see docs/CALENDAR.md for the on-account verification.)
import { randomBytes } from 'node:crypto'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { getFirestore } from 'firebase-admin/firestore'
import { startFakeGoogle, type FakeGoogle } from '../../scripts/lib/fakeGoogle.mjs'
import { adminApp, clearEmulators, closeClients, seedUser } from '../test/emulator'
import { runCommand } from './router'
import { CommandError, type ServerContext } from './core'
import { calendarFromEnv, type CalendarDeps } from './calendarDeps'
import { completeGoogleConnect } from './calendarConnect'
import { runCalendarSync } from './calendarSync'
import { decryptToken } from './calendarCrypto'
import { runReminderSweep } from './reminders'
import { eventIdFor } from './calendarIds'
import type { AuditLogRow, CalendarConnectionRow, CalendarEventRow, CalendarSyncLogRow, CustomerRow, LoanInstallmentRow, LoanRow } from '../types/database.types'

let fake: FakeGoogle
let deps: CalendarDeps
const MASTER = randomBytes(32).toString('base64')
const ist = (date: string, hhmm: string) => new Date(new Date(`${date}T${hhmm}:00Z`).getTime() - 330 * 60_000)
let clock = ist('2027-02-10', '08:00')
const pushed: unknown[] = []
const ctx = (over: Partial<ServerContext> = {}): ServerContext => ({ db: getFirestore(adminApp()), now: () => clock, calendar: deps, push: { send: async (m) => { pushed.push(m); return m.tokens.map((token) => ({ token, ok: true })) } }, ...over })
let admin: string, manager: string, staff: string
let n = 0
const rid = () => `req-${Date.now()}-${n++}-abcdef`
const cmd = async <T = unknown>(uid: string, name: string, input: Record<string, unknown> = {}, c: ServerContext = ctx()): Promise<T> => (await runCommand(c, uid, name, input)) as T
async function failure(p: Promise<unknown>): Promise<CommandError> { try { await p } catch (e) { return e as CommandError } throw new Error('expected failure') }
const all = async <T,>(name: string) => (await ctx().db.collection(name).get()).docs.map((d) => ({ id: d.id, ...d.data() }) as T & { id: string })

beforeAll(async () => {
  fake = await startFakeGoogle()
  deps = calendarFromEnv({ GOOGLE_OAUTH_CLIENT_ID: fake.clientId, GOOGLE_OAUTH_CLIENT_SECRET: fake.clientSecret, CALENDAR_SECRET: MASTER, GOOGLE_TEST_BASE: fake.base, APP_URL: 'https://yavira.example' } as NodeJS.ProcessEnv) as CalendarDeps
})
afterAll(async () => { await fake.close() })

interface Setup { a: { loan: LoanRow; installments: LoanInstallmentRow[] }; b: { loan: LoanRow; installments: LoanInstallmentRow[] }; c: { loan: LoanRow; installments: LoanInstallmentRow[] }; far: { loan: LoanRow; installments: LoanInstallmentRow[] }; customers: CustomerRow[] }
/** A: ₹1,000 due today. B: ₹2,000 due today. C: ₹500 due in 4 days. FAR: due in 48 days (outside the 7-day window). */
async function setup(): Promise<Setup> {
  clock = ist('2027-02-01', '10:00')
  await cmd(admin, 'recordManualLedgerEntry', { requestId: rid(), kind: 'owner_capital', date: '2027-02-01', amount: '500000.00', description: 'opening capital' })
  const customers = [
    await cmd<CustomerRow>(manager, 'createCustomer', { requestId: rid(), name: 'Ravi Kumar', mobile: '9876543210' }),
    await cmd<CustomerRow>(manager, 'createCustomer', { requestId: rid(), name: 'Anu Devi', mobile: '9876543211' }),
  ]
  const mk = (c: CustomerRow, amount: string, due: string) => cmd<{ loan: LoanRow; installments: LoanInstallmentRow[] }>(manager, 'createLoan', { requestId: rid(), customerId: c.id, loanAmount: amount, interestAmount: '0', numberOfInstallments: 1, repaymentFrequency: 'monthly', startDate: due, loanIssueDate: '2027-02-01' })
  const a = await mk(customers[0], '1000.00', '2027-02-10')
  const b = await mk(customers[1], '2000.00', '2027-02-10')
  const c = await mk(customers[0], '500.00', '2027-02-14')
  const far = await mk(customers[1], '700.00', '2027-03-30')
  clock = ist('2027-02-10', '08:00')
  return { a, b, c, far, customers }
}
/** The real connect flow: start -> Google sign-in page -> back with a code -> complete. */
async function connect(uid: string, email: string) {
  fake.loginAs(email)
  const { url } = await cmd<{ url: string }>(uid, 'startGoogleConnect')
  const r = await fetch(url, { redirect: 'manual' })
  const back = new URL(r.headers.get('location') as string)
  return completeGoogleConnect(ctx(), { code: back.searchParams.get('code') ?? undefined, state: back.searchParams.get('state') ?? undefined, error: back.searchParams.get('error') ?? undefined })
}
const conn = async (uid: string) => (await ctx().db.collection('calendar_connections').doc(uid).get()).data() as CalendarConnectionRow
const sync = () => runCalendarSync(ctx(), 'schedule')
const live = (email: string) => fake.events(email)
const byTask = (email: string, taskId: string, uid: string) => fake.allEvents(email).find((e) => e.id === eventIdFor(taskId, uid))
const pay = (loanId: string, installmentId: string, amount: string) => cmd(staff, 'recordCollection', { requestId: rid(), loanId, installmentId, paymentAmount: amount, paymentDate: '2027-02-10', paymentMode: 'cash' })

beforeEach(async () => {
  await clearEmulators()
  pushed.length = 0
  fake.clearFailures(); Object.assign(fake.state, { nextLogin: null, grantScopes: null, issueRefreshToken: true, strictDeleted: false, rotateRefresh: false })
  fake.log.length = 0
  admin = await seedUser({ username: 'admin1', role: 'DB_Admin' })
  manager = await seedUser({ username: 'manager1', role: 'Manager' })
  staff = await seedUser({ username: 'staff1', role: 'Staff' })
})
afterEach(closeClients)

// Every test uses its own account names so the shared fake server never mixes worlds.
let acct = 0
const fresh = () => { acct++; return { mgr: `mgr${acct}@gmail.com`, stf: `stf${acct}@gmail.com`, adm: `adm${acct}@gmail.com` } }

describe('connecting a Google account (OAuth 2.0 with PKCE)', () => {
  it('says plainly when Google sign-in has not been set up on the server', async () => {
    const e = await failure(cmd(manager, 'startGoogleConnect', {}, ctx({ calendar: null })))
    expect(e.status).toBe(503)
    expect(e.message).toMatch(/not been set up/)
    const st = await cmd<{ configured: boolean }>(manager, 'myCalendarState', {}, ctx({ calendar: null }))
    expect(st.configured).toBe(false)
  })

  it('asks Google only for the narrow calendar-events permission, with a one-time signed state and a PKCE challenge', async () => {
    const { url } = await cmd<{ url: string }>(manager, 'startGoogleConnect')
    const u = new URL(url)
    expect(u.origin + u.pathname).toBe(`${fake.base}/auth`)
    const q = u.searchParams
    expect(q.get('client_id')).toBe(fake.clientId)
    expect(q.get('redirect_uri')).toBe('https://yavira.example/api/google/callback')
    expect(q.get('scope')?.split(' ').sort()).toEqual(['email', 'https://www.googleapis.com/auth/calendar.events.owned', 'openid'])
    expect(q.get('access_type')).toBe('offline')
    expect(q.get('prompt')).toBe('consent')
    expect(q.get('code_challenge_method')).toBe('S256')
    expect(q.get('code_challenge')?.length).toBeGreaterThan(30)
    expect(q.get('state')).toMatch(/^[\w-]+\.[\w-]+$/)
    expect(JSON.stringify([...q.values()])).not.toContain(fake.clientSecret) // the client secret never goes to the browser
  })

  it('connects: stores the refresh token ENCRYPTED and bound to the user, shows only a status to the browser', async () => {
    const { mgr } = fresh()
    expect(await connect(manager, mgr)).toEqual({ ok: true })
    const c = await conn(manager)
    expect(c).toMatchObject({ google_email: mgr, status: 'connected', auto_sync: true, reminder_minutes: 30 })
    const plain = fake.refreshTokenFor(mgr) as string
    expect(plain).toBeTruthy()
    expect(JSON.stringify(c)).not.toContain(plain) // not stored in the clear
    expect(decryptToken(deps.keys, manager, c.refresh_token_enc)).toBe(plain)
    expect(() => decryptToken(deps.keys, staff, c.refresh_token_enc)).toThrow() // a token copied to another user's record is useless
    const st = await cmd(manager, 'myCalendarState')
    expect(JSON.stringify(st)).not.toContain(plain)
    expect(JSON.stringify(st)).not.toContain('refresh_token')
    expect(st).toMatchObject({ configured: true, connection: { status: 'connected', email: mgr } })
  })

  it('refuses a replayed, forged, expired or cancelled sign-in, and a missing permission or refresh token', async () => {
    const { mgr } = fresh()
    fake.loginAs(mgr)
    const start = async () => { const { url } = await cmd<{ url: string }>(manager, 'startGoogleConnect'); const back = new URL((await fetch(url, { redirect: 'manual' })).headers.get('location') as string); return { code: back.searchParams.get('code') ?? undefined, state: back.searchParams.get('state') ?? undefined } }
    const first = await start()
    expect(await completeGoogleConnect(ctx(), first)).toEqual({ ok: true })
    expect(await completeGoogleConnect(ctx(), first)).toEqual({ ok: false, reason: 'bad_state' }) // the link cannot be used twice
    const forged = await start()
    expect(await completeGoogleConnect(ctx(), { ...forged, state: `${forged.state?.split('.')[0]}.AAAA` })).toEqual({ ok: false, reason: 'bad_state' })
    expect(await completeGoogleConnect(ctx(), { code: 'x', state: 'garbage' })).toEqual({ ok: false, reason: 'bad_state' })
    const old = await start()
    clock = new Date(clock.getTime() + 11 * 60_000)
    expect(await completeGoogleConnect(ctx(), old)).toEqual({ ok: false, reason: 'expired' })
    clock = ist('2027-02-10', '08:00')
    fake.loginAs(null)
    const { url } = await cmd<{ url: string }>(manager, 'startGoogleConnect')
    const denied = new URL((await fetch(url, { redirect: 'manual' })).headers.get('location') as string)
    expect(await completeGoogleConnect(ctx(), { error: denied.searchParams.get('error') ?? undefined, state: denied.searchParams.get('state') ?? undefined })).toEqual({ ok: false, reason: 'denied' })
    fake.loginAs(mgr)
    fake.state.grantScopes = 'openid email' // the person unticked the calendar permission
    expect(await connect(staff, mgr)).toEqual({ ok: false, reason: 'scope_missing' })
    fake.state.grantScopes = null
    fake.state.issueRefreshToken = false
    expect(await connect(staff, mgr)).toEqual({ ok: false, reason: 'no_refresh_token' })
  })

  it('one Google account cannot be linked to two Yavira people', async () => {
    const { mgr } = fresh()
    expect(await connect(manager, mgr)).toEqual({ ok: true })
    expect(await connect(staff, mgr)).toEqual({ ok: false, reason: 'already_used_by_other' })
    expect(await ctx().db.collection('calendar_connections').doc(staff).get().then((d) => d.exists)).toBe(false)
  })
})

describe('1-3. events appear in the right calendars', () => {
  it('a due task creates one event per connected person, with the agreed content, in India time, in THEIR calendar only', async () => {
    const s = await setup()
    const { mgr, stf } = fresh()
    await connect(manager, mgr); await connect(staff, stf)
    const r = await sync()
    expect(r).toMatchObject({ status: 'done', users: 2, created: 6, failed: 0 })
    for (const [email, uid] of [[mgr, manager], [stf, staff]] as const) {
      const evs = live(email)
      expect(evs).toHaveLength(3) // today x2 and the one in 4 days; not the one 48 days away
      const e = byTask(email, s.a.installments[0].id, uid)!
      expect(e.summary).toBe('Yavira Capital – Customer Collection Due')
      expect(e.start).toEqual({ dateTime: '2027-02-10T09:00:00', timeZone: 'Asia/Kolkata' })
      expect(e.end).toEqual({ dateTime: '2027-02-10T09:30:00', timeZone: 'Asia/Kolkata' })
      for (const line of ['Customer: Ravi Kumar', `Customer ID: ${s.customers[0].customer_code}`, `Loan reference: ${s.a.loan.loan_code}`, 'Installment number: 1', 'Due amount: ₹1,000', 'Due date: 10 Feb 2027', `Collection task ID: ${s.a.installments[0].id}`, `https://yavira.example/collections/pending?task=${encodeURIComponent(s.a.installments[0].id)}`]) expect(e.description, line).toContain(line)
      expect(e.extendedProperties?.private).toEqual({ yaviraTask: s.a.installments[0].id, yaviraUser: uid })
      expect(e.visibility).toBe('private')
      expect(e.attendees).toBeUndefined() // nobody is invited, so Google sends no e-mail
      expect(e.reminders).toEqual({ useDefault: false, overrides: [{ method: 'popup', minutes: 30 }] })
      expect(byTask(email, s.far.installments[0].id, uid)).toBeUndefined()
    }
    expect(await all('calendar_events')).toHaveLength(6)
    expect(fake.log.every((l) => (l.email === mgr && true) || (l.email === stf && true) || l.email === null)).toBe(true)
  })

  it('only people who connected (and left automatic sync on) get events; others get nothing', async () => {
    await setup()
    const { mgr, adm } = fresh()
    await connect(manager, mgr)
    await connect(admin, adm)
    await cmd(admin, 'setCalendarPreferences', { autoSync: false })
    const r = await sync()
    expect(r.users).toBe(1)
    expect(live(mgr)).toHaveLength(3)
    expect(live(adm)).toHaveLength(0)
    expect(fake.allEvents(adm)).toHaveLength(0)
  })

  it('never uses one person\'s Google account for someone else: a token moved to another user\'s record is rejected and nothing is written', async () => {
    await setup()
    const { mgr, stf } = fresh()
    await connect(manager, mgr); await connect(staff, stf)
    const m = await conn(manager)
    await ctx().db.collection('calendar_connections').doc(staff).update({ refresh_token_enc: m.refresh_token_enc })
    fake.log.length = 0
    await sync()
    expect(live(mgr)).toHaveLength(3)
    expect(live(stf)).toHaveLength(0)
    expect((await conn(staff)).status).toBe('needs_reconnect')
    expect(fake.log.filter((l) => l.email === stf)).toHaveLength(0)
  })
})

describe('4-6. reschedule, amount change, completion, cancellation', () => {
  it('a rescheduled task moves the SAME event; an amount change updates its details; no new event is created', async () => {
    const s = await setup()
    const { mgr } = fresh()
    await connect(manager, mgr)
    await sync()
    const id = eventIdFor(s.a.installments[0].id, manager)
    await cmd(manager, 'correctLoanSchedule', { requestId: rid(), loanId: s.a.loan.id, baseVersion: 1, reason: 'customer asked', lines: [{ installmentId: s.a.installments[0].id, dueDate: '2027-02-12', amount: '1000.00' }] })
    fake.log.length = 0
    const r = await sync()
    expect(r).toMatchObject({ updated: 1, created: 0 })
    expect(fake.log.filter((l) => l.method === 'POST')).toHaveLength(0)
    expect(live(mgr)).toHaveLength(3)
    expect(fake.events(mgr).find((e) => e.id === id)?.start?.dateTime).toBe('2027-02-12T09:00:00')
    expect(fake.events(mgr).find((e) => e.id === id)?.description).toContain('Due date: 12 Feb 2027')
    await pay(s.b.loan.id, s.b.installments[0].id, '500.00')
    await sync()
    const d = byTask(mgr, s.b.installments[0].id, manager)!.description as string
    expect(d).toContain('Due amount: ₹1,500')
    expect(d).toContain('already paid ₹500')
    expect(d).toContain('Partly paid')
  })

  it('a task paid in full is marked collected (policy "mark") and left alone afterwards; reversing the payment reopens it', async () => {
    const s = await setup()
    const { mgr } = fresh()
    await connect(manager, mgr)
    await sync()
    const paid = await pay(s.a.loan.id, s.a.installments[0].id, '1000.00') as { collection: { id: string } }
    const r = await sync()
    expect(r.completed).toBe(1)
    const e = byTask(mgr, s.a.installments[0].id, manager)!
    expect(e.status).toBe('confirmed')
    expect(e.summary).toBe('✔ Collected – Yavira Capital – Customer Collection Due')
    expect(e.colorId).toBe('10')
    expect(e.description).toContain('Status: Collected in full')
    fake.log.length = 0
    await sync()
    expect(fake.log.filter((l) => l.path.includes('/events'))).toHaveLength(0) // nothing to do: no API calls at all
    await cmd(admin, 'reverseCollection', { collectionId: paid.collection.id })
    await sync()
    expect(byTask(mgr, s.a.installments[0].id, manager)!.summary).toBe('Yavira Capital – Customer Collection Due')
    expect((await all<CalendarEventRow>('calendar_events')).find((m) => m.task_id === s.a.installments[0].id)?.state).toBe('open')
  })

  it('with policy "delete" a collected task\'s event is removed', async () => {
    const s = await setup()
    const { mgr } = fresh()
    await connect(manager, mgr)
    await cmd(admin, 'updateCalendarSettings', { enabled: true, lookaheadDays: 7, completedPolicy: 'delete', eventTime: '09:00', eventMinutes: 30 })
    await sync()
    await pay(s.a.loan.id, s.a.installments[0].id, '1000.00')
    const r = await sync()
    expect(r.deleted).toBe(1)
    expect(byTask(mgr, s.a.installments[0].id, manager)!.status).toBe('cancelled')
    expect(live(mgr)).toHaveLength(2)
    expect(await all('calendar_events')).toHaveLength(2)
  })

  it('a cancelled/consolidated loan, a removed customer or a task moved out of the window removes the event', async () => {
    const s = await setup()
    const { mgr } = fresh()
    await connect(manager, mgr)
    await sync()
    await ctx().db.collection('loans').doc(s.a.loan.id).update({ status: 'consolidated' })
    await ctx().db.collection('customers').doc(s.customers[1].id).update({ deleted_at: '2027-02-09T00:00:00Z' })
    await ctx().db.collection('loan_installments').doc(s.c.installments[0].id).update({ due_date: '2027-06-01' })
    const r = await sync()
    expect(r.deleted).toBe(3)
    expect(live(mgr)).toHaveLength(0)
  })

  it('"reminders stopped" on a task settles its event; resuming brings it back', async () => {
    const s = await setup()
    const { mgr } = fresh()
    await connect(manager, mgr)
    await sync()
    await cmd(manager, 'markTaskHandled', { installmentId: s.a.installments[0].id, reason: 'paid outside the system' })
    await sync()
    expect(byTask(mgr, s.a.installments[0].id, manager)!.summary).toMatch(/^✔ Settled/)
    await cmd(manager, 'reopenTask', { installmentId: s.a.installments[0].id, reason: 'not paid after all' })
    await sync()
    expect(byTask(mgr, s.a.installments[0].id, manager)!.summary).toBe('Yavira Capital – Customer Collection Due')
  })

  it('overdue tasks keep their due date and say how late they are', async () => {
    const s = await setup()
    const { mgr } = fresh()
    await connect(manager, mgr)
    clock = ist('2027-02-15', '08:00')
    await sync()
    const e = byTask(mgr, s.a.installments[0].id, manager)!
    expect(e.start?.dateTime).toBe('2027-02-10T09:00:00')
    expect(e.description).toContain('OVERDUE by 5 days')
    expect(e.colorId).toBe('11')
  })
})

describe('6. people who stop being eligible lose their events (the "reassignment" case for a shared task list)', () => {
  it('a disabled user\'s events are removed; the other person is unaffected', async () => {
    await setup()
    const { mgr, stf } = fresh()
    await connect(manager, mgr); await connect(staff, stf)
    await sync()
    await ctx().db.collection('profiles').doc(staff).update({ active: false })
    await sync()
    expect(live(stf)).toHaveLength(0)
    expect(live(mgr)).toHaveLength(3)
  })
})

describe('7. no duplicates, ever', () => {
  it('running again changes nothing and calls Google for nothing; parallel runs create exactly one event per task', async () => {
    await setup()
    const { mgr, stf } = fresh()
    await connect(manager, mgr); await connect(staff, stf)
    await Promise.all([sync(), sync(), sync()])
    expect(live(mgr)).toHaveLength(3)
    expect(live(stf)).toHaveLength(3)
    fake.log.length = 0
    const again = await sync()
    expect(again).toMatchObject({ created: 0, updated: 0, deleted: 0 })
    expect(fake.log.filter((l) => l.path.includes('/events'))).toHaveLength(0)
    expect(await all('calendar_events')).toHaveLength(6)
  })

  it('if the record of what was created is lost, the next run finds the events by their fixed ids and updates them instead of duplicating', async () => {
    await setup()
    const { mgr } = fresh()
    await connect(manager, mgr)
    await sync()
    for (const d of (await ctx().db.collection('calendar_events').get()).docs) await d.ref.delete()
    fake.log.length = 0
    const r = await sync()
    expect(r.failed).toBe(0)
    expect(live(mgr)).toHaveLength(3)
    expect(fake.allEvents(mgr)).toHaveLength(3)
    expect(fake.log.filter((l) => l.method === 'POST' && l.status === 409)).toHaveLength(3)
    expect(await all('calendar_events')).toHaveLength(3)
  })

  it('an event the person deleted in Google is restored on the next change, without a duplicate (and gets a fresh id if Google will not reuse the old one)', async () => {
    const s = await setup()
    const { mgr } = fresh()
    await connect(manager, mgr)
    await sync()
    const id = eventIdFor(s.a.installments[0].id, manager)
    fake.deleteByUser(mgr, id)
    await pay(s.a.loan.id, s.a.installments[0].id, '300.00') // a change that needs the event updated
    await sync()
    expect(live(mgr)).toHaveLength(3)
    expect(fake.allEvents(mgr).filter((e) => e.extendedProperties?.private?.yaviraTask === s.a.installments[0].id && e.status !== 'cancelled')).toHaveLength(1)
    fake.state.strictDeleted = true
    fake.deleteByUser(mgr, id)
    await pay(s.a.loan.id, s.a.installments[0].id, '100.00')
    await sync()
    expect(fake.allEvents(mgr).filter((e) => e.extendedProperties?.private?.yaviraTask === s.a.installments[0].id && e.status !== 'cancelled')).toHaveLength(1)
    expect((await all<CalendarEventRow>('calendar_events')).find((m) => m.task_id === s.a.installments[0].id)?.generation).toBe(1)
  })

  it('stores a Google event id per task and person in Firestore', async () => {
    const s = await setup()
    const { mgr } = fresh()
    await connect(manager, mgr)
    await sync()
    const m = (await all<CalendarEventRow>('calendar_events')).find((x) => x.task_id === s.a.installments[0].id)!
    expect(m).toMatchObject({ user_id: manager, google_event_id: eventIdFor(s.a.installments[0].id, manager), state: 'open', due_date: '2027-02-10', attempts: 0 })
  })
})

describe('8-9. disconnected accounts and token refresh', () => {
  it('uses the refresh grant for every run, and a rejected access token is refreshed once and retried', async () => {
    await setup()
    const { mgr } = fresh()
    await connect(manager, mgr)
    const before = fake.state.refreshCalls
    fake.fail(401, 'authError', 1) // Google rejects the first call as expired
    const r = await sync()
    expect(r).toMatchObject({ created: 3, failed: 0 })
    expect(fake.state.refreshCalls - before).toBe(2) // initial + one retry after the 401
    expect(live(mgr)).toHaveLength(3)
  })

  it('a refresh token that Google replaces is stored (encrypted) and used next time', async () => {
    await setup()
    const { mgr } = fresh()
    await connect(manager, mgr)
    const old = decryptToken(deps.keys, manager, (await conn(manager)).refresh_token_enc)
    fake.state.rotateRefresh = true
    await sync()
    const now = decryptToken(deps.keys, manager, (await conn(manager)).refresh_token_enc)
    expect(now).not.toBe(old)
    fake.state.rotateRefresh = false
    expect((await sync()).failed).toBe(0)
  })

  it('revoked permission: marked "needs reconnect", no events are touched, nobody else is affected, and no retry storm', async () => {
    const s = await setup()
    const { mgr, stf } = fresh()
    await connect(manager, mgr); await connect(staff, stf)
    await sync()
    fake.revokeAll(mgr)
    await pay(s.a.loan.id, s.a.installments[0].id, '1000.00')
    fake.log.length = 0
    const r = await sync()
    expect(r.users).toBe(2)
    expect((await conn(manager)).status).toBe('needs_reconnect')
    expect((await conn(manager)).last_error).toMatch(/reconnect/i)
    expect(fake.log.filter((l) => l.email === mgr)).toHaveLength(0)
    expect(byTask(stf, s.a.installments[0].id, staff)!.summary).toMatch(/^✔ Collected/) // the other person kept syncing
    const refreshes = fake.state.refreshCalls
    await sync(); await sync()
    expect(fake.state.refreshCalls - refreshes).toBe(2) // only the healthy connection refreshes: the dead one is left alone until reconnected
    const logs = await all<CalendarSyncLogRow>('calendar_sync_log')
    expect(logs.some((l) => l.user_id === manager && l.status === 'needs_reconnect')).toBe(true)
    const st = await cmd<{ connection: { status: string } }>(manager, 'myCalendarState')
    expect(st.connection.status).toBe('needs_reconnect')
    expect((await failure(cmd(manager, 'syncMyCalendarNow'))).message).toMatch(/reconnect/i)
  })

  it('reconnecting restores syncing and adopts the existing events (no duplicates)', async () => {
    await setup()
    const { mgr } = fresh()
    await connect(manager, mgr)
    await sync()
    fake.revokeAll(mgr)
    await sync()
    expect((await conn(manager)).status).toBe('needs_reconnect')
      expect(await connect(manager, mgr)).toEqual({ ok: true })
    const c = await conn(manager)
    expect(c.status).toBe('connected')
    expect(c.last_error).toBeNull()
    const r = await sync()
    expect(r.failed).toBe(0)
    expect(live(mgr)).toHaveLength(3)
    expect(fake.allEvents(mgr)).toHaveLength(3)
  })

  it('disconnect (with removal): events deleted from their calendar, Google access revoked, tokens and records forgotten', async () => {
    await setup()
    const { mgr, stf } = fresh()
    await connect(manager, mgr); await connect(staff, stf)
    await sync()
    const rt = fake.refreshTokenFor(mgr)
    const res = await cmd<{ removedEvents: number }>(manager, 'disconnectGoogleCalendar', { removeEvents: true })
    expect(res.removedEvents).toBe(3)
    expect(live(mgr)).toHaveLength(0)
    expect(live(stf)).toHaveLength(3)
    expect(fake.refreshTokenFor(mgr)).toBeUndefined() // revoked at Google
    expect(rt).toBeTruthy()
    expect((await ctx().db.collection('calendar_connections').doc(manager).get()).exists).toBe(false)
    expect((await all<CalendarEventRow>('calendar_events')).filter((e) => e.user_id === manager)).toHaveLength(0)
    expect((await sync()).users).toBe(1)
    expect(live(mgr)).toHaveLength(0)
  })

  it('disconnect (keeping events): events stay in the calendar but are no longer updated', async () => {
    const s = await setup()
    const { mgr } = fresh()
    await connect(manager, mgr)
    await sync()
    expect(await cmd(manager, 'disconnectGoogleCalendar', { removeEvents: false })).toEqual({ removedEvents: 0 })
    expect(live(mgr)).toHaveLength(3)
    await pay(s.a.loan.id, s.a.installments[0].id, '1000.00')
    await sync()
    expect(byTask(mgr, s.a.installments[0].id, manager)!.summary).toBe('Yavira Capital – Customer Collection Due')
  })
})

describe('retries and limits', () => {
  it('a Google outage or rate limit stops that person\'s run, loses nothing, and the next run finishes it with no duplicates', async () => {
    await setup()
    const { mgr, stf } = fresh()
    await connect(manager, mgr); await connect(staff, stf)
    fake.fail(500, 'backendError', 2, 'POST')
    const r1 = await sync()
    expect(r1.failed).toBeGreaterThan(0)
    const logs = await all<CalendarSyncLogRow>('calendar_sync_log')
    expect(logs.some((l) => l.status === 'error' || l.status === 'partial')).toBe(true)
    expect((await conn(manager)).last_error).toMatch(/failed/)
    fake.clearFailures()
    const r2 = await sync()
    expect(r2.failed).toBe(0)
    expect(live(mgr)).toHaveLength(3)
    expect(live(stf)).toHaveLength(3)
    expect(fake.allEvents(mgr)).toHaveLength(3)
    expect((await conn(manager)).last_success_at).not.toBeNull()
    expect((await conn(manager)).last_error).toBeNull()
  })

  it('a rate limit (403 rateLimitExceeded) is treated as temporary, not as lost permission', async () => {
    await setup()
    const { mgr } = fresh()
    await connect(manager, mgr)
    fake.fail(403, 'rateLimitExceeded', 1, 'POST')
    await sync()
    expect((await conn(manager)).status).toBe('connected')
    fake.clearFailures()
    expect((await sync()).failed).toBe(0)
    expect(live(mgr)).toHaveLength(3)
  })

  it('a person with very many tasks is synced in bounded batches across runs', async () => {
    const s = await setup()
    const { mgr } = fresh()
    await connect(manager, mgr)
    const inst = ctx().db.collection('loan_installments')
    const batch = ctx().db.batch()
    for (let i = 0; i < 90; i++) batch.set(inst.doc(`bulk_${i}`), { ...(await inst.doc(s.a.installments[0].id).get()).data(), id: `bulk_${i}`, installment_number: 100 + i })
    await batch.commit()
    const r1 = await sync()
    expect(r1.created).toBe(60)
    const r2 = await sync()
    expect(r2.created).toBe(33) // 3 real tasks + 90 bulk = 93; 60 + 33
    expect(live(mgr)).toHaveLength(93)
  })
})

describe('settings, preferences and reporting', () => {
  it('the master switch and the window are the owner\'s; changes are validated, audited and take effect', async () => {
    const s = await setup()
    const { mgr } = fresh()
    await connect(manager, mgr)
    const good = { enabled: true, lookaheadDays: 60, completedPolicy: 'mark', eventTime: '10:30', eventMinutes: 45 }
    expect((await failure(cmd(manager, 'updateCalendarSettings', good))).status).toBe(403)
    expect((await failure(cmd(admin, 'updateCalendarSettings', { ...good, lookaheadDays: 200 }))).message).toMatch(/Look-ahead/)
    expect((await failure(cmd(admin, 'updateCalendarSettings', { ...good, eventTime: '23:50', eventMinutes: 45 }))).message).toMatch(/before midnight/)
    await cmd(admin, 'updateCalendarSettings', good)
    await cmd(admin, 'updateCalendarSettings', good)
    expect((await all<AuditLogRow>('audit_logs')).filter((a) => a.record_id === 'calendar')).toHaveLength(1)
    await sync()
    expect(live(mgr)).toHaveLength(4) // the 48-day task is inside a 60-day window now
    expect(byTask(mgr, s.a.installments[0].id, manager)!.start?.dateTime).toBe('2027-02-10T10:30:00')
    expect(byTask(mgr, s.a.installments[0].id, manager)!.end?.dateTime).toBe('2027-02-10T11:15:00')
    await cmd(admin, 'updateCalendarSettings', { ...good, enabled: false })
    fake.log.length = 0
    expect((await sync()).status).toBe('disabled')
    expect(fake.log).toHaveLength(0)
  })

  it('the default reminder is a preference: changing it rewrites the person\'s events; "none" removes the pop-up', async () => {
    const s = await setup()
    const { mgr } = fresh()
    await connect(manager, mgr)
    await sync()
    expect((await failure(cmd(manager, 'setCalendarPreferences', { reminderMinutes: 7 }))).message).toMatch(/listed/)
    await cmd(manager, 'setCalendarPreferences', { reminderMinutes: 60 })
    await sync()
    expect(byTask(mgr, s.a.installments[0].id, manager)!.reminders?.overrides).toEqual([{ method: 'popup', minutes: 60 }])
    await cmd(manager, 'setCalendarPreferences', { reminderMinutes: null })
    await sync()
    expect(byTask(mgr, s.a.installments[0].id, manager)!.reminders?.overrides).toEqual([])
  })

  it('"Sync now" works on the caller\'s own calendar only; history and last success time are reported', async () => {
    await setup()
    const { mgr, stf } = fresh()
    await connect(manager, mgr); await connect(staff, stf)
    const r = await cmd<{ users: number; created: number }>(manager, 'syncMyCalendarNow')
    expect(r).toMatchObject({ users: 1, created: 3 })
    expect(live(mgr)).toHaveLength(3)
    expect(live(stf)).toHaveLength(0)
    const st = await cmd<{ connection: { lastSuccessAt: string; events: number }; history: { trigger: string; created: number }[] }>(manager, 'myCalendarState')
    expect(st.connection.lastSuccessAt).toBeTruthy()
    expect(st.connection.events).toBe(3)
    expect(st.history[0]).toMatchObject({ trigger: 'manual', created: 3 })
    expect(JSON.stringify(st.history)).not.toContain(staff)
  })

  it('the administrator sees who is connected and the recent runs; others cannot', async () => {
    await setup()
    const { mgr, stf } = fresh()
    await connect(manager, mgr); await connect(staff, stf)
    await sync()
    const o = await cmd<{ connections: { userName: string; email: string; events: number; status: string }[]; logs: unknown[] }>(admin, 'calendarOverview')
    expect(o.connections.map((c) => c.userName).sort()).toEqual(['manager1', 'staff1'])
    expect(o.connections.every((c) => c.events === 3 && c.status === 'connected')).toBe(true)
    expect(o.logs.length).toBe(2)
    for (const u of [manager, staff]) expect((await failure(cmd(u, 'calendarOverview'))).status).toBe(403)
  })

  it('the overview opens (empty) before anyone has connected Google Calendar', async () => {
    // Production error 2026-12-20: Firestore.getAll() was called with no references and threw.
    const o = await cmd<{ connections: unknown[]; logs: unknown[] }>(admin, 'calendarOverview')
    expect(o).toEqual({ connections: [], logs: [] })
  })
})

describe('10. the hourly push reminders keep working, independently', () => {
  it('reminders still go out while calendar sync runs, and neither touches the other\'s records', async () => {
    const s = await setup()
    const { mgr } = fresh()
    await connect(manager, mgr)
    await cmd(manager, 'registerDevice', { token: 'device-'.padEnd(80, 'x'), label: 'phone' })
    const before = await all('notification_log')
    const [cal, rem] = await Promise.all([sync(), runReminderSweep(ctx())])
    expect(cal.created).toBe(3)
    expect(rem).toMatchObject({ status: 'done', sent: 1, tasks: 2 })
    expect(pushed).toHaveLength(1)
    expect(before).toHaveLength(0)
    // paying a task: the next reminder drops it AND the calendar marks it, each by its own logic
    await pay(s.a.loan.id, s.a.installments[0].id, '1000.00')
    clock = ist('2027-02-10', '09:00')
    await sync()
    const rem2 = await runReminderSweep(ctx())
    expect(rem2.sent).toBe(1)
    expect((pushed[1] as { body: string }).body).toContain('You have 1 pending collection.')
    expect(byTask(mgr, s.a.installments[0].id, manager)!.summary).toMatch(/Collected/)
    const reminderTasks = await all<{ handled: boolean }>('reminder_tasks')
    expect(reminderTasks.every((t) => t.handled === false)).toBe(true)
  })
})
