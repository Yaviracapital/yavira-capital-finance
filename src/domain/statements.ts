// Loan and customer statements as plain data. Every figure is a stored field or an exact decimal sum of stored fields:
// nothing is re-derived from the loan terms, so a statement always agrees with the loan page and the receipts.
import Decimal from 'decimal.js'
import { classifyInstallment, type InstallmentBucket } from '../engine/collectionCalendarEngine'
import { calculateOutstanding, sumMoney, toMoney, type Money } from '../engine/financialEngine'
import { BRAND } from '../config/brand'
import { formatINR } from '../utils/currency'
import { formatDateDMY } from '../utils/date'
import { isLiveLoan } from './liveLoans'
import type { CollectionRow, CustomerRow, LoanInstallmentRow, LoanRow } from '../types/database.types'

export interface StatementInstallment {
  id: string
  number: number
  dueDate: string
  amount: Money
  paid: Money
  remaining: Money
  penalty: Money
  bucket: InstallmentBucket
  partial: boolean
}

export interface LoanStatement {
  loan: LoanRow
  asOf: string
  installments: StatementInstallment[]
  payments: CollectionRow[]
  totalRepayment: Money
  collected: Money
  outstanding: Money
  /** Remaining balance on installments already past due. */
  overdue: Money
  overdueCount: number
  /** Manual late fees: shown for information, never part of outstanding (decision B-5). */
  penalties: Money
  nextDue: { date: string; amount: Money } | null
}

export function buildLoanStatement(loan: LoanRow, installments: LoanInstallmentRow[], collections: CollectionRow[], asOf: string): LoanStatement {
  const rows: StatementInstallment[] = [...installments]
    .sort((a, b) => a.installment_number - b.installment_number)
    .map((i) => {
      const { bucket, partial } = classifyInstallment(i, asOf)
      return { id: i.id, number: i.installment_number, dueDate: i.due_date, amount: toMoney(i.installment_amount), paid: toMoney(i.amount_paid), remaining: toMoney(i.remaining_amount), penalty: toMoney(i.penalty_amount ?? '0'), bucket, partial }
    })
  const collected = sumMoney(rows.map((r) => r.paid))
  const late = rows.filter((r) => r.bucket === 'overdue')
  const next = rows.filter((r) => r.bucket !== 'collected' && r.bucket !== 'overdue').sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0]
  return {
    loan, asOf, installments: rows,
    payments: collections.filter((c) => !c.deleted_at).sort((a, b) => a.payment_date.localeCompare(b.payment_date) || a.created_at.localeCompare(b.created_at)),
    totalRepayment: toMoney(loan.total_repayment), collected, outstanding: calculateOutstanding(toMoney(loan.total_repayment), collected),
    overdue: sumMoney(late.map((r) => r.remaining)), overdueCount: late.length, penalties: sumMoney(rows.map((r) => r.penalty)),
    nextDue: next ? { date: next.dueDate, amount: next.remaining } : null,
  }
}

export interface CustomerStatement {
  customer: CustomerRow
  asOf: string
  loans: LoanStatement[]
  /** Every live payment across the customer's loans, oldest first. */
  payments: (CollectionRow & { loanCode: string })[]
  totalRepayment: Money
  collected: Money
  outstanding: Money
  overdue: Money
}

export function buildCustomerStatement(customer: CustomerRow, loans: LoanRow[], installments: LoanInstallmentRow[], collections: CollectionRow[], asOf: string): CustomerStatement {
  const statements = loans
    .filter((l) => !l.deleted_at && l.customer_id === customer.id)
    .sort((a, b) => a.loan_issue_date.localeCompare(b.loan_issue_date) || a.loan_code.localeCompare(b.loan_code))
    .map((l) => buildLoanStatement(l, installments.filter((i) => i.loan_id === l.id), collections.filter((c) => c.loan_id === l.id), asOf))
  const code = new Map(statements.map((s) => [s.loan.id, s.loan.loan_code]))
  // Loans rolled into a consolidation stay listed (and their real payments stay in the payment list) but their balances are on the new loan: only live loans are totalled.
  const live = statements.filter((s) => isLiveLoan(s.loan))
  return {
    customer, asOf, loans: statements,
    payments: statements.flatMap((s) => s.payments).map((p) => ({ ...p, loanCode: code.get(p.loan_id) ?? '' })).sort((a, b) => a.payment_date.localeCompare(b.payment_date) || a.created_at.localeCompare(b.created_at)),
    totalRepayment: sumMoney(live.map((s) => s.totalRepayment)), collected: sumMoney(live.map((s) => s.collected)),
    outstanding: sumMoney(live.map((s) => s.outstanding)), overdue: sumMoney(live.map((s) => s.overdue)),
  }
}

/** Plain-text statement for WhatsApp: the same figures as the printed page, nothing more. */
export function buildLoanStatementMessage(s: LoanStatement, customerName: string): string {
  return [
    `Dear ${customerName},`,
    '',
    `Here is your loan statement from ${BRAND.appName} as of ${formatDateDMY(s.asOf)}.`,
    '',
    `Loan: ${s.loan.loan_code}`,
    `Total repayment: ${formatINR(s.totalRepayment)}`,
    `Paid so far: ${formatINR(s.collected)}`,
    `Balance to pay: ${formatINR(s.outstanding)}`,
    ...(new Decimal(s.overdue).greaterThan(0) ? [`Overdue now: ${formatINR(s.overdue)} (${s.overdueCount} instalment${s.overdueCount === 1 ? '' : 's'})`] : []),
    ...(s.nextDue ? [`Next instalment: ${formatINR(s.nextDue.amount)} on ${formatDateDMY(s.nextDue.date)}`] : ['All instalments are paid. Thank you!']),
    '',
    'Thank you.',
  ].join('\n')
}

export function buildCustomerStatementMessage(s: CustomerStatement): string {
  return [
    `Dear ${s.customer.name},`,
    '',
    `Here is your account summary from ${BRAND.appName} as of ${formatDateDMY(s.asOf)}.`,
    '',
    ...s.loans.map((l) => `${l.loan.loan_code}: paid ${formatINR(l.collected)} of ${formatINR(l.totalRepayment)}, balance ${formatINR(l.outstanding)}`),
    '',
    `Total balance to pay: ${formatINR(s.outstanding)}`,
    ...(new Decimal(s.overdue).greaterThan(0) ? [`Overdue now: ${formatINR(s.overdue)}`] : []),
    '',
    'Thank you.',
  ].join('\n')
}
