// The numbers behind each report, as plain rows. Pure functions over already-loaded records (tested); pages only render and export them.
// Outstanding is the sum of REMAINING amounts of a loan's open (unpaid/partial) installments, which equals total repayment minus
// collections (financialEngine.calculateOutstanding) because the installment amounts add up to the total; the tests pin that equivalence.
// Reading only OPEN installments keeps report cost proportional to what is still owed, not to all history.
import Decimal from 'decimal.js'
import { determineLoanStatus, sumMoney, toMoney, type Money } from '../engine/financialEngine'
import { isLiveLoan } from './liveLoans'
import type { CollectionRow, CustomerRow, ExpenseCategoryRow, ExpenseRow, LoanInstallmentRow, LoanRow, LoanStatus, PaymentMode, ProfileRow } from '../types/database.types'

type Open = Pick<LoanInstallmentRow, 'id' | 'loan_id' | 'installment_number' | 'due_date' | 'remaining_amount' | 'amount_paid' | 'status'>

export function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000)
}

export interface LoanReportRow {
  loanId: string
  loanCode: string
  customerId: string
  customerName: string
  customerMobile: string
  issueDate: string
  loanAmount: Money
  interestAmount: Money
  totalRepayment: Money
  collected: Money
  outstanding: Money
  overdueAmount: Money
  nextDue: string | null
  status: LoanStatus
}

export function buildLoanReport(loans: LoanRow[], customers: CustomerRow[], open: Open[], today: string): LoanReportRow[] {
  const byCustomer = new Map(customers.map((c) => [c.id, c]))
  const openByLoan = new Map<string, Open[]>()
  for (const i of open) openByLoan.set(i.loan_id, [...(openByLoan.get(i.loan_id) ?? []), i])
  return loans.filter(isLiveLoan).map((loan) => {
    const items = openByLoan.get(loan.id) ?? []
    const outstanding = sumMoney(items.map((i) => i.remaining_amount))
    const overdueItems = items.filter((i) => i.due_date < today)
    const status: LoanStatus = loan.status === 'cancelled' || loan.status === 'consolidated' ? loan.status : determineLoanStatus(outstanding, overdueItems.length > 0)
    const customer = byCustomer.get(loan.customer_id)
    return {
      loanId: loan.id, loanCode: loan.loan_code, customerId: loan.customer_id, customerName: customer?.name ?? 'Unknown customer', customerMobile: customer?.mobile ?? '',
      issueDate: loan.loan_issue_date, loanAmount: loan.loan_amount, interestAmount: loan.interest_amount, totalRepayment: loan.total_repayment,
      collected: toMoney(new Decimal(loan.total_repayment).minus(outstanding)),
      outstanding, overdueAmount: sumMoney(overdueItems.map((i) => i.remaining_amount)),
      nextDue: items.length ? items.map((i) => i.due_date).sort()[0] : null, status,
    }
  }).sort((a, b) => b.loanCode.localeCompare(a.loanCode))
}

export interface DueRow {
  installmentId: string
  loanId: string
  loanCode: string
  customerId: string
  customerName: string
  customerMobile: string
  installmentNumber: number
  installmentCount: number
  dueDate: string
  remaining: Money
  daysOverdue: number
  partlyPaid: boolean
}

export type DueFilter = { kind: 'overdue' } | { kind: 'range'; from: string; to: string }

export function buildDueRows(open: Open[], loans: LoanRow[], customers: CustomerRow[], today: string, filter: DueFilter): DueRow[] {
  const loanById = new Map(loans.filter(isLiveLoan).map((l) => [l.id, l]))
  const customerById = new Map(customers.map((c) => [c.id, c]))
  return open
    .filter((i) => loanById.has(i.loan_id) && (filter.kind === 'overdue' ? i.due_date < today : i.due_date >= filter.from && i.due_date <= filter.to))
    .map((i) => {
      const loan = loanById.get(i.loan_id) as LoanRow
      const customer = customerById.get(loan.customer_id)
      return {
        installmentId: i.id, loanId: loan.id, loanCode: loan.loan_code, customerId: loan.customer_id, customerName: customer?.name ?? 'Unknown customer', customerMobile: customer?.mobile ?? '',
        installmentNumber: i.installment_number, installmentCount: loan.number_of_installments, dueDate: i.due_date, remaining: toMoney(i.remaining_amount),
        daysOverdue: Math.max(0, daysBetween(i.due_date, today)), partlyPaid: new Decimal(i.amount_paid).greaterThan(0),
      }
    })
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.customerName.localeCompare(b.customerName) || a.loanCode.localeCompare(b.loanCode))
}

export interface CustomerReportRow {
  customerId: string
  code: string
  name: string
  mobile: string
  loanCount: number
  loanAmount: Money
  totalRepayment: Money
  collected: Money
  outstanding: Money
  overdueAmount: Money
}

export function buildCustomerReport(customers: CustomerRow[], loanRows: LoanReportRow[]): CustomerReportRow[] {
  return customers.filter((c) => !c.deleted_at).map((c) => {
    const mine = loanRows.filter((l) => l.customerId === c.id)
    return {
      customerId: c.id, code: c.customer_code, name: c.name, mobile: c.mobile, loanCount: mine.length,
      loanAmount: sumMoney(mine.map((l) => l.loanAmount)), totalRepayment: sumMoney(mine.map((l) => l.totalRepayment)),
      collected: sumMoney(mine.map((l) => l.collected)), outstanding: sumMoney(mine.map((l) => l.outstanding)), overdueAmount: sumMoney(mine.map((l) => l.overdueAmount)),
    }
  }).sort((a, b) => new Decimal(b.outstanding).comparedTo(a.outstanding) || a.name.localeCompare(b.name))
}

export interface PaymentReportRow {
  collectionId: string
  receiptNumber: string
  date: string
  customerName: string
  loanCode: string
  amount: Money
  mode: PaymentMode
  collectedBy: string
}

export function buildPaymentRows(collections: CollectionRow[], customers: CustomerRow[], loans: LoanRow[], users: ProfileRow[], filter: { mode?: PaymentMode | '' }): PaymentReportRow[] {
  const customerName = new Map(customers.map((c) => [c.id, c.name]))
  const loanCode = new Map(loans.map((l) => [l.id, l.loan_code]))
  const userName = new Map(users.map((u) => [u.id, u.full_name]))
  return collections
    .filter((c) => !c.deleted_at && (!filter.mode || c.payment_mode === filter.mode))
    .map((c) => ({
      collectionId: c.id, receiptNumber: c.receipt_number, date: c.payment_date, customerName: customerName.get(c.customer_id) ?? 'Unknown customer',
      loanCode: loanCode.get(c.loan_id) ?? '—', amount: toMoney(c.payment_amount), mode: c.payment_mode, collectedBy: c.collector_id ? userName.get(c.collector_id) ?? 'Unknown user' : '—',
    }))
    .sort((a, b) => b.date.localeCompare(a.date) || b.receiptNumber.localeCompare(a.receiptNumber))
}

export interface ExpenseReport {
  total: Money
  byCategory: { categoryId: string; name: string; count: number; amount: Money }[]
  rows: { id: string; date: string; category: string; description: string; mode: PaymentMode; amount: Money }[]
}

export function buildExpenseReport(expenses: ExpenseRow[], categories: ExpenseCategoryRow[]): ExpenseReport {
  const names = new Map(categories.map((c) => [c.id, c.name]))
  const live = expenses.filter((e) => !e.deleted_at)
  const groups = new Map<string, ExpenseRow[]>()
  for (const e of live) groups.set(e.category_id, [...(groups.get(e.category_id) ?? []), e])
  return {
    total: sumMoney(live.map((e) => e.amount)),
    byCategory: [...groups.entries()].map(([categoryId, items]) => ({ categoryId, name: names.get(categoryId) ?? 'Unknown category', count: items.length, amount: sumMoney(items.map((e) => e.amount)) })).sort((a, b) => new Decimal(b.amount).comparedTo(a.amount)),
    rows: live.map((e) => ({ id: e.id, date: e.expense_date, category: names.get(e.category_id) ?? 'Unknown category', description: e.description ?? '', mode: e.payment_mode, amount: toMoney(e.amount) })).sort((a, b) => b.date.localeCompare(a.date)),
  }
}
