import { calculateOutstanding, determineLoanStatus, sumMoney } from '../engine/financialEngine'
import type { LoanInstallmentRow, LoanRow, LoanStatus } from '../types/database.types'

/** A brand-new loan is always active (same rule as IM's createLoanStatus, which the Yavira services call through here). */
export function createLoanStatusValue(): LoanStatus {
  return 'active'
}

/**
 * The status a loan should have given its installments, as of the business day `today`. Terminal statuses
 * (cancelled/consolidated, reserved by the engine but never set by Yavira) are never derived.
 * Identical in meaning to IM's nextLoanStatus; `today` is passed in so the server uses the business-zone date.
 */
export function nextLoanStatus(loan: Pick<LoanRow, 'status' | 'total_repayment'>, installments: Pick<LoanInstallmentRow, 'amount_paid' | 'due_date' | 'status'>[], today: string): LoanStatus {
  if (loan.status === 'cancelled' || loan.status === 'consolidated') return loan.status
  const outstanding = calculateOutstanding(loan.total_repayment, sumMoney(installments.map((i) => i.amount_paid)))
  return determineLoanStatus(outstanding, installments.some((i) => i.due_date < today && i.status !== 'paid'))
}
