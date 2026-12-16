// Correcting a live loan's repayment schedule: what may change, what must not, and what happens when screens or payments race.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getFirestore } from 'firebase-admin/firestore'
import { adminApp, clearEmulators, closeClients, seedUser } from '../test/emulator'
import { runCommand } from './router'
import { CommandError, type ServerContext } from './core'
import { calculateOutstanding, sumMoney } from '../engine/financialEngine'
import { computeBusinessCash } from '../engine/capitalEngine'
import type { AuditLogRow, CapitalTransactionRow, CustomerRow, LoanInstallmentRow, LoanRow, ScheduleRevisionRow } from '../types/database.types'

const clock = new Date('2027-02-10T06:00:00Z')
const ctx = (): ServerContext => ({ db: getFirestore(adminApp()), now: () => clock })
let admin: string, manager: string, staff: string
let n = 0
const rid = () => `req-${Date.now()}-${n++}-abcdef`
const cmd = async <T = unknown>(uid: string, name: string, input: Record<string, unknown>): Promise<T> => (await runCommand(ctx(), uid, name, input)) as T
async function failure(p: Promise<unknown>): Promise<CommandError> {
  try { await p } catch (e) { return e as CommandError }
  throw new Error('expected the command to fail')
}
async function all<T>(name: string, where?: [string, string]): Promise<(T & { id: string })[]> {
  let q: FirebaseFirestore.Query = ctx().db.collection(name)
  if (where) q = q.where(where[0], '==', where[1])
  return (await q.get()).docs.map((d) => ({ id: d.id, ...d.data() }) as T & { id: string })
}
const live = async (loanId: string) => (await all<LoanInstallmentRow>('loan_installments', ['loan_id', loanId])).sort((a, b) => a.installment_number - b.installment_number)
const loanOf = async (id: string) => (await all<LoanRow>('loans')).find((l) => l.id === id) as LoanRow

type Setup = { loan: LoanRow; inst: LoanInstallmentRow[] }
async function newLoan(): Promise<Setup> {
  const c = await cmd<CustomerRow>(manager, 'createCustomer', { requestId: rid(), name: 'Ravi', mobile: '9876543210' })
  // 100,000 + 20,000 interest over 3 monthly installments of 40,000: due 31 Jan, 28 Feb, 31 Mar 2027
  const out = await cmd<{ loan: LoanRow; installments: LoanInstallmentRow[] }>(manager, 'createLoan', { requestId: rid(), customerId: c.id, loanAmount: '100000.00', interestAmount: '20000.00', numberOfInstallments: 3, repaymentFrequency: 'monthly', startDate: '2027-01-31', loanIssueDate: '2027-01-20' })
  return { loan: out.loan, inst: out.installments }
}
const pay = (loanId: string, installmentId: string, amount: string) => cmd(staff, 'recordCollection', { requestId: rid(), loanId, installmentId, paymentAmount: amount, paymentDate: '2027-02-10', paymentMode: 'cash' })
const correct = (uid: string, loanId: string, lines: { installmentId: string | null; dueDate: string; amount: string }[], over: Record<string, unknown> = {}) =>
  cmd<{ loan: LoanRow; installments: LoanInstallmentRow[]; alreadyApplied: boolean }>(uid, 'correctLoanSchedule', { requestId: rid(), loanId, baseVersion: 1, reason: 'customer asked to reschedule', lines, ...over })

beforeEach(async () => {
  await clearEmulators()
  admin = await seedUser({ username: 'admin1', role: 'DB_Admin' })
  manager = await seedUser({ username: 'manager1', role: 'Manager' })
  staff = await seedUser({ username: 'staff1', role: 'Staff' })
})
afterEach(closeClients)

describe('correctLoanSchedule: what it can do', () => {
  it('moves dates and re-amounts unpaid installments while a paid one stays untouched; total, split and revision are exact', async () => {
    const { loan, inst } = await newLoan()
    await pay(loan.id, inst[0].id, '40000') // installment 1 paid in full -> locked
    const cashBefore = computeBusinessCash(await all<CapitalTransactionRow>('capital_transactions'), 'pool_default')
    const out = await correct(manager, loan.id, [
      { installmentId: inst[1].id, dueDate: '2027-03-15', amount: '30000.00' },
      { installmentId: inst[2].id, dueDate: '2027-04-30', amount: '50000.00' },
    ])
    expect(out.alreadyApplied).toBe(false)
    const rows = await live(loan.id)
    expect(rows.map((r) => [r.installment_number, r.due_date, r.installment_amount, r.status])).toEqual([[1, '2027-01-31', '40000.00', 'paid'], [2, '2027-03-15', '30000.00', 'unpaid'], [3, '2027-04-30', '50000.00', 'unpaid']])
    expect(rows[0]).toMatchObject({ amount_paid: '40000.00', principal_component: inst[0].principal_component, interest_component: inst[0].interest_component }) // locked: untouched
    expect(sumMoney(rows.map((r) => r.installment_amount))).toBe('120000.00')
    expect(sumMoney(rows.map((r) => r.interest_component))).toBe('20000.00')
    expect(sumMoney(rows.map((r) => r.principal_component))).toBe('100000.00')
    expect(rows.every((r) => Number(r.principal_component) >= 0)).toBe(true)
    expect(await loanOf(loan.id)).toMatchObject({ schedule_version: 2, end_date: '2027-04-30', start_date: '2027-01-31', number_of_installments: 3 })
    const [rev] = (await all<ScheduleRevisionRow>('schedule_revisions')).filter((r) => r.version === 2)
    expect(rev).toMatchObject({ id: `${loan.id}_v2`, action: 'corrected', reason: 'customer asked to reschedule', actor_id: manager })
    expect(rev.before).toHaveLength(3)
    expect(rev.before?.[1]).toMatchObject({ due_date: '2027-02-28', installment_amount: '40000.00' })
    expect(rev.after[1]).toMatchObject({ due_date: '2027-03-15', installment_amount: '30000.00' })
    // no money moved
    expect(computeBusinessCash(await all<CapitalTransactionRow>('capital_transactions'), 'pool_default')).toBe(cashBefore)
    expect(calculateOutstanding('120000.00', sumMoney(rows.map((r) => r.amount_paid)))).toBe('80000.00')
    expect((await all<AuditLogRow>('audit_logs')).some((l) => l.action === 'schedule_corrected' && l.record_id === loan.id && l.user_id === manager)).toBe(true)
  })

  it('adds an installment (split one into two) and renumbers by date; new installments can be paid', async () => {
    const { loan, inst } = await newLoan()
    const out = await correct(manager, loan.id, [
      { installmentId: inst[0].id, dueDate: '2027-01-31', amount: '40000.00' },
      { installmentId: inst[1].id, dueDate: '2027-02-28', amount: '40000.00' },
      { installmentId: inst[2].id, dueDate: '2027-03-31', amount: '20000.00' },
      { installmentId: null, dueDate: '2027-04-15', amount: '20000.00' },
    ])
    expect(out.installments.map((i) => i.installment_number)).toEqual([1, 2, 3, 4])
    expect(await loanOf(loan.id)).toMatchObject({ number_of_installments: 4, end_date: '2027-04-15', schedule_version: 2 })
    const added = (await live(loan.id))[3]
    expect(added).toMatchObject({ installment_amount: '20000.00', status: 'unpaid', amount_paid: '0.00', due_date: '2027-04-15' })
    await pay(loan.id, added.id, '20000') // the new installment accepts a payment
    expect((await live(loan.id))[3].status).toBe('paid')
  })

  it('removes installments (merge the last two) and the total stays exact', async () => {
    const { loan, inst } = await newLoan()
    await correct(manager, loan.id, [{ installmentId: inst[0].id, dueDate: '2027-01-31', amount: '40000.00' }, { installmentId: inst[1].id, dueDate: '2027-02-28', amount: '80000.00' }])
    const rows = await live(loan.id)
    expect(rows).toHaveLength(2)
    expect(sumMoney(rows.map((r) => r.installment_amount))).toBe('120000.00')
    expect(await loanOf(loan.id)).toMatchObject({ number_of_installments: 2, end_date: '2027-02-28' })
    expect((await all<LoanInstallmentRow>('loan_installments')).some((i) => i.id === inst[2].id)).toBe(false)
  })

  it('moving an overdue installment into the future makes the loan active again', async () => {
    const { loan, inst } = await newLoan()
    await pay(loan.id, inst[1].id, '40000') // pay #2 so #1 (due 31 Jan, before the 10 Feb clock) is the overdue one
    expect((await loanOf(loan.id)).status).toBe('overdue')
    await correct(manager, loan.id, [{ installmentId: inst[0].id, dueDate: '2027-02-20', amount: '40000.00' }, { installmentId: inst[2].id, dueDate: '2027-03-31', amount: '40000.00' }])
    expect((await loanOf(loan.id)).status).toBe('active')
  })

  it('is idempotent per requestId: a retry after a lost response does not create another version', async () => {
    const { loan, inst } = await newLoan()
    const lines = [{ installmentId: inst[0].id, dueDate: '2027-02-12', amount: '40000.00' }, { installmentId: inst[1].id, dueDate: '2027-02-28', amount: '40000.00' }, { installmentId: inst[2].id, dueDate: '2027-03-31', amount: '40000.00' }]
    const requestId = rid()
    await correct(manager, loan.id, lines, { requestId })
    const again = await correct(manager, loan.id, lines, { requestId })
    expect(again.alreadyApplied).toBe(true)
    expect((await loanOf(loan.id)).schedule_version).toBe(2)
    expect(await all('schedule_revisions')).toHaveLength(2) // v1 (activation) + v2
  })
})

describe('correctLoanSchedule: what it must refuse', () => {
  const same = (inst: LoanInstallmentRow[]) => inst.map((i) => ({ installmentId: i.id, dueDate: i.due_date, amount: i.installment_amount }))

  it('Staff cannot correct a schedule', async () => {
    const { loan, inst } = await newLoan()
    expect((await failure(correct(staff, loan.id, same(inst)))).status).toBe(403)
  })
  it('requires a reason and a base version', async () => {
    const { loan, inst } = await newLoan()
    expect((await failure(correct(manager, loan.id, same(inst), { reason: '' }))).message).toMatch(/reason/i)
    expect((await failure(correct(manager, loan.id, same(inst), { baseVersion: undefined }))).message).toMatch(/baseVersion/)
  })
  it('refuses a total that is off by even one paisa, naming the difference, and changes nothing', async () => {
    const { loan, inst } = await newLoan()
    const bad = same(inst)
    bad[2] = { ...bad[2], amount: '39999.99' }
    expect((await failure(correct(manager, loan.id, bad))).message).toMatch(/differs from the required repayment amount by ₹0\.01/)
    expect((await loanOf(loan.id)).schedule_version).toBe(1)
    expect((await live(loan.id)).map((r) => r.installment_amount)).toEqual(['40000.00', '40000.00', '40000.00'])
  })
  it('refuses duplicate dates and impossible dates', async () => {
    const { loan, inst } = await newLoan()
    const dup = same(inst)
    dup[1] = { ...dup[1], dueDate: dup[0].dueDate }
    expect((await failure(correct(manager, loan.id, dup))).message).toMatch(/same due date/)
    const bad = same(inst)
    bad[0] = { ...bad[0], dueDate: '2027-02-30' }
    expect((await failure(correct(manager, loan.id, bad))).message).toMatch(/real date/)
  })
  it('refuses to touch an installment that already has a payment, even a partial one', async () => {
    const { loan, inst } = await newLoan()
    await pay(loan.id, inst[0].id, '1000') // part-paid -> locked
    const err = await failure(correct(manager, loan.id, same(inst)))
    expect(err.status).toBe(409)
    expect(err.message).toMatch(/has a payment on it/)
    expect((await loanOf(loan.id)).schedule_version).toBe(1)
  })
  it('a payment that lands AFTER the screen was loaded is not overwritten', async () => {
    const { loan, inst } = await newLoan()
    const edited = [{ installmentId: inst[0].id, dueDate: '2027-01-31', amount: '40000.00' }, { installmentId: inst[1].id, dueDate: '2027-03-10', amount: '30000.00' }, { installmentId: inst[2].id, dueDate: '2027-03-31', amount: '50000.00' }]
    await pay(loan.id, inst[1].id, '5000') // somebody collects on installment 2 while the form is open
    const err = await failure(correct(manager, loan.id, edited))
    expect(err.status).toBe(409)
    expect((await live(loan.id))[1]).toMatchObject({ installment_amount: '40000.00', amount_paid: '5000.00' })
  })
  it('a screen that is out of date (someone else corrected first) is refused with a reload message', async () => {
    const { loan, inst } = await newLoan()
    await correct(manager, loan.id, [{ installmentId: inst[0].id, dueDate: '2027-02-01', amount: '40000.00' }, { installmentId: inst[1].id, dueDate: '2027-02-28', amount: '40000.00' }, { installmentId: inst[2].id, dueDate: '2027-03-31', amount: '40000.00' }])
    const err = await failure(correct(admin, loan.id, same(inst))) // still baseVersion 1
    expect(err.status).toBe(409)
    expect(err.message).toMatch(/Reload the page/)
  })
  it('two simultaneous corrections: exactly one wins', async () => {
    const { loan, inst } = await newLoan()
    const a = [{ installmentId: inst[0].id, dueDate: '2027-02-02', amount: '40000.00' }, { installmentId: inst[1].id, dueDate: '2027-02-28', amount: '40000.00' }, { installmentId: inst[2].id, dueDate: '2027-03-31', amount: '40000.00' }]
    const b = [{ installmentId: inst[0].id, dueDate: '2027-02-03', amount: '40000.00' }, { installmentId: inst[1].id, dueDate: '2027-02-28', amount: '40000.00' }, { installmentId: inst[2].id, dueDate: '2027-03-31', amount: '40000.00' }]
    const results = await Promise.allSettled([correct(manager, loan.id, a), correct(admin, loan.id, b)])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect((await loanOf(loan.id)).schedule_version).toBe(2)
  })
  it('refuses foreign installment ids, and removing an installment that carries a penalty', async () => {
    const { loan, inst } = await newLoan()
    const other = await newLoan()
    expect((await failure(correct(manager, loan.id, [...same(inst).slice(0, 2), { installmentId: other.inst[0].id, dueDate: '2027-03-31', amount: '40000.00' }]))).message).toMatch(/does not belong/)
    await cmd(manager, 'setInstallmentPenalty', { installmentId: inst[2].id, penaltyAmount: '200' })
    expect((await failure(correct(manager, loan.id, [{ installmentId: inst[0].id, dueDate: '2027-01-31', amount: '40000.00' }, { installmentId: inst[1].id, dueDate: '2027-02-28', amount: '80000.00' }]))).message).toMatch(/penalty recorded/)
  })
  it('refuses when every installment is already paid', async () => {
    const { loan, inst } = await newLoan()
    for (const i of inst) await pay(loan.id, i.id, '40000')
    expect((await failure(correct(manager, loan.id, []))).message).toMatch(/nothing left to change/)
  })
})
