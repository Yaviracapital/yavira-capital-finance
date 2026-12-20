// Credit-check analyser: grades a customer from their OWN repayment record in this system (no credit bureau, no estimates).
// Pure functions over stored records; money is exact decimal arithmetic. The policy (weights, thresholds) is in config/creditPolicy.ts.
//
// Timing rules
// - Only MATURED installments count (due before today). One due today or later says nothing yet about the customer.
// - Paid installment: days late = its payment_date (the payment that completed it) minus its due date.
// - Unpaid / part-paid matured installment: days late = today minus its due date (still running).
// - Paid with no trustworthy date: rows paid before this system (imported opening position, payment_date null) and a consolidation's
//   history rows (payment_date is set to the due date, not the real date). They count towards money recovered, never towards punctuality.
import Decimal from 'decimal.js'
import { sumMoney, toMoney, type Money } from '../engine/financialEngine'
import { CREDIT_POLICY } from '../config/creditPolicy'
import { isTransferredHistory } from './liveLoans'
import { daysBetween } from './reportRows'
import type { CustomerRow, LoanInstallmentRow, LoanRow, LoanStatus } from '../types/database.types'

export type CreditGrade = 'A' | 'B' | 'C' | 'D' | 'E' | 'New'
export type CreditDecision = 'lend' | 'caution' | 'decline' | 'no_history'

export const DECISION_LABEL: Record<CreditDecision, string> = {
  lend: 'Lend',
  caution: 'Lend with caution',
  decline: 'Do not lend',
  no_history: 'No history yet',
}

type Inst = Pick<LoanInstallmentRow, 'loan_id' | 'due_date' | 'installment_amount' | 'amount_paid' | 'remaining_amount' | 'status' | 'payment_date' | 'consolidation_transfer_paid_amount'>
type Loan = Pick<LoanRow, 'id' | 'loan_code' | 'customer_id' | 'status' | 'loan_amount' | 'total_repayment' | 'loan_issue_date' | 'deleted_at'>

export interface ScoreFactor { key: keyof typeof CREDIT_POLICY.weights | 'consolidation'; label: string; points: number; max: number; detail: string }

export interface TimingSummary {
  /** Matured installments (due before today). */
  matured: number
  /** Matured installments whose timing is known (excludes paid-before-this-system rows). */
  timed: number
  onTime: number
  late1to30: number
  late31to60: number
  lateOver60: number
  /** Average days late over the timed installments (0 when on time). */
  averageDaysLate: number
  /** Worst delay ever, paid or still running. */
  worstDaysLate: number
}

export interface LoanCredit {
  loanId: string
  loanCode: string
  status: LoanStatus
  issueDate: string
  loanAmount: Money
  totalRepayment: Money
  outstanding: Money
  overdue: Money
  timing: TimingSummary
  /** On-time share of the timed installments, 0-100 with one decimal; null when nothing is timed yet. */
  onTimePercent: string | null
}

export interface CreditReport {
  customerId: string
  customerName: string
  customerCode: string
  customerMobile: string
  today: string
  score: number | null
  grade: CreditGrade
  decision: CreditDecision
  /** Plain-language reasons, most important first. */
  reasons: string[]
  factors: ScoreFactor[]
  timing: TimingSummary
  onTimePercent: string | null
  /** Share of matured dues already paid, 0-100 with one decimal; null when nothing has matured. */
  recoveryPercent: string | null
  maturedDue: Money
  maturedPaid: Money
  totalBorrowed: Money
  totalRepaid: Money
  outstanding: Money
  overdue: Money
  oldestOverdueDays: number
  loans: { total: number; active: number; overdue: number; closed: number; consolidated: number }
  loanDetails: LoanCredit[]
}

const pct1 = (part: Decimal.Value, whole: Decimal.Value): string | null => (new Decimal(whole).isZero() ? null : new Decimal(part).div(whole).times(100).toDecimalPlaces(1).toFixed(1))
const round1 = (n: number) => Math.round(n * 10) / 10

function lateness(i: Inst, today: string): number | null {
  if (i.status === 'paid') {
    if (isTransferredHistory(i) || !i.payment_date) return null
    return Math.max(0, daysBetween(i.due_date, i.payment_date))
  }
  return Math.max(0, daysBetween(i.due_date, today))
}

function summariseTiming(installments: Inst[], today: string): TimingSummary {
  const matured = installments.filter((i) => i.due_date < today)
  const days = matured.map((i) => lateness(i, today)).filter((d): d is number => d !== null)
  const grace = CREDIT_POLICY.graceDays
  return {
    matured: matured.length,
    timed: days.length,
    onTime: days.filter((d) => d <= grace).length,
    late1to30: days.filter((d) => d > grace && d <= 30).length,
    late31to60: days.filter((d) => d > 30 && d <= 60).length,
    lateOver60: days.filter((d) => d > 60).length,
    averageDaysLate: days.length ? round1(days.reduce((a, b) => a + b, 0) / days.length) : 0,
    worstDaysLate: days.length ? Math.max(...days) : 0,
  }
}

const stepShare = <T extends { share: number }>(steps: readonly T[], match: (s: T) => boolean): number => steps.find(match)?.share ?? 0

export function gradeFor(score: number): Exclude<CreditGrade, 'New'> {
  return (CREDIT_POLICY.grades.find((g) => score >= g.minScore)?.grade ?? 'E') as Exclude<CreditGrade, 'New'>
}

/** Grade one customer from their loans and those loans' installments (any status). Deleted loans are ignored. */
export function analyseCustomer(customer: Pick<CustomerRow, 'id' | 'name' | 'customer_code' | 'mobile'>, allLoans: Loan[], allInstallments: Inst[], today: string): CreditReport {
  const loans = allLoans.filter((l) => l.customer_id === customer.id && !l.deleted_at && l.status !== 'cancelled')
  // A consolidated loan's balance moved to the new loan (its history rows are copied there), so for money we count only the others.
  // For timing we keep the consolidated loan's OWN installments: how it was paid before the rollover is real behaviour.
  const ids = new Set(loans.map((l) => l.id))
  const insts = allInstallments.filter((i) => ids.has(i.loan_id))
  const moneyLoans = new Set(loans.filter((l) => l.status !== 'consolidated').map((l) => l.id))
  const moneyInsts = insts.filter((i) => moneyLoans.has(i.loan_id))

  const timing = summariseTiming(insts, today)
  const maturedMoney = moneyInsts.filter((i) => i.due_date < today)
  const maturedDue = sumMoney(maturedMoney.map((i) => i.installment_amount))
  const maturedPaid = sumMoney(maturedMoney.map((i) => i.amount_paid))
  const openMatured = maturedMoney.filter((i) => i.status !== 'paid')
  const overdue = sumMoney(openMatured.map((i) => i.remaining_amount))
  const oldestOverdueDays = openMatured.length ? Math.max(...openMatured.map((i) => daysBetween(i.due_date, today))) : 0
  const outstanding = sumMoney(moneyInsts.map((i) => i.remaining_amount))
  const totalRepaid = sumMoney(moneyInsts.map((i) => toMoney(new Decimal(i.amount_paid).minus(i.consolidation_transfer_paid_amount ?? 0))))
  const totalBorrowed = sumMoney(loans.map((l) => l.loan_amount))
  const counts = {
    total: loans.length,
    active: loans.filter((l) => l.status === 'active').length,
    overdue: loans.filter((l) => l.status === 'overdue').length,
    closed: loans.filter((l) => l.status === 'closed').length,
    consolidated: loans.filter((l) => l.status === 'consolidated').length,
  }

  const loanDetails: LoanCredit[] = loans.map((l) => {
    const own = insts.filter((i) => i.loan_id === l.id)
    const t = summariseTiming(own, today)
    const counted = l.status !== 'consolidated'
    return {
      loanId: l.id, loanCode: l.loan_code, status: l.status, issueDate: l.loan_issue_date, loanAmount: l.loan_amount, totalRepayment: l.total_repayment,
      outstanding: counted ? sumMoney(own.map((i) => i.remaining_amount)) : '0.00',
      overdue: counted ? sumMoney(own.filter((i) => i.due_date < today && i.status !== 'paid').map((i) => i.remaining_amount)) : '0.00',
      timing: t, onTimePercent: pct1(t.onTime, t.timed),
    }
  }).sort((a, b) => b.issueDate.localeCompare(a.issueDate) || b.loanCode.localeCompare(a.loanCode))

  const onTimePercent = pct1(timing.onTime, timing.timed)
  const recoveryPercent = pct1(maturedPaid, maturedDue)
  const base = {
    customerId: customer.id, customerName: customer.name, customerCode: customer.customer_code, customerMobile: customer.mobile, today,
    timing, onTimePercent, recoveryPercent, maturedDue, maturedPaid, totalBorrowed, totalRepaid, outstanding, overdue, oldestOverdueDays, loans: counts, loanDetails,
  }

  if (timing.matured === 0) {
    const reasons = loans.length === 0
      ? ['No loans with Yavira yet. Check references, address and occupation before the first loan.']
      : ['No installment has fallen due yet, so there is no repayment record to judge. Check references before lending more.']
    return { ...base, score: null, grade: 'New', decision: 'no_history', reasons, factors: [] }
  }

  const W = CREDIT_POLICY.weights
  // Punctuality: on-time share of timed installments. If every matured installment was paid before this system (no timing at all), give neutral half marks.
  const punctualityShare = timing.timed ? timing.onTime / timing.timed : 0.5
  const recoveryShare = new Decimal(maturedDue).isZero() ? 1 : Decimal.min(new Decimal(maturedPaid).div(maturedDue), 1).toNumber()
  const overdueShare = stepShare(CREDIT_POLICY.currentOverdueSteps, (s) => oldestOverdueDays <= s.maxDays)
  const worstShare = stepShare(CREDIT_POLICY.worstDelaySteps, (s) => timing.worstDaysLate <= s.maxDays)
  const trackShare = stepShare(CREDIT_POLICY.trackRecordSteps, (s) => counts.closed >= s.minClosed)
  const consolidationPoints = Math.min(counts.consolidated * CREDIT_POLICY.consolidationPenalty, CREDIT_POLICY.consolidationPenaltyCap)

  const factors: ScoreFactor[] = [
    { key: 'punctuality', label: 'Pays on time', max: W.punctuality, points: round1(punctualityShare * W.punctuality),
      detail: timing.timed ? `${timing.onTime} of ${timing.timed} installments paid on time (${onTimePercent}%)` : 'All matured installments were paid before this system: timing unknown, half marks' },
    { key: 'recovery', label: 'Dues recovered', max: W.recovery, points: round1(recoveryShare * W.recovery),
      detail: `${recoveryPercent ?? '100.0'}% of the money due so far has been paid` },
    { key: 'currentOverdue', label: 'Nothing overdue now', max: W.currentOverdue, points: round1(overdueShare * W.currentOverdue),
      detail: oldestOverdueDays ? `Oldest unpaid installment is ${oldestOverdueDays} day${oldestOverdueDays === 1 ? '' : 's'} late` : 'No installment is overdue' },
    { key: 'worstDelay', label: 'Worst delay', max: W.worstDelay, points: round1(worstShare * W.worstDelay),
      detail: timing.worstDaysLate ? `Worst delay ever: ${timing.worstDaysLate} day${timing.worstDaysLate === 1 ? '' : 's'}` : 'Never late' },
    { key: 'trackRecord', label: 'Loans fully repaid', max: W.trackRecord, points: round1(trackShare * W.trackRecord),
      detail: `${counts.closed} loan${counts.closed === 1 ? '' : 's'} fully repaid` },
  ]
  if (consolidationPoints) factors.push({ key: 'consolidation', label: 'Rolled-over loans', max: 0, points: -consolidationPoints, detail: `${counts.consolidated} loan${counts.consolidated === 1 ? ' was' : 's were'} rolled into a consolidation` })

  const score = Math.max(0, Math.min(100, Math.round(factors.reduce((a, f) => a + f.points, 0))))
  const grade = gradeFor(score)
  const hardStop = oldestOverdueDays > CREDIT_POLICY.declineIfOverdueOverDays
  const decision: CreditDecision = hardStop || grade === 'D' || grade === 'E' ? 'decline' : grade === 'C' ? 'caution' : 'lend'

  const reasons: string[] = []
  if (hardStop) reasons.push(`An installment has been unpaid for ${oldestOverdueDays} days (more than ${CREDIT_POLICY.declineIfOverdueOverDays}). Recover it before any new loan.`)
  else if (oldestOverdueDays > 0) reasons.push(`Currently overdue: oldest unpaid installment is ${oldestOverdueDays} day${oldestOverdueDays === 1 ? '' : 's'} late.`)
  if (counts.consolidated) reasons.push(`${counts.consolidated} earlier loan${counts.consolidated === 1 ? ' was' : 's were'} rolled over into a new loan.`)
  if (timing.lateOver60) reasons.push(`${timing.lateOver60} installment${timing.lateOver60 === 1 ? ' was' : 's were'} more than 60 days late.`)
  if (timing.timed && punctualityShare >= 0.9) reasons.push(`Pays on time: ${onTimePercent}% of installments on or before the due date.`)
  else if (timing.timed && punctualityShare < 0.6) reasons.push(`Often late: only ${onTimePercent}% of installments paid on time (average ${timing.averageDaysLate} days late).`)
  if (counts.closed) reasons.push(`${counts.closed} loan${counts.closed === 1 ? '' : 's'} fully repaid.`)
  if (!timing.timed) reasons.push('Earlier payments were made before this system, so their timing is not known.')
  if (reasons.length === 0) reasons.push('Mixed record: some installments were paid late. Check with the collector before lending.')

  return { ...base, score, grade, decision, reasons, factors }
}

/** Grade every customer (the analyser's list), worst decision first, then lowest score. */
export function analysePortfolio(customers: Pick<CustomerRow, 'id' | 'name' | 'customer_code' | 'mobile'>[], loans: Loan[], installments: Inst[], today: string): CreditReport[] {
  const byLoan = new Map<string, Inst[]>()
  for (const i of installments) byLoan.set(i.loan_id, [...(byLoan.get(i.loan_id) ?? []), i])
  const loansByCustomer = new Map<string, Loan[]>()
  for (const l of loans) loansByCustomer.set(l.customer_id, [...(loansByCustomer.get(l.customer_id) ?? []), l])
  const order: Record<CreditDecision, number> = { decline: 0, caution: 1, lend: 2, no_history: 3 }
  return customers.map((c) => {
    const own = loansByCustomer.get(c.id) ?? []
    return analyseCustomer(c, own, own.flatMap((l) => byLoan.get(l.id) ?? []), today)
  }).sort((a, b) => order[a.decision] - order[b.decision] || (a.score ?? 101) - (b.score ?? 101) || a.customerName.localeCompare(b.customerName))
}
