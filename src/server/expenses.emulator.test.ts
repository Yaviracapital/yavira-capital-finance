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
    expect((await failure(cmd(manager, 'recordManualLedgerEntry', { requestId: rid(), kind: 'owner_drawing', date: '2027-02-01', amount: '1.00', description: 'drawing' }))).message).toMatch(/Choose owner capital/)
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
