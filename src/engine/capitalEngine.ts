// Capital-management calculation engine for the OWNER'S OWN FUNDS: the append-only cash ledger, the Daily Master
// Capital table, Business Cash, the liquidity reserve and cash-basis interest reporting.
//
// PORTED FROM IM Enterprises Finance by REMOVAL ONLY (docs/PORTING_NOTES.md lists every removed block):
// partner/investor capital, partner interest slabs, broker commission, capital rotation and loan-consolidation
// ledger types are gone because Yavira has no investors, brokers or consolidations (decisions D-1, C-1, B-10).
// Retained formulas are unchanged except the one rounding fix recorded in docs/PORTING_NOTES.md (#1).
//
// Business Cash (capital_transactions' running balance) is deliberately separate from Loan Outstanding
// (financialEngine.calculateOutstanding) and from Interest/Profit.

import Decimal from 'decimal.js'
import { toMoney, type Money } from './financialEngine'
import type {
  CapitalTransactionRow,
  CapitalTransactionType,
  LoanInstallmentRow,
  LoanRow,
} from '../types/database.types'

function toDecimal(value: Money): Decimal {
  return new Decimal(value)
}

export interface PrincipalInterestSplit {
  principalComponent: Money
  interestComponent: Money
}

/**
 * Splits every installment of a loan's schedule into its principal and interest components,
 * proportional to each installment's own share of the total repayment:
 *
 *   interest_component = installment_amount x (interest_amount / total_repayment)
 *   principal_component = installment_amount - interest_component
 *
 * Works uniformly whether the schedule is an equal split (generateInstallmentAmounts) or a
 * manual/variable one (validateInstallmentAmounts) -- both just produce an amounts array, which
 * is all this function needs (total_repayment is derived by summing it, never passed
 * separately, so it can never drift from the actual schedule). Rounds each interest component
 * down to 2dp, then distributes the leftover cents onto the TRAILING installments (identical
 * technique to generateInstallmentAmounts), so sum(interestComponent) === interestAmount exactly
 * and, as a direct corollary, sum(principalComponent) === sum(installmentAmounts) - interestAmount
 * (== loanAmount, given the caller built installmentAmounts from loanAmount + interestAmount in
 * the first place) -- no paise lost or gained either way. Verified in capitalEngine.test.ts.
 */
export function splitInstallmentPrincipalInterest(
  installmentAmounts: Money[],
  interestAmount: Money,
): PrincipalInterestSplit[] {
  if (installmentAmounts.length === 0) return []

  const totalRepayment = installmentAmounts.reduce((acc, a) => acc.plus(a), new Decimal(0))
  const totalInterest = toDecimal(interestAmount)

  // Each installment's raw (unrounded) share of the interest, floored to 2dp so the running sum
  // never exceeds the true total -- mirrors generateInstallmentAmounts' ROUND_DOWN base.
  const interestComponents = installmentAmounts.map((amount) =>
    toDecimal(amount).times(totalInterest).dividedBy(totalRepayment).toDecimalPlaces(2, Decimal.ROUND_DOWN),
  )

  const distributed = interestComponents.reduce((acc, v) => acc.plus(v), new Decimal(0))
  const remainderCents = totalInterest.minus(distributed).dividedBy('0.01').round().toNumber()
  for (let i = 0; i < remainderCents; i++) {
    const idx = interestComponents.length - 1 - i
    interestComponents[idx] = interestComponents[idx].plus('0.01')
  }

  return installmentAmounts.map((amount, i) => {
    const interestComponent = interestComponents[i]
    const principalComponent = toDecimal(amount).minus(interestComponent)
    return { principalComponent: toMoney(principalComponent), interestComponent: toMoney(interestComponent) }
  })
}

export interface DailyCapitalLedgerRow {
  date: string
  opening: Money
  additionalCapital: Money
  /** Owner drawings (decision D-8), net of reversals. */
  ownerDrawing: Money
  loanDisbursement: Money
  loanRepayment: Money
  // The same loanRepayment total, split into its principal/interest portions -- always summing
  // back to loanRepayment exactly (principalCollected = loanRepayment - interestCollected, never
  // independently rounded). See CollectionSplitLookup and computeDailyCapitalLedger below.
  principalCollected: Money
  interestCollected: Money
  businessExpense: Money
  otherIncome: Money
  otherExpense: Money
  closing: Money
}

/** The per-installment data computeDailyCapitalLedger needs to split one loan_repayment/
 *  loan_repayment_reversal entry's amount into principal/interest -- keyed by the collection id
 *  that entry's reference_id points at (collectionService.recordCollection's own convention). */
export interface CollectionSplitLookup {
  installmentAmount: Money
  principalComponent: Money
  interestComponent: Money
  /** The loan the collection was recorded on -- lets a report partition the SAME split by loan (e.g.
   *  a closed loan) without a second calculation. Optional: absent lookups behave as before. */
  loanId?: string
}

/**
 * The ONE statement of the partial-payment convention, for code that needs the share without a payment in
 * hand: a payment is split in the proportion interest_component / installment_amount of the installment it
 * pays. `null` for an installment that has no split yet (both components '') or a zero amount -- callers
 * treat that as "all principal, no interest", exactly as splitPaymentAmount and computeInterestSummary do.
 * (Those two predate this helper and keep their own inline copy; capitalEngine.test.ts pins that all three
 * agree, so the convention cannot drift.)
 */
export function proportionalInterestShare(installment: {
  installment_amount: Money
  principal_component?: Money | null
  interest_component?: Money | null
}): Decimal | null {
  if (!installment.interest_component || !installment.principal_component) return null
  if (toDecimal(installment.installment_amount).isZero()) return null
  return toDecimal(installment.interest_component).dividedBy(installment.installment_amount)
}

/**
 * Splits one loan_repayment/reversal amount into its principal/interest portions using the SAME
 * amortization-convention assumption computeInterestSummary documents: a payment is split in the
 * same proportion as its installment's own full split (amount x interest_component /
 * installment_amount). No lookup found, or an installment that hasn't been through Phase 1's
 * principal/interest backfill yet (principal_component/interest_component both '') -- falls back
 * to treating the whole amount as principal, 0 interest, exactly like computeInterestSummary does
 * for the same unsplit-installment case, rather than throwing or guessing.
 */
function splitPaymentAmount(amount: Decimal, collectionId: string, collectionSplits: ReadonlyMap<string, CollectionSplitLookup>) {
  const split = collectionSplits.get(collectionId)
  if (!split || !split.principalComponent || !split.interestComponent || toDecimal(split.installmentAmount).isZero()) {
    return { principal: amount, interest: new Decimal(0) }
  }
  const interestShare = toDecimal(split.interestComponent).dividedBy(split.installmentAmount)
  const interest = amount.times(interestShare)
  return { principal: amount.minus(interest), interest }
}

// Cash-in types, including reversals of a cash-out type (a business_expense_reversal moves cash
// back IN, undoing the expense it reverses). Every CapitalTransactionType not listed here is a
// cash-out movement -- see directionForCapitalTransactionType.
const CASH_IN: ReadonlySet<CapitalTransactionType> = new Set([
  'loan_repayment',
  'loan_disbursement_reversal',
  'business_expense_reversal',
  'additional_capital',
  'other_income',
  // Reversals of a cash-OUT manual type move cash back IN (D-8).
  'other_expense_reversal',
  'owner_drawing_reversal',
])

/**
 * The single source of truth for which way a given ledger entry type moves cash -- used both to
 * stamp `direction` on a capital_transactions row at write time (capitalLedgerService.record)
 * and by the read-side functions below, so the two can never drift apart into disagreement.
 */
export function directionForCapitalTransactionType(type: CapitalTransactionType): 'in' | 'out' {
  return CASH_IN.has(type) ? 'in' : 'out'
}

/**
 * Builds the Daily Master Capital table for one pool: one row per date that has at least one
 * ledger entry, each day's opening equal to the previous OUTPUT row's closing (never reset,
 * never hand-edited). Computed over the pool's ENTIRE transaction history first, then sliced to
 * [dateFrom, dateTo] -- so a filtered view's opening balance is still correct even though it
 * doesn't start from the pool's very first transaction.
 *
 * `collectionSplits` is optional (defaults to empty) since callers that only need `closing` --
 * computeCapitalRotationSummary's internal call below -- have no reason to fetch it; every
 * loan_repayment/reversal then falls back to all-principal, which doesn't affect closing either
 * way (principalCollected/interestCollected are purely additive, derived-for-display fields, never
 * part of the totalIn/totalOut/closing math).
 */
export function computeDailyCapitalLedger(
  transactions: CapitalTransactionRow[],
  poolId: string,
  collectionSplits: ReadonlyMap<string, CollectionSplitLookup> = new Map(),
  dateFrom?: string,
  dateTo?: string,
): DailyCapitalLedgerRow[] {
  const poolTx = transactions
    .filter((t) => t.capital_pool_id === poolId)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))

  const byDate = new Map<string, CapitalTransactionRow[]>()
  for (const t of poolTx) {
    const list = byDate.get(t.date) ?? []
    list.push(t)
    byDate.set(t.date, list)
  }

  const rows: DailyCapitalLedgerRow[] = []
  let runningClosing = new Decimal(0)

  for (const date of [...byDate.keys()].sort()) {
    const opening = runningClosing
    const sums = {
      additionalCapital: new Decimal(0),
      ownerDrawing: new Decimal(0),
      loanDisbursement: new Decimal(0),
      loanRepayment: new Decimal(0),
      principalCollected: new Decimal(0),
      interestCollected: new Decimal(0),
      businessExpense: new Decimal(0),
      otherIncome: new Decimal(0),
      otherExpense: new Decimal(0),
    }

    for (const t of byDate.get(date)!) {
      const amt = toDecimal(t.amount)
      switch (t.type) {
        case 'loan_disbursement':
          sums.loanDisbursement = sums.loanDisbursement.plus(amt)
          break
        case 'loan_disbursement_reversal':
          sums.loanDisbursement = sums.loanDisbursement.minus(amt)
          break
        case 'loan_repayment': {
          sums.loanRepayment = sums.loanRepayment.plus(amt)
          const split = splitPaymentAmount(amt, t.reference_id, collectionSplits)
          sums.principalCollected = sums.principalCollected.plus(split.principal)
          sums.interestCollected = sums.interestCollected.plus(split.interest)
          break
        }
        case 'loan_repayment_reversal': {
          sums.loanRepayment = sums.loanRepayment.minus(amt)
          const split = splitPaymentAmount(amt, t.reference_id, collectionSplits)
          sums.principalCollected = sums.principalCollected.minus(split.principal)
          sums.interestCollected = sums.interestCollected.minus(split.interest)
          break
        }
        case 'business_expense':
          sums.businessExpense = sums.businessExpense.plus(amt)
          break
        case 'business_expense_reversal':
          sums.businessExpense = sums.businessExpense.minus(amt)
          break
        case 'additional_capital':
          sums.additionalCapital = sums.additionalCapital.plus(amt)
          break
        case 'other_income':
          sums.otherIncome = sums.otherIncome.plus(amt)
          break
        case 'other_expense':
          sums.otherExpense = sums.otherExpense.plus(amt)
          break
        case 'owner_drawing':
          sums.ownerDrawing = sums.ownerDrawing.plus(amt)
          break
        // Manual-entry reversals net their own column back down, exactly like business_expense_reversal does.
        case 'additional_capital_reversal':
          sums.additionalCapital = sums.additionalCapital.minus(amt)
          break
        case 'other_income_reversal':
          sums.otherIncome = sums.otherIncome.minus(amt)
          break
        case 'other_expense_reversal':
          sums.otherExpense = sums.otherExpense.minus(amt)
          break
        case 'owner_drawing_reversal':
          sums.ownerDrawing = sums.ownerDrawing.minus(amt)
          break
        default: {
          // Compile-time guarantee: adding a ledger type without handling it here is a type error, never a silently
          // dropped amount (the IM original had no such check, so an unhandled type made closing drift from Business Cash).
          const unhandled: never = t.type
          void unhandled
        }
      }
    }

    const totalIn = sums.additionalCapital.plus(sums.loanRepayment).plus(sums.otherIncome)
    const totalOut = sums.ownerDrawing.plus(sums.loanDisbursement).plus(sums.businessExpense).plus(sums.otherExpense)
    const closing = opening.plus(totalIn).minus(totalOut)

    rows.push({
      date,
      opening: toMoney(opening),
      additionalCapital: toMoney(sums.additionalCapital),
      ownerDrawing: toMoney(sums.ownerDrawing),
      loanDisbursement: toMoney(sums.loanDisbursement),
      loanRepayment: toMoney(sums.loanRepayment),
      // PORTING FIX (see docs/PORTING_NOTES.md #1): principal is repayment minus the ROUNDED interest, so the two columns always add up
      // to loanRepayment exactly. IM rounded each independently, which could be 0.01 off when an interest share fell on a half paisa.
      principalCollected: toMoney(toDecimal(toMoney(sums.loanRepayment)).minus(toMoney(sums.interestCollected))),
      interestCollected: toMoney(sums.interestCollected),
      businessExpense: toMoney(sums.businessExpense),
      otherIncome: toMoney(sums.otherIncome),
      otherExpense: toMoney(sums.otherExpense),
      closing: toMoney(closing),
    })
    runningClosing = closing
  }

  return rows.filter((r) => (!dateFrom || r.date >= dateFrom) && (!dateTo || r.date <= dateTo))
}

/**
 * Hides a deleted payment from the operational ledger view. Deleting a collection posts an opposite
 * `loan_repayment_reversal`, so the original `loan_repayment` and its reversal cancel exactly; shown as they stand
 * they leave the days between the payment date and the deletion date overstated and add a "reversed" line on the
 * deletion day. When a deleted collection's rows net to zero, both are left out -- the way an archived generated
 * expense's posting and reversal already are. A group that does NOT net to zero (an anomaly) is kept whole so it stays
 * visible. Display only: the raw ledger and audit trail are untouched and Business Cash is unchanged (the hidden rows sum to 0).
 */
export function hideNettedDeletedPayments(transactions: CapitalTransactionRow[], deletedCollectionIds: ReadonlySet<string>): CapitalTransactionRow[] {
  if (deletedCollectionIds.size === 0) return transactions
  const isPaymentRow = (t: CapitalTransactionRow) =>
    t.reference_type === 'collection' && (t.type === 'loan_repayment' || t.type === 'loan_repayment_reversal') && deletedCollectionIds.has(t.reference_id)
  const net = new Map<string, Decimal>()
  const hasReversal = new Set<string>()
  for (const t of transactions) {
    if (!isPaymentRow(t)) continue
    const signed = directionForCapitalTransactionType(t.type) === 'in' ? toDecimal(t.amount) : toDecimal(t.amount).negated()
    net.set(t.reference_id, (net.get(t.reference_id) ?? new Decimal(0)).plus(signed))
    if (t.type === 'loan_repayment_reversal') hasReversal.add(t.reference_id)
  }
  const hidden = new Set([...net.entries()].filter(([id, total]) => total.isZero() && hasReversal.has(id)).map(([id]) => id))
  return transactions.filter((t) => !(isPaymentRow(t) && hidden.has(t.reference_id)))
}

/** Which Daily Ledger column a transaction feeds -- the same mapping computeDailyCapitalLedger applies. */
export type DayLineColumn =
  | 'additionalCapital'
  | 'ownerDrawing'
  | 'loanDisbursement'
  | 'principalCollected'
  | 'interestCollected'
  | 'businessExpense'
  | 'otherIncome'
  | 'otherExpense'

export interface DayLedgerLine {
  transaction: CapitalTransactionRow
  isReversal: boolean
  /** 'in' adds to Closing, 'out' subtracts -- directionForCapitalTransactionType. */
  direction: 'in' | 'out'
  /** Columns this line feeds. A repayment feeds BOTH principal and interest, with the split amounts. */
  columns: { column: DayLineColumn; amount: Money }[]
}

/**
 * The individual transactions behind ONE Daily Ledger row. Uses the very same type->column mapping and the
 * same per-collection principal/interest split as computeDailyCapitalLedger, so summing a column over these
 * lines gives exactly that ledger row's figure (capitalEngine.test.ts pins this). Display-only: never writes.
 */
export function computeDayLedgerLines(
  transactions: CapitalTransactionRow[],
  poolId: string,
  date: string,
  collectionSplits: ReadonlyMap<string, CollectionSplitLookup> = new Map(),
): DayLedgerLine[] {
  const single = (column: DayLineColumn, amount: Decimal, negate = false) => [{ column, amount: toMoney(negate ? amount.negated() : amount) }]
  return transactions
    .filter((t) => t.capital_pool_id === poolId && t.date === date)
    .sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0))
    .map((t): DayLedgerLine => {
      const amt = toDecimal(t.amount)
      const isReversal = t.type.endsWith('_reversal')
      let columns: DayLedgerLine['columns'] = []
      switch (t.type) {
        case 'loan_disbursement': columns = single('loanDisbursement', amt); break
        case 'loan_disbursement_reversal': columns = single('loanDisbursement', amt, true); break
        case 'loan_repayment':
        case 'loan_repayment_reversal': {
          const split = splitPaymentAmount(amt, t.reference_id, collectionSplits)
          const sign = t.type === 'loan_repayment_reversal'
          columns = [
            { column: 'principalCollected', amount: toMoney(sign ? split.principal.negated() : split.principal) },
            { column: 'interestCollected', amount: toMoney(sign ? split.interest.negated() : split.interest) },
          ]
          break
        }
        case 'business_expense': columns = single('businessExpense', amt); break
        case 'business_expense_reversal': columns = single('businessExpense', amt, true); break
        case 'additional_capital': columns = single('additionalCapital', amt); break
        case 'other_income': columns = single('otherIncome', amt); break
        case 'other_expense': columns = single('otherExpense', amt); break
        case 'owner_drawing': columns = single('ownerDrawing', amt); break
        case 'additional_capital_reversal': columns = single('additionalCapital', amt, true); break
        case 'other_income_reversal': columns = single('otherIncome', amt, true); break
        case 'other_expense_reversal': columns = single('otherExpense', amt, true); break
        case 'owner_drawing_reversal': columns = single('ownerDrawing', amt, true); break
        default: {
          const unhandled: never = t.type
          void unhandled
        }
      }
      return {
        transaction: t,
        isReversal,
        direction: directionForCapitalTransactionType(t.type),
        columns,
      }
    })
}

/**
 * Current Business Cash for a pool: the net of every ledger entry ever recorded against it,
 * order-independent (unlike the daily ledger, a single running total doesn't need date
 * ordering). This is "Available Cash" for Phase 1 -- Phase 2's liquidity engine subtracts the
 * pool's minimum_reserve from this to get actual new-lending capacity.
 */
export function computeBusinessCash(transactions: CapitalTransactionRow[], poolId: string): Money {
  let total = new Decimal(0)
  for (const t of transactions) {
    if (t.capital_pool_id !== poolId) continue
    const amt = toDecimal(t.amount)
    total = directionForCapitalTransactionType(t.type) === 'in' ? total.plus(amt) : total.minus(amt)
  }
  return toMoney(total)
}

export interface LiquiditySummary {
  availableForLending: Money
  isWarning: boolean
}

/**
 * Section 15's "Available for New Lending" / liquidity warning: the pool's Business Cash minus
 * its configured minimum reserve, never negative (a pool already below reserve has zero SAFE new
 * lending capacity, not a negative one), and a boolean flag for the red warning banner. Takes the
 * already-computed businessCash figure rather than re-deriving it from transactions, so this
 * composes with computeBusinessCash instead of duplicating its logic.
 */
export function computeLiquidity(businessCash: Money, minimumReserve: Money): LiquiditySummary {
  const available = Decimal.max(0, toDecimal(businessCash).minus(minimumReserve))
  return {
    availableForLending: toMoney(available),
    isWarning: toDecimal(businessCash).lessThan(minimumReserve),
  }
}

export interface InterestSummary {
  interestContracted: Money
  interestCollected: Money
  interestOutstanding: Money
}

/**
 * Section 19's Interest Management: Contractual Interest (every loan's agreed interest_amount,
 * regardless of collection), Interest Collected (the interest PORTION of money actually received
 * so far), and Interest Outstanding (never negative). "Do not display contractual interest as
 * realized profit" -- interestCollected is the only one of the three that can back a profit
 * figure. NOTE it covers only the loans passed in; a pool-wide profit input is the ledger's cash-basis figure
 * (computeDailyCapitalLedger's interestCollected).
 *
 * ASSUMPTION (the spec never states this): loan_installments.principal_component/
 * interest_component (see splitInstallmentPrincipalInterest) are the FULL installment's split,
 * not a per-payment one -- there's no stored record of how a partial payment itself divides
 * between principal and interest. This function assumes the standard amortization convention:
 * each payment is split in the SAME proportion as its installment's own full split
 * (amount_paid x interest_component / installment_amount). An installment with no split yet
 * (principal_component/interest_component both '') contributes 0 to interestCollected rather than throwing; its loan's
 * interest_amount is still counted in interestContracted, so interestOutstanding correctly shows it as fully uncollected.
 */
export function computeInterestSummary(loans: LoanRow[], installments: LoanInstallmentRow[]): InterestSummary {
  const interestContracted = loans.reduce((acc, l) => acc.plus(l.interest_amount), new Decimal(0))

  const interestCollected = installments.reduce((acc, i) => {
    if (!i.interest_component || !i.principal_component) return acc
    if (toDecimal(i.installment_amount).isZero()) return acc
    const share = toDecimal(i.interest_component).dividedBy(i.installment_amount)
    return acc.plus(toDecimal(i.amount_paid).times(share))
  }, new Decimal(0))

  const interestOutstanding = Decimal.max(0, interestContracted.minus(interestCollected))

  return {
    interestContracted: toMoney(interestContracted),
    interestCollected: toMoney(interestCollected),
    interestOutstanding: toMoney(interestOutstanding),
  }
}

/** True for exactly "YYYY-MM" (a real calendar month -- rejects e.g. "2026-13"). The one format
 *  every accounting-month field/param in the accounting-month features take and store. */
export function isValidAccountingMonth(value: string): boolean {
  const match = /^(\d{4})-(\d{2})$/.exec(value)
  if (!match) return false
  const month = Number(match[2])
  return month >= 1 && month <= 12
}

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

/** "2026-10" -> "2026-10-31". Pure integer arithmetic, never `new Date(...)` -- see utils/date.ts's
 *  file header on why a calendar date must never round-trip through a timezone-aware Date. */
export function lastDayOfAccountingMonth(accountingMonth: string): string {
  const [yearStr, monthStr] = accountingMonth.split('-')
  const year = Number(yearStr)
  const month = Number(monthStr)
  const isLeapYear = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
  const days = month === 2 && isLeapYear ? 29 : DAYS_IN_MONTH[month - 1]
  return `${yearStr}-${monthStr}-${String(days).padStart(2, '0')}`
}

/** "2026-10" -> "October 2026", for the human-readable description on a generated expense. */
export function formatAccountingMonthLabel(accountingMonth: string): string {
  const [yearStr, monthStr] = accountingMonth.split('-')
  const MONTH_NAMES = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ]
  return `${MONTH_NAMES[Number(monthStr) - 1]} ${yearStr}`
}

/**
 * The most recent accounting month that has actually finished as of `today` ("YYYY-MM-DD") --
 * the current calendar month itself, UNLESS today is before that month's own last day, in which
 * case it's the month before. An Investment Monthly Expense must never be charged for a month
 * that hasn't closed yet (e.g. charging October on October 7th, 24 days before it ends) -- this
 * is the one place that "has this month actually ended" is decided, used by both the live
 * generateMonthlyInvestmentExpenses guard and the historical backfill's month range, so neither
 * can independently drift into allowing a not-yet-closed month.
 */
export function lastCompletedAccountingMonth(today: string): string {
  const currentMonth = today.slice(0, 7)
  if (today >= lastDayOfAccountingMonth(currentMonth)) return currentMonth
  let [year, month] = currentMonth.split('-').map(Number)
  month--
  if (month < 1) {
    month = 12
    year--
  }
  return `${year}-${String(month).padStart(2, '0')}`
}

/** Every "YYYY-MM" from startMonth through endMonth, inclusive. Empty if startMonth is after
 *  endMonth. The one place the historical finance backfill decides which calendar months to
 *  walk -- never a date-arithmetic one-off inline at the call site. */
export function monthRange(startMonth: string, endMonth: string): string[] {
  const months: string[] = []
  let [year, month] = startMonth.split('-').map(Number)
  const [endYear, endMonthNum] = endMonth.split('-').map(Number)
  while (year < endYear || (year === endYear && month <= endMonthNum)) {
    months.push(`${year}-${String(month).padStart(2, '0')}`)
    month++
    if (month > 12) {
      month = 1
      year++
    }
  }
  return months
}
