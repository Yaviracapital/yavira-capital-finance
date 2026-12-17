// Portfolio-health figures: how late the overdue money is, how well each month's dues were collected, who collected what, and what
// the next 13 weeks should bring in. Pure functions over stored records; every sum is exact decimal arithmetic. Nothing is estimated:
// the forecast is only "what is due, if it is paid on time".
import Decimal from 'decimal.js'
import { sumMoney, toMoney, type Money } from '../engine/financialEngine'
import { isLiveLoan, isTransferredHistory } from './liveLoans'
import { daysBetween } from './reportRows'
import type { MonthSlot } from './dashboardStats'
import type { CollectionRow, CustomerRow, LoanInstallmentRow, LoanRow } from '../types/database.types'

type Open = Pick<LoanInstallmentRow, 'id' | 'loan_id' | 'due_date' | 'remaining_amount'>

const pct = (part: Money, whole: Money): string => (new Decimal(whole).isZero() ? '0.0' : new Decimal(part).div(whole).times(100).toDecimalPlaces(1).toFixed(1))

// ---------- Overdue ageing ----------
export const AGEING_BUCKETS = [
  { key: 'd1_30', label: '1-30 days', min: 1, max: 30 },
  { key: 'd31_60', label: '31-60 days', min: 31, max: 60 },
  { key: 'd61_90', label: '61-90 days', min: 61, max: 90 },
  { key: 'd90_plus', label: 'Over 90 days', min: 91, max: Infinity },
] as const
export type BucketKey = (typeof AGEING_BUCKETS)[number]['key']

export const bucketFor = (daysOverdue: number): BucketKey | null => AGEING_BUCKETS.find((b) => daysOverdue >= b.min && daysOverdue <= b.max)?.key ?? null

export interface AgeingRow {
  customerId: string
  customerName: string
  customerMobile: string
  loanCount: number
  buckets: Record<BucketKey, Money>
  total: Money
  oldestDays: number
}
export interface AgeingReport {
  today: string
  buckets: { key: BucketKey; label: string; amount: Money; count: number; sharePercent: string }[]
  totalOverdue: Money
  outstanding: Money
  /** Portfolio at risk over 30 days: the WHOLE outstanding balance of every loan that has an installment more than 30 days late, as a share of all outstanding. */
  par30: { amount: Money; percent: string }
  rows: AgeingRow[]
}

export function buildAgeing(open: Open[], loans: LoanRow[], customers: CustomerRow[], today: string): AgeingReport {
  const loanById = new Map(loans.filter(isLiveLoan).map((l) => [l.id, l]))
  const customerById = new Map(customers.map((c) => [c.id, c]))
  const items = open.filter((i) => loanById.has(i.loan_id))
  const outstanding = sumMoney(items.map((i) => i.remaining_amount))
  const late = items.map((i) => ({ i, days: daysBetween(i.due_date, today) })).filter((x) => x.days >= 1)
  const totalOverdue = sumMoney(late.map((x) => x.i.remaining_amount))

  const buckets = AGEING_BUCKETS.map((b) => {
    const inBucket = late.filter((x) => bucketFor(x.days) === b.key)
    const amount = sumMoney(inBucket.map((x) => x.i.remaining_amount))
    return { key: b.key, label: b.label, amount, count: inBucket.length, sharePercent: pct(amount, totalOverdue) }
  })

  const riskyLoans = new Set(late.filter((x) => x.days > 30).map((x) => x.i.loan_id))
  const par30Amount = sumMoney(items.filter((i) => riskyLoans.has(i.loan_id)).map((i) => i.remaining_amount))

  const byCustomer = new Map<string, typeof late>()
  for (const x of late) {
    const cid = (loanById.get(x.i.loan_id) as LoanRow).customer_id
    byCustomer.set(cid, [...(byCustomer.get(cid) ?? []), x])
  }
  const rows: AgeingRow[] = [...byCustomer.entries()].map(([customerId, xs]) => {
    const per = Object.fromEntries(AGEING_BUCKETS.map((b) => [b.key, sumMoney(xs.filter((x) => bucketFor(x.days) === b.key).map((x) => x.i.remaining_amount))])) as Record<BucketKey, Money>
    return {
      customerId, customerName: customerById.get(customerId)?.name ?? 'Unknown customer', customerMobile: customerById.get(customerId)?.mobile ?? '',
      loanCount: new Set(xs.map((x) => x.i.loan_id)).size, buckets: per, total: sumMoney(xs.map((x) => x.i.remaining_amount)), oldestDays: Math.max(...xs.map((x) => x.days)),
    }
  }).sort((a, b) => b.oldestDays - a.oldestDays || new Decimal(b.total).comparedTo(a.total) || a.customerName.localeCompare(b.customerName))

  return { today, buckets, totalOverdue, outstanding, par30: { amount: par30Amount, percent: pct(par30Amount, outstanding) }, rows }
}

// ---------- Collection efficiency ----------
export interface EfficiencyMonth { key: string; label: string; scheduled: Money; collected: Money; rate: string | null; isCurrent: boolean }

/** For each month: installments due in it, and how much of them has been paid so far. Loans rolled into a consolidation and its history rows are left out. */
export function buildEfficiency(slots: MonthSlot[], installments: Pick<LoanInstallmentRow, 'loan_id' | 'due_date' | 'installment_amount' | 'amount_paid' | 'consolidation_transfer_paid_amount' | 'status'>[], loans: LoanRow[], today: string): EfficiencyMonth[] {
  const live = new Set(loans.filter(isLiveLoan).map((l) => l.id))
  const usable = installments.filter((i) => live.has(i.loan_id) && !isTransferredHistory(i))
  return slots.map((s) => {
    const inMonth = usable.filter((i) => i.due_date.slice(0, 7) === s.key)
    const scheduled = sumMoney(inMonth.map((i) => i.installment_amount))
    const collected = sumMoney(inMonth.map((i) => i.amount_paid))
    return { key: s.key, label: s.label, scheduled, collected, rate: new Decimal(scheduled).isZero() ? null : pct(collected, scheduled), isCurrent: today.slice(0, 7) === s.key }
  })
}

// ---------- Collections by staff member ----------
export interface CollectorRow { collectorId: string | null; name: string; payments: number; total: Money; sharePercent: string; firstDate: string; lastDate: string }

export function buildCollectorReport(collections: Pick<CollectionRow, 'collector_id' | 'payment_amount' | 'payment_date' | 'deleted_at'>[], names: ReadonlyMap<string, string>): CollectorRow[] {
  const live = collections.filter((c) => !c.deleted_at)
  const grand = sumMoney(live.map((c) => c.payment_amount))
  const groups = new Map<string | null, typeof live>()
  for (const c of live) groups.set(c.collector_id ?? null, [...(groups.get(c.collector_id ?? null) ?? []), c])
  return [...groups.entries()].map(([collectorId, rows]) => {
    const dates = rows.map((r) => r.payment_date).sort()
    const total = sumMoney(rows.map((r) => r.payment_amount))
    return { collectorId, name: collectorId ? names.get(collectorId) ?? 'Unknown user' : 'Not recorded', payments: rows.length, total, sharePercent: pct(total, grand), firstDate: dates[0], lastDate: dates[dates.length - 1] }
  }).sort((a, b) => new Decimal(b.total).comparedTo(a.total) || a.name.localeCompare(b.name))
}

// ---------- Cash forecast ----------
export interface ForecastWeek { from: string; to: string; expected: Money; cumulative: Money; projectedCash: Money | null }
export interface Forecast {
  /** Already late: shown separately, NOT counted as expected (it may or may not arrive). */
  overdueNow: Money
  weeks: ForecastWeek[]
  within: { days30: Money; days60: Money; days90: Money }
}

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

/** Expected collections for 13 weeks starting today: the remaining amount of every open installment falling due, if it is paid on the day. `cash` null hides the projected-cash column. */
export function buildForecast(open: Open[], loans: LoanRow[], today: string, cash: Money | null): Forecast {
  const live = new Set(loans.filter(isLiveLoan).map((l) => l.id))
  const items = open.filter((i) => live.has(i.loan_id))
  const overdueNow = sumMoney(items.filter((i) => i.due_date < today).map((i) => i.remaining_amount))
  let running = new Decimal(0)
  const weeks: ForecastWeek[] = Array.from({ length: 13 }, (_, w) => {
    const from = addDays(today, w * 7)
    const to = addDays(today, w * 7 + 6)
    const expected = sumMoney(items.filter((i) => i.due_date >= from && i.due_date <= to).map((i) => i.remaining_amount))
    running = running.plus(expected)
    return { from, to, expected, cumulative: toMoney(running), projectedCash: cash === null ? null : toMoney(new Decimal(cash).plus(running)) }
  })
  const upTo = (days: number) => sumMoney(items.filter((i) => i.due_date >= today && i.due_date <= addDays(today, days - 1)).map((i) => i.remaining_amount))
  return { overdueNow, weeks, within: { days30: upTo(30), days60: upTo(60), days90: upTo(90) } }
}
