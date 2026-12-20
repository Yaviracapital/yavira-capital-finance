import { describe, expect, it } from 'vitest'
import { analyseCustomer, analysePortfolio, gradeFor } from './creditCheck'
import { CREDIT_POLICY } from '../config/creditPolicy'
import type { LoanInstallmentRow, LoanRow, LoanStatus } from '../types/database.types'

const TODAY = '2027-03-01'
const cust = (id = 'c1', name = 'Asha') => ({ id, name, customer_code: `CUST-${id}`, mobile: '9000000000' })
const loan = (id: string, status: LoanStatus = 'active', customer_id = 'c1', amount = '1000.00'): LoanRow =>
  ({ id, loan_code: `LOAN-${id}`, customer_id, status, loan_amount: amount, total_repayment: '1200.00', loan_issue_date: '2026-12-01', deleted_at: null }) as LoanRow

type InstOpts = Partial<Pick<LoanInstallmentRow, 'amount_paid' | 'status' | 'payment_date' | 'consolidation_transfer_paid_amount'>>
const inst = (loan_id: string, due_date: string, o: InstOpts = {}): LoanInstallmentRow => {
  const status = o.status ?? 'unpaid'
  const amount_paid = o.amount_paid ?? (status === 'paid' ? '100.00' : '0.00')
  return { loan_id, due_date, installment_amount: '100.00', amount_paid, remaining_amount: (100 - Number(amount_paid)).toFixed(2), status, payment_date: o.payment_date ?? null, consolidation_transfer_paid_amount: o.consolidation_transfer_paid_amount } as LoanInstallmentRow
}
const paid = (loanId: string, due: string, on: string) => inst(loanId, due, { status: 'paid', payment_date: on })

describe('credit-check analyser', () => {
  it('policy weights add up to 100', () => {
    expect(Object.values(CREDIT_POLICY.weights).reduce((a, b) => a + b, 0)).toBe(100)
  })

  it('grades by score bands', () => {
    expect([gradeFor(100), gradeFor(80), gradeFor(79), gradeFor(65), gradeFor(50), gradeFor(35), gradeFor(34), gradeFor(0)]).toEqual(['A', 'A', 'B', 'B', 'C', 'D', 'E', 'E'])
  })

  it('a customer with no loans is "New" with no score', () => {
    const r = analyseCustomer(cust(), [], [], TODAY)
    expect(r).toMatchObject({ score: null, grade: 'New', decision: 'no_history' })
  })

  it('installments not yet due say nothing: still "New"', () => {
    const r = analyseCustomer(cust(), [loan('l1')], [inst('l1', TODAY), inst('l1', '2027-04-01')], TODAY)
    expect(r.grade).toBe('New')
    expect(r.outstanding).toBe('200.00')
  })

  it('always on time, two loans closed, nothing overdue: 100, A, lend', () => {
    const loans = [loan('l1', 'closed'), loan('l2', 'closed')]
    const insts = [paid('l1', '2027-01-01', '2027-01-01'), paid('l1', '2027-02-01', '2027-01-30'), paid('l2', '2027-02-10', '2027-02-10')]
    const r = analyseCustomer(cust(), loans, insts, TODAY)
    expect(r).toMatchObject({ score: 100, grade: 'A', decision: 'lend', onTimePercent: '100.0', recoveryPercent: '100.0', overdue: '0.00', totalRepaid: '300.00', totalBorrowed: '2000.00' })
    expect(r.timing).toMatchObject({ matured: 3, timed: 3, onTime: 3, worstDaysLate: 0 })
  })

  it('counts days late from the completing payment date, and from today for unpaid installments', () => {
    const insts = [paid('l1', '2027-01-01', '2027-01-11'), inst('l1', '2027-02-19', { status: 'partial', amount_paid: '40.00', payment_date: '2027-02-20' })]
    const r = analyseCustomer(cust(), [loan('l1', 'overdue')], insts, TODAY)
    expect(r.timing).toMatchObject({ matured: 2, timed: 2, onTime: 0, late1to30: 2, worstDaysLate: 10, averageDaysLate: 10 })
    expect(r.oldestOverdueDays).toBe(10)
    expect(r.overdue).toBe('60.00')
    expect(r.recoveryPercent).toBe('70.0')
  })

  it('more than 60 days unpaid is a hard "do not lend", whatever the score', () => {
    const onTime = Array.from({ length: 19 }, (_, k) => { const d = new Date(Date.UTC(2025, 3 + k, 5)).toISOString().slice(0, 10); return paid('l1', d, d) })
    const insts = [...onTime, inst('l1', '2026-12-01')]
    const r = analyseCustomer(cust(), [loan('l1', 'overdue'), loan('l0', 'closed'), loan('lx', 'closed')], insts, TODAY)
    expect(r.oldestOverdueDays).toBe(90)
    expect(r.score).toBeGreaterThanOrEqual(65)
    expect(r.decision).toBe('decline')
    expect(r.reasons[0]).toMatch(/90 days/)
  })

  it('rows paid before this system count as recovered money but not for punctuality', () => {
    const insts = [inst('l1', '2027-01-01', { status: 'paid', payment_date: null }), inst('l1', '2027-02-01', { status: 'paid', payment_date: '2027-02-01', consolidation_transfer_paid_amount: '100.00' })]
    const r = analyseCustomer(cust(), [loan('l1')], insts, TODAY)
    expect(r.timing).toMatchObject({ matured: 2, timed: 0 })
    expect(r.onTimePercent).toBeNull()
    expect(r.recoveryPercent).toBe('100.0')
    expect(r.factors.find((f) => f.key === 'punctuality')?.points).toBe(20)
    // The consolidation-history row is not money this customer repaid on this loan.
    expect(r.totalRepaid).toBe('100.00')
  })

  it('a consolidated loan keeps its timing, adds a penalty, and its balance is not counted twice', () => {
    const loans = [loan('old', 'consolidated'), loan('new', 'active')]
    const insts = [paid('old', '2027-01-01', '2027-01-01'), inst('old', '2027-02-01'), paid('new', '2027-02-15', '2027-02-15'), inst('new', '2027-04-01')]
    const r = analyseCustomer(cust(), loans, insts, TODAY)
    expect(r.timing.matured).toBe(3)
    expect(r.outstanding).toBe('100.00')
    expect(r.overdue).toBe('0.00')
    expect(r.factors.find((f) => f.key === 'consolidation')?.points).toBe(-5)
    expect(r.loanDetails.find((l) => l.loanId === 'old')?.outstanding).toBe('0.00')
  })

  it('ignores deleted and cancelled loans', () => {
    const deleted = { ...loan('d1'), deleted_at: '2027-01-01T00:00:00Z' }
    const r = analyseCustomer(cust(), [deleted, loan('c1x', 'cancelled')], [inst('d1', '2027-01-01'), inst('c1x', '2027-01-01')], TODAY)
    expect(r.grade).toBe('New')
    expect(r.loans.total).toBe(0)
  })

  it('portfolio lists every customer, declines first, "New" last', () => {
    const loans = [loan('a', 'closed', 'good'), loan('b', 'overdue', 'bad')]
    const insts = [paid('a', '2027-01-01', '2027-01-01'), inst('b', '2026-11-01')]
    const rows = analysePortfolio([cust('new', 'Zed'), cust('good', 'Good'), cust('bad', 'Bad')], loans, insts, TODAY)
    expect(rows.map((r) => [r.customerId, r.decision])).toEqual([['bad', 'decline'], ['good', 'lend'], ['new', 'no_history']])
  })
})
