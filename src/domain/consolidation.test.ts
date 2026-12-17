import { describe, expect, it } from 'vitest'
import { buildHistoryRows, consolidationFigures, planConsolidation, sourceProblem, type ConsolidationSource } from './consolidation'
import type { CollectionRow, LoanInstallmentRow, LoanRow } from '../types/database.types'

const lakh = (n: number) => (n * 100000).toFixed(2)
function loan(id: string, code: string, total: string, over: Partial<LoanRow> = {}): LoanRow {
  return { id, loan_code: code, customer_id: 'C1', total_repayment: total, status: 'active', deleted_at: null, ...over } as LoanRow
}
function inst(id: string, loanId: string, n: number, due: string, amount: string, paid: string, over: Partial<LoanInstallmentRow> = {}): LoanInstallmentRow {
  return { id, loan_id: loanId, installment_number: n, due_date: due, installment_amount: amount, amount_paid: paid, remaining_amount: (Number(amount) - Number(paid)).toFixed(2), status: Number(paid) === 0 ? 'unpaid' : Number(paid) === Number(amount) ? 'paid' : 'partial', ...over } as LoanInstallmentRow
}
const pay = (id: string, loanId: string, date: string, amount: string): CollectionRow => ({ id, loan_id: loanId, payment_date: date, payment_amount: amount, deleted_at: null }) as CollectionRow

/** IM's approved scenario: 20L / 30L / 50L loans, 8L / 15L / 10L already collected. */
function scenario(): ConsolidationSource[] {
  const mk = (n: number, total: number, paidLakh: number, dates: string[]) => {
    const id = `L${n}`
    const each = (paidLakh * 100000) / dates.length
    return {
      loan: loan(id, `LOAN-00000${n}`, lakh(total)),
      installments: [inst(`${id}a`, id, 1, '2027-01-10', lakh(total / 2), (each * dates.length).toFixed(2)), inst(`${id}b`, id, 2, '2027-06-10', lakh(total / 2), '0.00')].map((i, k) => (k === 0 ? { ...i, installment_amount: lakh(total / 2), amount_paid: (paidLakh * 100000).toFixed(2), remaining_amount: ((total / 2 - paidLakh) * 100000).toFixed(2) } : i)),
      collections: dates.map((d, k) => pay(`${id}p${k}`, id, d, each.toFixed(2))),
    } as ConsolidationSource
  }
  return [mk(1, 20, 8, ['2027-01-05', '2027-02-05']), mk(2, 30, 15, ['2027-01-05', '2027-03-05']), mk(3, 50, 10, ['2027-02-20'])]
}

describe('consolidationFigures (IM approved scenario)', () => {
  const f = consolidationFigures(scenario(), lakh(23), lakh(2))
  it('carries the original repayment and subtracts the history', () => {
    expect(f.carriedForward).toBe(lakh(100))
    expect(f.historyPaid).toBe(lakh(33))
    expect(f.pendingBalance).toBe(lakh(67))
  })
  it('builds the new loan: 1.25 crore = 1.23 crore principal + 2 lakh interest; cash out is the new money only', () => {
    expect(f.newComponent).toBe(lakh(25))
    expect(f.newTotal).toBe(lakh(125))
    expect(f.loanAmount).toBe(lakh(123))
    expect(f.newInterest).toBe(lakh(2))
    expect(f.cashDisbursed).toBe(lakh(23))
    expect(f.openingOutstanding).toBe(lakh(92))
  })
})

describe('buildHistoryRows', () => {
  it('makes one row per payment day, summing same-day payments across loans, oldest first', () => {
    const rows = buildHistoryRows(scenario())
    expect(rows.map((r) => r.dueDate)).toEqual(['2027-01-05', '2027-02-05', '2027-02-20', '2027-03-05'])
    expect(rows[0].amount).toBe(lakh(4 + 7.5)) // 4L from loan 1 and 7.5L from loan 2 on the same day
    expect(rows.reduce((a, r) => a + Number(r.amount), 0)).toBe(Number(lakh(33)))
  })
  it('includes history inherited from an earlier consolidation, so a rolled loan can be rolled again', () => {
    const chained: ConsolidationSource = {
      loan: loan('N1', 'LOAN-000009', '1000.00'),
      installments: [inst('h1', 'N1', 1, '2027-01-05', '300.00', '300.00', { consolidation_transfer_paid_amount: '300.00' }), inst('f1', 'N1', 2, '2027-05-05', '700.00', '100.00')],
      collections: [pay('q1', 'N1', '2027-04-01', '100.00')],
    }
    expect(buildHistoryRows([chained])).toEqual([{ dueDate: '2027-01-05', amount: '300.00' }, { dueDate: '2027-04-01', amount: '100.00' }])
    expect(sourceProblem(chained)).toBeNull()
  })
})

describe('sourceProblem', () => {
  const [a] = scenario()
  it('accepts an open loan whose records agree', () => expect(sourceProblem(a)).toBeNull())
  it('refuses deleted, already rolled, cancelled and fully paid loans', () => {
    expect(sourceProblem({ ...a, loan: { ...a.loan, deleted_at: 'x' } })).toMatch(/deleted/)
    expect(sourceProblem({ ...a, loan: { ...a.loan, status: 'consolidated' } })).toMatch(/already rolled/)
    expect(sourceProblem({ ...a, loan: { ...a.loan, status: 'cancelled' } })).toMatch(/cancelled/)
    const paid: ConsolidationSource = { loan: loan('P', 'LOAN-000008', '100.00'), installments: [inst('x', 'P', 1, '2027-01-01', '100.00', '100.00')], collections: [pay('y', 'P', '2027-01-01', '100.00')] }
    expect(sourceProblem(paid)).toMatch(/fully paid/)
  })
  it('refuses a loan whose recorded payments disagree with its schedule', () => {
    expect(sourceProblem({ ...a, collections: [pay('z', 'L1', '2027-01-05', '1.00')] })).toMatch(/do not match/)
  })
})

describe('planConsolidation', () => {
  const sources = scenario()
  const forwardAmounts = ['2300000.00', '2300000.00', '2300000.00', '2300000.00']
  const terms = (over: Partial<Parameters<typeof planConsolidation>[2]> = {}) => ({ newMoney: lakh(23), newInterest: lakh(2), forward: { dueDates: ['2027-04-05', '2027-05-05', '2027-06-05', '2027-07-05'], installmentAmounts: forwardAmounts }, ...over })

  it('produces history rows then forward rows, all rows summing to the new loan total, with matching principal/interest splits', () => {
    const plan = planConsolidation('C1', sources, terms())
    expect(plan.dueDates).toEqual(['2027-01-05', '2027-02-05', '2027-02-20', '2027-03-05', '2027-04-05', '2027-05-05', '2027-06-05', '2027-07-05'])
    expect(plan.amounts.reduce((a, x) => a + Number(x), 0)).toBe(Number(lakh(125)))
    expect(plan.transferred.slice(0, 4)).toEqual(plan.amounts.slice(0, 4))
    expect(plan.transferred.slice(4)).toEqual(['0.00', '0.00', '0.00', '0.00'])
    expect(plan.splits.reduce((a, s) => a + Number(s.interestComponent), 0)).toBeCloseTo(Number(lakh(2)), 2)
    expect(plan.splits.every((s, i) => Number(s.principalComponent) + Number(s.interestComponent) === Number(plan.amounts[i]))).toBe(true)
  })
  it('requires the forward schedule to add up to exactly the opening outstanding, to the paisa', () => {
    expect(() => planConsolidation('C1', sources, terms({ forward: { dueDates: ['2027-04-05'], installmentAmounts: [lakh(92)] } }))).not.toThrow()
    expect(() => planConsolidation('C1', sources, terms({ forward: { dueDates: ['2027-04-05'], installmentAmounts: ['9199999.99'] } }))).toThrow(/still to be repaid/)
  })
  it('requires the first new installment to be after the last payment already made', () => {
    expect(() => planConsolidation('C1', sources, terms({ forward: { dueDates: ['2027-03-05'], installmentAmounts: [lakh(92)] } }))).toThrow(/after the last payment/)
  })
  it('refuses unsorted or duplicate forward dates and a row count over the limit', () => {
    expect(() => planConsolidation('C1', sources, terms({ forward: { dueDates: ['2027-05-05', '2027-04-05'], installmentAmounts: ['4600000.00', '4600000.00'] } }))).toThrow()
    const many = 300
    expect(() => planConsolidation('C1', sources, terms({ forward: { dueDates: Array.from({ length: many }, (_, i) => `2028-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 27) + 1).padStart(2, '0')}`), installmentAmounts: Array(many).fill('1.00') } }))).toThrow(/limit/)
  })
  it('needs a reason to exist: two loans, or one loan plus new money; interest only on new money', () => {
    expect(() => planConsolidation('C1', [sources[0]], terms({ newMoney: '0.00', newInterest: '0.00', forward: { dueDates: ['2027-04-05'], installmentAmounts: [lakh(12)] } }))).toThrow(/at least two loans/)
    expect(() => planConsolidation('C1', sources, terms({ newMoney: '0.00', newInterest: lakh(1), forward: { dueDates: ['2027-04-05'], installmentAmounts: [lakh(68)] } }))).toThrow(/only be charged on new money/)
    expect(() => planConsolidation('C1', [sources[0]], { newMoney: lakh(5), newInterest: '0.00', forward: { dueDates: ['2027-04-05'], installmentAmounts: [lakh(17)] } })).not.toThrow()
  })
  it('refuses loans of another customer, duplicates and bad amounts', () => {
    expect(() => planConsolidation('C9', sources, terms())).toThrow(/different customer/)
    expect(() => planConsolidation('C1', [sources[0], sources[0]], terms())).toThrow(/twice/)
    expect(() => planConsolidation('C1', sources, terms({ newMoney: '-5' }))).toThrow(/2 decimals/)
    expect(() => planConsolidation('C1', [], terms())).toThrow(/at least one/)
  })
})
