// The hourly pending-collection reminders against the real Firestore emulator, with a recording stand-in for Firebase Cloud Messaging.
// (The last mile, FCM -> a real phone, cannot be exercised from a test: see docs/REMINDERS.md for the on-device check.)
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getFirestore } from 'firebase-admin/firestore'
import { adminApp, clearEmulators, closeClients, seedUser } from '../test/emulator'
import { runCommand } from './router'
import { CommandError, type ServerContext } from './core'
import { runReminderSweep } from './reminders'
import type { PushMessage, PushOutcome, PushSender } from './push'
import type { AuditLogRow, CustomerRow, LoanInstallmentRow, LoanRow, NotificationLogRow, ReminderRunRow, ReminderTaskRow } from '../types/database.types'

class FakePush implements PushSender {
  sent: PushMessage[] = []
  dead = new Set<string>()
  flaky = new Set<string>()
  throwNext = 0
  async send(m: PushMessage): Promise<PushOutcome[]> {
    if (this.throwNext > 0) { this.throwNext--; throw new Error('FCM unavailable') }
    this.sent.push(m)
    return m.tokens.map((token) => (this.dead.has(token) ? { token, ok: false, errorCode: 'messaging/registration-token-not-registered' } : this.flaky.has(token) ? { token, ok: false, errorCode: 'messaging/internal-error' } : { token, ok: true }))
  }
  to(token: string) { return this.sent.filter((m) => m.tokens.includes(token)) }
}

// IST = UTC+5:30: 08:00 IST is 02:30Z.
const ist = (date: string, hhmm: string) => new Date(new Date(`${date}T${hhmm}:00Z`).getTime() - 330 * 60_000)
let clock = ist('2027-02-10', '08:00')
const push = new FakePush()
const ctx = (): ServerContext => ({ db: getFirestore(adminApp()), now: () => clock, push })
let admin: string, manager: string, staff: string
let n = 0
const rid = () => `req-${Date.now()}-${n++}-abcdef`
const token = (name: string) => `${name}-`.padEnd(80, 'x')
const cmd = async <T = unknown>(uid: string, name: string, input: Record<string, unknown> = {}): Promise<T> => (await runCommand(ctx(), uid, name, input)) as T
async function failure(p: Promise<unknown>): Promise<CommandError> { try { await p } catch (e) { return e as CommandError } throw new Error('expected the command to fail') }
const all = async <T,>(name: string) => (await ctx().db.collection(name).get()).docs.map((d) => ({ id: d.id, ...d.data() }) as T & { id: string })
const at = async (date: string, hhmm: string) => { clock = ist(date, hhmm); return runReminderSweep(ctx()) }
const bodyOf = (m: PushMessage) => m.body

interface Setup { a: { loan: LoanRow; installments: LoanInstallmentRow[] }; b: { loan: LoanRow; installments: LoanInstallmentRow[] }; customers: CustomerRow[] }
/** Two customers, each with one 1-installment loan due TODAY (2027-02-10): A owes 1,000 and B owes 2,000. */
async function setup(): Promise<Setup> {
  clock = ist('2027-02-01', '10:00')
  await cmd(admin, 'recordManualLedgerEntry', { requestId: rid(), kind: 'owner_capital', date: '2027-02-01', amount: '500000.00', description: 'opening capital' })
  const c1 = await cmd<CustomerRow>(manager, 'createCustomer', { requestId: rid(), name: 'Ravi', mobile: '9876543210' })
  const c2 = await cmd<CustomerRow>(manager, 'createCustomer', { requestId: rid(), name: 'Anu', mobile: '9876543211' })
  const mk = (c: CustomerRow, amount: string) => cmd<{ loan: LoanRow; installments: LoanInstallmentRow[] }>(manager, 'createLoan', { requestId: rid(), customerId: c.id, loanAmount: amount, interestAmount: '0', numberOfInstallments: 1, repaymentFrequency: 'monthly', startDate: '2027-02-10', loanIssueDate: '2027-02-01' })
  const a = await mk(c1, '1000.00')
  const b = await mk(c2, '2000.00')
  clock = ist('2027-02-10', '07:00')
  return { a, b, customers: [c1, c2] }
}
const register = (uid: string, name: string) => cmd(uid, 'registerDevice', { token: token(name), label: `${name} phone` })
const pay = (loanId: string, installmentId: string, amount: string) => cmd(staff, 'recordCollection', { requestId: rid(), loanId, installmentId, paymentAmount: amount, paymentDate: '2027-02-10', paymentMode: 'cash' })

beforeEach(async () => {
  await clearEmulators()
  push.sent = []; push.dead.clear(); push.flaky.clear(); push.throwNext = 0
  admin = await seedUser({ username: 'admin1', role: 'DB_Admin' })
  manager = await seedUser({ username: 'manager1', role: 'Manager' })
  staff = await seedUser({ username: 'staff1', role: 'Staff' })
})
afterEach(closeClients)

describe('1-2. first reminder and hourly repeats', () => {
  it('a new due task is reminded at 08:00 with the agreed wording, to every opted-in person', async () => {
    await setup()
    for (const [u, nm] of [[admin, 'admin'], [manager, 'manager'], [staff, 'staff']] as const) await register(u, nm)
    expect((await at('2027-02-10', '07:59')).status).toBe('outside_window')
    expect(push.sent).toHaveLength(0)
    const r = await at('2027-02-10', '08:00')
    expect(r).toMatchObject({ status: 'done', tasks: 2, recipients: 3, sent: 3 })
    expect(push.sent).toHaveLength(3)
    expect(push.sent[0].title).toBe('Yavira Capital – Pending Collection Reminder')
    expect(bodyOf(push.sent[0])).toBe('You have 2 pending collections.\nPending Amount: ₹3,000\nTap to view pending collection tasks.')
    expect(push.sent[0].url).toBe('/collections/pending')
    expect(bodyOf(push.sent[0])).not.toMatch(/Ravi|Anu|9876543210/) // nothing identifying on a lock screen
  })

  it('repeats every hour until 20:00, never overnight, and 15-minute polls in between add nothing', async () => {
    await setup(); await register(manager, 'manager')
    const times = ['08:00', '08:15', '08:30', '08:45', '09:00', '09:15', '10:00', '10:45', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00', '20:00', '20:15', '20:30', '21:00', '23:00']
    for (const t of times) await at('2027-02-10', t)
    expect(push.to(token('manager')).length).toBe(13) // 08:00 ... 20:00 inclusive
    const runs = await all<ReminderRunRow>('reminder_runs')
    expect(runs).toHaveLength(13)
    expect(runs.every((r) => r.status === 'done')).toBe(true)
    const tasks = await all<ReminderTaskRow>('reminder_tasks')
    expect(tasks).toHaveLength(2)
    expect(tasks.every((t) => t.reminder_count === 13 && t.first_reminded_at && t.last_slot_key === '2027-02-10_12')).toBe(true)
  })

  it('pending tasks resume the next morning, nothing before the start time', async () => {
    await setup(); await register(manager, 'manager')
    await at('2027-02-10', '20:00')
    const before = push.sent.length
    await at('2027-02-11', '00:30'); await at('2027-02-11', '05:00'); await at('2027-02-11', '07:59')
    expect(push.sent.length).toBe(before)
    const r = await at('2027-02-11', '08:00')
    expect(r.sent).toBe(1)
    expect(bodyOf(push.sent[push.sent.length - 1])).toContain('You have 2 pending collections.') // both are now overdue, still pending
    expect((await all<NotificationLogRow>('notification_log')).some((l) => l.slot_key === '2027-02-11_00' && l.overdue_count === 2)).toBe(true)
  })
})

describe('3-5. completion stops reminders for that task only; a partial payment does not', () => {
  it('a task paid in full drops out of the next reminder; the other customer keeps being reminded', async () => {
    const s = await setup(); await register(manager, 'manager')
    await at('2027-02-10', '08:00')
    clock = ist('2027-02-10', '09:30')
    await pay(s.a.loan.id, s.a.installments[0].id, '1000.00')
    await at('2027-02-10', '10:00')
    expect(bodyOf(push.sent[push.sent.length - 1])).toBe('You have 1 pending collection.\nLOAN-000002, installment 1\nPending Amount: ₹2,000\nTap to view pending collection tasks.')
    expect((await all<NotificationLogRow>('notification_log')).find((l) => l.slot_key === '2027-02-10_02')?.task_ids).toEqual([s.b.installments[0].id])
  })

  it('a partial payment keeps the reminders going for what is still owed', async () => {
    const s = await setup(); await register(manager, 'manager')
    await at('2027-02-10', '08:00')
    clock = ist('2027-02-10', '08:40')
    await pay(s.b.loan.id, s.b.installments[0].id, '500.00')
    await at('2027-02-10', '09:00')
    expect(bodyOf(push.sent[push.sent.length - 1])).toContain('You have 2 pending collections.')
    expect(bodyOf(push.sent[push.sent.length - 1])).toContain('Pending Amount: ₹2,500')
  })

  it('when everything is collected the reminders stop completely', async () => {
    const s = await setup(); await register(manager, 'manager')
    await at('2027-02-10', '08:00')
    clock = ist('2027-02-10', '08:30')
    await pay(s.a.loan.id, s.a.installments[0].id, '1000.00'); await pay(s.b.loan.id, s.b.installments[0].id, '2000.00')
    const r = await at('2027-02-10', '09:00')
    expect(r).toMatchObject({ status: 'done', tasks: 0, sent: 0 })
    await at('2027-02-10', '10:00'); await at('2027-02-10', '11:00')
    expect(push.sent).toHaveLength(1)
  })

  it('reversing a payment brings the task (and its reminders) back', async () => {
    const s = await setup(); await register(manager, 'manager')
    clock = ist('2027-02-10', '07:30')
    const paid = await pay(s.a.loan.id, s.a.installments[0].id, '1000.00') as { collection: { id: string } }
    await at('2027-02-10', '08:00')
    expect(bodyOf(push.sent[0])).toContain('You have 1 pending collection.')
    await cmd(admin, 'reverseCollection', { collectionId: paid.collection.id })
    await at('2027-02-10', '09:00')
    expect(bodyOf(push.sent[1])).toContain('You have 2 pending collections.')
  })

  it('a task marked handled stops for that task only, is audited, can be reopened, and Staff cannot do it', async () => {
    const s = await setup(); await register(manager, 'manager')
    const id = s.a.installments[0].id
    expect((await failure(cmd(staff, 'markTaskHandled', { installmentId: id, reason: 'paid by UPI' }))).status).toBe(403)
    expect((await failure(cmd(manager, 'markTaskHandled', { installmentId: id, reason: 'x' }))).message).toMatch(/reason/)
    await cmd(manager, 'markTaskHandled', { installmentId: id, reason: 'customer paid at the office' })
    expect((await failure(cmd(manager, 'markTaskHandled', { installmentId: id, reason: 'again please' }))).message).toMatch(/already stopped/)
    await at('2027-02-10', '08:00')
    expect(bodyOf(push.sent[0])).toContain('You have 1 pending collection.')
    await cmd(admin, 'reopenTask', { installmentId: id, reason: 'it was not paid after all' })
    await at('2027-02-10', '09:00')
    expect(bodyOf(push.sent[1])).toContain('You have 2 pending collections.')
    const audit = (await all<AuditLogRow>('audit_logs')).filter((a) => a.module === 'reminder_tasks')
    expect(audit).toHaveLength(2)
    expect(audit.find((a) => a.user_id === manager)?.new_data).toMatchObject({ handled: true, reason: 'customer paid at the office' })
    // the money is untouched
    expect((await ctx().db.collection('loan_installments').doc(id).get()).data()).toMatchObject({ status: 'unpaid', remaining_amount: '1000.00' })
  })

  it('a fully paid installment cannot be "handled" (nothing left to remind)', async () => {
    const s = await setup()
    await pay(s.a.loan.id, s.a.installments[0].id, '1000.00')
    expect((await failure(cmd(manager, 'markTaskHandled', { installmentId: s.a.installments[0].id, reason: 'already done' }))).message).toMatch(/fully paid/)
  })
})

describe('6-7. who is reminded', () => {
  it('only opted-in people with a registered device; opting out is personal and reversible', async () => {
    await setup()
    await register(manager, 'manager'); await register(staff, 'staff')
    await cmd(staff, 'setMyReminderPreference', { enabled: false })
    await at('2027-02-10', '08:00')
    expect(push.to(token('staff'))).toHaveLength(0)
    expect(push.to(token('manager'))).toHaveLength(1)
    await cmd(staff, 'setMyReminderPreference', { enabled: true })
    await at('2027-02-10', '09:00')
    expect(push.to(token('staff'))).toHaveLength(1)
  })

  it('the owner can switch a whole role off, and a person without a device gets nothing', async () => {
    await setup()
    await register(manager, 'manager'); await register(staff, 'staff') // admin has no device
    await cmd(admin, 'updateReminderSettings', { enabled: true, startTime: '08:00', endTime: '20:00', intervalMinutes: 60, notifyManager: false, notifyStaff: true, notifyAdmin: true })
    await at('2027-02-10', '08:00')
    expect(push.to(token('manager'))).toHaveLength(0)
    expect(push.to(token('staff'))).toHaveLength(1)
    expect(push.sent).toHaveLength(1)
  })

  it('disabled or deleted users are never notified', async () => {
    await setup()
    await register(staff, 'staff'); await register(manager, 'manager')
    await ctx().db.collection('profiles').doc(staff).update({ active: false })
    await ctx().db.collection('profiles').doc(manager).update({ deleted_at: '2027-02-09T00:00:00Z' })
    expect((await at('2027-02-10', '08:00')).sent).toBe(0)
    expect(push.sent).toHaveLength(0)
  })

  it('everyone sees the whole book: staff and manager get the same count and amount', async () => {
    await setup(); await register(manager, 'manager'); await register(staff, 'staff')
    await at('2027-02-10', '08:00')
    expect(bodyOf(push.to(token('staff'))[0])).toBe(bodyOf(push.to(token('manager'))[0]))
  })

  it('the master switch turns everything off', async () => {
    await setup(); await register(manager, 'manager')
    await cmd(admin, 'updateReminderSettings', { enabled: false, startTime: '08:00', endTime: '20:00', intervalMinutes: 60, notifyManager: true, notifyStaff: true, notifyAdmin: true })
    expect((await at('2027-02-10', '08:00')).status).toBe('disabled')
    expect(push.sent).toHaveLength(0)
  })

  it('a configured start time, interval and end time are honoured', async () => {
    await setup(); await register(manager, 'manager')
    await cmd(admin, 'updateReminderSettings', { enabled: true, startTime: '09:30', endTime: '12:00', intervalMinutes: 90, notifyManager: true, notifyStaff: true, notifyAdmin: true })
    for (const t of ['08:00', '09:00', '09:30', '10:00', '11:00', '11:15', '12:00', '13:00']) await at('2027-02-10', t)
    expect(push.sent).toHaveLength(2) // 09:30 and 11:00
  })
})

describe('8. no duplicates', () => {
  it('two runs at the same moment send exactly once per person', async () => {
    await setup(); await register(manager, 'manager'); await register(staff, 'staff')
    clock = ist('2027-02-10', '08:00')
    await Promise.all([runReminderSweep(ctx()), runReminderSweep(ctx()), runReminderSweep(ctx())])
    expect(push.sent).toHaveLength(2)
    expect(await all('notification_log')).toHaveLength(2)
  })

  it('even if the slot record is lost, a person already notified for the slot is not notified again', async () => {
    await setup(); await register(manager, 'manager')
    await at('2027-02-10', '08:00')
    await ctx().db.collection('reminder_runs').doc('2027-02-10_00').delete()
    const r = await at('2027-02-10', '08:10')
    expect(r.skipped).toBe(1)
    expect(push.sent).toHaveLength(1)
  })

  it('a slot that partly failed is retried: only the failed person is sent again', async () => {
    await setup(); await register(manager, 'manager'); await register(staff, 'staff')
    push.flaky.add(token('staff'))
    const first = await at('2027-02-10', '08:00')
    expect(first).toMatchObject({ status: 'partial', sent: 1, failed: 1 })
    push.flaky.clear()
    const second = await at('2027-02-10', '08:15')
    expect(second).toMatchObject({ status: 'done', sent: 1, skipped: 1 })
    expect(push.to(token('manager'))).toHaveLength(1)
    expect(push.to(token('staff'))).toHaveLength(2)
    const log = (await all<NotificationLogRow>('notification_log')).find((l) => l.user_id === staff)
    expect(log).toMatchObject({ status: 'sent', attempts: 2 })
    const tasks = await all<ReminderTaskRow>('reminder_tasks')
    expect(tasks.every((t) => t.reminder_count === 1)).toBe(true) // the slot counts once per task however often it is retried
  })

  it('a send that throws is recorded as failed, then recovered on the next poll; after three attempts it gives up for that slot', async () => {
    await setup(); await register(manager, 'manager')
    push.throwNext = 3
    expect((await at('2027-02-10', '08:00')).status).toBe('partial')
    expect((await at('2027-02-10', '08:15')).status).toBe('partial')
    expect((await at('2027-02-10', '08:20')).status).toBe('partial')
    const r = await at('2027-02-10', '08:25')
    expect(r.skipped).toBe(1) // three attempts used: no endless retries
    expect((await all<NotificationLogRow>('notification_log'))[0]).toMatchObject({ status: 'failed', attempts: 3, error: 'FCM unavailable' })
    await at('2027-02-10', '09:00') // the next hour is a fresh slot
    expect((await all<NotificationLogRow>('notification_log')).filter((l) => l.status === 'failed')).toHaveLength(1)
  })
})

describe('devices', () => {
  it('one person with several devices gets the reminder on all of them in one message', async () => {
    await setup()
    await cmd(manager, 'registerDevice', { token: token('phone'), label: 'Chrome on Android' })
    await cmd(manager, 'registerDevice', { token: token('tablet'), label: 'Safari on iPad' })
    await at('2027-02-10', '08:00')
    expect(push.sent).toHaveLength(1)
    expect(push.sent[0].tokens.sort()).toEqual([token('phone'), token('tablet')].sort())
    expect((await all<NotificationLogRow>('notification_log'))[0]).toMatchObject({ devices: 2, devices_ok: 2 })
  })

  it('a dead device is removed, a temporarily failing one is kept with its error, the good one still receives', async () => {
    await setup()
    for (const t of ['good', 'dead', 'flaky']) await cmd(manager, 'registerDevice', { token: token(t), label: t })
    push.dead.add(token('dead')); push.flaky.add(token('flaky'))
    await at('2027-02-10', '08:00')
    const devices = await all<{ token: string; last_error: string | null; last_success_at: string | null }>('device_tokens')
    expect(devices.map((d) => d.token).sort()).toEqual([token('flaky'), token('good')].sort())
    expect(devices.find((d) => d.token === token('flaky'))?.last_error).toBe('messaging/internal-error')
    expect(devices.find((d) => d.token === token('good'))?.last_success_at).not.toBeNull()
    expect((await all<NotificationLogRow>('notification_log'))[0]).toMatchObject({ status: 'sent', devices_ok: 1, devices_failed: 2, tokens_removed: 1 })
  })

  it('registering is idempotent, a shared phone moves to whoever signed in last, and the cap and bad tokens are enforced', async () => {
    await register(manager, 'phone'); await register(manager, 'phone')
    expect(await all('device_tokens')).toHaveLength(1)
    await cmd(staff, 'registerDevice', { token: token('phone'), label: 'shared' })
    const d = await all<{ user_id: string }>('device_tokens')
    expect(d).toHaveLength(1)
    expect(d[0].user_id).toBe(staff)
    expect((await failure(cmd(staff, 'registerDevice', { token: 'short' }))).message).toMatch(/valid/)
    for (let i = 0; i < 10; i++) await cmd(manager, 'registerDevice', { token: token(`m${i}`), label: 'x' })
    expect((await failure(cmd(manager, 'registerDevice', { token: token('one-too-many') }))).message).toMatch(/10 devices/)
  })

  it('you can remove only your own device, and a removed device is no longer notified', async () => {
    await setup()
    const mine = await register(manager, 'manager') as { deviceId: string }
    expect((await failure(cmd(staff, 'removeDevice', { deviceId: mine.deviceId }))).status).toBe(403)
    expect(await cmd(manager, 'removeDevice', { deviceId: mine.deviceId })).toEqual({ removed: true })
    await at('2027-02-10', '08:00')
    expect(push.sent).toHaveLength(0)
  })

  it('"my notifications" reports devices without ever returning the token itself', async () => {
    await register(manager, 'manager')
    const st = await cmd<{ devices: Record<string, unknown>[]; reminders: boolean; window: { times: string[] }; roleEnabled: boolean }>(manager, 'myNotificationState')
    expect(st.devices).toHaveLength(1)
    expect(JSON.stringify(st)).not.toContain(token('manager'))
    expect(st).toMatchObject({ reminders: true, roleEnabled: true })
    expect(st.window.times).toHaveLength(13)
  })

  it('the test notification reaches every device of the caller, reports the result and is rate limited', async () => {
    await register(manager, 'manager')
    expect((await failure(cmd(staff, 'sendTestNotification'))).message).toMatch(/No device/)
    clock = ist('2027-02-10', '12:00')
    expect(await cmd(manager, 'sendTestNotification')).toMatchObject({ sent: 1, failed: 0 })
    expect(push.sent[0].title).toBe('Yavira Capital – Test notification')
    expect((await failure(cmd(manager, 'sendTestNotification'))).status).toBe(429)
    clock = ist('2027-02-10', '12:01')
    push.dead.add(token('manager'))
    expect(await cmd(manager, 'sendTestNotification')).toMatchObject({ sent: 0, removed: 1 })
  })
})

describe('9. only reminds about what is really collectable', () => {
  it('ignores future installments, cancelled/consolidated/deleted loans and deleted customers', async () => {
    const s = await setup(); await register(manager, 'manager')
    await ctx().db.collection('loans').doc(s.a.loan.id).update({ status: 'consolidated' })
    await ctx().db.collection('customers').doc(s.customers[1].id).update({ deleted_at: '2027-02-09T00:00:00Z' })
    const r = await at('2027-02-10', '08:00')
    expect(r.tasks).toBe(0)
    expect(push.sent).toHaveLength(0)
  })

  it('an installment due tomorrow is not a task today', async () => {
    const s = await setup(); await register(manager, 'manager')
    await ctx().db.collection('loan_installments').doc(s.a.installments[0].id).update({ due_date: '2027-02-11' })
    await at('2027-02-10', '08:00')
    expect(bodyOf(push.sent[0])).toContain('You have 1 pending collection.')
  })
})

describe('settings, history and run-now (DB_Admin)', () => {
  it('settings are validated, audited, idempotent and DB_Admin only', async () => {
    const good = { enabled: true, startTime: '08:30', endTime: '19:00', intervalMinutes: 30, notifyManager: true, notifyStaff: false, notifyAdmin: true }
    expect((await failure(cmd(manager, 'updateReminderSettings', good))).status).toBe(403)
    expect((await failure(cmd(admin, 'updateReminderSettings', { ...good, startTime: '21:00' }))).message).toMatch(/not be before/)
    expect((await failure(cmd(admin, 'updateReminderSettings', { ...good, intervalMinutes: 5 }))).message).toMatch(/interval/)
    expect((await failure(cmd(admin, 'updateReminderSettings', { ...good, enabled: 'yes' }))).message).toMatch(/true or false/)
    await cmd(admin, 'updateReminderSettings', good)
    await cmd(admin, 'updateReminderSettings', good)
    const audit = (await all<AuditLogRow>('audit_logs')).filter((a) => a.record_id === 'reminders')
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ old_data: { start_time: '08:00', interval_minutes: 60 }, new_data: { start_time: '08:30', interval_minutes: 30, notify_staff: false } })
  })

  it('history lists runs and deliveries for the admin only', async () => {
    await setup(); await register(manager, 'manager')
    await at('2027-02-10', '08:00'); await at('2027-02-10', '09:00')
    const h = await cmd<{ runs: ReminderRunRow[]; deliveries: NotificationLogRow[] }>(admin, 'listNotificationHistory')
    expect(h.runs.map((r) => r.slot_key)).toEqual(['2027-02-10_01', '2027-02-10_00'])
    expect(h.deliveries).toHaveLength(2)
    expect(h.deliveries[0]).toMatchObject({ user_name: 'manager1', task_count: 2, pending_amount: '3000.00', status: 'sent' })
    for (const u of [manager, staff]) expect((await failure(cmd(u, 'listNotificationHistory'))).status).toBe(403)
  })

  it('run-now does the same job once, is audited, does nothing outside the window and never repeats a sent slot', async () => {
    await setup(); await register(manager, 'manager')
    clock = ist('2027-02-10', '06:00')
    expect((await cmd<{ status: string }>(admin, 'runReminderCheckNow')).status).toBe('outside_window')
    clock = ist('2027-02-10', '08:05')
    expect(await cmd(admin, 'runReminderCheckNow')).toMatchObject({ status: 'done', sent: 1 })
    expect(await cmd(admin, 'runReminderCheckNow')).toMatchObject({ status: 'already_done', sent: 0 })
    expect(push.sent).toHaveLength(1)
    expect((await all<ReminderRunRow>('reminder_runs'))[0].trigger).toBe('manual')
    expect((await all<AuditLogRow>('audit_logs')).filter((a) => a.module === 'notifications')).toHaveLength(3)
    expect((await failure(cmd(staff, 'runReminderCheckNow'))).status).toBe(403)
  })
})
