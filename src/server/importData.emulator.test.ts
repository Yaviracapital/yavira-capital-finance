// Go-live import against the real emulator: customers, running loans with an opening position, idempotency, refusals, and that the
// imported loans then behave like any other (payments, ledger, status, consolidation).
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getFirestore } from 'firebase-admin/firestore'
import { adminApp, clearEmulators, closeClients, seedUser } from '../test/emulator'
import { runCommand } from './router'
import { CommandError, type ServerContext } from './core'
import { calculateOutstanding, sumMoney } from '../engine/financialEngine'
import type { AuditLogRow, CapitalTransactionRow, CustomerRow, LoanInstallmentRow, LoanRow } from '../types/database.types'

const clock = new Date('2027-03-10T06:00:00Z') // business day 10 March 2027
const ctx = (): ServerContext => ({ db: getFirestore(adminApp()), now: () => clock })
let admin: string, manager: string
let n = 0
const rid = () => `req-${Date.now()}-${n++}-abcdef`
const cmd = async <T = unknown>(uid: string, name: string, input: Record<string, unknown>): Promise<T> => (await runCommand(ctx(), uid, name, input)) as T
async function failure(p: Promise<unknown>): Promise<CommandError> { try { await p } catch (e) { return e as CommandError } throw new Error('expected failure') }
async function all<T>(name: string, where?: [string, string]): Promise<(T & { id: string })[]> {
  let q: FirebaseFirestore.Query = ctx().db.collection(name)
  if (where) q = q.where(where[0], '==', where[1])
  return (await q.get()).docs.map((d) => ({ id: d.id, ...d.data() }) as T & { id: string })
}
const cust = (index: number, name: string, mobile: string, extra: Record<string, string> = {}) => ({ index, values: { name, mobile, shortName: '', altMobile: '', address: '', area: '', district: '', state: '', occupation: '', referenceName: '', referenceMobile: '', notes: '', ...extra } })
const loanRow = (index: number, customer: string, over: Record<string, string> = {}) => ({ index, values: { customer, loanAmount: '30000', interestAmount: '6000', installments: '3', frequency: 'monthly', firstDueDate: '05/02/2027', issueDate: '05/01/2027', paidSoFar: '15000', customDays: '', contactPerson: '', contactNumber: '', ...over } })
const snapshot = async () => JSON.stringify({ c: (await all('customers')).length, l: (await all('loans')).length, ctr: await all('counters'), led: (await all('capital_transactions')).length })

beforeEach(async () => {
  await clearEmulators()
  admin = await seedUser({ username: 'admin1', role: 'DB_Admin' })
  manager = await seedUser({ username: 'manager1', role: 'Manager' })
})
afterEach(closeClients)

describe('importCustomers', () => {
  it('creates customers with the next codes, tidy fields, and one audit entry', async () => {
    const out = await cmd<{ created: number; codes: string[] }>(admin, 'importCustomers', { requestId: rid(), rows: [cust(0, 'Ravi Kumar', '98765 43210', { area: 'Gandhipuram' }), cust(1, 'Anu', '+91 91234 56780', { altMobile: '09000000001' })] })
    expect(out).toMatchObject({ created: 2, codes: ['CUST-000001', 'CUST-000002'] })
    const rows = (await all<CustomerRow>('customers')).sort((a, b) => a.customer_code.localeCompare(b.customer_code))
    expect(rows.map((r) => [r.name, r.mobile, r.area, r.alt_mobile, r.active, r.country])).toEqual([['Ravi Kumar', '9876543210', 'Gandhipuram', null, true, 'India'], ['Anu', '9123456780', null, '9000000001', true, 'India']])
    const audit = (await all<AuditLogRow>('audit_logs')).filter((a) => a.module === 'imports')
    expect(audit).toHaveLength(1)
    expect(audit[0].user_id).toBe(admin)
  })
  it('a normally created customer continues the same numbering', async () => {
    await cmd(admin, 'importCustomers', { requestId: rid(), rows: [cust(0, 'A', '9876543210')] })
    const c = await cmd<CustomerRow>(manager, 'createCustomer', { requestId: rid(), name: 'B', mobile: '9123456780' })
    expect(c.customer_code).toBe('CUST-000002')
  })
  it('is idempotent: re-sending the same rows with the same request id writes nothing and uses no codes', async () => {
    const requestId = rid()
    const rows = [cust(0, 'A', '9876543210'), cust(1, 'B', '9123456780')]
    await cmd(admin, 'importCustomers', { requestId, rows })
    const snap = await snapshot()
    expect(await cmd(admin, 'importCustomers', { requestId, rows })).toMatchObject({ created: 0, alreadyImported: 2 })
    expect(await snapshot()).toBe(snap)
  })
  it('skips mobiles already on file by default, or refuses the call when skipping is off', async () => {
    await cmd(admin, 'importCustomers', { requestId: rid(), rows: [cust(0, 'A', '9876543210')] })
    expect(await cmd(admin, 'importCustomers', { requestId: rid(), rows: [cust(0, 'A again', '9876543210'), cust(1, 'B', '9123456780')] })).toMatchObject({ created: 1, skipped: 1 })
    const snap = await snapshot()
    const err = await failure(cmd(admin, 'importCustomers', { requestId: rid(), skipExisting: false, rows: [cust(0, 'A third', '9876543210')] }))
    expect(err.status).toBe(409)
    expect(await snapshot()).toBe(snap)
  })
  it('one bad row refuses the whole call and saves nothing; only a DB_Admin may import', async () => {
    const snap = await snapshot()
    const err = await failure(cmd(admin, 'importCustomers', { requestId: rid(), rows: [cust(0, 'Good', '9876543210'), cust(1, '', '9123456780')] }))
    expect(err.message).toMatch(/Row 3: Name is missing/)
    expect(await snapshot()).toBe(snap)
    expect((await failure(cmd(manager, 'importCustomers', { requestId: rid(), rows: [cust(0, 'A', '9876543210')] }))).status).toBe(403)
    expect((await failure(cmd(admin, 'importCustomers', { requestId: rid(), rows: [] }))).status).toBe(400)
  })
})

describe('importLoans', () => {
  async function withCustomer() {
    await cmd(admin, 'importCustomers', { requestId: rid(), rows: [cust(0, 'Ravi Kumar', '9876543210')] })
  }

  it('creates a running loan like a new one: same schedule and split, with 15,000 already paid, oldest installments first', async () => {
    await withCustomer()
    const out = await cmd<{ created: number; codes: string[] }>(admin, 'importLoans', { requestId: rid(), rows: [loanRow(0, '9876543210')] })
    expect(out).toMatchObject({ created: 1, codes: ['LOAN-000001'] })
    const [loan] = await all<LoanRow>('loans')
    expect([loan.loan_amount, loan.interest_amount, loan.total_repayment, loan.number_of_installments, loan.start_date, loan.end_date, loan.loan_issue_date, loan.status, loan.imported_opening]).toEqual(['30000.00', '6000.00', '36000.00', 3, '2027-02-05', '2027-04-05', '2027-01-05', 'overdue', true])
    const insts = (await all<LoanInstallmentRow>('loan_installments', ['loan_id', loan.id])).sort((a, b) => a.installment_number - b.installment_number)
    expect(insts.map((i) => [i.due_date, i.installment_amount, i.amount_paid, i.remaining_amount, i.status, i.consolidation_transfer_paid_amount])).toEqual([
      ['2027-02-05', '12000.00', '12000.00', '0.00', 'paid', '12000.00'],
      ['2027-03-05', '12000.00', '3000.00', '9000.00', 'partial', '3000.00'],
      ['2027-04-05', '12000.00', '0.00', '12000.00', 'unpaid', undefined],
    ])
    expect(sumMoney(insts.map((i) => i.interest_component))).toBe('6000.00')
    expect(sumMoney(insts.map((i) => i.principal_component))).toBe('30000.00')
    expect(calculateOutstanding(loan.total_repayment, sumMoney(insts.map((i) => i.amount_paid)))).toBe('21000.00')
    expect(await all('schedule_revisions')).toHaveLength(1)
  })

  it('writes NO cash-ledger entry and no collection or receipt: the earlier money is opening history, not a cash event', async () => {
    await withCustomer()
    await cmd(admin, 'importLoans', { requestId: rid(), rows: [loanRow(0, '9876543210')] })
    expect(await all('capital_transactions')).toHaveLength(0)
    expect(await all('collections')).toHaveLength(0)
    expect(await all('receipts')).toHaveLength(0)
  })

  it('finds the customer by code too, numbers loans consecutively, and marks fully paid loans closed', async () => {
    await withCustomer()
    const out = await cmd<{ codes: string[] }>(admin, 'importLoans', { requestId: rid(), rows: [loanRow(0, 'CUST-000001'), loanRow(1, '9876543210', { paidSoFar: '36000' }), loanRow(2, 'cust-000001', { paidSoFar: '0', firstDueDate: '05/04/2027', issueDate: '05/03/2027' })] })
    expect(out.codes).toEqual(['LOAN-000001', 'LOAN-000002', 'LOAN-000003'])
    const loans = (await all<LoanRow>('loans')).sort((a, b) => a.loan_code.localeCompare(b.loan_code))
    expect(loans.map((l) => l.status)).toEqual(['overdue', 'closed', 'active'])
  })

  it('is idempotent and resumable: re-sending changes nothing and issues no new codes', async () => {
    await withCustomer()
    const requestId = rid()
    const rows = [loanRow(0, '9876543210'), loanRow(1, '9876543210', { paidSoFar: '0' })]
    await cmd(admin, 'importLoans', { requestId, rows })
    const snap = await snapshot()
    expect(await cmd(admin, 'importLoans', { requestId, rows })).toMatchObject({ created: 0, alreadyImported: 2 })
    expect(await snapshot()).toBe(snap)
  })

  it('refuses the call, saving nothing, when any row is wrong, and says which row and why', async () => {
    await withCustomer()
    const snap = await snapshot()
    const err = await failure(cmd(admin, 'importLoans', { requestId: rid(), rows: [loanRow(0, '9876543210'), loanRow(1, '9000000000'), loanRow(2, '9876543210', { paidSoFar: '99999' })] }))
    expect(err.status).toBe(409)
    expect(err.message).toMatch(/2 rows cannot be imported/)
    expect(err.message).toMatch(/Row 3: No customer found/)
    expect(await snapshot()).toBe(snap)
  })

  it('refuses a customer that is deleted, and a call too big for one transaction', async () => {
    await withCustomer()
    const big = Array.from({ length: 2 }, (_, i) => loanRow(i, '9876543210', { installments: '300', frequency: 'daily', loanAmount: '300000', interestAmount: '0', paidSoFar: '0' }))
    expect((await failure(cmd(admin, 'importLoans', { requestId: rid(), rows: big }))).message).toMatch(/database writes/)
    const [c] = await all<CustomerRow>('customers')
    await ctx().db.collection('customers').doc(c.id).update({ deleted_at: '2027-01-01T00:00:00Z' })
    expect((await failure(cmd(admin, 'importLoans', { requestId: rid(), rows: [loanRow(0, '9876543210')] }))).message).toMatch(/No customer found/)
  })

  it('only a DB_Admin may import loans', async () => {
    await withCustomer()
    expect((await failure(cmd(manager, 'importLoans', { requestId: rid(), rows: [loanRow(0, '9876543210')] }))).status).toBe(403)
  })

  it('an imported loan then behaves like any other: a payment posts to the ledger and updates status; reversing restores it', async () => {
    await withCustomer()
    await cmd(admin, 'recordManualLedgerEntry', { requestId: rid(), kind: 'owner_capital', date: '2027-03-01', amount: '100000.00', description: 'cash on hand at go-live' })
    await cmd(admin, 'importLoans', { requestId: rid(), rows: [loanRow(0, '9876543210')] })
    const [loan] = await all<LoanRow>('loans')
    const insts = (await all<LoanInstallmentRow>('loan_installments', ['loan_id', loan.id])).sort((a, b) => a.installment_number - b.installment_number)
    const paid = await cmd<{ collection: { id: string } }>(manager, 'recordCollection', { requestId: rid(), loanId: loan.id, installmentId: insts[1].id, paymentAmount: '9000.00', paymentDate: '2027-03-10', paymentMode: 'cash' })
    const after = (await all<LoanInstallmentRow>('loan_installments', ['loan_id', loan.id])).sort((a, b) => a.installment_number - b.installment_number)
    expect([after[1].amount_paid, after[1].status, after[1].consolidation_transfer_paid_amount]).toEqual(['12000.00', 'paid', '3000.00'])
    expect((await all<LoanRow>('loans'))[0].status).toBe('active') // nothing is late any more
    const ledger = await all<CapitalTransactionRow>('capital_transactions')
    expect(ledger.filter((l) => l.type === 'loan_repayment').map((l) => l.amount)).toEqual(['9000.00'])
    await cmd(admin, 'reverseCollection', { collectionId: paid.collection.id })
    const back = (await all<LoanInstallmentRow>('loan_installments', ['loan_id', loan.id])).sort((a, b) => a.installment_number - b.installment_number)
    expect([back[1].amount_paid, back[1].status]).toEqual(['3000.00', 'partial']) // never below what was paid before the system
  })

  it('can be rolled into a consolidation later: its opening payments count as history', async () => {
    await withCustomer()
    await cmd(admin, 'importLoans', { requestId: rid(), rows: [loanRow(0, '9876543210'), loanRow(1, '9876543210', { paidSoFar: '0', firstDueDate: '05/04/2027', issueDate: '05/03/2027', installments: '2', loanAmount: '10000', interestAmount: '0' })] })
    const loans = (await all<LoanRow>('loans')).sort((a, b) => a.loan_code.localeCompare(b.loan_code))
    const out = await cmd<{ loan: LoanRow; installments: LoanInstallmentRow[] }>(admin, 'consolidateLoans', {
      requestId: rid(), customerId: loans[0].customer_id, sourceLoanIds: loans.map((l) => l.id), newMoney: '0', newInterest: '0', loanIssueDate: '2027-03-10', repaymentFrequency: 'monthly',
      // carried 36,000 + 10,000; paid 15,000 before; 31,000 left
      forward: { dueDates: ['2027-05-05'], installmentAmounts: ['31000.00'] },
    })
    expect(out.loan.total_repayment).toBe('46000.00')
    expect(out.installments.filter((i) => i.status === 'paid').map((i) => i.installment_amount)).toEqual(['12000.00', '3000.00'])
  })
})
