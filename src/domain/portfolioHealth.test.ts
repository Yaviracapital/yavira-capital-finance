import { describe, expect, it } from 'vitest'
import { bucketFor, buildAgeing, buildCollectorReport, buildEfficiency, buildForecast } from './portfolioHealth'
import { monthSlots } from './dashboardStats'
import type { CustomerRow, LoanInstallmentRow, LoanRow } from '../types/database.types'

const TODAY = '2027-03-31'
const loans = [
  { id: 'L1', customer_id: 'C1', loan_code: 'LOAN-000001', status: 'active', deleted_at: null },
  { id: 'L2', customer_id: 'C2', loan_code: 'LOAN-000002', status: 'active', deleted_at: null },
  { id: 'L3', customer_id: 'C1', loan_code: 'LOAN-000003', status: 'consolidated', deleted_at: null },
] as LoanRow[]
const customers = [{ id: 'C1', name: 'Ravi', mobile: '9876543210' }, { id: 'C2', name: 'Anu', mobile: '9123456780' }] as CustomerRow[]
const open = (id: string, loanId: string, due: string, remaining: string) => ({ id, loan_id: loanId, due_date: due, remaining_amount: remaining })

describe('bucketFor', () => {
  it('puts days into the four ageing buckets at the boundaries', () => {
    expect([0, 1, 30, 31, 60, 61, 90, 91, 400].map(bucketFor)).toEqual([null, 'd1_30', 'd1_30', 'd31_60', 'd31_60', 'd61_90', 'd61_90', 'd90_plus', 'd90_plus'])
  })
})

describe('buildAgeing', () => {
  const items = [
    open('a', 'L1', '2027-03-20', '1000.10'), // 11 days
    open('b', 'L1', '2027-02-10', '2000.20'), // 49 days
    open('c', 'L1', '2027-04-10', '5000.00'), // not yet due
    open('d', 'L2', '2026-11-30', '700.00'), // 121 days
    open('e', 'L2', '2027-03-31', '300.00'), // due today: not overdue
    open('x', 'L3', '2026-12-01', '9999.00'), // rolled loan: ignored
  ]
  const r = buildAgeing(items, loans, customers, TODAY)
  it('sums each bucket exactly and ignores rolled loans and anything not yet late', () => {
    expect(r.buckets.map((b) => [b.key, b.amount, b.count])).toEqual([['d1_30', '1000.10', 1], ['d31_60', '2000.20', 1], ['d61_90', '0.00', 0], ['d90_plus', '700.00', 1]])
    expect(r.totalOverdue).toBe('3700.30')
    expect(r.outstanding).toBe('9000.30')
    expect(r.buckets.reduce((a, b) => a + Number(b.amount), 0).toFixed(2)).toBe(r.totalOverdue)
  })
  it('PAR 30 counts the whole balance of every loan with an installment over 30 days late', () => {
    // L1 (has a 49-day-late item): 1000.10 + 2000.20 + 5000.00 = 8000.30;  L2 (121 days): 700.00 + 300.00 = 1000.00
    expect(r.par30.amount).toBe('9000.30')
    expect(r.par30.percent).toBe('100.0')
    const only = buildAgeing([open('a', 'L1', '2027-03-20', '1000.00'), open('c', 'L1', '2027-04-10', '4000.00'), open('d', 'L2', '2027-02-01', '1000.00')], loans, customers, TODAY)
    expect(only.par30).toEqual({ amount: '1000.00', percent: '16.7' }) // only L2 is more than 30 days late
  })
  it('lists customers worst first with per-bucket amounts', () => {
    expect(r.rows.map((x) => [x.customerName, x.oldestDays, x.total])).toEqual([['Anu', 121, '700.00'], ['Ravi', 49, '3000.30']])
    expect(r.rows[1].buckets.d1_30).toBe('1000.10')
    expect(r.rows[1].loanCount).toBe(1)
  })
  it('an empty book gives zeros, not NaN', () => {
    const e = buildAgeing([], loans, customers, TODAY)
    expect([e.totalOverdue, e.par30.percent, e.buckets[0].sharePercent]).toEqual(['0.00', '0.0', '0.0'])
  })
})

describe('buildEfficiency', () => {
  const slots = monthSlots(TODAY, 3)
  const inst = (loanId: string, due: string, amount: string, paid: string, transferred?: string) => ({ loan_id: loanId, due_date: due, installment_amount: amount, amount_paid: paid, consolidation_transfer_paid_amount: transferred, status: Number(paid) >= Number(amount) ? 'paid' : 'unpaid' }) as Pick<LoanInstallmentRow, 'loan_id' | 'due_date' | 'installment_amount' | 'amount_paid' | 'consolidation_transfer_paid_amount' | 'status'>
  const r = buildEfficiency(slots, [inst('L1', '2027-01-10', '1000.00', '1000.00'), inst('L2', '2027-01-20', '1000.00', '500.00'), inst('L1', '2027-02-10', '800.00', '0.00'), inst('L1', '2027-03-05', '100.00', '100.00', '100.00'), inst('L3', '2027-03-06', '5000.00', '0.00'), inst('L1', '2027-03-25', '300.00', '300.00')], loans, TODAY)
  it('shows scheduled, collected and the rate per month, leaving out rolled loans and history rows', () => {
    expect(r.map((m) => [m.key, m.scheduled, m.collected, m.rate])).toEqual([['2027-01', '2000.00', '1500.00', '75.0'], ['2027-02', '800.00', '0.00', '0.0'], ['2027-03', '300.00', '300.00', '100.0']])
    expect(r.map((m) => m.isCurrent)).toEqual([false, false, true])
  })
  it('a month with nothing due has no rate', () => {
    expect(buildEfficiency(monthSlots(TODAY, 1), [], loans, TODAY)[0].rate).toBeNull()
  })
})

describe('buildCollectorReport', () => {
  const c = (collector: string | null, amount: string, date: string, deleted = false) => ({ collector_id: collector, payment_amount: amount, payment_date: date, deleted_at: deleted ? 'x' : null })
  const rows = buildCollectorReport([c('u1', '1000.00', '2027-03-01'), c('u1', '500.50', '2027-03-09'), c('u2', '2000.00', '2027-03-05'), c('u2', '9999.00', '2027-03-06', true), c(null, '100.00', '2027-03-07')], new Map([['u1', 'Asha'], ['u2', 'Bala']]))
  it('groups live payments by collector, biggest first, ignoring reversed ones', () => {
    expect(rows.map((r) => [r.name, r.payments, r.total, r.sharePercent])).toEqual([['Bala', 1, '2000.00', '55.5'], ['Asha', 2, '1500.50', '41.7'], ['Not recorded', 1, '100.00', '2.8']])
    expect(rows[1]).toMatchObject({ firstDate: '2027-03-01', lastDate: '2027-03-09' })
  })
  it('names a collector who is no longer in the list', () => {
    expect(buildCollectorReport([c('gone', '10.00', '2027-03-01')], new Map())[0].name).toBe('Unknown user')
  })
})

describe('buildForecast', () => {
  const items = [open('a', 'L1', '2027-03-20', '400.00'), open('b', 'L1', '2027-03-31', '100.00'), open('c', 'L1', '2027-04-06', '200.00'), open('d', 'L2', '2027-04-07', '300.00'), open('e', 'L2', '2027-06-28', '50.00'), open('f', 'L2', '2027-07-05', '999.00'), open('x', 'L3', '2027-04-01', '7777.00')]
  const f = buildForecast(items, loans, TODAY, '10000.00')
  it('keeps what is already late apart from what is expected', () => {
    expect(f.overdueNow).toBe('400.00')
    expect(f.weeks).toHaveLength(13)
  })
  it('buckets expected collections by week from today with a running total and projected cash', () => {
    expect(f.weeks[0]).toMatchObject({ from: '2027-03-31', to: '2027-04-06', expected: '300.00', cumulative: '300.00', projectedCash: '10300.00' })
    expect(f.weeks[1]).toMatchObject({ from: '2027-04-07', expected: '300.00', cumulative: '600.00' })
    expect(f.weeks[12]).toMatchObject({ from: '2027-06-23', to: '2027-06-29', expected: '50.00', cumulative: '650.00' })
  })
  it('totals 30, 60 and 90 days and ignores rolled loans and anything beyond the window', () => {
    expect(f.within).toEqual({ days30: '600.00', days60: '600.00', days90: '650.00' })
  })
  it('hides projected cash when the cash balance is not available to the viewer', () => {
    expect(buildForecast(items, loans, TODAY, null).weeks[0].projectedCash).toBeNull()
  })
})
