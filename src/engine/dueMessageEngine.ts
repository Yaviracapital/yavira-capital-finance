// Pure functions behind the Collection Calendar's "Due Messages" view: which instalments make up a
// date's reminder, how a customer's loans are numbered, and the totals shown beside the message.
// Reads what the calendar already loaded -- never generates a schedule and never writes anything.

import Decimal from 'decimal.js'
import { toMoney, type Money } from './financialEngine'
import { monthBounds, shiftMonth, type InstallmentBucket } from './collectionCalendarEngine'

export { customerLoanOrdinals } from './customerLoanNumberEngine'

/** The slice of a calendar entry this view needs (CalendarEntry satisfies it structurally). */
export interface DueEntryInput {
  installment: {
    id: string
    due_date: string
    installment_number: number
    remaining_amount: string
  }
  loan: { id: string; loan_code: string; customer_id: string; number_of_installments: number }
  customer: { id: string; name: string; shortName?: string | null; mobile: string } | undefined
  bucket: InstallmentBucket
  partial: boolean
}

export interface DueRow {
  id: string
  customerId: string
  customerName: string
  /** The customer's Short Name when they have one, else their full name -- what compact lists print. */
  customerShortName: string
  /** True only when a Short Name was actually set (drives the "add a short name" hint). */
  hasShortName: boolean
  customerMobile: string
  loanId: string
  loanCode: string
  /** 1-based position of this loan among the customer's own loans ("Loan #2"). */
  loanOrdinal: number
  /** EMI number within its loan ("4th due"). */
  emiNumber: number
  emiCount: number
  dueDate: string
  /** What is still owed on this instalment (remaining_amount), not the scheduled amount. */
  dueAmount: Money
  bucket: InstallmentBucket
  partial: boolean
}

/** 1 -> "1st", 2 -> "2nd", 11 -> "11th", 23 -> "23rd". */
export function ordinal(n: number): string {
  const mod100 = n % 100
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`
}

/** Instalments that still owe money, as reminder rows. A fully collected instalment is never part of
 *  a reminder -- nobody should be messaged about a payment already made. */
export function buildDueRows(entries: DueEntryInput[], loanOrdinals: ReadonlyMap<string, number>): DueRow[] {
  return entries
    .filter((e) => e.bucket !== 'collected')
    .map((e) => ({
      id: e.installment.id,
      customerId: e.loan.customer_id,
      customerName: e.customer?.name ?? 'Unknown customer',
      customerShortName: e.customer?.shortName?.trim() || e.customer?.name || 'Unknown customer',
      hasShortName: Boolean(e.customer?.shortName?.trim()),
      customerMobile: e.customer?.mobile ?? '',
      loanId: e.loan.id,
      loanCode: e.loan.loan_code,
      loanOrdinal: loanOrdinals.get(e.loan.id) ?? 1,
      emiNumber: e.installment.installment_number,
      emiCount: e.loan.number_of_installments,
      dueDate: e.installment.due_date,
      dueAmount: toMoney(e.installment.remaining_amount),
      bucket: e.bucket,
      partial: e.partial,
    }))
    .sort(
      (a, b) =>
        a.dueDate.localeCompare(b.dueDate) ||
        a.customerName.localeCompare(b.customerName) ||
        a.loanCode.localeCompare(b.loanCode, undefined, { numeric: true }) ||
        a.emiNumber - b.emiNumber,
    )
}

export function datesWithDues(rows: DueRow[]): string[] {
  return [...new Set(rows.map((r) => r.dueDate))].sort()
}

export interface DueFilters {
  /** Inclusive range; the same value for both is a single day. */
  from: string
  to: string
  customerId?: string
  search?: string
}

export function filterDueRows(rows: DueRow[], filters: DueFilters): DueRow[] {
  const q = (filters.search ?? '').trim().toLowerCase()
  return rows.filter(
    (r) =>
      r.dueDate >= filters.from &&
      r.dueDate <= filters.to &&
      (!filters.customerId || r.customerId === filters.customerId) &&
      (!q || [r.customerName, r.loanCode, r.customerMobile, `loan #${r.loanOrdinal}`].some((v) => v.toLowerCase().includes(q))),
  )
}

export type RangePreset = 'today' | 'next7' | 'thisMonth' | 'nextMonth'

function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

/** The quick ranges offered beside the From/To pickers. */
export function presetRange(preset: RangePreset, today: string): { from: string; to: string } {
  const month = today.slice(0, 7)
  switch (preset) {
    case 'today':
      return { from: today, to: today }
    case 'next7':
      return { from: today, to: addDays(today, 6) }
    case 'thisMonth': {
      const { from, to } = monthBounds(month)
      return { from, to }
    }
    case 'nextMonth': {
      const { from, to } = monthBounds(shiftMonth(month, 1))
      return { from, to }
    }
  }
}

/** A From/To pair always in order (a "to" before the "from" is swapped, never silently dropped). */
export function normalizeRange(a: string, b: string): { from: string; to: string } {
  return a <= b ? { from: a, to: b } : { from: b, to: a }
}

export interface DueSummary {
  count: number
  customers: number
  total: Money
}

export function summarizeDueRows(rows: DueRow[]): DueSummary {
  return {
    count: rows.length,
    customers: new Set(rows.map((r) => r.customerId)).size,
    total: toMoney(rows.reduce((sum, r) => sum.plus(r.dueAmount), new Decimal(0))),
  }
}

/** Rows grouped per customer, in customer-name order -- the shape every message is written in. */
export function groupByCustomer(rows: DueRow[]): { customerId: string; customerName: string; customerMobile: string; rows: DueRow[]; total: Money }[] {
  const groups = new Map<string, DueRow[]>()
  for (const row of rows) {
    const list = groups.get(row.customerId) ?? []
    list.push(row)
    groups.set(row.customerId, list)
  }
  return [...groups.values()]
    .map((list) => ({
      customerId: list[0].customerId,
      customerName: list[0].customerName,
      customerMobile: list[0].customerMobile,
      rows: list,
      total: summarizeDueRows(list).total,
    }))
    .sort((a, b) => a.customerName.localeCompare(b.customerName))
}

// ---- compact "collection list" format --------------------------------------------------------------

export type ListOrder = 'repayment' | 'date'

const pad2 = (n: number) => String(n).padStart(2, '0')

/** "01st", "02nd", "11th", "21st" -- the repayment number as the collection list writes it. */
export function paddedOrdinal(n: number): string {
  const suffix = ordinal(n).replace(/^\d+/, '')
  return `${pad2(n)}${suffix}`
}

/** 1,21,90,000 -- Indian digit grouping for a whole-rupee figure. */
function groupIndian(n: number): string {
  const s = String(Math.trunc(Math.abs(n)))
  if (s.length <= 3) return s
  let head = s.slice(0, -3)
  const parts: string[] = []
  while (head.length > 2) {
    parts.unshift(head.slice(-2))
    head = head.slice(0, -2)
  }
  if (head) parts.unshift(head)
  return [...parts, s.slice(-3)].join(',')
}

/**
 * The collection list's amount shorthand: whole lakhs ("2L"), quarter steps as decimals ("2.5L", "2.25L", "2.75L"),
 * any other whole-thousand remainder as "+Nk" ("5L+20k"), and the full Indian-grouped figure when it is not a whole
 * number of thousands ("3,12,500"). Below one lakh: whole thousands as "50k", otherwise the full figure. Rupees only: paise are dropped.
 */
export function formatShortAmount(amount: Money): string {
  const rupees = new Decimal(amount).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber()
  const lakhs = Math.floor(rupees / 100000)
  const rest = rupees % 100000
  if (rest === 0) return `${lakhs}L`
  if (lakhs > 0 && (rest === 25000 || rest === 50000 || rest === 75000)) return `${lakhs + rest / 100000}L`
  if (rest % 1000 === 0) return lakhs > 0 ? `${lakhs}L+${rest / 1000}k` : `${rest / 1000}k`
  return groupIndian(rupees)
}

/** Rows in the order a collection list is read: by repayment number (default) or by due date; ties fall back to the other
 *  key, then the customer, so the list is the same every time it is built. */
export function orderForList(rows: DueRow[], order: ListOrder): DueRow[] {
  const byName = (a: DueRow, b: DueRow) => a.customerShortName.localeCompare(b.customerShortName) || a.loanOrdinal - b.loanOrdinal
  return [...rows].sort((a, b) =>
    order === 'repayment'
      ? a.emiNumber - b.emiNumber || a.dueDate.localeCompare(b.dueDate) || byName(a, b)
      : a.dueDate.localeCompare(b.dueDate) || a.emiNumber - b.emiNumber || byName(a, b),
  )
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "(01/01)04th - ELOHIM TRANSPORT - 2L": (customer's loan no. / repayment (EMI) no.) due date - customer - amount still
 *  due. The due date is the day of the month with its suffix ("04th"); when the period spans more than one month the short
 *  month follows it -- "04th Nov" -- so the day stays unambiguous. */
export function collectionListLine(row: DueRow, index: number, withMonth: boolean): string {
  const day = paddedOrdinal(Number(row.dueDate.slice(8)))
  const date = withMonth ? `${day} ${SHORT_MONTHS[Number(row.dueDate.slice(5, 7)) - 1]}` : day
  return `${index + 1}.(${pad2(row.loanOrdinal)}/${pad2(row.emiNumber)})${date} - ${row.customerShortName} - ${formatShortAmount(row.dueAmount)}`
}

/** "YYYY-MM" when From-To is exactly one whole calendar month (1st to last day), else null -- lets the list title say
 *  "November 2026" instead of "1st November 2026 to 30th November 2026". */
export function fullMonthOf(from: string, to: string): string | null {
  const month = from.slice(0, 7)
  const bounds = monthBounds(month)
  return bounds.from === from && bounds.to === to ? month : null
}
