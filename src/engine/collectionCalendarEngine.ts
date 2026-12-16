// Pure functions behind the Staff Collection Calendar: month-grid layout, per-installment status
// bucketing, and summing. Deliberately contains NO repayment-date generation -- every due date the
// calendar shows is a stored loan_installments.due_date that financialEngine.generateRepaymentSchedule
// already produced when the loan was created (from start_date, the first-EMI date, never from
// loan_issue_date). Nothing here, or in the calendar service, ever regenerates or writes a schedule.

import Decimal from 'decimal.js'
import { toMoney, type Money } from './financialEngine'
import { lastDayOfAccountingMonth } from './capitalEngine'
import type { LoanInstallmentRow } from '../types/database.types'

/**
 * Where an installment sits relative to today, for colouring and summing:
 *   collected -- fully paid (status 'paid'), whenever the payment was made (an early payment is
 *                credited to the installment it was allocated to, i.e. its own due date);
 *   overdue   -- due before today and not fully paid (the same rule loanService.recomputeStatus
 *                and reportService.overdueInstallments use);
 *   pending   -- due today and not fully paid;
 *   upcoming  -- due after today and not fully paid.
 * `partial` is orthogonal: some money has been allocated but the installment isn't fully paid.
 */
export type InstallmentBucket = 'collected' | 'overdue' | 'pending' | 'upcoming'

export interface InstallmentClassification {
  bucket: InstallmentBucket
  partial: boolean
}

export function classifyInstallment(
  installment: Pick<LoanInstallmentRow, 'due_date' | 'status' | 'amount_paid'>,
  today: string,
): InstallmentClassification {
  if (installment.status === 'paid') return { bucket: 'collected', partial: false }
  const partial = new Decimal(installment.amount_paid || '0').greaterThan(0)
  if (installment.due_date < today) return { bucket: 'overdue', partial }
  if (installment.due_date === today) return { bucket: 'pending', partial }
  return { bucket: 'upcoming', partial }
}

export interface CalendarDay {
  date: string
  inMonth: boolean
}

/** "YYYY-MM" -> the month's weeks, Sunday-first, each padded to 7 days with the neighbouring
 *  months' dates (inMonth: false). Only Date.UTC/getUTCDay for the weekday -- never a local-time
 *  Date, so a business date can't shift across a timezone. */
export function buildMonthGrid(month: string): CalendarDay[][] {
  const [year, monthNum] = month.split('-').map(Number)
  const firstWeekday = new Date(Date.UTC(year, monthNum - 1, 1)).getUTCDay()
  const daysInMonth = new Date(Date.UTC(year, monthNum, 0)).getUTCDate()

  const totalCells = Math.ceil((firstWeekday + daysInMonth) / 7) * 7
  const cells: CalendarDay[] = []
  for (let i = 0; i < totalCells; i++) {
    const iso = new Date(Date.UTC(year, monthNum - 1, 1 + i - firstWeekday)).toISOString().slice(0, 10)
    cells.push({ date: iso, inMonth: iso.slice(0, 7) === month })
  }

  const weeks: CalendarDay[][] = []
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))
  return weeks
}

/** "2026-12" + 1 -> "2027-01". */
export function shiftMonth(month: string, delta: number): string {
  const [year, monthNum] = month.split('-').map(Number)
  const index = year * 12 + (monthNum - 1) + delta
  const newYear = Math.floor(index / 12)
  const newMonth = (index % 12) + 1
  return `${newYear}-${String(newMonth).padStart(2, '0')}`
}

export function monthBounds(month: string): { from: string; to: string } {
  return { from: `${month}-01`, to: lastDayOfAccountingMonth(month) }
}

export interface InstallmentTotals {
  count: number
  scheduled: Money
  collected: Money
  /** Remaining balance on installments NOT yet past due (due today or later). */
  pending: Money
  /** Remaining balance on installments due before today. */
  overdue: Money
  counts: Record<InstallmentBucket, number>
  partialCount: number
}

/** Sums a set of installments. scheduled === collected + pending + overdue whenever every
 *  installment satisfies installment_amount === amount_paid + remaining_amount, which
 *  financialEngine.applyPayment/reversePayment maintain for every stored row. */
export function summarizeInstallments(
  installments: Pick<LoanInstallmentRow, 'due_date' | 'status' | 'amount_paid' | 'installment_amount' | 'remaining_amount'>[],
  today: string,
): InstallmentTotals {
  let scheduled = new Decimal(0)
  let collected = new Decimal(0)
  let pending = new Decimal(0)
  let overdue = new Decimal(0)
  const counts: Record<InstallmentBucket, number> = { collected: 0, overdue: 0, pending: 0, upcoming: 0 }
  let partialCount = 0

  for (const i of installments) {
    const { bucket, partial } = classifyInstallment(i, today)
    counts[bucket]++
    if (partial) partialCount++
    scheduled = scheduled.plus(i.installment_amount)
    collected = collected.plus(i.amount_paid || '0')
    if (bucket === 'overdue') overdue = overdue.plus(i.remaining_amount)
    else if (bucket === 'pending' || bucket === 'upcoming') pending = pending.plus(i.remaining_amount)
  }

  return {
    count: installments.length,
    scheduled: toMoney(scheduled),
    collected: toMoney(collected),
    pending: toMoney(pending),
    overdue: toMoney(overdue),
    counts,
    partialCount,
  }
}

export type DayStatus = 'none' | 'collected' | 'overdue' | 'pending' | 'upcoming'

/** The single colour a date cell takes: the most urgent thing on that date. All collected is green
 *  only if EVERY installment that day is fully paid. */
export function dayStatus(totals: Pick<InstallmentTotals, 'count' | 'counts'>): DayStatus {
  if (totals.count === 0) return 'none'
  if (totals.counts.overdue > 0) return 'overdue'
  if (totals.counts.pending > 0) return 'pending'
  if (totals.counts.upcoming > 0) return 'upcoming'
  return 'collected'
}
