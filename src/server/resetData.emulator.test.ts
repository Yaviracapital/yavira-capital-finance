// The one-off "start empty again" tool (scripts/lib/resetData.mjs): business data goes, user accounts stay, numbering restarts.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getFirestore } from 'firebase-admin/firestore'
import { executeReset, planReset } from '../../scripts/lib/resetData.mjs'
import { adminApp, clearEmulators, closeClients, seedUser } from '../test/emulator'
import { runCommand } from './router'
import type { ServerContext } from './core'
import type { CustomerRow, LoanInstallmentRow, LoanRow } from '../types/database.types'

const clock = new Date('2027-02-10T06:00:00Z')
const ctx = (): ServerContext => ({ db: getFirestore(adminApp()), now: () => clock })
let admin: string, manager: string, staff: string
let n = 0
const rid = () => `req-${Date.now()}-${n++}-abcdef`
const cmd = async <T = unknown>(uid: string, name: string, input: Record<string, unknown> = {}): Promise<T> => (await runCommand(ctx(), uid, name, input)) as T
const names = async () => (await ctx().db.listCollections()).map((c) => c.id).sort()
const count = async (c: string) => (await ctx().db.collection(c).count().get()).data().count

async function seed() {
  await cmd(admin, 'recordManualLedgerEntry', { requestId: rid(), kind: 'owner_capital', date: '2027-01-01', amount: '100000.00', description: 'opening' })
  await cmd(admin, 'updateBusinessProfile', { requestId: rid(), displayName: 'Yavira Capital', address: '1 Road', phone: '9876543210', receiptFooter: '' })
  const c = await cmd<CustomerRow>(manager, 'createCustomer', { requestId: rid(), name: 'Ravi', mobile: '9876543210' })
  const l = await cmd<{ loan: LoanRow; installments: LoanInstallmentRow[] }>(manager, 'createLoan', { requestId: rid(), customerId: c.id, loanAmount: '1000.00', interestAmount: '0', numberOfInstallments: 1, repaymentFrequency: 'monthly', startDate: '2027-02-10', loanIssueDate: '2027-02-01' })
  await cmd(staff, 'recordCollection', { requestId: rid(), loanId: l.loan.id, installmentId: l.installments[0].id, paymentAmount: '400.00', paymentDate: '2027-02-10', paymentMode: 'cash' })
  await cmd(manager, 'markTaskHandled', { installmentId: l.installments[0].id, reason: 'test handled' })
  await cmd(manager, 'registerDevice', { token: 'device-'.padEnd(80, 'x'), label: 'phone' })
  await ctx().db.collection('notification_log').doc('x').set({ a: 1 })
  await ctx().db.collection('calendar_events').doc('y').set({ a: 1 })
}

beforeEach(async () => {
  await clearEmulators()
  admin = await seedUser({ username: 'admin1', role: 'DB_Admin' })
  manager = await seedUser({ username: 'manager1', role: 'Manager' })
  staff = await seedUser({ username: 'staff1', role: 'Staff' })
})
afterEach(closeClients)

describe('start empty again (keep the user accounts)', () => {
  it('a dry run lists every collection with its count and changes nothing', async () => {
    await seed()
    const before = await names()
    const plan = await planReset(ctx().db)
    expect(plan.rows.map((r) => r.name)).toEqual(before) // every collection in the database is listed, none missed
    expect(plan.rows.find((r) => r.name === 'profiles')).toMatchObject({ count: 3, keep: true })
    expect(plan.rows.find((r) => r.name === 'customers')).toMatchObject({ count: 1, keep: false })
    expect(plan.rows.find((r) => r.name === 'notification_log')).toMatchObject({ count: 1, keep: false })
    expect(await names()).toEqual(before)
    expect(await count('customers')).toBe(1)
  })

  it('deletes everything except the user accounts, including collections the tool has never heard of', async () => {
    await seed()
    await ctx().db.collection('some_future_collection').doc('z').set({ a: 1 })
    const r = await executeReset(ctx().db, await planReset(ctx().db))
    expect(r.profiles).toBe(3)
    const left = await names()
    expect(left.filter((c) => c !== 'audit_logs')).toEqual(['profiles'])
    expect(await count('profiles')).toBe(3)
    expect(r.deleted).toBeGreaterThan(10)
    expect((await ctx().db.collection('audit_logs').get()).docs.map((d) => d.data().module)).toEqual(['maintenance']) // only the record that the reset happened
  })

  it('people can still sign in and work afterwards, and every code starts again at 1', async () => {
    await seed()
    await executeReset(ctx().db, await planReset(ctx().db))
    const c = await cmd<CustomerRow>(manager, 'createCustomer', { requestId: rid(), name: 'First Real', mobile: '9876500001' })
    expect(c.customer_code).toBe('CUST-000001')
    await cmd(admin, 'recordManualLedgerEntry', { requestId: rid(), kind: 'owner_capital', date: '2027-02-01', amount: '5000.00', description: 'opening cash' })
    const l = await cmd<{ loan: LoanRow; installments: LoanInstallmentRow[] }>(manager, 'createLoan', { requestId: rid(), customerId: c.id, loanAmount: '900.00', interestAmount: '0', numberOfInstallments: 1, repaymentFrequency: 'monthly', startDate: '2027-03-10', loanIssueDate: '2027-02-01' })
    expect(l.loan.loan_code).toBe('LOAN-000001')
    const p = await cmd<{ receipt: { receipt_number: string } }>(staff, 'recordCollection', { requestId: rid(), loanId: l.loan.id, installmentId: l.installments[0].id, paymentAmount: '100.00', paymentDate: '2027-02-10', paymentMode: 'cash' })
    expect(p.receipt.receipt_number).toBe('RCPT-000001')
    expect(await cmd(admin, 'seedDefaultExpenseCategories')).toMatchObject({ created: expect.any(Number) })
  })

  it('--keep-settings keeps the business details and the reminder/calendar settings too', async () => {
    await seed()
    await cmd(admin, 'updateReminderSettings', { enabled: true, startTime: '09:00', endTime: '19:00', intervalMinutes: 30, notifyManager: true, notifyStaff: true, notifyAdmin: true })
    const plan = await planReset(ctx().db, { keepSettings: true })
    expect(plan.rows.find((r) => r.name === 'settings')?.keep).toBe(true)
    await executeReset(ctx().db, plan)
    expect((await ctx().db.collection('settings').doc('business').get()).data()?.display_name).toBe('Yavira Capital')
    expect((await ctx().db.collection('settings').doc('reminders').get()).data()?.start_time).toBe('09:00')
    expect(await count('customers')).toBe(0)
  })

  it('on an empty database it plans and does nothing harmful', async () => {
    const plan = await planReset(ctx().db)
    expect(plan.rows.every((r) => r.count === 0 || r.keep)).toBe(true)
    const r = await executeReset(ctx().db, plan)
    expect(r.profiles).toBe(3)
  })
})
