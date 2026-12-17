import { describe, expect, it } from 'vitest'
import { buildCustomerStatement, buildCustomerStatementMessage, buildLoanStatement, buildLoanStatementMessage } from './statements'
import type { CollectionRow, CustomerRow, LoanInstallmentRow, LoanRow } from '../types/database.types'

const customer = { id: 'C1', name: 'Ravi Kumar' } as CustomerRow
const loan = (id: string, code: string, total: string, issue = '2027-01-01', deleted = false) => ({ id, loan_code: code, customer_id: 'C1', total_repayment: total, loan_issue_date: issue, deleted_at: deleted ? 'x' : null }) as LoanRow
const inst = (id: string, loanId: string, n: number, due: string, amount: string, paid: string, penalty = '0.00') => {
  const remaining = (Number(amount) - Number(paid)).toFixed(2)
  return { id, loan_id: loanId, installment_number: n, due_date: due, installment_amount: amount, amount_paid: paid, remaining_amount: remaining, penalty_amount: penalty, status: Number(remaining) === 0 ? 'paid' : Number(paid) > 0 ? 'partial' : 'unpaid' } as LoanInstallmentRow
}
const pay = (id: string, loanId: string, date: string, amount: string, createdAt: string, deleted = false) => ({ id, loan_id: loanId, payment_date: date, payment_amount: amount, created_at: createdAt, deleted_at: deleted ? 'x' : null }) as CollectionRow

const L1 = loan('L1', 'LOAN-000001', '3000.30')
const rows = [inst('a', 'L1', 2, '2027-02-10', '1000.10', '0.10'), inst('b', 'L1', 1, '2027-01-10', '1000.10', '1000.10'), inst('c', 'L1', 3, '2027-03-10', '1000.10', '0.00', '250.00')]

describe('buildLoanStatement', () => {
  const s = buildLoanStatement(L1, rows, [pay('p2', 'L1', '2027-02-01', '0.10', '2027-02-01T05:00:00Z'), pay('p1', 'L1', '2027-01-10', '1000.10', '2027-01-10T05:00:00Z'), pay('px', 'L1', '2027-01-11', '500.00', '2027-01-11T05:00:00Z', true)], '2027-02-15')
  it('lists installments in order with their status relative to the statement date', () => {
    expect(s.installments.map((i) => [i.number, i.bucket, i.partial])).toEqual([[1, 'collected', false], [2, 'overdue', true], [3, 'upcoming', false]])
  })
  it('sums exactly: collected from stored paid amounts, outstanding = total - collected, overdue from past-due remainders', () => {
    expect(s.collected).toBe('1000.20')
    expect(s.outstanding).toBe('2000.10')
    expect(s.overdue).toBe('1000.00')
    expect(s.overdueCount).toBe(1)
  })
  it('keeps penalties out of the balance and shows them separately', () => {
    expect(s.penalties).toBe('250.00')
    expect(s.outstanding).toBe('2000.10')
  })
  it('shows live payments only, oldest first, and the next instalment not yet past due', () => {
    expect(s.payments.map((p) => p.id)).toEqual(['p1', 'p2'])
    expect(s.nextDue).toEqual({ date: '2027-03-10', amount: '1000.10' })
  })
  it('has no next due when everything is paid', () => {
    const done = buildLoanStatement(loan('L9', 'LOAN-000009', '1000.00'), [inst('z', 'L9', 1, '2027-01-10', '1000.00', '1000.00')], [], '2027-02-15')
    expect(done.nextDue).toBeNull()
    expect(done.outstanding).toBe('0.00')
  })
})

describe('buildCustomerStatement', () => {
  const L2 = loan('L2', 'LOAN-000002', '500.00', '2027-02-01')
  const L3 = loan('L3', 'LOAN-000003', '999.00', '2027-02-02', true)
  const s = buildCustomerStatement(customer, [L2, L1, L3], [...rows, inst('d', 'L2', 1, '2027-02-20', '500.00', '0.00'), inst('e', 'L3', 1, '2027-02-20', '999.00', '0.00')], [pay('p1', 'L1', '2027-01-10', '1000.10', '2027-01-10T05:00:00Z'), pay('q1', 'L2', '2027-01-20', '100.00', '2027-01-20T05:00:00Z')], '2027-02-15')
  it('orders loans by issue date, skips deleted loans and totals every loan exactly', () => {
    expect(s.loans.map((l) => l.loan.loan_code)).toEqual(['LOAN-000001', 'LOAN-000002'])
    expect(s.totalRepayment).toBe('3500.30')
    expect(s.collected).toBe('1000.20')
    expect(s.outstanding).toBe('2500.10')
    expect(s.overdue).toBe('1000.00')
  })
  it('merges payments from every loan oldest first and labels them with the loan', () => {
    expect(s.payments.map((p) => [p.id, p.loanCode])).toEqual([['p1', 'LOAN-000001'], ['q1', 'LOAN-000002']])
  })
})

describe('customer statement with a consolidation', () => {
  const rolled = { ...loan('L1', 'LOAN-000001', '3000.30'), status: 'consolidated' } as LoanRow
  const merged = loan('N1', 'LOAN-000005', '5000.00', '2027-02-10')
  const s = buildCustomerStatement(customer, [rolled, merged], [...rows, inst('h', 'N1', 1, '2027-01-10', '1000.10', '1000.10'), inst('f', 'N1', 2, '2027-04-10', '3999.90', '0.00')], [pay('p1', 'L1', '2027-01-10', '1000.10', '2027-01-10T05:00:00Z')], '2027-02-15')
  it('lists the rolled loan but totals only live loans, so nothing is counted twice', () => {
    expect(s.loans.map((l) => l.loan.loan_code)).toEqual(['LOAN-000001', 'LOAN-000005'])
    expect(s.totalRepayment).toBe('5000.00')
    expect(s.collected).toBe('1000.10')
    expect(s.outstanding).toBe('3999.90')
  })
  it('keeps the real payment made on the rolled loan in the payment list', () => {
    expect(s.payments.map((p) => p.id)).toEqual(['p1'])
  })
})

describe('messages', () => {
  it('state the same figures as the statement', () => {
    const s = buildLoanStatement(L1, rows, [], '2027-02-15')
    const text = buildLoanStatementMessage(s, 'Ravi Kumar')
    expect(text).toContain('Dear Ravi Kumar')
    expect(text).toContain('LOAN-000001')
    expect(text).toContain('₹2,000.10')
    expect(text).toContain('Overdue now: ₹1,000.00 (1 instalment)')
    expect(text).toContain('Next instalment: ₹1,000.10 on 10/03/2027')
    const cs = buildCustomerStatement(customer, [L1], rows, [], '2027-02-15')
    expect(buildCustomerStatementMessage(cs)).toContain('Total balance to pay: ₹2,000.10')
  })
})
