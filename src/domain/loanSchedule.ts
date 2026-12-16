// Turns loan terms into the schedule (due dates + installment amounts) that gets stored. A direct port of IM Enterprises'
// buildNewLoanSchedule, composed ONLY from the byte-identical engines (no new formula). Used by the browser to PREVIEW
// and by the server to re-derive and VALIDATE exactly what the browser previewed, so a stale or tampered preview
// can never create an invalid schedule.
import {
  calculateTotalRepayment,
  generateInstallmentAmounts,
  generateRepaymentSchedule,
  toMoney,
  validateInstallmentAmounts,
  MAX_SCHEDULE_INSTALLMENTS,
  type Money,
} from '../engine/financialEngine'
import { validateScheduleLines } from '../engine/scheduleEngine'
import { BUSINESS } from '../config/business'
import type { RepaymentFrequency } from '../types/database.types'

export interface LoanTerms {
  loanAmount: Money
  interestAmount: Money
  numberOfInstallments: number
  repaymentFrequency: RepaymentFrequency
  customFrequencyDays?: number
  monthlyPaymentDates?: number[]
  startDate: string
  /** Optional manual schedule edited in the preview (same length as numberOfInstallments). */
  scheduleOverride?: { dueDates: string[]; installmentAmounts: Money[] }
  /** Optional manual amounts with generated dates. */
  installmentAmounts?: Money[]
}

export interface BuiltSchedule {
  loanAmount: Money
  interestAmount: Money
  totalRepayment: Money
  installmentAmounts: Money[]
  dueDates: string[]
}

export function assertOfferedFrequency(frequency: RepaymentFrequency): void {
  if (!(BUSINESS.offeredFrequencies as readonly string[]).includes(frequency)) {
    throw new Error(`Repayment frequency "${frequency}" is not offered.`)
  }
}

export function buildLoanSchedule(input: LoanTerms): BuiltSchedule {
  assertOfferedFrequency(input.repaymentFrequency)
  if (!Number.isInteger(input.numberOfInstallments) || input.numberOfInstallments < 1 || input.numberOfInstallments > Math.min(MAX_SCHEDULE_INSTALLMENTS, BUSINESS.limits.maxInstallments)) {
    throw new Error(`Number of installments must be a whole number from 1 to ${BUSINESS.limits.maxInstallments}.`)
  }
  const loanAmount = toMoney(input.loanAmount)
  const interestAmount = toMoney(input.interestAmount)
  const totalRepayment = calculateTotalRepayment(loanAmount, interestAmount)

  if (input.scheduleOverride) {
    const { dueDates, installmentAmounts } = input.scheduleOverride
    if (dueDates.length !== input.numberOfInstallments || installmentAmounts.length !== input.numberOfInstallments) {
      throw new Error('Provide exactly one due date and one amount per installment.')
    }
    const amounts = installmentAmounts.map((a) => toMoney(a))
    validateInstallmentAmounts(totalRepayment, amounts)
    const validation = validateScheduleLines(
      dueDates.map((dueDate, i) => ({ installmentNumber: i + 1, dueDate, installmentAmount: amounts[i], locked: false })),
      totalRepayment,
    )
    if (!validation.ok) throw new Error(validation.issues.map((i) => i.message).join(' '))
    return { loanAmount, interestAmount, totalRepayment, installmentAmounts: amounts, dueDates }
  }

  let installmentAmounts: Money[]
  if (input.installmentAmounts) {
    if (input.installmentAmounts.length !== input.numberOfInstallments) throw new Error('Provide exactly one installment amount per installment.')
    installmentAmounts = input.installmentAmounts.map((a) => toMoney(a))
    validateInstallmentAmounts(totalRepayment, installmentAmounts)
  } else {
    installmentAmounts = generateInstallmentAmounts(totalRepayment, input.numberOfInstallments)
  }
  const dueDates = generateRepaymentSchedule({
    startDate: input.startDate,
    numberOfInstallments: input.numberOfInstallments,
    frequency: input.repaymentFrequency,
    customIntervalDays: input.customFrequencyDays,
    monthlyPaymentDates: input.monthlyPaymentDates,
  })
  return { loanAmount, interestAmount, totalRepayment, installmentAmounts, dueDates }
}
