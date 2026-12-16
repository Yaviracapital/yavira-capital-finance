// Expenses, categories and manual ledger entries against the real emulator, including the key accounting property:
// after ANY mix of loans, payments, expenses, edits, deletions and manual entries, the Daily Ledger's closing balance equals Business Cash.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getFirestore } from 'firebase-admin/firestore'
import { adminApp, clearEmulators, closeClients, seedUser } from '../test/emulator'
import { runCommand } from './router'
import { CommandError, type ServerContext } from './core'
import { computeBusinessCash, computeDailyCapitalLedger, computeLiquidity } from '../engine/capitalEngine'
import type { CapitalPoolRow, CapitalTransactionRow, CustomerRow, ExpenseCategoryRow, ExpenseRow, LoanInstallmentRow, LoanRow } from '../types/database.types'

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
async function all<T>(name: string): Promise<(T & { id: string })[]> {
  return (await ctx().db.collection(name).get()).docs.map((d) => ({ id: d.id, ...d.data() }) as T & { id: string })
}
const ledger = () => all<CapitalTransactionRow>('capital_transactions')
const cash = async () => computeBusinessCash(await ledger(), 'pool_default')

async function category(name = 'Office Rent'): Promise<ExpenseCategoryRow> {
  return cmd<ExpenseCategoryRow>(manager, 'createExpenseCategory', { requestId: rid(), name })
}
const expenseInput = (categoryId: string, over: Record<string, unknown> = {}) => ({ requestId: rid(), expenseDate: '2027-02-05', categoryId, amount: '5000.00', paymentMode: 'cash', description: 'February rent', ...over })

beforeEach(async () => {
  await clearEmulators()
  admin = await seedUser({ username: 'admin1', role: 'DB_Admin' })
  manager = await seedUser({ username: 'manager1', role: 'Manager' })
  staff = await seedUser({ username: 'staff1', role: 'Staff' })
})
afterEach(closeClients)

describe('expense categories', () => {
  it('seeds the starter list exactly once, without a broker/agent commission line (C-1)', async () => {
    expect((await cmd<{ created: number }>(manager, 'seedDefaultExpenseCategories', {})).created).toBeGreaterThan(5)
    expect((await cmd<{ created: number }>(manager, 'seedDefaultExpenseCategories', {})).created).toBe(0)
    const names = (await all<ExpenseCategoryRow>('expense_categories')).map((c) => c.name)
    expect(names).toContain('Office Rent')
    expect(names.some((x) => /commission/i.test(x))).toBe(false)
    expect((await failure(cmd(staff, 'seedDefaultExpenseCategories', {}))).status).toBe(403)
  })
  it('names are unique case-insensitively; only Manager+ manage categories; deactivated ones cannot be used for new expenses', async () => {
    const c = await category('Travel')
    expect((await failure(cmd(manager, 'createExpenseCategory', { requestId: rid(), name: 'TRAVEL' }))).status).toBe(409)
    expect((await failure(cmd(staff, 'createExpenseCategory', { requestId: rid(), name: 'Other' }))).status).toBe(403)
    await cmd(manager, 'updateExpenseCategory', { categoryId: c.id, active: false })
    expect((await failure(cmd(staff, 'createExpense', expenseInput(c.id)))).message).toMatch(/active expense category/)
  })
})

describe('expenses and the cash ledger', () => {
  it('Staff can enter an expense; it posts to the ledger as cash out, idempotently, with an audit entry', async () => {
    const c = await category()
    const input = expenseInput(c.id)
    const a = await cmd<ExpenseRow>(staff, 'createExpense', input)
    const b = await cmd<ExpenseRow>(staff, 'createExpense', input) // retry
    expect(b.id).toBe(a.id)
    expect(await all('expenses')).toHaveLength(1)
    const entries = await ledger()
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ type: 'business_expense', direction: 'out', amount: '5000.00', date: '2027-02-05', reference_id: a.id })
    expect(await cash()).toBe('-5000.00')
    expect((await all<{ record_id: string }>('audit_logs')).some((l) => l.record_id === a.id)).toBe(true)
  })
  it('validates input', async () => {
    const c = await category()
    expect((await failure(cmd(staff, 'createExpense', expenseInput(c.id, { amount: '0' })))).message).toMatch(/greater than zero/)
    expect((await failure(cmd(staff, 'createExpense', expenseInput(c.id, { expenseDate: '2027-02-31' })))).message).toMatch(/real date/)
    expect((await failure(cmd(staff, 'createExpense', expenseInput(c.id, { paymentMode: 'barter' })))).message).toMatch(/payment mode/)
    expect((await failure(cmd(staff, 'createExpense', expenseInput('missing')))).message).toMatch(/active expense category/)
    expect(await all('expenses')).toHaveLength(0)
    expect(await ledger()).toHaveLength(0)
  })
  it('editing the amount posts an offsetting pair (cash follows); editing only the description posts nothing', async () => {
    const c = await category()
    const e = await cmd<ExpenseRow>(staff, 'createExpense', expenseInput(c.id))
    expect((await failure(cmd(staff, 'updateExpense', { expenseId: e.id, ...expenseInput(c.id) }))).status).toBe(403)
    await cmd(manager, 'updateExpense', { expenseId: e.id, expenseDate: '2027-02-05', categoryId: c.id, amount: '7000.00', paymentMode: 'cash', description: 'rent + maintenance' })
    expect(await cash()).toBe('-7000.00')
    expect((await ledger()).filter((t) => t.type === 'business_expense_reversal')).toHaveLength(1)
    const before = (await ledger()).length
    await cmd(manager, 'updateExpense', { expenseId: e.id, expenseDate: '2027-02-05', categoryId: c.id, amount: '7000.00', paymentMode: 'upi', description: 'only text changed' })
    expect((await ledger()).length).toBe(before)
    // a second amount edit must reverse the CURRENT posting (7000), not the original
    await cmd(manager, 'updateExpense', { expenseId: e.id, expenseDate: '2027-02-06', categoryId: c.id, amount: '6500.00', paymentMode: 'upi', description: 'x' })
    expect(await cash()).toBe('-6500.00')
  })
  it('only DB_Admin deletes; deleting reverses the current posting and is idempotent', async () => {
    const c = await category()
    const e = await cmd<ExpenseRow>(staff, 'createExpense', expenseInput(c.id))
    await cmd(manager, 'updateExpense', { expenseId: e.id, expenseDate: '2027-02-05', categoryId: c.id, amount: '8000.00', paymentMode: 'cash' })
    expect((await failure(cmd(manager, 'deleteExpense', { expenseId: e.id }))).status).toBe(403)
    await cmd(admin, 'deleteExpense', { expenseId: e.id })
    await cmd(admin, 'deleteExpense', { expenseId: e.id })
    expect(await cash()).toBe('0.00')
    expect((await all<ExpenseRow>('expenses'))[0].deleted_at).not.toBeNull()
  })
})

describe('manual ledger entries and the reserve', () => {
  it('Manager records owner capital, other income and other expense; Staff cannot', async () => {
    const entry = (kind: string, amount: string) => cmd<CapitalTransactionRow>(manager, 'recordManualLedgerEntry', { requestId: rid(), kind, date: '2027-02-01', amount, description: 'opening funds' })
    expect((await entry('owner_capital', '500000.00')).type).toBe('additional_capital')
    await entry('other_income', '1200.00')
    await entry('other_expense', '200.00')
    expect(await cash()).toBe('501000.00')
    expect((await failure(cmd(staff, 'recordManualLedgerEntry', { requestId: rid(), kind: 'owner_capital', date: '2027-02-01', amount: '1.00', description: 'sneaky' }))).status).toBe(403)
    expect((await failure(cmd(manager, 'recordManualLedgerEntry', { requestId: rid(), kind: 'gift', date: '2027-02-01', amount: '1.00', description: 'not a real kind' }))).message).toMatch(/Choose owner capital/)
    expect((await failure(cmd(manager, 'recordManualLedgerEntry', { requestId: rid(), kind: 'owner_capital', date: '2027-02-01', amount: '1.00', description: '' }))).message).toMatch(/description is required/)
  })
  it('a manual entry is idempotent per requestId', async () => {
    const input = { requestId: rid(), kind: 'owner_capital', date: '2027-02-01', amount: '1000.00', description: 'seed capital' }
    await cmd(manager, 'recordManualLedgerEntry', input)
    await cmd(manager, 'recordManualLedgerEntry', input)
    expect(await ledger()).toHaveLength(1)
    expect(await cash()).toBe('1000.00')
  })
  it('the minimum reserve drives the low-cash warning', async () => {
    await cmd(manager, 'recordManualLedgerEntry', { requestId: rid(), kind: 'owner_capital', date: '2027-02-01', amount: '50000.00', description: 'capital' })
    const pool = await cmd<CapitalPoolRow>(manager, 'setMinimumReserve', { minimumReserve: '60000.00' })
    expect(pool.minimum_reserve).toBe('60000.00')
    expect(computeLiquidity(await cash(), pool.minimum_reserve)).toEqual({ availableForLending: '0.00', isWarning: true })
    await cmd(manager, 'setMinimumReserve', { minimumReserve: '20000.00' })
    expect(computeLiquidity(await cash(), '20000.00')).toEqual({ availableForLending: '30000.00', isWarning: false })
    expect((await failure(cmd(staff, 'setMinimumReserve', { minimumReserve: '1.00' }))).status).toBe(403)
    expect(await all('capital_pools')).toHaveLength(1)
  })
})

describe('owner drawings and reversal of manual entries (D-8)', () => {
  const entry = (uid: string, kind: string, amount: string, over: Record<string, unknown> = {}) =>
    cmd<CapitalTransactionRow>(uid, 'recordManualLedgerEntry', { requestId: rid(), kind, date: '2027-02-01', amount, description: 'test entry', ...over })

  it('records an owner drawing as cash out', async () => {
    await entry(manager, 'owner_capital', '500000.00')
    const d = await entry(manager, 'owner_drawing', '120000.00')
    expect(d).toMatchObject({ type: 'owner_drawing', direction: 'out' })
    expect(await cash()).toBe('380000.00')
    expect((await failure(entry(staff, 'owner_drawing', '1.00'))).status).toBe(403)
  })
  it('refuses a drawing that would take Business Cash below the minimum reserve, and writes nothing (D-10 default)', async () => {
    await entry(manager, 'owner_capital', '100000.00')
    await cmd(manager, 'setMinimumReserve', { minimumReserve: '40000.00' })
    const err = await failure(entry(manager, 'owner_drawing', '60000.01'))
    expect(err.status).toBe(409)
    expect(err.message).toMatch(/below the minimum reserve/)
    expect((await ledger()).filter((t) => t.type === 'owner_drawing')).toHaveLength(0)
    await entry(manager, 'owner_drawing', '60000.00') // exactly down to the reserve is allowed
    expect(await cash()).toBe('40000.00')
  })
  it('two simultaneous drawings that each fit alone but not together: exactly one succeeds', async () => {
    await entry(manager, 'owner_capital', '100000.00')
    const results = await Promise.allSettled([entry(manager, 'owner_drawing', '70000.00'), entry(manager, 'owner_drawing', '70000.00')])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(await cash()).toBe('30000.00')
  })
  it('DB_Admin reverses a mistaken entry with a reason; the pair nets to zero; replay is a no-op; others are refused', async () => {
    const capital = await entry(manager, 'owner_capital', '250000.00')
    const income = await entry(manager, 'other_income', '900.00')
    const expense = await entry(manager, 'other_expense', '300.00')
    await entry(manager, 'owner_capital', '1000.00') // untouched
    expect(await cash()).toBe('251600.00')
    expect((await failure(cmd(manager, 'reverseManualLedgerEntry', { entryId: capital.id, reason: 'typo' }))).status).toBe(403)
    expect((await failure(cmd(admin, 'reverseManualLedgerEntry', { entryId: capital.id, reason: '' }))).message).toMatch(/reason/)
    const rev = await cmd<CapitalTransactionRow>(admin, 'reverseManualLedgerEntry', { entryId: capital.id, reason: 'entered twice' })
    expect(rev).toMatchObject({ type: 'additional_capital_reversal', direction: 'out', amount: '250000.00', date: capital.date })
    expect(rev.description).toBe('Reversal: entered twice')
    await cmd(admin, 'reverseManualLedgerEntry', { entryId: capital.id, reason: 'entered twice' }) // replay
    await cmd(admin, 'reverseManualLedgerEntry', { entryId: income.id, reason: 'wrong month' })
    await cmd(admin, 'reverseManualLedgerEntry', { entryId: expense.id, reason: 'wrong month' })
    expect((await ledger()).filter((t) => t.type.endsWith('_reversal'))).toHaveLength(3)
    expect(await cash()).toBe('1000.00')
    expect((await failure(cmd(admin, 'reverseManualLedgerEntry', { entryId: rev.id, reason: 'undo the undo' }))).status).toBe(409) // a reversal is not reversible
    expect((await failure(cmd(admin, 'reverseManualLedgerEntry', { entryId: 'nope', reason: 'x1x' }))).status).toBe(404)
  })
  it('loan, payment and expense postings cannot be reversed through this command', async () => {
    const c = await category()
    const e = await cmd<ExpenseRow>(staff, 'createExpense', expenseInput(c.id))
    const posting = (await ledger()).find((t) => t.reference_id === e.id)!
    expect((await failure(cmd(admin, 'reverseManualLedgerEntry', { entryId: posting.id, reason: 'try it' }))).status).toBe(409)
    expect(await cash()).toBe('-5000.00')
  })
  it('the Daily Ledger closing still equals Business Cash with drawings and reversals mixed in', async () => {
    const cap = await entry(manager, 'owner_capital', '700000.00', { date: '2027-01-05' })
    const draw = await entry(manager, 'owner_drawing', '90000.50', { date: '2027-01-20' })
    await entry(manager, 'other_income', '55.25', { date: '2027-02-01' })
    await cmd(admin, 'reverseManualLedgerEntry', { entryId: draw.id, reason: 'drawn from wrong account' })
    await entry(manager, 'owner_drawing', '10000.00', { date: '2027-02-02' })
    await cmd(admin, 'reverseManualLedgerEntry', { entryId: cap.id, reason: 'duplicate' })
    const rows = computeDailyCapitalLedger(await ledger(), 'pool_default')
    expect(rows[rows.length - 1].closing).toBe(await cash())
    rows.forEach((r, i) => { if (i > 0) expect(r.opening).toBe(rows[i - 1].closing) })
  })
})

describe('reconciliation: Daily Ledger closing always equals Business Cash', () => {
  it('holds after capital, a loan, payments, a reversal, expense edits/deletes and manual entries', async () => {
    const c = await category()
    await cmd(manager, 'recordManualLedgerEntry', { requestId: rid(), kind: 'owner_capital', date: '2027-01-01', amount: '1000000.00', description: 'opening capital' })
    const customer = await cmd<CustomerRow>(manager, 'createCustomer', { requestId: rid(), name: 'R', mobile: '9876543210' })
    const { loan, installments } = await cmd<{ loan: LoanRow; installments: LoanInstallmentRow[] }>(manager, 'createLoan', { requestId: rid(), customerId: customer.id, loanAmount: '300000.00', interestAmount: '60000.00', numberOfInstallments: 4, repaymentFrequency: 'monthly', startDate: '2027-02-01', loanIssueDate: '2027-01-15' })
    const pay = (i: LoanInstallmentRow, amount: string, date: string) => cmd<{ collection: { id: string } }>(staff, 'recordCollection', { requestId: rid(), loanId: loan.id, installmentId: i.id, paymentAmount: amount, paymentDate: date, paymentMode: 'cash' })
    const p1 = await pay(installments[0], '90000.00', '2027-02-01')
    await pay(installments[1], '30000.00', '2027-02-03')
    await cmd(admin, 'reverseCollection', { collectionId: p1.collection.id })
    const e1 = await cmd<ExpenseRow>(staff, 'createExpense', expenseInput(c.id, { amount: '12345.67' }))
    const e2 = await cmd<ExpenseRow>(staff, 'createExpense', expenseInput(c.id, { amount: '999.99', expenseDate: '2027-02-02' }))
    await cmd(manager, 'updateExpense', { expenseId: e1.id, expenseDate: '2027-02-04', categoryId: c.id, amount: '15000.00', paymentMode: 'cash' })
    await cmd(admin, 'deleteExpense', { expenseId: e2.id })
    await cmd(manager, 'recordManualLedgerEntry', { requestId: rid(), kind: 'other_income', date: '2027-02-09', amount: '420.50', description: 'bank interest' })
    await cmd(manager, 'recordManualLedgerEntry', { requestId: rid(), kind: 'other_expense', date: '2027-02-09', amount: '118.00', description: 'bank charge' })

    const entries = await ledger()
    const rows = computeDailyCapitalLedger(entries, 'pool_default')
    // 1,000,000 capital - 300,000 loan + 30,000 repaid (90,000 repaid then reversed) - 15,000 rent + 420.50 - 118.00
    expect(await cash()).toBe('715302.50')
    expect(rows[rows.length - 1].closing).toBe(await cash())
    expect(rows[0].opening).toBe('0.00')
    // every row opens where the previous one closed
    rows.forEach((r, i) => { if (i > 0) expect(r.opening).toBe(rows[i - 1].closing) })
  })
})

describe('money is always stored as a 2-decimal string, however it was typed', () => {
  it('an expense, a manual entry, a reserve and a payment typed as whole numbers or with one decimal are normalised', async () => {
    const c = await category()
    const e = await cmd<ExpenseRow>(staff, 'createExpense', expenseInput(c.id, { amount: '2500' }))
    expect(e.amount).toBe('2500.00')
    const m = await cmd<CapitalTransactionRow>(manager, 'recordManualLedgerEntry', { requestId: rid(), kind: 'owner_capital', date: '2027-02-01', amount: '1000.5', description: 'opening capital' })
    expect(m.amount).toBe('1000.50')
    expect((await cmd<CapitalPoolRow>(manager, 'setMinimumReserve', { minimumReserve: '300' })).minimum_reserve).toBe('300.00')
    const customer = await cmd<CustomerRow>(manager, 'createCustomer', { requestId: rid(), name: 'R', mobile: '9876543210' })
    const { loan, installments } = await cmd<{ loan: LoanRow; installments: LoanInstallmentRow[] }>(manager, 'createLoan', { requestId: rid(), customerId: customer.id, loanAmount: '30000', interestAmount: '6000.5', numberOfInstallments: 3, repaymentFrequency: 'monthly', startDate: '2027-02-28', loanIssueDate: '2027-02-01' })
    expect(loan).toMatchObject({ loan_amount: '30000.00', interest_amount: '6000.50' })
    const paid = await cmd<{ collection: { payment_amount: string } }>(staff, 'recordCollection', { requestId: rid(), loanId: loan.id, installmentId: installments[0].id, paymentAmount: '4000', paymentMode: 'cash' })
    expect(paid.collection.payment_amount).toBe('4000.00')
    const ledgerAmounts = (await ledger()).map((t) => t.amount)
    expect(ledgerAmounts.filter((a) => !/^\d+\.\d{2}$/.test(a))).toEqual([]) // every ledger amount is exactly 2 decimals
    for (const doc of await all<Record<string, unknown>>('collections')) expect(String(doc.payment_amount)).toMatch(/^\d+\.\d{2}$/)
  })
})
