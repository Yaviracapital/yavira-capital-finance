// Loan consolidation and top-up (decision B-10, method chosen by the owner: IM's).
//
//   Carried forward      = sum of the rolled loans' ORIGINAL agreed repayment
//   New component        = new money handed over now + the flat interest charged on it
//   New loan repayment   = carried forward + new component
//   New loan interest    = the interest typed on the new component   (principal = repayment - interest)
//   Cash out at creation = new money only (nothing moves for the carried part)
//   Opening outstanding  = new loan repayment - payments already made on the rolled loans
//
// The new loan's schedule is HISTORY rows (one per day money was actually paid, already paid, dated that day) followed by the
// FORWARD schedule the user previews, edits and confirms; the forward rows must add up to the opening outstanding exactly.
// Pure functions: the browser uses them to preview, the server re-runs them on the stored records and trusts nothing from the client.
import Decimal from 'decimal.js'
import { splitInstallmentPrincipalInterest, type PrincipalInterestSplit } from '../engine/capitalEngine'
import { calculateOutstanding, sumMoney, toMoney, type Money } from '../engine/financialEngine'
import { validateScheduleLines } from '../engine/scheduleEngine'
import { BUSINESS } from '../config/business'
import type { CollectionRow, LoanInstallmentRow, LoanRow } from '../types/database.types'

export class ConsolidationError extends Error {}

export interface ConsolidationSource {
  loan: LoanRow
  installments: LoanInstallmentRow[]
  /** Live (not reversed) payments recorded on this loan. */
  collections: CollectionRow[]
}

export interface Payment { date: string; amount: Money }

/** Every payment made on a loan: its own recorded collections, plus any history it inherited from an earlier consolidation. */
export function sourcePayments(source: ConsolidationSource): Payment[] {
  const own = source.collections.filter((c) => !c.deleted_at).map((c) => ({ date: c.payment_date, amount: toMoney(c.payment_amount) }))
  const inherited = source.installments.filter((i) => new Decimal(i.consolidation_transfer_paid_amount ?? '0').greaterThan(0)).map((i) => ({ date: i.due_date, amount: toMoney(i.consolidation_transfer_paid_amount as string) }))
  return [...inherited, ...own]
}

export function sourcePaid(source: ConsolidationSource): Money {
  return sumMoney(source.installments.map((i) => i.amount_paid))
}

/** Why a loan cannot be rolled over, or null when it can. */
export function sourceProblem(source: ConsolidationSource): string | null {
  const { loan } = source
  const code = loan.loan_code
  if (loan.deleted_at) return `${code} has been deleted.`
  if (loan.status === 'consolidated') return `${code} was already rolled into another loan.`
  if (loan.status === 'cancelled') return `${code} is cancelled.`
  if (new Decimal(calculateOutstanding(toMoney(loan.total_repayment), sourcePaid(source))).lessThanOrEqualTo(0)) return `${code} is fully paid; there is nothing to roll over.`
  const recorded = sumMoney(sourcePayments(source).map((p) => p.amount))
  if (!new Decimal(recorded).equals(sourcePaid(source))) return `${code}: its recorded payments (${recorded}) do not match what its schedule shows as paid (${sourcePaid(source)}). Fix that first; nothing was changed.`
  return null
}

export interface ConsolidationFigures {
  carriedForward: Money
  historyPaid: Money
  pendingBalance: Money
  newMoney: Money
  newInterest: Money
  newComponent: Money
  newTotal: Money
  loanAmount: Money
  openingOutstanding: Money
  cashDisbursed: Money
}

export function consolidationFigures(sources: ConsolidationSource[], newMoney: Money, newInterest: Money): ConsolidationFigures {
  const carriedForward = sumMoney(sources.map((s) => toMoney(s.loan.total_repayment)))
  const historyPaid = sumMoney(sources.map(sourcePaid))
  const money = toMoney(newMoney)
  const interest = toMoney(newInterest)
  const newComponent = toMoney(new Decimal(money).plus(interest))
  const newTotal = toMoney(new Decimal(carriedForward).plus(newComponent))
  return {
    carriedForward, historyPaid, pendingBalance: toMoney(new Decimal(carriedForward).minus(historyPaid)), newMoney: money, newInterest: interest, newComponent, newTotal,
    loanAmount: toMoney(new Decimal(newTotal).minus(interest)),
    openingOutstanding: toMoney(new Decimal(newTotal).minus(historyPaid)),
    cashDisbursed: money,
  }
}

export interface HistoryRow { dueDate: string; amount: Money }

/** One row per day money was actually paid (same-day payments across loans share a row: a schedule cannot hold two rows on one date). */
export function buildHistoryRows(sources: ConsolidationSource[]): HistoryRow[] {
  const byDate = new Map<string, Money[]>()
  for (const p of sources.flatMap(sourcePayments)) byDate.set(p.date, [...(byDate.get(p.date) ?? []), p.amount])
  return [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([dueDate, amounts]) => ({ dueDate, amount: sumMoney(amounts) }))
}

export interface ConsolidationTerms {
  newMoney: Money
  newInterest: Money
  forward: { dueDates: string[]; installmentAmounts: Money[] }
}

export interface ConsolidationPlan {
  figures: ConsolidationFigures
  history: HistoryRow[]
  /** History rows first, then the forward schedule. */
  dueDates: string[]
  amounts: Money[]
  /** Per row: the part already paid on the rolled loans (history rows), else 0.00. */
  transferred: Money[]
  interestAmount: Money
  splits: PrincipalInterestSplit[]
}

const isMoney = (v: unknown): v is string => typeof v === 'string' && /^\d+(\.\d{1,2})?$/.test(v)

/** Validates everything and returns the complete plan, or throws a ConsolidationError in plain words. */
export function planConsolidation(customerId: string, sources: ConsolidationSource[], terms: ConsolidationTerms): ConsolidationPlan {
  if (sources.length === 0) throw new ConsolidationError('Choose at least one loan to roll over.')
  if (new Set(sources.map((s) => s.loan.id)).size !== sources.length) throw new ConsolidationError('The same loan was chosen twice.')
  for (const s of sources) {
    if (s.loan.customer_id !== customerId) throw new ConsolidationError(`${s.loan.loan_code} belongs to a different customer.`)
    const problem = sourceProblem(s)
    if (problem) throw new ConsolidationError(problem)
  }
  if (!isMoney(terms.newMoney) || !isMoney(terms.newInterest)) throw new ConsolidationError('New money and its interest must be amounts with at most 2 decimals.')
  if (sources.length === 1 && new Decimal(terms.newMoney).isZero()) throw new ConsolidationError('Choose at least two loans, or add new money to top up this one.')
  if (new Decimal(terms.newInterest).greaterThan(0) && new Decimal(terms.newMoney).isZero()) throw new ConsolidationError('Interest can only be charged on new money. Enter the money handed over, or set the interest to 0.')

  const figures = consolidationFigures(sources, terms.newMoney, terms.newInterest)
  const history = buildHistoryRows(sources)
  const { dueDates: forwardDates, installmentAmounts: forwardAmounts } = terms.forward
  if (forwardDates.length === 0 || forwardDates.length !== forwardAmounts.length) throw new ConsolidationError('Provide one due date and one amount for every forward installment.')
  if (history.length + forwardDates.length > BUSINESS.limits.maxInstallments) {
    throw new ConsolidationError(`The new loan would have ${history.length + forwardDates.length} rows (${history.length} for payments already made plus ${forwardDates.length} ahead); the limit is ${BUSINESS.limits.maxInstallments}. Use fewer forward installments.`)
  }
  if (new Decimal(figures.openingOutstanding).lessThanOrEqualTo(0)) throw new ConsolidationError('Nothing is left to schedule on the new loan.')
  const lastPayment = history.length ? history[history.length - 1].dueDate : null
  if (lastPayment && forwardDates[0] <= lastPayment) throw new ConsolidationError(`The first new installment must be after the last payment already made (${lastPayment}).`)

  const forward = forwardAmounts.map((a) => toMoney(a))
  const forwardTotal = sumMoney(forward)
  if (!new Decimal(forwardTotal).equals(figures.openingOutstanding)) {
    throw new ConsolidationError(`The new installments add up to ${forwardTotal}, but ${figures.openingOutstanding} is still to be repaid (what is left on the old loans plus the new component).`)
  }
  const dueDates = [...history.map((h) => h.dueDate), ...forwardDates]
  const amounts = [...history.map((h) => h.amount), ...forward]
  const check = validateScheduleLines(dueDates.map((dueDate, i) => ({ installmentNumber: i + 1, dueDate, installmentAmount: amounts[i], locked: false })), figures.newTotal)
  if (!check.ok) throw new ConsolidationError(check.issues.map((i) => i.message).join(' '))

  return {
    figures, history, dueDates, amounts,
    transferred: amounts.map((a, i) => (i < history.length ? a : '0.00')),
    interestAmount: figures.newInterest,
    splits: splitInstallmentPrincipalInterest(amounts, figures.newInterest),
  }
}
