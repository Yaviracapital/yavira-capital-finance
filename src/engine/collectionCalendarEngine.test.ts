import { describe, expect, it } from 'vitest'
import {
  buildMonthGrid,
  classifyInstallment,
  dayStatus,
  monthBounds,
  shiftMonth,
  summarizeInstallments,
} from './collectionCalendarEngine'
import { formatCompactINR } from '../utils/currency'

function inst(due: string, amount: string, paid: string) {
  const remaining = (Number(amount) - Number(paid)).toFixed(2)
  const status = Number(paid) === 0 ? 'unpaid' : Number(remaining) === 0 ? 'paid' : 'partial'
  return { due_date: due, installment_amount: amount, amount_paid: paid, remaining_amount: remaining, status } as const
}

describe('buildMonthGrid', () => {
  it('is Sunday-first and pads to whole weeks (October 2026 starts on a Thursday)', () => {
    const weeks = buildMonthGrid('2026-10')
    expect(weeks.every((w) => w.length === 7)).toBe(true)
    expect(weeks[0][0].date).toBe('2026-09-27') // Sunday
    expect(weeks[0][4]).toEqual({ date: '2026-10-01', inMonth: true })
    expect(weeks[0][3].inMonth).toBe(false)
    const inMonth = weeks.flat().filter((d) => d.inMonth)
    expect(inMonth).toHaveLength(31)
    expect(inMonth[30].date).toBe('2026-10-31')
  })

  it('handles a month that starts on Sunday and ends on Saturday exactly (Feb 2026: 28 days, 4 weeks)', () => {
    const weeks = buildMonthGrid('2026-02')
    expect(weeks).toHaveLength(4)
    expect(weeks[0][0]).toEqual({ date: '2026-02-01', inMonth: true })
    expect(weeks[3][6]).toEqual({ date: '2026-02-28', inMonth: true })
  })

  it('knows leap years (Feb 2028 has 29 days) and crosses year boundaries (Dec/Jan)', () => {
    expect(buildMonthGrid('2028-02').flat().filter((d) => d.inMonth)).toHaveLength(29)
    const dec = buildMonthGrid('2026-12').flat()
    expect(dec[dec.length - 1]).toEqual({ date: '2027-01-02', inMonth: false })
    expect(buildMonthGrid('2027-01')[0][0]).toEqual({ date: '2026-12-27', inMonth: false })
  })
})

describe('shiftMonth / monthBounds', () => {
  it('moves across year boundaries in both directions', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01')
    expect(shiftMonth('2027-01', -1)).toBe('2026-12')
    expect(shiftMonth('2026-10', -10)).toBe('2025-12')
    expect(shiftMonth('2026-10', 14)).toBe('2027-12')
  })
  it('returns real first/last days, including short months and leap Februaries', () => {
    expect(monthBounds('2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-28' })
    expect(monthBounds('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' })
    expect(monthBounds('2026-04').to).toBe('2026-04-30')
  })
})

describe('classifyInstallment', () => {
  const today = '2026-10-13'
  it('fully paid is collected whenever it is due -- an early payment counts on its own due date', () => {
    expect(classifyInstallment(inst('2026-11-20', '1000.00', '1000.00'), today)).toEqual({ bucket: 'collected', partial: false })
    expect(classifyInstallment(inst('2026-09-01', '1000.00', '1000.00'), today).bucket).toBe('collected')
  })
  it('unpaid is overdue before today, pending today, upcoming after', () => {
    expect(classifyInstallment(inst('2026-10-12', '1000.00', '0.00'), today).bucket).toBe('overdue')
    expect(classifyInstallment(inst('2026-10-13', '1000.00', '0.00'), today).bucket).toBe('pending')
    expect(classifyInstallment(inst('2026-10-14', '1000.00', '0.00'), today).bucket).toBe('upcoming')
  })
  it('part-paid keeps its time bucket and flags partial', () => {
    expect(classifyInstallment(inst('2026-10-01', '1000.00', '400.00'), today)).toEqual({ bucket: 'overdue', partial: true })
    expect(classifyInstallment(inst('2026-10-20', '1000.00', '400.00'), today)).toEqual({ bucket: 'upcoming', partial: true })
  })
})

describe('summarizeInstallments', () => {
  const today = '2026-10-13'
  const rows = [
    inst('2026-10-02', '10000.00', '10000.00'), // collected
    inst('2026-10-05', '10000.00', '4000.00'), // overdue, part-paid
    inst('2026-10-09', '10000.00', '0.00'), // overdue
    inst('2026-10-13', '10000.00', '0.00'), // pending (today)
    inst('2026-10-27', '10000.00', '2500.00'), // upcoming, part-paid early
  ]
  const totals = summarizeInstallments(rows, today)

  it('scheduled = collected + pending + overdue, exactly', () => {
    expect(totals.scheduled).toBe('50000.00')
    expect(totals.collected).toBe('16500.00')
    expect(totals.overdue).toBe('16000.00')
    expect(totals.pending).toBe('17500.00')
    expect(Number(totals.collected) + Number(totals.pending) + Number(totals.overdue)).toBe(Number(totals.scheduled))
  })
  it('counts buckets and part-paid separately', () => {
    expect(totals.counts).toEqual({ collected: 1, overdue: 2, pending: 1, upcoming: 1 })
    expect(totals.partialCount).toBe(2)
    expect(totals.count).toBe(5)
  })
  it('an empty set is all zeros, never NaN', () => {
    expect(summarizeInstallments([], today)).toMatchObject({ count: 0, scheduled: '0.00', collected: '0.00', pending: '0.00', overdue: '0.00' })
  })
})

describe('dayStatus', () => {
  const counts = (c: Partial<Record<'collected' | 'overdue' | 'pending' | 'upcoming', number>>) => {
    const full = { collected: 0, overdue: 0, pending: 0, upcoming: 0, ...c }
    return { count: full.collected + full.overdue + full.pending + full.upcoming, counts: full }
  }
  it('takes the most urgent state on the date; green only when everything is collected', () => {
    expect(dayStatus(counts({}))).toBe('none')
    expect(dayStatus(counts({ collected: 3 }))).toBe('collected')
    expect(dayStatus(counts({ collected: 2, upcoming: 1 }))).toBe('upcoming')
    expect(dayStatus(counts({ collected: 2, pending: 1, upcoming: 1 }))).toBe('pending')
    expect(dayStatus(counts({ collected: 2, overdue: 1, pending: 1 }))).toBe('overdue')
  })
})

describe('formatCompactINR', () => {
  it('uses lakh/crore units with at most one decimal', () => {
    expect(formatCompactINR('950')).toBe('₹950')
    expect(formatCompactINR('45000.00')).toBe('₹45K')
    expect(formatCompactINR('190800.00')).toBe('₹1.9L')
    expect(formatCompactINR('1000000')).toBe('₹10L')
    expect(formatCompactINR('25000000')).toBe('₹2.5Cr')
    expect(formatCompactINR('0.00')).toBe('₹0')
  })
})
