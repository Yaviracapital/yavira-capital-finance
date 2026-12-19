// The one-off tool that removes dummy TEST customers and resets the code counters (scripts/lib/purgeTest.mjs).
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getFirestore } from 'firebase-admin/firestore'
import { executePurge, planPurge } from '../../scripts/lib/purgeTest.mjs'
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
const count = async (c: string) => (await ctx().db.collection(c).get()).size
const counter = async (name: string) => (await ctx().db.collection('counters').doc(name).get()).data()?.value

async function seed() {
  await cmd(admin, 'recordManualLedgerEntry', { requestId: rid(), kind: 'owner_capital', date: '2027-01-01', amount: '100000.00', description: 'opening' })
  const mk = (name: string, mobile: string) => cmd<CustomerRow>(manager, 'createCustomer', { requestId: rid(), name, mobile })
  const loan = (c: CustomerRow, amt: string) => cmd<{ loan: LoanRow; installments: LoanInstallmentRow[] }>(manager, 'createLoan', { requestId: rid(), customerId: c.id, loanAmount: amt, interestAmount: '0', numberOfInstallments: 2, repaymentFrequency: 'monthly', startDate: '2027-02-10', loanIssueDate: '2027-02-01' })
  const real = await mk('PS Star Electricals', '9791366968')
  const realLoan = await loan(real, '5000.00') // LOAN-000001, real
  const testA = await mk('TEST Alpha (delete me)', '9000000001') // CUST-000002
  const testB = await mk('TEST Beta (delete me)', '9000000002')
  const la = await loan(testA, '1000.00') // LOAN-000002
  await loan(testB, '2000.00')
  const paid = await cmd<{ collection: { id: string } }>(staff, 'recordCollection', { requestId: rid(), loanId: la.loan.id, installmentId: la.installments[0].id, paymentAmount: '500.00', paymentDate: '2027-02-10', paymentMode: 'cash' })
  await cmd(admin, 'reverseCollection', { collectionId: paid.collection.id })
  await cmd(staff, 'recordCollection', { requestId: rid(), loanId: la.loan.id, installmentId: la.installments[0].id, paymentAmount: '300.00', paymentDate: '2027-02-10', paymentMode: 'cash' })
  await cmd(manager, 'markTaskHandled', { installmentId: la.installments[1].id, reason: 'test of handled' })
  await cmd(staff, 'recordCollection', { requestId: rid(), loanId: realLoan.loan.id, installmentId: realLoan.installments[0].id, paymentAmount: '1000.00', paymentDate: '2027-02-10', paymentMode: 'cash' }) // a REAL payment: RCPT-000003
  return { real, realLoan }
}

beforeEach(async () => {
  await clearEmulators()
  admin = await seedUser({ username: 'admin1', role: 'DB_Admin' })
  manager = await seedUser({ username: 'manager1', role: 'Manager' })
  staff = await seedUser({ username: 'staff1', role: 'Staff' })
})
afterEach(closeClients)

describe('removing dummy TEST customers', () => {
  it('a dry run plans the removal and changes nothing', async () => {
    await seed()
    const before = [await count('customers'), await count('loans'), await count('loan_installments'), await count('capital_transactions'), await count('audit_logs')]
    const plan = await planPurge(ctx().db, ['CUST-000002', 'CUST-000003'])
    expect(plan.customers.map((c) => c.code)).toEqual(['CUST-000002', 'CUST-000003'])
    expect(plan.byLabel).toMatchObject({ customers: 2, loans: 2, loan_installments: 4, collections: 2, receipts: 2, reminder_tasks: 1 })
    expect([await count('customers'), await count('loans'), await count('loan_installments'), await count('capital_transactions'), await count('audit_logs')]).toEqual(before)
  })

  it('removes only the test customers\' records, keeps the real customer, loan, payment and ledger, and resets the counters', async () => {
    const { real, realLoan } = await seed()
    expect([await counter('customer_code'), await counter('loan_code'), await counter('receipt_number')]).toEqual([3, 3, 3])
    const plan = await planPurge(ctx().db, ['CUST-000002', 'CUST-000003'])
    expect(plan.counters).toEqual([{ name: 'customer_code', current: 3, next: 1 }, { name: 'loan_code', current: 3, next: 1 }, { name: 'receipt_number', current: 3, next: 3 }])
    await executePurge(ctx().db, plan)
    const customers = (await ctx().db.collection('customers').get()).docs
    expect(customers.map((d) => d.data().name)).toEqual(['PS Star Electricals'])
    expect(customers[0].id).toBe(real.id)
    expect((await ctx().db.collection('loans').get()).docs.map((d) => d.id)).toEqual([realLoan.loan.id])
    expect((await ctx().db.collection('loan_installments').get()).docs.every((d) => d.data().loan_id === realLoan.loan.id)).toBe(true)
    expect(await count('collections')).toBe(1)
    expect(await count('receipts')).toBe(1)
    expect(await count('reminder_tasks')).toBe(0)
    const ledger = (await ctx().db.collection('capital_transactions').get()).docs.map((d) => d.id)
    expect(ledger.some((id) => id.includes(realLoan.loan.id))).toBe(true)
    expect(ledger.filter((id) => id.startsWith('loan_disbursement_')).length).toBe(1) // only the real loan's disbursement is left
    expect([await counter('customer_code'), await counter('loan_code'), await counter('receipt_number')]).toEqual([1, 1, 3])
    const audit = (await ctx().db.collection('audit_logs').get()).docs.map((d) => d.data())
    expect(audit.some((a) => a.module === 'maintenance')).toBe(true)
    expect(audit.filter((a) => a.record_id && a.module === 'customers').every((a) => a.record_id === real.id)).toBe(true)
  })

  it('the next real customer, loan and receipt get the right numbers afterwards', async () => {
    const { realLoan } = await seed()
    await executePurge(ctx().db, await planPurge(ctx().db, ['CUST-000002', 'CUST-000003']))
    const c = await cmd<CustomerRow>(manager, 'createCustomer', { requestId: rid(), name: 'Next Real', mobile: '9876500099' })
    expect(c.customer_code).toBe('CUST-000002')
    const l = await cmd<{ loan: LoanRow; installments: LoanInstallmentRow[] }>(manager, 'createLoan', { requestId: rid(), customerId: c.id, loanAmount: '900.00', interestAmount: '0', numberOfInstallments: 1, repaymentFrequency: 'monthly', startDate: '2027-03-10', loanIssueDate: '2027-02-01' })
    expect(l.loan.loan_code).toBe('LOAN-000002')
    const p = await cmd<{ receipt: { receipt_number: string } }>(staff, 'recordCollection', { requestId: rid(), loanId: realLoan.loan.id, installmentId: realLoan.installments[1].id, paymentAmount: '100.00', paymentDate: '2027-02-10', paymentMode: 'cash' })
    expect(p.receipt.receipt_number).toBe('RCPT-000004') // a REAL receipt (000003) was issued after the test ones, so numbers 1-2 stay unused: a counter never goes below the highest real code
  })

  it('refuses a customer whose name is not TEST, a missing code, and anything ambiguous; nothing is changed', async () => {
    await seed()
    await expect(planPurge(ctx().db, ['CUST-000001'])).rejects.toThrow(/does not contain TEST/)
    await expect(planPurge(ctx().db, ['CUST-000002', 'CUST-000001'])).rejects.toThrow(/does not contain TEST/)
    await expect(planPurge(ctx().db, ['CUST-009999'])).rejects.toThrow(/found 0/)
    await expect(planPurge(ctx().db, [])).rejects.toThrow(/at least one/)
    expect(await count('customers')).toBe(3)
  })

  it('never raises a counter, and leaves a counter alone when real records use the higher codes', async () => {
    await seed()
    const plan = await planPurge(ctx().db, ['CUST-000003']) // only Beta: Alpha (CUST-000002) stays, so customer_code stays at 2
    expect(plan.counters.find((c) => c.name === 'customer_code')).toEqual({ name: 'customer_code', current: 3, next: 2 })
    await executePurge(ctx().db, plan)
    expect(await counter('customer_code')).toBe(2)
  })
})
