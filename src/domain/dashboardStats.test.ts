import { describe, expect, it } from 'vitest'
import { collectionsByMonth, expensesByMonth, formatShortINR, monthSlots, percentOf, subtractMoney, topCategories } from './dashboardStats'
import type { CollectionRow, ExpenseRow } from '../types/database.types'

const col = (date: string, amount: string, deleted = false) => ({ payment_date: date, payment_amount: amount, deleted_at: deleted ? '2027-01-01T00:00:00Z' : null }) as CollectionRow
const exp = (date: string, amount: string, category: string, deleted = false) => ({ expense_date: date, amount, category_id: category, deleted_at: deleted ? '2027-01-01T00:00:00Z' : null }) as ExpenseRow

describe('monthSlots', () => {
  it('returns six months oldest first, crossing a year boundary, with real month ends', () => {
    const s = monthSlots('2027-02-10')
    expect(s.map((m) => m.key)).toEqual(['2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02'])
    expect(s.map((m) => m.label)).toEqual(['Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb'])
    expect(s[4].to).toBe('2027-01-31')
    expect(s[5].to).toBe('2027-02-28')
    expect(monthSlots('2028-03-01').at(-1)?.to).toBe('2028-03-31')
    expect(monthSlots('2028-02-01').at(-1)?.to).toBe('2028-02-29')
  })
})

describe('collectionsByMonth / expensesByMonth', () => {
  const slots = monthSlots('2027-02-10', 3)
  it('adds per month in exact paise, ignores reversed rows and rows outside the window, scales bars to the busiest month', () => {
    const out = collectionsByMonth(slots, [col('2026-12-05', '0.10'), col('2026-12-06', '0.20'), col('2027-01-02', '1000.00'), col('2027-01-03', '500.00', true), col('2027-02-01', '500.00'), col('2026-06-01', '9999.00')])
    expect(out.map((m) => m.total)).toEqual(['0.30', '1000.00', '500.00'])
    expect(out.map((m) => m.height)).toEqual([3, 100, 50])
  })
  it('gives zero-height bars when nothing was recorded', () => {
    expect(expensesByMonth(slots, []).map((m) => m.height)).toEqual([0, 0, 0])
    expect(expensesByMonth(slots, [exp('2027-02-01', '25.50', 'a')]).map((m) => m.total)).toEqual(['0.00', '0.00', '25.50'])
  })
})

describe('topCategories', () => {
  it('orders by amount, limits the list and reports whole-number shares', () => {
    const rows = [exp('2027-02-01', '600.00', 'rent'), exp('2027-02-02', '300.00', 'travel'), exp('2027-02-03', '100.00', 'misc'), exp('2027-02-04', '100.00', 'rent', true)]
    const t = topCategories(rows, 2)
    expect(t.map((c) => [c.categoryId, c.total, c.share])).toEqual([['rent', '600.00', 60], ['travel', '300.00', 30]])
    expect(topCategories([])).toEqual([])
  })
})

describe('small helpers', () => {
  it('percentOf clamps and handles a zero whole', () => {
    expect(percentOf('25.00', '100.00')).toBe(25)
    expect(percentOf('150.00', '100.00')).toBe(100)
    expect(percentOf('5.00', '0.00')).toBe(0)
  })
  it('subtractMoney never goes through floating point', () => { expect(subtractMoney('0.30', '0.10')).toBe('0.20') })
  it('formatShortINR uses Indian units', () => {
    expect(['950', '12500', '420000', '18000000'].map(formatShortINR)).toEqual(['₹950', '₹12.5K', '₹4.2L', '₹1.8Cr'])
  })
})
