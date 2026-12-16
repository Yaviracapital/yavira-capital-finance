// Pure functions behind the Collection Calendar's monthly "Repayment Collection Report" view. Everything is
// derived from the same stored loan_installments rows the calendar itself uses, so the report's totals can
// never disagree with the calendar's summary cards; the only extra input is the live payment records
// (for the payment-mode split). Nothing here reads or writes anything, and nothing re-derives a schedule.

import Decimal from 'decimal.js'
import { toMoney, type Money } from './financialEngine'
import { summarizeInstallments, type InstallmentTotals } from './collectionCalendarEngine'
import type { LoanInstallmentRow, PaymentMode } from '../types/database.types'
import { COLLECTION_PAYMENT_MODES, PAYMENT_MODE_LABEL } from './paymentModes'

type ReportInstallment = Pick<LoanInstallmentRow, 'id' | 'due_date' | 'status' | 'amount_paid' | 'installment_amount' | 'remaining_amount'>

export interface ReportEntry {
  installment: ReportInstallment
  customerId: string
  customerName: string
}

/** The only fields of a payment record the report needs. */
export interface ReportPayment {
  installment_id: string
  payment_amount: string
  payment_mode: PaymentMode
}

export interface ModeRow {
  mode: PaymentMode
  label: string
  payments: number
  amount: Money
}

export interface FollowUpRow {
  customerId: string
  customerName: string
  /** Unpaid due dates (ISO), earliest first, one per instalment-day. */
  dueDates: string[]
  entryCount: number
  /** Remaining balance across this customer's unpaid instalments (part-paid ones count what is left). */
  amount: Money
}

export interface CollectionReport {
  totals: InstallmentTotals
  /** scheduled - collected: what is still to be collected, past due or not (= pending + overdue). */
  notCollected: Money
  notCollectedCount: number
  /** collected / scheduled as a percentage with 2 decimals ("85.72"); "0.00" when nothing is scheduled. */
  collectionRatePercent: string
  modes: ModeRow[]
  modesTotal: { payments: number; amount: Money }
  /** Collected money that no payment record backs (collected - sum of the mode rows); shown as its own line
   *  only when non-zero, so the mode table always adds up to the Collected figure instead of hiding a gap. */
  notItemised: Money
  followUp: FollowUpRow[]
}

export function buildCollectionReport(entries: ReportEntry[], payments: ReportPayment[], today: string): CollectionReport {
  const totals = summarizeInstallments(entries.map((e) => e.installment), today)
  const scheduled = new Decimal(totals.scheduled)
  const collected = new Decimal(totals.collected)
  const rate = scheduled.isZero() ? new Decimal(0) : collected.div(scheduled).times(100)

  const unpaid = entries.filter((e) => e.installment.status !== 'paid' && new Decimal(e.installment.remaining_amount || '0').greaterThan(0))
  const unpaidAmount = unpaid.reduce((t, e) => t.plus(e.installment.remaining_amount), new Decimal(0))

  const ids = new Set(entries.map((e) => e.installment.id))
  const byMode = new Map<PaymentMode, { payments: number; amount: Decimal }>()
  for (const p of payments) {
    if (!ids.has(p.installment_id)) continue
    const row = byMode.get(p.payment_mode) ?? { payments: 0, amount: new Decimal(0) }
    row.payments++
    row.amount = row.amount.plus(p.payment_amount)
    byMode.set(p.payment_mode, row)
  }
  const modes: ModeRow[] = COLLECTION_PAYMENT_MODES.filter((m) => byMode.has(m)).map((mode) => ({
    mode,
    label: PAYMENT_MODE_LABEL[mode],
    payments: byMode.get(mode)!.payments,
    amount: toMoney(byMode.get(mode)!.amount),
  }))
  const modesAmount = modes.reduce((t, m) => t.plus(m.amount), new Decimal(0))

  const byCustomer = new Map<string, { name: string; dates: Set<string>; count: number; amount: Decimal }>()
  for (const e of unpaid) {
    const row = byCustomer.get(e.customerId) ?? { name: e.customerName, dates: new Set<string>(), count: 0, amount: new Decimal(0) }
    row.dates.add(e.installment.due_date)
    row.count++
    row.amount = row.amount.plus(e.installment.remaining_amount)
    byCustomer.set(e.customerId, row)
  }
  const followUp: FollowUpRow[] = [...byCustomer.entries()]
    .map(([customerId, r]) => ({ customerId, customerName: r.name, dueDates: [...r.dates].sort(), entryCount: r.count, amount: toMoney(r.amount) }))
    .sort((a, b) => a.dueDates[0].localeCompare(b.dueDates[0]) || a.customerName.localeCompare(b.customerName))

  return {
    totals,
    notCollected: toMoney(unpaidAmount),
    notCollectedCount: unpaid.length,
    collectionRatePercent: rate.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
    modes,
    modesTotal: { payments: modes.reduce((t, m) => t + m.payments, 0), amount: toMoney(modesAmount) },
    notItemised: toMoney(collected.minus(modesAmount)),
    followUp,
  }
}

/** "2026-10-04" -> "04th", "2026-10-31" -> "31st": the day of the month with its ordinal suffix, as the
 *  report lists due dates (the month is the report's own). */
export function formatDueDayOrdinal(isoDate: string): string {
  const day = Number(isoDate.slice(8, 10))
  const suffix = day % 100 >= 11 && day % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[day % 10] ?? 'th'
  return `${String(day).padStart(2, '0')}${suffix}`
}
