// Centralized financial calculation engine.
//
// This is the ONLY place loan math (totals, installment splits, schedules, payment
// application, outstanding, loan status) is allowed to be computed. Every module
// (Loans, Collections, Dashboard, Reports, Loan Repayment Schedule) must call into these
// functions rather than re-deriving formulas locally, so figures can never disagree across
// screens.
//
// All money is handled with decimal.js, never native `number` math, to match Postgres
// NUMERIC semantics and avoid floating point rounding errors in financial calculations.
// Money values are represented as canonical fixed-point strings (2 decimal places) at every
// boundary, mirroring how supabase-js returns NUMERIC columns.

import Decimal from 'decimal.js'
import type { InstallmentStatus, LoanStatus, RepaymentFrequency } from '../types/database.types'

Decimal.set({ rounding: Decimal.ROUND_HALF_UP })

export type Money = string

function toDecimal(value: Money | number | Decimal): Decimal {
  return value instanceof Decimal ? value : new Decimal(value)
}

/** Round to 2 decimal places and render as a canonical fixed-point string, e.g. "100000.00". */
export function toMoney(value: Decimal | number | string): Money {
  return new Decimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)
}

/**
 * Total Repayment = Loan Amount + Interest Amount
 */
export function calculateTotalRepayment(loanAmount: Money, interestAmount: Money): Money {
  return toMoney(toDecimal(loanAmount).plus(interestAmount))
}

/**
 * Installment Amount = Total Repayment / Number of Installments
 *
 * Splits total repayment across N installments so every installment is a valid 2-decimal
 * amount AND the installments sum to exactly total_repayment (no paise lost or gained to
 * rounding). Any leftover paise from flooring is distributed one cent at a time onto the
 * final installments.
 */
export function generateInstallmentAmounts(totalRepayment: Money, numberOfInstallments: number): Money[] {
  if (!Number.isInteger(numberOfInstallments) || numberOfInstallments <= 0) {
    throw new Error('numberOfInstallments must be a positive integer')
  }

  const total = toDecimal(totalRepayment)
  const base = total.dividedBy(numberOfInstallments).toDecimalPlaces(2, Decimal.ROUND_DOWN)
  const amounts: Decimal[] = new Array(numberOfInstallments).fill(base)

  const distributed = base.times(numberOfInstallments)
  const remainderCents = total.minus(distributed).dividedBy('0.01').round().toNumber()

  for (let i = 0; i < remainderCents; i++) {
    const idx = numberOfInstallments - 1 - i
    amounts[idx] = amounts[idx].plus('0.01')
  }

  return amounts.map((a) => toMoney(a))
}

/**
 * Outstanding = Total Repayment - Total Actual Collections
 *
 * Never negative: overpayment (advance) handling is a separate, explicit concern, not an
 * implicit negative outstanding balance.
 */
export function calculateOutstanding(totalRepayment: Money, totalCollected: Money): Money {
  const outstanding = toDecimal(totalRepayment).minus(totalCollected)
  return toMoney(Decimal.max(outstanding, 0))
}

/**
 * A loan is CLOSED exactly when outstanding reaches zero, ACTIVE otherwise (or OVERDUE if it
 * has unpaid installments past their due date). CANCELLED is a manual admin action and is
 * never derived here. A newly created loan always starts as ACTIVE (see createLoanStatus).
 */
export function determineLoanStatus(
  outstanding: Money,
  hasOverdueUnpaidInstallments: boolean,
): Extract<LoanStatus, 'active' | 'closed' | 'overdue'> {
  if (toDecimal(outstanding).lessThanOrEqualTo(0)) {
    return 'closed'
  }
  return hasOverdueUnpaidInstallments ? 'overdue' : 'active'
}

/**
 * The status a screen should SHOW for a loan. The stored `status` is recomputed only when a payment
 * is recorded or reversed, so a loan whose instalment merely becomes past due keeps reading
 * 'active' -- while the dashboard's Overdue Amount (derived live from the instalments) already
 * counts it. 'cancelled' (manual) and 'consolidated' (set once, atomically, by consolidation) are
 * authoritative and never derived; every other loan is derived from its instalments exactly as a
 * payment would derive it. An instalment due today is not yet overdue.
 */
export function effectiveLoanStatus(
  loan: { status: LoanStatus; total_repayment: Money },
  installments: { amount_paid: Money; due_date: string; status: InstallmentStatus }[],
  today: string,
): LoanStatus {
  if (loan.status === 'cancelled' || loan.status === 'consolidated') return loan.status
  const outstanding = calculateOutstanding(loan.total_repayment, sumMoney(installments.map((i) => i.amount_paid)))
  return determineLoanStatus(outstanding, installments.some((i) => i.due_date < today && i.status !== 'paid'))
}

/** A brand-new loan must always start ACTIVE, never CLOSED, regardless of its figures. */
export function createLoanStatus(): LoanStatus {
  return 'active'
}

export interface PaymentApplicationResult {
  amountPaid: Money
  remainingAmount: Money
  status: InstallmentStatus
}

/**
 * Applies a payment to a single installment.
 *
 * - Rejects non-positive payment amounts.
 * - Rejects payments that would push amountPaid beyond installmentAmount, unless
 *   allowAdvance is explicitly set (advance payments are a distinct, deliberate feature).
 */
export function applyPayment(
  installmentAmount: Money,
  alreadyPaid: Money,
  paymentAmount: Money,
  allowAdvance = false,
): PaymentApplicationResult {
  const payment = toDecimal(paymentAmount)
  if (payment.lessThanOrEqualTo(0)) {
    throw new Error('Payment amount must be greater than zero')
  }

  const remainingBefore = toDecimal(installmentAmount).minus(alreadyPaid)
  if (!allowAdvance && payment.greaterThan(remainingBefore)) {
    throw new Error('Payment amount exceeds the remaining amount for this installment')
  }

  const newPaid = toDecimal(alreadyPaid).plus(payment)
  const remaining = Decimal.max(toDecimal(installmentAmount).minus(newPaid), 0)

  let status: InstallmentStatus = 'unpaid'
  if (remaining.lessThanOrEqualTo(0)) {
    status = 'paid'
  } else if (newPaid.greaterThan(0)) {
    status = 'partial'
  }

  return {
    amountPaid: toMoney(newPaid),
    remainingAmount: toMoney(remaining),
    status,
  }
}

/**
 * The inverse of applyPayment: removes a previously-applied payment from an installment (used
 * when an admin soft-deletes a collection record, so the installment doesn't stay showing money
 * that no longer has a collection record backing it). Never lets amountPaid go below zero.
 */
export function reversePayment(
  installmentAmount: Money,
  alreadyPaid: Money,
  reversedAmount: Money,
): PaymentApplicationResult {
  const reversed = toDecimal(reversedAmount)
  if (reversed.lessThanOrEqualTo(0)) {
    throw new Error('Reversed amount must be greater than zero')
  }

  const newPaid = Decimal.max(toDecimal(alreadyPaid).minus(reversed), 0)
  const remaining = Decimal.max(toDecimal(installmentAmount).minus(newPaid), 0)

  let status: InstallmentStatus = 'unpaid'
  if (remaining.lessThanOrEqualTo(0)) {
    status = 'paid'
  } else if (newPaid.greaterThan(0)) {
    status = 'partial'
  }

  return {
    amountPaid: toMoney(newPaid),
    remainingAmount: toMoney(remaining),
    status,
  }
}

/** Sums a list of money strings precisely (e.g. total collected across many collection rows). */
export function sumMoney(values: Money[]): Money {
  return toMoney(values.reduce((acc, v) => acc.plus(v), new Decimal(0)))
}

/**
 * Validates a manually-entered (variable) installment schedule: every amount must be a positive
 * value, and they must sum to EXACTLY the loan's total repayment -- no paise lost or gained.
 * Used whenever a loan does not use the auto equal-split from generateInstallmentAmounts (e.g. a
 * schedule like 10 installments of Rs.3,50,000 followed by 5 of Rs.3,00,000).
 */
export function validateInstallmentAmounts(totalRepayment: Money, amounts: Money[]): void {
  if (amounts.some((a) => toDecimal(a).lessThanOrEqualTo(0))) {
    throw new Error('Every installment amount must be greater than zero.')
  }
  const sum = sumMoney(amounts)
  if (sum !== toMoney(totalRepayment)) {
    throw new Error(`Installment amounts must sum exactly to the total repayment (got ${sum}, expected ${toMoney(totalRepayment)}).`)
  }
}

// ---------------------------------------------------------------------------------------
// Repayment schedule generation
// ---------------------------------------------------------------------------------------

export interface ScheduleOptions {
  /** ISO date (yyyy-mm-dd) of the first installment / loan start. */
  startDate: string
  numberOfInstallments: number
  frequency: RepaymentFrequency
  /** Required when frequency === 'other' and monthlyPaymentDates is not used. */
  customIntervalDays?: number
  /** "Two payment dates per month" schedules, e.g. [5, 20]. Takes precedence over frequency. */
  monthlyPaymentDates?: number[]
}

function addDays(date: Date, days: number): Date {
  const result = new Date(date)
  result.setUTCDate(result.getUTCDate() + days)
  return result
}

/**
 * `start` shifted by `months` calendar months, keeping start's ORIGINAL day-of-month wherever the
 * target month has it and falling back to that month's last day where it doesn't (Jan 31 + 1
 * month -> Feb 28/29). Always computed from the original start, never from the previous result,
 * so the original day is restored in later months (Jan 31 -> Feb 28 -> Mar 31, not Mar 28).
 */
function addMonthsFromOriginal(start: Date, months: number): Date {
  const originalDay = start.getUTCDate()
  const totalMonths = start.getUTCFullYear() * 12 + start.getUTCMonth() + months
  const year = Math.floor(totalMonths / 12)
  const month = totalMonths % 12
  return new Date(Date.UTC(year, month, Math.min(originalDay, daysInMonth(year, month))))
}

function toISODate(date: Date): string {
  return date.toISOString().slice(0, 10)
}

function parseISODate(value: string): Date {
  return new Date(`${value}T00:00:00Z`)
}

/**
 * "Every 10 Days" step, using this business's 30-day-per-month convention (every month is
 * treated as having exactly 30 days for this calculation, regardless of its real length) --
 * this is what makes a Loan Issued Date of the 15th land installments on the 5th/15th/25th of
 * each month, e.g. 25/08/2026 + 10 -> 05/09/2026, not 04/09/2026 as true calendar-day addition
 * would give. Every other frequency below uses true calendar-day/month arithmetic and is
 * unaffected.
 */
function addTenDayBankingStep(date: Date): Date {
  const day = date.getUTCDate()
  let month = date.getUTCMonth()
  let year = date.getUTCFullYear()
  let newDay = day + 10
  if (newDay > 30) {
    newDay -= 30
    month += 1
    if (month > 11) {
      month = 0
      year += 1
    }
  }
  return new Date(Date.UTC(year, month, newDay))
}

/**
 * Generates the due dates for a loan's installment schedule. Dates are computed, never
 * hard-coded, from the loan's start date and its configured frequency (or its fixed
 * calendar dates per month, e.g. 5th, 12th, 20th & 27th).
 */
export function generateRepaymentSchedule(options: ScheduleOptions): string[] {
  const { startDate, numberOfInstallments, frequency, customIntervalDays, monthlyPaymentDates } = options

  if (!Number.isInteger(numberOfInstallments) || numberOfInstallments <= 0) {
    throw new Error('numberOfInstallments must be a positive integer')
  }

  const start = parseISODate(startDate)

  if (monthlyPaymentDates && monthlyPaymentDates.length > 0) {
    return generateFixedCalendarDateSchedule(start, numberOfInstallments, monthlyPaymentDates)
  }

  if (frequency === 'other' && !customIntervalDays) {
    throw new Error('customIntervalDays is required when frequency is "other" without monthlyPaymentDates')
  }

  const dates: Date[] = []

  if (frequency === 'ten_days') {
    // EMI #1 falls on the Start Date itself, same as every other frequency below -- the
    // borrower's own selected start date is always the first due date, never offset.
    let current = start
    for (let i = 0; i < numberOfInstallments; i++) {
      dates.push(current)
      current = addTenDayBankingStep(current)
    }
    return dates.map(toISODate)
  }

  if (frequency === 'monthly') {
    for (let i = 0; i < numberOfInstallments; i++) dates.push(addMonthsFromOriginal(start, i))
    return dates.map(toISODate)
  }

  let current = start
  for (let i = 0; i < numberOfInstallments; i++) {
    dates.push(current)
    switch (frequency) {
      case 'daily':
        current = addDays(current, 1)
        break
      case 'weekly':
        current = addDays(current, 7)
        break
      case 'two_weeks':
        current = addDays(current, 14)
        break
      case 'other':
        current = addDays(current, customIntervalDays as number)
        break
    }
  }

  return dates.map(toISODate)
}

// ---------------------------------------------------------------------------------------
// Schedule rules: how a schedule ENDS (count / end date / target instalment amount) and
// "specific weekdays" weekly schedules. A planner on top of generateRepaymentSchedule -- it
// produces the same kind of due dates and amounts, so everything downstream (the editable draft,
// validateInstallmentAmounts, loan creation) treats the result like any other schedule.
// ---------------------------------------------------------------------------------------

/** The most instalments any schedule may have (the loan form's own limit). */
export const MAX_SCHEDULE_INSTALLMENTS = 300

export type ScheduleEnding =
  | { kind: 'count'; count: number }
  | { kind: 'endDate'; endDate: string }
  /** Every instalment is this amount except the last, which takes the remainder (never more than this amount). */
  | { kind: 'targetAmount'; targetAmount: Money }

export interface ScheduleRuleOptions {
  startDate: string
  frequency: RepaymentFrequency
  customIntervalDays?: number
  monthlyPaymentDates?: number[]
  /** Weekly only: the weekdays instalments fall on (0 = Sunday ... 6 = Saturday). Several per week means several
   *  instalments per week. The first due date is the first selected weekday on or after the start date. */
  weekdays?: number[]
  ending: ScheduleEnding
  /** What the instalments must add up to. */
  totalRepayment: Money
}

export interface ScheduleRulePlan {
  dueDates: string[]
  installmentAmounts: Money[]
}

function weekdayDates(startDate: string, weekdays: number[], count: number): string[] {
  const allowed = new Set(weekdays)
  const dates: string[] = []
  let current = parseISODate(startDate)
  // 7 days always contain every selected weekday, so this bound is only a guard against a bad input.
  for (let guard = 0; dates.length < count && guard < count * 7 + 7; guard++) {
    if (allowed.has(current.getUTCDay())) dates.push(toISODate(current))
    current = addDays(current, 1)
  }
  return dates
}

export function planScheduleByRule(options: ScheduleRuleOptions): ScheduleRulePlan {
  const { startDate, frequency, customIntervalDays, monthlyPaymentDates, weekdays, ending } = options
  const total = toDecimal(options.totalRepayment)
  if (!total.isFinite() || total.lessThanOrEqualTo(0)) throw new Error('The total repayment must be greater than zero to build a schedule.')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) throw new Error('Choose a valid start date.')

  const weekdayMode = frequency === 'weekly' && !!weekdays && weekdays.length > 0
  if (weekdays && weekdays.length > 0) {
    if (frequency !== 'weekly') throw new Error('Weekdays can only be chosen for a weekly schedule.')
    if (weekdays.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw new Error('Choose weekdays from Sunday to Saturday.')
  }
  const datesFor = (count: number): string[] =>
    weekdayMode
      ? weekdayDates(startDate, [...new Set(weekdays)], count)
      : generateRepaymentSchedule({ startDate, numberOfInstallments: count, frequency, customIntervalDays, monthlyPaymentDates })
  const tooMany = () => new Error(`This schedule would need more than ${MAX_SCHEDULE_INSTALLMENTS} instalments. Shorten it or raise the instalment amount.`)

  if (ending.kind === 'count') {
    if (!Number.isInteger(ending.count) || ending.count < 1) throw new Error('Enter a whole number of instalments (at least 1).')
    if (ending.count > MAX_SCHEDULE_INSTALLMENTS) throw tooMany()
    return { dueDates: datesFor(ending.count), installmentAmounts: generateInstallmentAmounts(options.totalRepayment, ending.count) }
  }

  if (ending.kind === 'endDate') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ending.endDate)) throw new Error('Choose a valid end date.')
    if (ending.endDate < startDate) throw new Error('The end date cannot be before the start date.')
    const all = datesFor(MAX_SCHEDULE_INSTALLMENTS)
    const dueDates = all.filter((d) => d <= ending.endDate)
    if (dueDates.length === 0) throw new Error('No instalment falls on or before that end date. Choose a later end date.')
    if (dueDates.length === all.length) throw tooMany()
    return { dueDates, installmentAmounts: generateInstallmentAmounts(options.totalRepayment, dueDates.length) }
  }

  const target = toDecimal(ending.targetAmount)
  if (!target.isFinite() || target.lessThanOrEqualTo(0)) throw new Error('Enter a target instalment amount greater than zero.')
  const count = total.dividedBy(target).ceil().toNumber()
  if (count > MAX_SCHEDULE_INSTALLMENTS) throw tooMany()
  const amounts: Money[] = new Array(count - 1).fill(toMoney(target))
  amounts.push(toMoney(total.minus(target.times(count - 1))))
  validateInstallmentAmounts(options.totalRepayment, amounts)
  return { dueDates: datesFor(count), installmentAmounts: amounts }
}

function daysInMonth(year: number, month: number): number {
  // Day 0 of the month after `month` is the last day of `month` itself.
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
}

function generateFixedCalendarDateSchedule(start: Date, numberOfInstallments: number, rawDates: number[]): string[] {
  const sortedDates = [...new Set(rawDates)].sort((a, b) => a - b)
  for (const day of sortedDates) {
    if (day < 1 || day > 31) {
      throw new Error('monthlyPaymentDates must be between 1 and 31')
    }
  }

  const results: Date[] = []
  let year = start.getUTCFullYear()
  let month = start.getUTCMonth()

  while (results.length < numberOfInstallments) {
    for (const day of sortedDates) {
      if (results.length >= numberOfInstallments) break
      // A date that doesn't exist in this particular month (e.g. the 30th in February) falls on
      // that month's last day instead, and the requested day itself is restored in the next
      // month that has it -- the loop below re-derives every candidate from the requested day,
      // never from the previous result, so nothing drifts.
      const candidate = new Date(Date.UTC(year, month, Math.min(day, daysInMonth(year, month))))
      if (candidate >= start) {
        results.push(candidate)
      }
    }
    month += 1
    if (month > 11) {
      month = 0
      year += 1
    }
  }

  return results.map(toISODate)
}
