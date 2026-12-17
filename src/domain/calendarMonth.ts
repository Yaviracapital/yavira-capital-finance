// The month view of the Collection Calendar as plain data. Every date shown is a STORED installment due date (nothing is
// regenerated here); all sums go through the engine's exact-decimal helpers.
import { buildMonthGrid, dayStatus, monthBounds, summarizeInstallments, type CalendarDay, type DayStatus, type InstallmentTotals } from '../engine/collectionCalendarEngine'
import { isLiveLoan, isTransferredHistory } from './liveLoans'
import type { CustomerRow, LoanInstallmentRow, LoanRow } from '../types/database.types'

export interface CalendarEntry {
  installment: LoanInstallmentRow
  loan: LoanRow
  customer: CustomerRow | undefined
}

export interface DayCell extends CalendarDay {
  totals: InstallmentTotals
  status: DayStatus
}

export interface CalendarModel {
  weeks: DayCell[][]
  month: InstallmentTotals
  /** Entries by ISO date, customers A-Z then loan code, for the day panel. */
  byDate: Map<string, CalendarEntry[]>
}

export function buildCalendarModel(month: string, installments: LoanInstallmentRow[], loans: LoanRow[], customers: CustomerRow[], today: string): CalendarModel {
  const { from, to } = monthBounds(month)
  const loanById = new Map(loans.filter(isLiveLoan).map((l) => [l.id, l]))
  const customerById = new Map(customers.map((c) => [c.id, c]))
  const entries: CalendarEntry[] = installments
    .filter((i) => i.due_date >= from && i.due_date <= to && loanById.has(i.loan_id) && !isTransferredHistory(i))
    .map((installment) => {
      const loan = loanById.get(installment.loan_id) as LoanRow
      return { installment, loan, customer: customerById.get(loan.customer_id) }
    })
    .sort((a, b) => (a.customer?.name ?? '').localeCompare(b.customer?.name ?? '') || a.loan.loan_code.localeCompare(b.loan.loan_code) || a.installment.installment_number - b.installment.installment_number)

  const byDate = new Map<string, CalendarEntry[]>()
  for (const e of entries) byDate.set(e.installment.due_date, [...(byDate.get(e.installment.due_date) ?? []), e])

  const weeks = buildMonthGrid(month).map((week) =>
    week.map((day) => {
      const dayEntries = day.inMonth ? byDate.get(day.date) ?? [] : []
      const totals = summarizeInstallments(dayEntries.map((e) => e.installment), today)
      return { ...day, totals, status: dayStatus(totals) }
    }),
  )
  return { weeks, month: summarizeInstallments(entries.map((e) => e.installment), today), byDate }
}

/** The date to open first: today when it is in the month, otherwise the first date with something due, otherwise the 1st. */
export function defaultSelectedDate(month: string, model: CalendarModel, today: string): string {
  if (today.slice(0, 7) === month) return today
  const first = [...model.byDate.keys()].sort()[0]
  return first ?? `${month}-01`
}
