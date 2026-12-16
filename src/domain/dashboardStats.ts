// Pure figures behind the dashboard charts. All money arithmetic goes through decimal.js (via the engine); nothing here is estimated.
import Decimal from 'decimal.js'
import { sumMoney, toMoney, type Money } from '../engine/financialEngine'
import type { CollectionRow, ExpenseRow } from '../types/database.types'

export interface MonthSlot { key: string; label: string; from: string; to: string }
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** The last `count` calendar months ending with the month of `today` (YYYY-MM-DD), oldest first. */
export function monthSlots(today: string, count = 6): MonthSlot[] {
  const y = Number(today.slice(0, 4))
  const m = Number(today.slice(5, 7)) - 1
  const out: MonthSlot[] = []
  for (let back = count - 1; back >= 0; back--) {
    const total = y * 12 + m - back
    const year = Math.floor(total / 12)
    const month = total % 12
    const key = `${year}-${String(month + 1).padStart(2, '0')}`
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
    out.push({ key, label: MONTHS[month], from: `${key}-01`, to: `${key}-${String(lastDay).padStart(2, '0')}` })
  }
  return out
}

export interface MonthTotal extends MonthSlot { total: Money; height: number }

function totals(slots: MonthSlot[], rows: { date: string; amount: Money }[]): MonthTotal[] {
  const sums = slots.map((s) => sumMoney(rows.filter((r) => r.date.slice(0, 7) === s.key).map((r) => r.amount)))
  const max = sums.reduce((a, v) => (new Decimal(v).gt(a) ? new Decimal(v) : a), new Decimal(0))
  return slots.map((s, i) => ({ ...s, total: sums[i], height: max.isZero() ? 0 : Math.max(3, Math.round(new Decimal(sums[i]).div(max).times(100).toNumber())) * (new Decimal(sums[i]).isZero() ? 0 : 1) }))
}

/** Money received per month (reversed payments excluded). `height` is 0-100, relative to the busiest month. */
export function collectionsByMonth(slots: MonthSlot[], rows: CollectionRow[]): MonthTotal[] {
  return totals(slots, rows.filter((r) => !r.deleted_at).map((r) => ({ date: r.payment_date, amount: r.payment_amount })))
}

export function expensesByMonth(slots: MonthSlot[], rows: ExpenseRow[]): MonthTotal[] {
  return totals(slots, rows.filter((r) => !r.deleted_at).map((r) => ({ date: r.expense_date, amount: r.amount })))
}

export interface CategoryTotal { categoryId: string; total: Money; share: number }
/** Largest expense categories first; `share` is the whole-number percentage of the total. */
export function topCategories(rows: ExpenseRow[], limit = 5): CategoryTotal[] {
  const live = rows.filter((r) => !r.deleted_at)
  const grand = new Decimal(sumMoney(live.map((r) => r.amount)))
  const byCat = new Map<string, Money[]>()
  for (const r of live) byCat.set(r.category_id, [...(byCat.get(r.category_id) ?? []), r.amount])
  return [...byCat.entries()]
    .map(([categoryId, amounts]) => ({ categoryId, total: sumMoney(amounts) }))
    .sort((a, b) => new Decimal(b.total).comparedTo(a.total))
    .slice(0, limit)
    .map((c) => ({ ...c, share: grand.isZero() ? 0 : Math.round(new Decimal(c.total).div(grand).times(100).toNumber()) }))
}

/** Share of `part` in `whole`, 0-100 (whole numbers). */
export function percentOf(part: Money, whole: Money): number {
  const w = new Decimal(whole)
  if (w.isZero()) return 0
  return Math.min(100, Math.max(0, Math.round(new Decimal(part).div(w).times(100).toNumber())))
}

export const subtractMoney = (a: Money, b: Money): Money => toMoney(new Decimal(a).minus(b))

/** Compact rupee label for chart axes: ₹950, ₹12.5K, ₹4.2L, ₹1.8Cr (Indian grouping). Display only. */
export function formatShortINR(value: Money): string {
  const n = Number(value)
  const trim = (x: number) => String(Number(x.toFixed(1)))
  if (n >= 1e7) return `₹${trim(n / 1e7)}Cr`
  if (n >= 1e5) return `₹${trim(n / 1e5)}L`
  if (n >= 1e3) return `₹${trim(n / 1e3)}K`
  return `₹${Math.round(n)}`
}
