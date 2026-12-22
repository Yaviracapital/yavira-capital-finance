import { sumMoney, toMoney, type Money } from '../engine/financialEngine'
import type { LoanInstallmentRow, RepaymentFrequency } from '../types/database.types'

/**
 * The borrower's EMI repayment schedule (the printed "EMI Repayment Schedule"): the loan's own
 * instalments, in order, with a running total and the amount bands they fall into. Presentation
 * only. It reads the stored instalment amounts and adds them with financialEngine.sumMoney; it
 * computes no new amount and changes nothing.
 */

export interface EmiLine {
  number: number
  dueDate: string
  /** "Fri" */
  day: string
  amount: Money
  /** Sum of this and every earlier instalment. */
  runningTotal: Money
  /** Index into `bands`: which run of equal amounts this instalment belongs to. */
  band: number
}

/** A run of consecutive instalments with the same amount, e.g. EMI 1-8 at 42,500. */
export interface EmiBand {
  amount: Money
  from: number
  to: number
  count: number
  subtotal: Money
}

export interface EmiSchedule {
  lines: EmiLine[]
  bands: EmiBand[]
  total: Money
  firstDue: string | null
  lastDue: string | null
  /** Calendar months from the first due date to the last, counting both ends. */
  months: number
  /** Days of the month the instalments fall on when every month repeats them (e.g. [1, 16]); otherwise null. */
  monthDays: number[] | null
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function shortWeekday(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  return DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] ?? ''
}

export function buildEmiSchedule(installments: Pick<LoanInstallmentRow, 'installment_number' | 'due_date' | 'installment_amount'>[]): EmiSchedule {
  const ordered = [...installments].sort((a, b) => a.installment_number - b.installment_number)
  const lines: EmiLine[] = []
  const bands: EmiBand[] = []
  let running: Money = toMoney(0)
  for (const i of ordered) {
    const amount = toMoney(i.installment_amount)
    running = sumMoney([running, amount])
    const last = bands[bands.length - 1]
    if (last && last.amount === amount) {
      last.to = i.installment_number
      last.count += 1
      last.subtotal = sumMoney([last.subtotal, amount])
    } else {
      bands.push({ amount, from: i.installment_number, to: i.installment_number, count: 1, subtotal: amount })
    }
    lines.push({ number: i.installment_number, dueDate: i.due_date, day: shortWeekday(i.due_date), amount, runningTotal: running, band: bands.length - 1 })
  }
  const firstDue = lines[0]?.dueDate ?? null
  const lastDue = lines[lines.length - 1]?.dueDate ?? null
  const months = firstDue && lastDue ? monthIndex(lastDue) - monthIndex(firstDue) + 1 : 0
  return { lines, bands, total: running, firstDue, lastDue, months, monthDays: repeatingMonthDays(lines.map((l) => l.dueDate)) }
}

const monthIndex = (iso: string) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1

/**
 * The days of the month a schedule repeats on, when it is that regular: every calendar month from
 * the first due date to the last holds exactly the same days (at most 3). A schedule that skips a
 * month, or falls on different days, is described by its frequency instead.
 */
export function repeatingMonthDays(dueDates: string[]): number[] | null {
  if (dueDates.length < 2) return null
  const byMonth = new Map<number, number[]>()
  for (const d of dueDates) {
    const key = monthIndex(d)
    byMonth.set(key, [...(byMonth.get(key) ?? []), Number(d.slice(8, 10))])
  }
  const keys = [...byMonth.keys()].sort((a, b) => a - b)
  if (keys[keys.length - 1] - keys[0] + 1 !== keys.length) return null
  const pattern = [...byMonth.get(keys[0])!].sort((a, b) => a - b)
  if (pattern.length > 3 || new Set(pattern).size !== pattern.length) return null
  for (const k of keys) {
    const days = [...byMonth.get(k)!].sort((a, b) => a - b)
    if (days.length !== pattern.length || days.some((d, i) => d !== pattern[i])) return null
  }
  return pattern
}

export function ordinal(n: number): string {
  const tens = n % 100
  if (tens >= 11 && tens <= 13) return `${n}th`
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`
}

const FREQUENCY_TEXT: Record<RepaymentFrequency, string> = {
  daily: 'Due every day',
  weekly: 'Due every week',
  ten_days: 'Due every 10 days',
  two_weeks: 'Due every 2 weeks',
  monthly: 'Due every month',
  other: 'Due on the dates listed',
}

/** "Due on the 1st and 16th of every month", or the loan's frequency when the dates are not that regular. */
export function dueRuleText(schedule: Pick<EmiSchedule, 'monthDays'>, frequency: RepaymentFrequency, customDays?: number | null): string {
  const days = schedule.monthDays
  if (days) {
    const names = days.map(ordinal)
    const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
    return `Due on the ${list} of every month`
  }
  if (frequency === 'other' && customDays) return `Due every ${customDays} days`
  return FREQUENCY_TEXT[frequency] ?? FREQUENCY_TEXT.other
}

/** The schedule's heading line, e.g. "Loan repayment · Twice-monthly instalments". */
export function cadenceLabel(schedule: Pick<EmiSchedule, 'monthDays'>, frequency: RepaymentFrequency): string {
  const n = schedule.monthDays?.length
  if (n === 1) return 'Monthly instalments'
  if (n === 2) return 'Twice-monthly instalments'
  if (n === 3) return 'Thrice-monthly instalments'
  return ({ daily: 'Daily instalments', weekly: 'Weekly instalments', ten_days: '10-day instalments', two_weeks: 'Fortnightly instalments', monthly: 'Monthly instalments', other: 'Instalments' } as Record<RepaymentFrequency, string>)[frequency] ?? 'Instalments'
}
