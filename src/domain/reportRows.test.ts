import { describe, expect, it } from 'vitest'
import { buildCustomerReport, buildDueRows, buildExpenseReport, buildLoanReport, buildPaymentRows, daysBetween } from './reportRows'
import { calculateOutstanding, sumMoney } from '../engine/financialEngine'
import type { CollectionRow, CustomerRow, ExpenseCategoryRow, ExpenseRow, LoanInstallmentRow, LoanRow, ProfileRow } from '../types/database.types'

const customers = [
  { id: 'c1', customer_code: 'CUST-000001', name: 'Ravi', mobile: '9876543210', deleted_at: null },
  { id: 'c2', customer_code: 'CUST-000002', name: 'Sam', mobile: '9123456780', deleted_at: null },
] as CustomerRow[]
const loan = (o: Partial<LoanRow>): LoanRow => ({ id: 'L1', loan_code: 'LOAN-000001', customer_id: 'c1', loan_amount: '100000.00', interest_amount: '20000.00', total_repayment: '120000.00', number_of_installments: 3, loan_issue_date: '2027-01-01', status: 'active', deleted_at: null, ...o }) as LoanRow
const inst = (o: Partial<LoanInstallmentRow>): LoanInstallmentRow => ({ id: 'i', loan_id: 'L1', installment_number: 1, due_date: '2027-02-01', installment_amount: '40000.00', amount_paid: '0.00', remaining_amount: '40000.00', status: 'unpaid', ...o }) as LoanInstallmentRow
const TODAY = '2027-02-10'

describe('buildLoanReport', () => {
  // three installments of 40,000; #1 fully paid (not "open"), #2 part-paid 15,000 and past due, #3 unpaid and not yet due
  const open = [inst({ id: 'i2', installment_number: 2, due_date: '2027-02-05', amount_paid: '15000.00', remaining_amount: '25000.00', status: 'partial' }), inst({ id: 'i3', installment_number: 3, due_date: '2027-03-05' })]
  it('derives outstanding, collected, overdue and status from the open installments only', () => {
    const [row] = buildLoanReport([loan({})], customers, open, TODAY)
    expect(row).toMatchObject({ outstanding: '65000.00', collected: '55000.00', overdueAmount: '25000.00', nextDue: '2027-02-05', status: 'overdue', customerName: 'Ravi' })
  })
  it('agrees with the engine: total repayment minus collections', () => {
    const [row] = buildLoanReport([loan({})], customers, open, TODAY)
    const collected = sumMoney(['40000.00', '15000.00']) // installment 1 paid in full + 15,000 on installment 2
    expect(row.outstanding).toBe(calculateOutstanding('120000.00', collected))
  })
  it('a loan with nothing open is closed with zero outstanding; one not yet due is active', () => {
    expect(buildLoanReport([loan({})], customers, [], TODAY)[0]).toMatchObject({ status: 'closed', outstanding: '0.00', collected: '120000.00', nextDue: null })
    expect(buildLoanReport([loan({})], customers, [inst({ due_date: '2027-02-10' })], TODAY)[0].status).toBe('active') // due today is not overdue
  })
  it('skips archived loans and survives an unknown customer', () => {
    expect(buildLoanReport([loan({ deleted_at: 'x' })], customers, [], TODAY)).toHaveLength(0)
    expect(buildLoanReport([loan({ customer_id: 'gone' })], customers, [], TODAY)[0].customerName).toBe('Unknown customer')
  })
})

describe('buildDueRows', () => {
  const open = [inst({ id: 'a', due_date: '2027-02-01' }), inst({ id: 'b', due_date: '2027-02-10' }), inst({ id: 'c', due_date: '2027-02-12' }), inst({ id: 'd', loan_id: 'ARCHIVED', due_date: '2027-02-01' })]
  it('overdue = due before today, with days overdue; due today is not overdue', () => {
    const rows = buildDueRows(open, [loan({})], customers, TODAY, { kind: 'overdue' })
    expect(rows.map((r) => [r.installmentId, r.daysOverdue])).toEqual([['a', 9]])
  })
  it('a date range includes both ends and ignores archived loans', () => {
    const rows = buildDueRows(open, [loan({})], customers, TODAY, { kind: 'range', from: '2027-02-10', to: '2027-02-12' })
    expect(rows.map((r) => r.installmentId)).toEqual(['b', 'c'])
    expect(rows[0]).toMatchObject({ loanCode: 'LOAN-000001', customerMobile: '9876543210', installmentCount: 3, remaining: '40000.00', daysOverdue: 0 })
  })
  it('flags part-paid installments', () => {
    const rows = buildDueRows([inst({ amount_paid: '100.00', remaining_amount: '39900.00', status: 'partial' })], [loan({})], customers, TODAY, { kind: 'overdue' })
    expect(rows[0].partlyPaid).toBe(true)
  })
})

describe('loans rolled into a consolidation', () => {
  const rolled = loan({ id: 'R1', loan_code: 'LOAN-000009', status: 'consolidated' })
  const open = [inst({ id: 'x', loan_id: 'R1', due_date: '2027-02-01', remaining_amount: '40000.00' })]
  it('are left out of the loan report and the dues list, so their balance is not counted twice', () => {
    expect(buildLoanReport([rolled], customers, open, TODAY)).toEqual([])
    expect(buildDueRows(open, [rolled], customers, TODAY, { kind: 'overdue' })).toEqual([])
  })
})

describe('daysBetween', () => {
  it('counts calendar days across month and leap-year boundaries', () => {
    expect(daysBetween('2027-02-28', '2027-03-01')).toBe(1)
    expect(daysBetween('2028-02-28', '2028-03-01')).toBe(2)
    expect(daysBetween('2027-02-10', '2027-02-10')).toBe(0)
  })
})

describe('buildCustomerReport', () => {
  it('rolls loans up per customer and lists the biggest balances first', () => {
    const loans = buildLoanReport([loan({}), loan({ id: 'L2', loan_code: 'LOAN-000002', customer_id: 'c2' })], customers, [inst({ loan_id: 'L2', remaining_amount: '90000.00' })], TODAY)
    const rows = buildCustomerReport(customers, loans)
    expect(rows.map((r) => [r.name, r.loanCount, r.outstanding])).toEqual([['Sam', 1, '90000.00'], ['Ravi', 1, '0.00']])
    expect(rows[0].totalRepayment).toBe('120000.00')
  })
})

describe('buildPaymentRows', () => {
  const col = (o: Partial<CollectionRow>): CollectionRow => ({ id: 'x', receipt_number: 'RCPT-000001', loan_id: 'L1', customer_id: 'c1', installment_id: 'i', payment_amount: '5000', payment_date: '2027-02-09', payment_mode: 'cash', collector_id: 'u1', deleted_at: null, ...o }) as CollectionRow
  const users = [{ id: 'u1', full_name: 'Staff One' }] as ProfileRow[]
  it('lists live payments newest first with names, normalised amounts and an optional mode filter', () => {
    const rows = buildPaymentRows([col({}), col({ id: 'y', receipt_number: 'RCPT-000002', payment_date: '2027-02-10', payment_mode: 'upi' }), col({ id: 'z', deleted_at: 'x' })], customers, [loan({})], users, {})
    expect(rows.map((r) => r.receiptNumber)).toEqual(['RCPT-000002', 'RCPT-000001'])
    expect(rows[1]).toMatchObject({ amount: '5000.00', customerName: 'Ravi', loanCode: 'LOAN-000001', collectedBy: 'Staff One' })
    expect(buildPaymentRows([col({}), col({ id: 'y', payment_mode: 'upi' })], customers, [loan({})], users, { mode: 'upi' })).toHaveLength(1)
  })
})

describe('buildExpenseReport', () => {
  const cats = [{ id: 'k1', name: 'Rent' }, { id: 'k2', name: 'Travel' }] as ExpenseCategoryRow[]
  const exp = (o: Partial<ExpenseRow>): ExpenseRow => ({ id: 'e', expense_date: '2027-02-01', category_id: 'k1', description: null, amount: '100.00', payment_mode: 'cash', deleted_at: null, ...o }) as ExpenseRow
  it('totals exactly, groups by category (largest first) and ignores archived expenses', () => {
    const r = buildExpenseReport([exp({ amount: '0.10' }), exp({ id: 'f', amount: '0.20' }), exp({ id: 'g', category_id: 'k2', amount: '500.00' }), exp({ id: 'h', amount: '999.00', deleted_at: 'x' })], cats)
    expect(r.total).toBe('500.30')
    expect(r.byCategory.map((c) => [c.name, c.count, c.amount])).toEqual([['Travel', 1, '500.00'], ['Rent', 2, '0.30']])
    expect(r.rows).toHaveLength(3)
  })
})
