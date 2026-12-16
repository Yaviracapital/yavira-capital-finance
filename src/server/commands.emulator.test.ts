// Server commands against the REAL Firestore emulator (Admin SDK, like production). Covers authorization, validation,
// idempotency, atomicity-visible effects (ledger, receipts, counters, audit) and reversals.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getFirestore } from 'firebase-admin/firestore'
import { adminApp, clearEmulators, closeClients, seedUser } from '../test/emulator'
import { runCommand } from './router'
import { CommandError, type ServerContext } from './core'
import { computeBusinessCash } from '../engine/capitalEngine'
import { sumMoney } from '../engine/financialEngine'
import type { AuditLogRow, CapitalTransactionRow, CollectionRow, CustomerRow, LoanInstallmentRow, LoanRow, ReceiptRow } from '../types/database.types'

let clock = new Date('2027-02-10T06:00:00Z') // 11:30 IST on 2027-02-10
const ctx = (): ServerContext => ({ db: getFirestore(adminApp()), now: () => clock })
let admin: string, manager: string, staff: string, disabled: string
let n = 0
const rid = () => `req-${Date.now()}-${n++}-abcdef`

async function cmd<T = Record<string, never>>(uid: string, name: string, input: Record<string, unknown>): Promise<T> {
  return (await runCommand(ctx(), uid, name, input)) as T
}
async function failure(p: Promise<unknown>): Promise<CommandError> {
  try {
    await p
  } catch (e) {
    return e as CommandError
  }
  throw new Error('expected the command to fail')
}
async function all<T>(name: string, where?: [string, string]): Promise<(T & { id: string })[]> {
  let q: FirebaseFirestore.Query = ctx().db.collection(name)
  if (where) q = q.where(where[0], '==', where[1])
  return (await q.get()).docs.map((d) => ({ id: d.id, ...d.data() }) as T & { id: string })
}
const cash = async () => computeBusinessCash(await all<CapitalTransactionRow>('capital_transactions'), 'pool_default')

const customerInput = (over: Record<string, unknown> = {}) => ({ requestId: rid(), name: 'Ravi Kumar', mobile: '9876543210', area: 'Gandhipuram', state: 'Tamil Nadu', ...over })
async function newCustomer(): Promise<CustomerRow> {
  return cmd<CustomerRow>(manager, 'createCustomer', customerInput())
}
const loanInput = (customerId: string, over: Record<string, unknown> = {}) => ({
  requestId: rid(), customerId, loanAmount: '100000.00', interestAmount: '20000.00', numberOfInstallments: 3,
  repaymentFrequency: 'monthly', startDate: '2027-01-31', loanIssueDate: '2027-01-20', ...over,
})
async function newLoan(over: Record<string, unknown> = {}) {
  const c = await newCustomer()
  return cmd<{ loan: LoanRow; installments: LoanInstallmentRow[] }>(manager, 'createLoan', loanInput(c.id, over))
}

beforeEach(async () => {
  clock = new Date('2027-02-10T06:00:00Z')
  await clearEmulators()
  admin = await seedUser({ username: 'admin1', role: 'DB_Admin' })
  manager = await seedUser({ username: 'manager1', role: 'Manager' })
  staff = await seedUser({ username: 'staff1', role: 'Staff' })
  disabled = await seedUser({ username: 'gone1', role: 'Manager', active: false })
})
afterEach(closeClients)

describe('authorization', () => {
  it('rejects unknown commands and disabled accounts', async () => {
    expect((await failure(cmd(manager, 'dropEverything', {}))).status).toBe(404)
    expect((await failure(cmd(disabled, 'createCustomer', customerInput()))).status).toBe(403)
    expect((await failure(runCommand(ctx(), 'no-such-uid', 'createCustomer', customerInput()))).status).toBe(403)
  })
  it('E-2: Staff cannot create or update customers; Manager can', async () => {
    expect((await failure(cmd(staff, 'createCustomer', customerInput()))).status).toBe(403)
    const c = await cmd<CustomerRow>(manager, 'createCustomer', customerInput())
    expect(c.customer_code).toBe('CUST-000001')
    expect((await failure(cmd(staff, 'updateCustomer', { customerId: c.id, name: 'x', mobile: '9876543210' }))).status).toBe(403)
  })
  it('Staff cannot create loans or delete anything; Manager cannot delete or reverse', async () => {
    const c = await newCustomer()
    expect((await failure(cmd(staff, 'createLoan', loanInput(c.id)))).status).toBe(403)
    const { loan } = await cmd<{ loan: LoanRow }>(manager, 'createLoan', loanInput(c.id))
    expect((await failure(cmd(manager, 'deleteLoan', { loanId: loan.id }))).status).toBe(403)
    expect((await failure(cmd(manager, 'deleteCustomer', { customerId: c.id }))).status).toBe(403)
    expect((await failure(cmd(manager, 'reverseCollection', { collectionId: 'x' }))).status).toBe(403)
  })
})

describe('customers', () => {
  it('validates input and is idempotent per requestId (one code, one audit entry)', async () => {
    expect((await failure(cmd(manager, 'createCustomer', customerInput({ mobile: '12345' })))).message).toMatch(/10 digits/)
    expect((await failure(cmd(manager, 'createCustomer', customerInput({ name: '' })))).message).toMatch(/name is required/)
    const input = customerInput()
    const a = await cmd<CustomerRow>(manager, 'createCustomer', input)
    const b = await cmd<CustomerRow>(manager, 'createCustomer', input)
    expect(b.id).toBe(a.id)
    expect(await all('customers')).toHaveLength(1)
    const next = await cmd<CustomerRow>(manager, 'createCustomer', customerInput())
    expect(next.customer_code).toBe('CUST-000002') // the retry did not burn a number
    expect((await all<AuditLogRow>('audit_logs')).filter((l) => l.record_id === a.id)).toHaveLength(1)
  })
})

describe('createLoan', () => {
  it('creates the loan, exact installments with the principal/interest split, the disbursement, a revision and an audit entry', async () => {
    const { loan, installments } = await newLoan()
    expect(loan).toMatchObject({ loan_code: 'LOAN-000001', total_repayment: '120000.00', status: 'active', capital_pool_id: 'pool_default', schedule_version: 1, end_date: '2027-03-31' })
    expect(installments.map((i) => i.due_date)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31'])
    expect(sumMoney(installments.map((i) => i.installment_amount))).toBe('120000.00')
    expect(sumMoney(installments.map((i) => i.interest_component))).toBe('20000.00')
    expect(sumMoney(installments.map((i) => i.principal_component))).toBe('100000.00')
    const ledger = await all<CapitalTransactionRow>('capital_transactions')
    expect(ledger).toHaveLength(1)
    expect(ledger[0]).toMatchObject({ type: 'loan_disbursement', direction: 'out', amount: '100000.00', date: '2027-01-20', reference_id: loan.id })
    expect(await cash()).toBe('-100000.00')
    expect((await all('schedule_revisions')).map((r) => r.id)).toEqual([`${loan.id}_v1`])
    expect((await all<AuditLogRow>('audit_logs')).some((l) => l.record_id === loan.id && l.action === 'loan_creation')).toBe(true)
    const pools = await all<{ pool_code: string; is_default: boolean }>('capital_pools')
    expect(pools).toHaveLength(1)
    expect(pools[0]).toMatchObject({ pool_code: 'POOL-000001', is_default: true })
  })
  it('is idempotent per requestId: a retry creates no second loan, schedule or ledger entry', async () => {
    const c = await newCustomer()
    const input = loanInput(c.id)
    const a = await cmd<{ loan: LoanRow }>(manager, 'createLoan', input)
    const b = await cmd<{ loan: LoanRow; installments: LoanInstallmentRow[] }>(manager, 'createLoan', input)
    expect(b.loan.id).toBe(a.loan.id)
    expect(b.installments).toHaveLength(3)
    expect(await all('loans')).toHaveLength(1)
    expect(await all('loan_installments')).toHaveLength(3)
    expect(await all('capital_transactions')).toHaveLength(1)
    expect(await all('capital_pools')).toHaveLength(1)
  })
  it('re-validates a client-edited schedule and rejects tampering', async () => {
    const c = await newCustomer()
    const good = await cmd<{ installments: LoanInstallmentRow[] }>(manager, 'createLoan', loanInput(c.id, { numberOfInstallments: 2, scheduleOverride: { dueDates: ['2027-03-01', '2027-04-01'], installmentAmounts: ['70000.00', '50000.00'] } }))
    expect(good.installments.map((i) => i.installment_amount)).toEqual(['70000.00', '50000.00'])
    const bad = await failure(cmd(manager, 'createLoan', loanInput(c.id, { numberOfInstallments: 2, scheduleOverride: { dueDates: ['2027-03-01', '2027-04-01'], installmentAmounts: ['70000.00', '1.00'] } })))
    expect(bad.message).toMatch(/sum exactly/)
    expect(await all('loans')).toHaveLength(1)
  })
  it('rejects bad terms: ten_days frequency, zero principal, bad dates, unknown customer', async () => {
    const c = await newCustomer()
    expect((await failure(cmd(manager, 'createLoan', loanInput(c.id, { repaymentFrequency: 'ten_days' })))).message).toMatch(/not offered/)
    expect((await failure(cmd(manager, 'createLoan', loanInput(c.id, { loanAmount: '0' })))).message).toMatch(/greater than zero/)
    expect((await failure(cmd(manager, 'createLoan', loanInput(c.id, { loanIssueDate: '2027-02-30' })))).message).toMatch(/real date/)
    expect((await failure(cmd(manager, 'createLoan', loanInput('missing')))).status).toBe(404)
    expect(await all('loans')).toHaveLength(0)
    expect(await all('capital_transactions')).toHaveLength(0)
  })
})

describe('recordCollection', () => {
  async function pay(uid: string, loan: LoanRow, inst: LoanInstallmentRow, amount: string, over: Record<string, unknown> = {}) {
    return cmd<{ collection: CollectionRow; receipt: ReceiptRow; alreadyRecorded: boolean }>(uid, 'recordCollection', {
      requestId: rid(), loanId: loan.id, installmentId: inst.id, paymentAmount: amount, paymentDate: '2027-02-10', paymentMode: 'cash', ...over,
    })
  }
  const live = async (loanId: string) => (await all<LoanInstallmentRow>('loan_installments', ['loan_id', loanId])).sort((a, b) => a.installment_number - b.installment_number)

  it('records partial then full payment: statuses, receipt numbers, before/after outstanding, ledger and cash', async () => {
    const { loan, installments } = await newLoan()
    const first = await pay(staff, loan, installments[0], '15000.00') // Staff may collect
    expect(first.receipt).toMatchObject({ receipt_number: 'RCPT-000001', previous_outstanding: '120000.00', current_outstanding: '105000.00' })
    expect((await live(loan.id))[0]).toMatchObject({ amount_paid: '15000.00', remaining_amount: '25000.00', status: 'partial' })
    const second = await pay(staff, loan, installments[0], '25000.00')
    expect(second.receipt.receipt_number).toBe('RCPT-000002')
    expect((await live(loan.id))[0]).toMatchObject({ amount_paid: '40000.00', remaining_amount: '0.00', status: 'paid' })
    expect(await cash()).toBe('-60000.00') // -100000 disbursed +40000 repaid
    const repayments = (await all<CapitalTransactionRow>('capital_transactions')).filter((t) => t.type === 'loan_repayment')
    expect(repayments.map((t) => t.amount).sort()).toEqual(['15000.00', '25000.00'])
  })
  it('refuses an overpayment and writes nothing', async () => {
    const { loan, installments } = await newLoan()
    const err = await failure(pay(staff, loan, installments[0], '40000.01'))
    expect(err.message).toMatch(/exceeds the remaining amount/)
    expect(await all('collections')).toHaveLength(0)
    expect(await all('receipts')).toHaveLength(0)
    expect((await live(loan.id))[0].amount_paid).toBe('0.00')
    expect(await cash()).toBe('-100000.00')
  })
  it('is idempotent per requestId; reusing a requestId for a different payment is a conflict', async () => {
    const { loan, installments } = await newLoan()
    const requestId = rid()
    const a = await pay(staff, loan, installments[0], '10000.00', { requestId })
    const b = await pay(staff, loan, installments[0], '10000.00', { requestId })
    expect(b.alreadyRecorded).toBe(true)
    expect(b.collection.id).toBe(a.collection.id)
    expect(await all('collections')).toHaveLength(1)
    expect((await live(loan.id))[0].amount_paid).toBe('10000.00') // not 20000
    expect((await failure(pay(staff, loan, installments[0], '5000.00', { requestId }))).status).toBe(409)
    const next = await pay(staff, loan, installments[0], '1000.00')
    expect(next.receipt.receipt_number).toBe('RCPT-000002') // the retries did not burn receipt numbers
  })
  it('closes the loan when fully paid, and flags it overdue when an earlier installment is past due (business-date clock)', async () => {
    const { loan, installments } = await newLoan()
    // 2027-02-10: installment 1 (due 2027-01-31) is past due and unpaid. Paying installment 2 must leave the loan overdue.
    await pay(staff, loan, installments[1], '40000.00')
    expect((await all<LoanRow>('loans')).find((l) => l.id === loan.id)?.status).toBe('overdue')
    await pay(staff, loan, installments[0], '40000.00')
    await pay(staff, loan, installments[2], '40000.00')
    expect((await all<LoanRow>('loans')).find((l) => l.id === loan.id)?.status).toBe('closed')
  })
  it('rejects bad input: unknown installment, bad mode, zero amount, impossible date, deleted loan', async () => {
    const { loan, installments } = await newLoan()
    expect((await failure(pay(staff, loan, { ...installments[0], id: 'nope' }, '100.00'))).status).toBe(404)
    expect((await failure(pay(staff, loan, installments[0], '100.00', { paymentMode: 'barter' }))).message).toMatch(/payment mode/)
    expect((await failure(pay(staff, loan, installments[0], '0'))).message).toMatch(/greater than zero/)
    expect((await failure(pay(staff, loan, installments[0], '100.00', { paymentDate: '2027-13-01' }))).message).toMatch(/real date/)
    expect(await all('collections')).toHaveLength(0)
  })
})

describe('concurrency', () => {
  const pay = (loan: LoanRow, inst: LoanInstallmentRow, amount: string, requestId = rid()) =>
    runCommand(ctx(), staff, 'recordCollection', { requestId, loanId: loan.id, installmentId: inst.id, paymentAmount: amount, paymentDate: '2027-02-10', paymentMode: 'cash' })

  it('two simultaneous payments that together exceed the installment: exactly one wins, money is never double-counted', async () => {
    const { loan, installments } = await newLoan() // installment = 40,000
    const results = await Promise.allSettled([pay(loan, installments[0], '25000.00'), pay(loan, installments[0], '25000.00')])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
    expect(String(rejected.reason.message)).toMatch(/exceeds the remaining amount/)
    expect((await all<LoanInstallmentRow>('loan_installments', ['loan_id', loan.id])).find((i) => i.id === installments[0].id)?.amount_paid).toBe('25000.00')
    expect(await all('collections')).toHaveLength(1)
    expect(await cash()).toBe('-75000.00')
  })
  it('the same request submitted twice at once records exactly one payment and one receipt number', async () => {
    const { loan, installments } = await newLoan()
    const requestId = rid()
    await Promise.all([pay(loan, installments[0], '10000.00', requestId), pay(loan, installments[0], '10000.00', requestId)])
    expect(await all('collections')).toHaveLength(1)
    expect((await all<LoanInstallmentRow>('loan_installments', ['loan_id', loan.id])).find((i) => i.id === installments[0].id)?.amount_paid).toBe('10000.00')
    const next = await pay(loan, installments[0], '1000.00')
    expect((next as { receipt: ReceiptRow }).receipt.receipt_number).toBe('RCPT-000002')
  })
  it('two simultaneous loan creations get distinct, gap-free codes and one shared default pool', async () => {
    const [c1, c2] = [await newCustomer(), await newCustomer()]
    await Promise.all([
      cmd(manager, 'createLoan', loanInput(c1.id)),
      cmd(manager, 'createLoan', loanInput(c2.id)),
    ])
    expect((await all<LoanRow>('loans')).map((l) => l.loan_code).sort()).toEqual(['LOAN-000001', 'LOAN-000002'])
    expect(await all('capital_pools')).toHaveLength(1)
  })
})

describe('reverseCollection / delete', () => {
  it('DB_Admin reverses a payment: installment, collection, receipt, ledger and status all revert; replay is a no-op', async () => {
    const { loan, installments } = await newLoan()
    const paid = await cmd<{ collection: CollectionRow }>(staff, 'recordCollection', { requestId: rid(), loanId: loan.id, installmentId: installments[0].id, paymentAmount: '40000.00', paymentDate: '2027-02-10', paymentMode: 'upi' })
    expect(await cash()).toBe('-60000.00')
    const r = await cmd<{ alreadyReversed: boolean }>(admin, 'reverseCollection', { collectionId: paid.collection.id })
    expect(r.alreadyReversed).toBe(false)
    const inst = (await all<LoanInstallmentRow>('loan_installments', ['loan_id', loan.id])).find((i) => i.id === installments[0].id)
    expect(inst).toMatchObject({ amount_paid: '0.00', remaining_amount: '40000.00', status: 'unpaid', payment_date: null })
    expect((await all<CollectionRow>('collections'))[0].deleted_at).not.toBeNull()
    expect((await all<ReceiptRow>('receipts'))[0].deleted_at).not.toBeNull()
    expect(await cash()).toBe('-100000.00') // back to just the disbursement
    expect((await all<CapitalTransactionRow>('capital_transactions')).filter((t) => t.type === 'loan_repayment_reversal')).toHaveLength(1)
    const again = await cmd<{ alreadyReversed: boolean }>(admin, 'reverseCollection', { collectionId: paid.collection.id })
    expect(again.alreadyReversed).toBe(true)
    expect(await cash()).toBe('-100000.00')
  })
  it('a loan with payments cannot be deleted until they are reversed; deleting a loan appends an offsetting disbursement entry', async () => {
    const { loan, installments } = await newLoan()
    const paid = await cmd<{ collection: CollectionRow }>(staff, 'recordCollection', { requestId: rid(), loanId: loan.id, installmentId: installments[0].id, paymentAmount: '1000.00', paymentMode: 'cash' })
    expect((await failure(cmd(admin, 'deleteLoan', { loanId: loan.id }))).status).toBe(409)
    await cmd(admin, 'reverseCollection', { collectionId: paid.collection.id })
    await cmd(admin, 'deleteLoan', { loanId: loan.id })
    expect((await all<LoanRow>('loans'))[0].deleted_at).not.toBeNull()
    expect(await cash()).toBe('0.00') // disbursement fully offset
    expect((await failure(cmd(staff, 'recordCollection', { requestId: rid(), loanId: loan.id, installmentId: installments[0].id, paymentAmount: '1.00', paymentMode: 'cash' }))).status).toBe(404)
  })
  it('a customer with live loans cannot be deleted', async () => {
    const c = await newCustomer()
    const { loan } = await cmd<{ loan: LoanRow }>(manager, 'createLoan', loanInput(c.id))
    expect((await failure(cmd(admin, 'deleteCustomer', { customerId: c.id }))).status).toBe(409)
    await cmd(admin, 'deleteLoan', { loanId: loan.id })
    expect((await cmd<{ deleted: boolean }>(admin, 'deleteCustomer', { customerId: c.id })).deleted).toBe(true)
  })
})

describe('setInstallmentPenalty (decision B-5: manual, information only)', () => {
  const setPenalty = (uid: string, installmentId: string, penaltyAmount: string) => cmd<LoanInstallmentRow>(uid, 'setInstallmentPenalty', { installmentId, penaltyAmount })
  it('Manager sets and clears a penalty; it never changes what is owed, what was paid, or the ledger', async () => {
    const { loan, installments } = await newLoan()
    const ledgerBefore = (await all<CapitalTransactionRow>('capital_transactions')).length
    const set = await setPenalty(manager, installments[0].id, '500')
    expect(set).toMatchObject({ penalty_amount: '500.00', remaining_amount: '40000.00', amount_paid: '0.00', status: 'unpaid' })
    expect((await all<LoanRow>('loans')).find((l) => l.id === loan.id)?.status).toBe('active')
    expect((await all<CapitalTransactionRow>('capital_transactions')).length).toBe(ledgerBefore)
    // paying the installment in full still clears it, regardless of the penalty
    await cmd(staff, 'recordCollection', { requestId: rid(), loanId: loan.id, installmentId: installments[0].id, paymentAmount: '40000', paymentMode: 'cash' })
    expect((await all<LoanInstallmentRow>('loan_installments', ['loan_id', loan.id])).find((i) => i.id === installments[0].id)).toMatchObject({ status: 'paid', penalty_amount: '500.00' })
    expect((await setPenalty(admin, installments[0].id, '0')).penalty_amount).toBe('0.00')
  })
  it('Staff cannot set a penalty; bad input and unknown installments are refused', async () => {
    const { installments } = await newLoan()
    expect((await failure(setPenalty(staff, installments[0].id, '100'))).status).toBe(403)
    expect((await failure(setPenalty(manager, installments[0].id, '-5'))).message).toMatch(/amount/)
    expect((await failure(setPenalty(manager, installments[0].id, '1.234'))).message).toMatch(/2 decimals/)
    expect((await failure(setPenalty(manager, 'nope', '5'))).status).toBe(404)
  })
  it('re-saving the same figure writes no new audit entry', async () => {
    const { installments } = await newLoan()
    await setPenalty(manager, installments[0].id, '100')
    const count = (await all('audit_logs')).length
    await setPenalty(manager, installments[0].id, '100.00')
    expect((await all('audit_logs')).length).toBe(count)
  })
})
