import Decimal from 'decimal.js'
import type { LoanInstallmentRow, LoanRow, ScheduleDraftRow } from '../types/database.types'
import { sumMoney, toMoney, type Money } from './financialEngine'
import { splitInstallmentPrincipalInterest } from './capitalEngine'

/**
 * Pure validation + principal/interest recomputation for a repayment-schedule DRAFT. Contains no
 * new financial formula: totals are compared with financialEngine's sumMoney/toMoney, and the
 * principal/interest split is capitalEngine.splitInstallmentPrincipalInterest -- the exact
 * function loanService.createLoan uses -- applied to whatever is still editable. An amount
 * difference is only ever REPORTED here (total_mismatch); nothing in this file spreads, rounds
 * away or otherwise redistributes it.
 */

export interface DraftLineInput {
  installmentNumber: number
  dueDate: string
  installmentAmount: string
  /** Collected (paid/partial) instalments: validated as part of the whole schedule but never edited. */
  locked: boolean
}

export type ScheduleIssueCode =
  | 'invalid_date'
  | 'duplicate_date'
  | 'out_of_order'
  | 'invalid_amount'
  | 'total_mismatch'

export interface ScheduleIssue {
  code: ScheduleIssueCode
  /** installment_number the issue belongs to, or null for a whole-schedule issue (total mismatch). */
  installmentNumber: number | null
  message: string
}

export interface ScheduleValidation {
  ok: boolean
  issues: ScheduleIssue[]
  /** Sum of every line whose amount parses; null when any amount is unparseable. */
  scheduleTotal: Money | null
  totalRepayment: Money
  /** scheduleTotal - totalRepayment (positive = schedule is too high); null when scheduleTotal is. */
  difference: Money | null
}

/** A real calendar date in yyyy-mm-dd form -- '2026-02-30' is rejected, not rolled into March. */
export function isRealISODate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const d = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value
}

/** A positive amount with at most 2 decimals. Extra precision is an error, never silently rounded. */
export function isValidAmount(value: string): boolean {
  if (!/^\d+(\.\d{1,2})?$/.test(value.trim())) return false
  return new Decimal(value.trim()).greaterThan(0)
}

export function validateScheduleLines(lines: DraftLineInput[], totalRepayment: Money): ScheduleValidation {
  const issues: ScheduleIssue[] = []
  const ordered = [...lines].sort((a, b) => a.installmentNumber - b.installmentNumber)

  for (const line of ordered) {
    if (!isRealISODate(line.dueDate)) {
      issues.push({
        code: 'invalid_date',
        installmentNumber: line.installmentNumber,
        message: `EMI ${line.installmentNumber}: "${line.dueDate || '(blank)'}" is not a valid date.`,
      })
    }
    if (!isValidAmount(line.installmentAmount)) {
      issues.push({
        code: 'invalid_amount',
        installmentNumber: line.installmentNumber,
        message: `EMI ${line.installmentNumber}: amount must be greater than zero with at most 2 decimals.`,
      })
    }
  }

  // Chronology is checked against the previous line that has a usable date, so one bad date does
  // not cascade into misleading ordering errors on every row after it.
  let previous: DraftLineInput | undefined
  for (const line of ordered) {
    if (!isRealISODate(line.dueDate)) continue
    if (previous) {
      if (line.dueDate === previous.dueDate) {
        issues.push({
          code: 'duplicate_date',
          installmentNumber: line.installmentNumber,
          message: `EMI ${line.installmentNumber} has the same due date as EMI ${previous.installmentNumber}.`,
        })
      } else if (line.dueDate < previous.dueDate) {
        issues.push({
          code: 'out_of_order',
          installmentNumber: line.installmentNumber,
          message: `EMI ${line.installmentNumber} is due before EMI ${previous.installmentNumber}.`,
        })
      }
    }
    previous = line
  }

  const allAmountsValid = ordered.every((l) => isValidAmount(l.installmentAmount))
  const total = toMoney(totalRepayment)
  let scheduleTotal: Money | null = null
  let difference: Money | null = null
  if (allAmountsValid) {
    scheduleTotal = sumMoney(ordered.map((l) => toMoney(l.installmentAmount)))
    difference = toMoney(new Decimal(scheduleTotal).minus(total))
    if (scheduleTotal !== total) {
      issues.push({
        code: 'total_mismatch',
        installmentNumber: null,
        message: `Installment total differs from the required repayment amount by ₹${new Decimal(difference).abs().toFixed(2)}. Adjust the installment amounts before confirming.`,
      })
    }
  }

  return { ok: issues.length === 0, issues, scheduleTotal, totalRepayment: total, difference }
}

export interface StoredComponents {
  installmentNumber: number
  principalComponent: string
  interestComponent: string
}

export interface SplitLine {
  installmentNumber: number
  installmentAmount: Money
  principalComponent: Money
  interestComponent: Money
}

/**
 * Principal/interest split for the whole schedule after an edit.
 *  - New loan (no locked lines): exactly what createLoan does today.
 *  - Existing loan: locked lines keep their stored components untouched; the editable lines are
 *    split with the same function over the interest still unallocated to locked lines
 *    (interest_amount - locked interest). Both totals are re-checked at the end, so a loan whose
 *    stored components are missing or inconsistent is blocked rather than guessed at.
 */
export function splitScheduleAfterEdit(
  lines: DraftLineInput[],
  loanAmount: Money,
  interestAmount: Money,
  storedLocked: StoredComponents[],
): SplitLine[] {
  const ordered = [...lines].sort((a, b) => a.installmentNumber - b.installmentNumber)
  const lockedLines = ordered.filter((l) => l.locked)
  const editable = ordered.filter((l) => !l.locked)

  const lockedByNumber = new Map(storedLocked.map((c) => [c.installmentNumber, c]))
  let lockedInterest = new Decimal(0)
  for (const l of lockedLines) {
    const stored = lockedByNumber.get(l.installmentNumber)
    if (!stored || stored.principalComponent === '' || stored.interestComponent === '') {
      throw new Error(
        `EMI ${l.installmentNumber} has collections but no stored principal/interest split. Run the Capital Pool backfill first, then retry.`,
      )
    }
    lockedInterest = lockedInterest.plus(stored.interestComponent)
  }

  const remainingInterest = new Decimal(interestAmount).minus(lockedInterest)
  if (remainingInterest.isNegative()) {
    throw new Error('Interest already allocated to collected instalments exceeds the loan interest; schedule cannot be recomputed.')
  }

  const editableSplit = splitInstallmentPrincipalInterest(
    editable.map((l) => toMoney(l.installmentAmount)),
    toMoney(remainingInterest),
  )
  const editableByNumber = new Map(editable.map((l, i) => [l.installmentNumber, editableSplit[i]]))

  const result: SplitLine[] = ordered.map((l) => {
    if (l.locked) {
      const stored = lockedByNumber.get(l.installmentNumber) as StoredComponents
      return {
        installmentNumber: l.installmentNumber,
        installmentAmount: toMoney(l.installmentAmount),
        principalComponent: toMoney(stored.principalComponent),
        interestComponent: toMoney(stored.interestComponent),
      }
    }
    const s = editableByNumber.get(l.installmentNumber) as { principalComponent: Money; interestComponent: Money }
    return {
      installmentNumber: l.installmentNumber,
      installmentAmount: toMoney(l.installmentAmount),
      principalComponent: s.principalComponent,
      interestComponent: s.interestComponent,
    }
  })

  if (result.some((r) => new Decimal(r.principalComponent).isNegative())) {
    throw new Error('An edited amount is smaller than its share of interest, which would make its principal negative.')
  }
  if (sumMoney(result.map((r) => r.interestComponent)) !== toMoney(interestAmount)) {
    throw new Error('Interest components do not sum to the loan interest after the edit; refusing to continue.')
  }
  if (sumMoney(result.map((r) => r.principalComponent)) !== toMoney(loanAmount)) {
    throw new Error('Principal components do not sum to the loan amount after the edit; refusing to continue.')
  }
  return result
}

/** An instalment with any collection is locked: never editable and never rewritten. */
export function isInstallmentLocked(inst: Pick<LoanInstallmentRow, 'status' | 'amount_paid'>): boolean {
  return inst.status !== 'unpaid' || Number(inst.amount_paid) > 0
}

export const STALE_DRAFT_MESSAGE =
  'The loan schedule changed after this draft was created (for example a collection was recorded). Discard this draft and start a new one.'

/**
 * Throws STALE_DRAFT_MESSAGE unless the live loan and instalments still match what the draft was
 * taken from: same schedule version, same instalments, same due dates/amounts/amount_paid, and the
 * same locked set. Used by the service as an early check AND by both persistence implementations
 * inside their atomic apply, where it is the authoritative guard against a collection (or another
 * correction) landing between draft creation and confirm.
 *
 * `live` must be EVERY live instalment of the loan, not just the ones the draft still references --
 * a line can have been removed from the draft (addLine/removeLine), so the draft's own line count no
 * longer has to equal the loan's instalment count. Two things are still checked exactly:
 *  - every draft line that points at a real instalment (installment_id non-null) must still match
 *    that instalment's snapshot (due date/amount/amount_paid/locked) -- an added line has no
 *    installment_id yet and is skipped, since there is nothing live to compare it to.
 *  - every live instalment that now HAS a collection must still be represented in the draft -- a
 *    locked line can never be removed (removeLine refuses it), so one going missing only ever means
 *    a collection landed on it after the draft stopped tracking it.
 */
export function assertDraftMatchesLive(draft: ScheduleDraftRow, loan: LoanRow, live: LoanInstallmentRow[]): void {
  if ((loan.schedule_version ?? 1) !== draft.base_schedule_version) throw new Error(STALE_DRAFT_MESSAGE)
  const liveById = new Map(live.map((i) => [i.id, i]))
  for (const line of draft.lines) {
    if (line.installment_id === null) continue
    const row = liveById.get(line.installment_id)
    if (
      !row ||
      row.due_date !== line.base_due_date ||
      row.installment_amount !== line.base_installment_amount ||
      row.amount_paid !== line.base_amount_paid ||
      isInstallmentLocked(row) !== line.locked
    ) {
      throw new Error(STALE_DRAFT_MESSAGE)
    }
  }
  const draftInstallmentIds = new Set(draft.lines.map((l) => l.installment_id).filter((id): id is string => id !== null))
  for (const row of live) {
    if (isInstallmentLocked(row) && !draftInstallmentIds.has(row.id)) throw new Error(STALE_DRAFT_MESSAGE)
  }
}
