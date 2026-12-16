// "Send via WhatsApp" -- opens the user's own WhatsApp (WhatsApp Web on desktop, the WhatsApp
// app on mobile via its standard click-to-chat deep link) with a pre-filled message. This is
// NOT a WhatsApp integration: there is no API call, no stored contact list, and nothing is sent
// automatically -- the person using the app still has to pick a contact and press Send inside
// WhatsApp itself. See WhatsAppShareButton.tsx for the reusable button, used on the Create User
// success screen, Collection detail, Receipt view, and Loan detail pages.

import { BRAND } from '../config/brand'
import { formatINR } from './currency'
import { formatDateDMY } from './date'
import { collectionListLine, fullMonthOf, groupByCustomer, orderForList, ordinal, summarizeDueRows, type DueRow, type ListOrder } from '../engine/dueMessageEngine'

export interface LoginDetailsMessageInput {
  name: string
  loginId: string
  role: string
  setupCode: string
  appLink: string
}

/** Builds the exact share message -- every value is passed in from the freshly created user,
 *  never hard-coded. */
export function buildLoginDetailsMessage(input: LoginDetailsMessageInput): string {
  return [
    `Welcome to ${BRAND.name}.`,
    '',
    'Your application login details are:',
    '',
    'Application Link:',
    input.appLink,
    '',
    'Name:',
    input.name,
    '',
    'Login ID:',
    input.loginId,
    '',
    'Role:',
    input.role,
    '',
    'Setup Code:',
    input.setupCode,
    '',
    'Please use the above details to access the application.',
    '',
    'Thank you.',
  ].join('\n')
}

export interface CollectionMessageInput {
  customerName: string
  loanCode: string
  receiptNumber: string
  paymentAmount: string
  paymentDate: string
  paymentMode: string
  outstanding: string
}

/** Sent right after recording a payment -- see CollectionDetailPage.tsx. */
export function buildCollectionMessage(input: CollectionMessageInput): string {
  return [
    `Payment Received - ${BRAND.appName}`,
    '',
    `Customer: ${input.customerName}`,
    `Loan ID: ${input.loanCode}`,
    `Receipt No: ${input.receiptNumber}`,
    '',
    `Payment Amount: ${formatINR(input.paymentAmount)}`,
    `Payment Date: ${formatDateDMY(input.paymentDate)}`,
    `Payment Mode: ${input.paymentMode}`,
    '',
    `Outstanding Balance: ${formatINR(input.outstanding)}`,
    '',
    'Thank you for your payment.',
  ].join('\n')
}

export interface ReceiptMessageInput {
  receiptNumber: string
  customerName: string
  loanCode: string
  paymentDate: string
  paymentAmount: string
  paymentMode: string
  previousOutstanding: string
  currentOutstanding: string
}

/** Sent from the printable Receipt view -- see ReceiptViewPage.tsx. */
export function buildReceiptMessage(input: ReceiptMessageInput): string {
  return [
    `Payment Receipt - ${BRAND.appName}`,
    '',
    `Receipt No: ${input.receiptNumber}`,
    `Customer: ${input.customerName}`,
    `Loan ID: ${input.loanCode}`,
    `Payment Date: ${formatDateDMY(input.paymentDate)}`,
    `Payment Amount: ${formatINR(input.paymentAmount)}`,
    `Payment Mode: ${input.paymentMode}`,
    '',
    `Previous Outstanding: ${formatINR(input.previousOutstanding)}`,
    `Current Outstanding: ${formatINR(input.currentOutstanding)}`,
    '',
    'Thank you.',
  ].join('\n')
}

export interface LoanCreatedMessageInput {
  customerName: string
  loanCode: string
  loanAmount: string
  interestAmount: string
  totalRepayment: string
  numberOfInstallments: number
  repaymentFrequency: string
  startDate: string
  endDate: string
}

/** Sent from the Loan detail page -- see LoanDetailPage.tsx. */
export function buildLoanCreatedMessage(input: LoanCreatedMessageInput): string {
  return [
    `New Loan Created - ${BRAND.appName}`,
    '',
    `Customer: ${input.customerName}`,
    `Loan ID: ${input.loanCode}`,
    '',
    `Loan Amount: ${formatINR(input.loanAmount)}`,
    `Interest Amount: ${formatINR(input.interestAmount)}`,
    `Total Repayment: ${formatINR(input.totalRepayment)}`,
    '',
    `Number of Installments: ${input.numberOfInstallments}`,
    `Repayment Frequency: ${input.repaymentFrequency}`,
    `Start Date: ${formatDateDMY(input.startDate)}`,
    `End Date: ${formatDateDMY(input.endDate)}`,
    '',
    'Thank you.',
  ].join('\n')
}

export interface OverdueSummaryItemInput {
  loanCode: string
  customerName: string
  /** From the Customer record via the loan -- shown as "Not Available" when a customer has none. */
  customerMobile: string | null
  installmentNumber: number
  dueDate: string
  installmentAmount: string
  remainingAmount: string
  status: string
}

/** "14/08/2026" -- the app-wide DD/MM/YYYY convention, used throughout the Manager-facing
 *  overdue summary. */
function formatDisplayDate(isoDate: string): string {
  return formatDateDMY(isoDate)
}

/** Renders a 1-based index as keycap emoji digits (1️⃣, 2️⃣, ..., 1️⃣0️⃣, ...) -- built digit by
 *  digit so it never runs out past 9, unlike a fixed lookup table of single emoji. */
function keycapNumber(n: number): string {
  return String(n)
    .split('')
    .map((digit) => `${digit}️⃣`)
    .join('')
}

/**
 * One consolidated summary of every overdue installment, for the Manager to work from -- never
 * sent to individual customers, and never sent automatically (see WhatsAppShareButton: the user
 * still picks the Manager's chat and presses Send themselves). See OverdueReportPage.tsx.
 */
export function buildOverdueSummaryMessage(items: OverdueSummaryItemInput[]): string {
  if (items.length === 0) return 'No overdue installments.'

  const dueDates = [...items.map((i) => i.dueDate)].sort()
  const totalPendingAmount = items.reduce((sum, i) => sum + Number(i.remainingAmount), 0).toFixed(2)

  const lines: string[] = [
    '*OVERDUE INSTALLMENTS - MANAGER SUMMARY*',
    `Overdue Period: ${formatDisplayDate(dueDates[0])} - ${formatDisplayDate(dueDates[dueDates.length - 1])}`,
    '',
  ]

  items.forEach((item, idx) => {
    lines.push(
      `${keycapNumber(idx + 1)} *Loan ID:* ${item.loanCode}`,
      `👤 Customer: ${item.customerName}`,
      `📞 Contact: ${item.customerMobile ?? 'Not Available'}`,
      `🔢 EMI No.: ${item.installmentNumber}`,
      `📅 Due Date: ${formatDisplayDate(item.dueDate)}`,
      `💰 EMI Amount: ${formatINR(item.installmentAmount)}`,
      `💰 Pending Amount: ${formatINR(item.remainingAmount)}`,
      `⚠️ Status: ${item.status.toUpperCase()}`,
      '',
    )
  })

  lines.push('------------------------', `Total Overdue Installments: ${items.length}`, `Total Pending Amount: ${formatINR(totalPendingAmount)}`)

  return lines.join('\n')
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** "2026-11-04" -> "4th November 2026". */
function formatLongDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map(Number)
  return `${ordinal(day)} ${MONTH_NAMES[month - 1]} ${year}`
}

/** "4th Oct" -- the short date used inside a multi-day reminder. */
function formatShortDate(isoDate: string): string {
  const [, month, day] = isoDate.split('-').map(Number)
  return `${ordinal(day)} ${MONTH_NAMES[month - 1].slice(0, 3)}`
}

/** One instalment line. In a multi-day reminder the due date leads the line so each customer's block reads in date order. */
function dueLine(row: DueRow, withDate: boolean): string {
  const status = row.bucket === 'overdue' ? ' | overdue' : ''
  const partPaid = row.partial ? ' (balance after part payment)' : ''
  const date = withDate ? `${formatShortDate(row.dueDate)} | ` : ''
  return `${date}Loan #${row.loanOrdinal} (${row.loanCode}) | ${ordinal(row.emiNumber)} due | ${formatINR(row.dueAmount)}${partPaid}${status}`
}

function periodLabel(from: string, to: string): string {
  return from === to ? formatLongDate(from) : `${formatLongDate(from)} to ${formatLongDate(to)}`
}

/**
 * One reminder for a due date, or for a From-To period, grouped by customer -- the Due Messages view's main
 * preview. Meant to be copied or sent to whoever follows up the collections (never sent automatically; the
 * person still picks the chat and presses Send -- see openWhatsAppShare).
 */
export function buildDueReminderMessage(rows: DueRow[], from: string, to: string = from): string {
  if (rows.length === 0) return from === to ? 'No due entries for the selected date.' : 'No due entries for the selected period.'
  const multiDay = from !== to
  const lines: string[] = [`*${BRAND.appName} – ${periodLabel(from, to)} Due Reminder*`, '']
  for (const group of groupByCustomer(rows)) {
    lines.push(`*${group.customerName}*`)
    for (const row of group.rows) lines.push(dueLine(row, multiDay))
    lines.push('')
  }
  const summary = summarizeDueRows(rows)
  lines.push(`Total due entries: ${summary.count}`, `Total due amount: ${formatINR(summary.total)}`)
  return lines.join('\n')
}

/**
 * The compact collection list for a day, period or whole month -- one numbered line per instalment still due:
 *   1.(01/01)04th - Elohim - 2L
 * i.e. (customer's loan no. / repayment no.) due date - customer (short name when set) - amount still due. Ordered by repayment
 * number (default) or by due date. Same send-it-yourself rules as every other message here.
 */
export function buildCollectionListMessage(rows: DueRow[], from: string, to: string = from, order: ListOrder = 'repayment'): string {
  if (rows.length === 0) return from === to ? 'No due entries for the selected date.' : 'No due entries for the selected period.'
  const month = fullMonthOf(from, to)
  const title = month ? `${MONTH_NAMES[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}` : periodLabel(from, to)
  const ordered = orderForList(rows, order)
  const withMonth = from.slice(0, 7) !== to.slice(0, 7)
  const summary = summarizeDueRows(rows)
  return [
    `*${BRAND.appName} – ${title} Collection Due List*`,
    '',
    ...ordered.map((row, i) => collectionListLine(row, i, withMonth)),
    '',
    `Total entries: ${summary.count}`,
    `Total due amount: ${formatINR(summary.total)}`,
  ].join('\n')
}

/** The same reminder addressed to ONE customer, for sending to that customer's own chat. */
export function buildCustomerDueMessage(customerName: string, rows: DueRow[], from: string, today: string, to: string = from): string {
  if (rows.length === 0) return from === to ? 'No due entries for the selected date.' : 'No due entries for the selected period.'
  const multiDay = from !== to
  // "were due" only when the whole period is behind us, "fall due" only when none of it is.
  const verb = to < today ? 'were' : from >= today ? 'fall' : 'are'
  const summary = summarizeDueRows(rows)
  return [
    `Dear ${customerName},`,
    '',
    `This is a reminder from ${BRAND.appName}. The following instalment${rows.length === 1 ? '' : 's'} ${verb} due ${from === to ? 'on' : 'between'} ${periodLabel(from, to).replace(' to ', ' and ')}:`,
    '',
    ...rows.map((r) => dueLine(r, multiDay)),
    '',
    `Total due: ${formatINR(summary.total)}`,
    '',
    to < today ? 'Kindly arrange the payment at the earliest.' : 'Kindly arrange the payment on or before the due date.',
    '',
    'Thank you.',
  ].join('\n')
}

/** Customers are stored with a plain 10-digit Indian mobile number; WhatsApp's click-to-chat link needs the
 *  country code, so add 91 to a bare 10-digit number and leave anything already longer as it is. */
export function toWhatsAppPhone(mobile: string | null | undefined): string | null {
  const digits = (mobile ?? '').replace(/[^\d]/g, '')
  if (!digits) return null
  return digits.length === 10 ? `91${digits}` : digits
}

/**
 * WhatsApp's standard "click to chat" link. With no phone number, wa.me opens WhatsApp
 * (Web or the app) with the message ready to forward to any contact the person picks --
 * the normal WhatsApp contact-selection flow, never something this app controls. If the
 * profile happens to have a phone number, that's used instead so it opens directly to that
 * chat, still requiring a manual Send.
 */
export function buildWhatsAppShareUrl(message: string, phone?: string | null): string {
  const digitsOnly = phone?.replace(/[^\d]/g, '')
  const base = digitsOnly ? `https://wa.me/${digitsOnly}` : 'https://wa.me/'
  return `${base}?text=${encodeURIComponent(message)}`
}

/**
 * Opens the WhatsApp share link in a new tab/window. Returns false if the browser blocked the
 * popup (the one failure this code can actually detect) so the caller can show a fallback
 * message -- there's no reliable way from JS to detect "WhatsApp isn't installed," and the
 * standard wa.me link already degrades gracefully on its own (falls back to WhatsApp Web, or a
 * WhatsApp download page) without this app doing anything special.
 */
export function openWhatsAppShare(message: string, phone?: string | null): boolean {
  try {
    const url = buildWhatsAppShareUrl(message, phone)
    const win = window.open(url, '_blank', 'noopener,noreferrer')
    return win != null
  } catch {
    return false
  }
}
