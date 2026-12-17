// Pending-collection reminders as pure functions: settings rules, "which reminder slot is it now", which installments are open
// collection tasks, their status, and the wording of the notification. The server job (src/server/reminders.ts) and the screens both call
// these, so the phone, the pending-tasks screen and the history can never disagree about what is pending.
import Decimal from 'decimal.js'
import { BUSINESS } from '../config/business'
import { sumMoney, toMoney, type Money } from '../engine/financialEngine'
import { isLiveLoan, isTransferredHistory } from './liveLoans'
import type { CustomerRow, LoanInstallmentRow, LoanRow, UserRole } from '../types/database.types'

// ---------- Settings ----------

export interface ReminderSettings {
  enabled: boolean
  /** First reminder of the day, "HH:MM" 24-hour, in the business time zone (Asia/Kolkata). */
  startTime: string
  /** No reminder is sent after this time. */
  endTime: string
  intervalMinutes: number
  /** Which roles receive reminders at all (each person can still opt out for themselves). */
  notifyManager: boolean
  notifyStaff: boolean
  notifyAdmin: boolean
}

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = { enabled: true, startTime: '08:00', endTime: '20:00', intervalMinutes: 60, notifyManager: true, notifyStaff: true, notifyAdmin: true }
export const MIN_INTERVAL_MINUTES = 15
export const MAX_INTERVAL_MINUTES = 240
/** How long after its scheduled time a slot may still be sent. The job polls every 15 minutes, so two missed polls still make the slot. */
export const SLOT_GRACE_MINUTES = 30

export const clockToMinutes = (hhmm: string): number | null => {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm)
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}
export const minutesToClock = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

/** Returns the problems with a settings object (empty = valid). Used by the server before saving and by the form before sending. */
export function reminderSettingsProblems(s: ReminderSettings): string[] {
  const problems: string[] = []
  const start = clockToMinutes(s.startTime)
  const end = clockToMinutes(s.endTime)
  if (start === null) problems.push('First reminder time must be a time such as 08:00.')
  if (end === null) problems.push('Last reminder time must be a time such as 20:00.')
  if (start !== null && end !== null && end < start) problems.push('The last reminder time must not be before the first reminder time.')
  if (!Number.isInteger(s.intervalMinutes) || s.intervalMinutes < MIN_INTERVAL_MINUTES || s.intervalMinutes > MAX_INTERVAL_MINUTES) problems.push(`The interval must be a whole number of minutes between ${MIN_INTERVAL_MINUTES} and ${MAX_INTERVAL_MINUTES}.`)
  return problems
}

// ---------- Time: which reminder slot is it? ----------

/** The calendar date and the minutes since local midnight of `now` in `timeZone` (wall clock, so it is right across DST changes too). */
export function localClock(now: Date, timeZone: string = BUSINESS.locale.timeZone): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00'
  return { date: `${get('year')}-${get('month')}-${get('day')}`, minutes: Number(get('hour')) * 60 + Number(get('minute')) }
}

export interface ReminderSlot {
  date: string
  /** 0 = the first reminder of the day. */
  index: number
  /** Scheduled time of this slot, minutes after local midnight. */
  atMinutes: number
  /** Unique per day and slot: the key every duplicate check hangs on. */
  key: string
}

/**
 * The reminder slot that `now` falls in, or null outside the daily window (before the first reminder or after the last one).
 * Slots are start, start+interval, start+2*interval ... up to and including the end time. The job may run more often than the interval (it is
 * polled every 15 minutes so a start time like 08:30 is honoured) and a slightly late run still belongs to the right slot, so each slot is sent once.
 */
export function currentSlot(s: ReminderSettings, now: Date, timeZone: string = BUSINESS.locale.timeZone): ReminderSlot | null {
  const start = clockToMinutes(s.startTime)
  const end = clockToMinutes(s.endTime)
  if (start === null || end === null || reminderSettingsProblems(s).length) return null
  const { date, minutes } = localClock(now, timeZone)
  if (minutes < start) return null
  const index = Math.floor((minutes - start) / s.intervalMinutes)
  const atMinutes = start + index * s.intervalMinutes
  if (atMinutes > end) return null
  // A run that is badly late (the platform was down) does not send a stale reminder an hour afterwards; the next slot carries on.
  if (minutes - atMinutes >= Math.min(s.intervalMinutes, SLOT_GRACE_MINUTES)) return null
  return { date, index, atMinutes, key: `${date}_${String(index).padStart(2, '0')}` }
}

/** The clock times of every reminder in a day, for the settings preview ("08:00, 09:00 ... 20:00"). */
export function slotTimes(s: ReminderSettings): string[] {
  const start = clockToMinutes(s.startTime)
  const end = clockToMinutes(s.endTime)
  if (start === null || end === null || reminderSettingsProblems(s).length) return []
  const out: string[] = []
  for (let t = start; t <= end; t += s.intervalMinutes) out.push(minutesToClock(t))
  return out
}

/** When the next reminder is due: today at the next slot time, else tomorrow's first one. Null when reminders are off or the settings are invalid. */
export function nextReminder(s: ReminderSettings, now: Date, timeZone: string = BUSINESS.locale.timeZone): { date: string; time: string; today: boolean } | null {
  if (!s.enabled) return null
  const times = slotTimes(s)
  if (!times.length) return null
  const { date, minutes } = localClock(now, timeZone)
  const later = times.find((t) => (clockToMinutes(t) as number) > minutes)
  if (later) return { date, time: later, today: true }
  const tomorrow = new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
  return { date: tomorrow, time: times[0], today: false }
}

// ---------- Collection tasks ----------

/** completed = fully paid; overdue = due date passed and still owed; partially_paid = part has been paid; pending = due and nothing paid yet. */
export type TaskStatus = 'pending' | 'partially_paid' | 'overdue' | 'completed'

export interface CollectionTask {
  /** The unique task id: the installment's own id (one installment = one task). */
  id: string
  /** Human code, e.g. LOAN-000012-03. */
  code: string
  loanId: string
  loanCode: string
  customerId: string
  customerCode: string
  customerName: string
  customerMobile: string
  installmentNumber: number
  dueDate: string
  /** The whole installment (what it was set at, before any payment). */
  installmentAmount: Money
  /** What is still owed on this installment (penalties are never part of it). */
  pendingAmount: Money
  paidAmount: Money
  status: TaskStatus
  /** Part of this installment has been paid (it can be overdue AND partly paid). */
  partlyPaid: boolean
  daysOverdue: number
}

export const taskCode = (loanCode: string, installmentNumber: number): string => `${loanCode}-${String(installmentNumber).padStart(2, '0')}`

export function taskStatus(i: Pick<LoanInstallmentRow, 'status' | 'remaining_amount' | 'amount_paid' | 'due_date'>, today: string): TaskStatus {
  if (i.status === 'paid' || new Decimal(i.remaining_amount).lte(0)) return 'completed'
  if (i.due_date < today) return 'overdue'
  if (new Decimal(i.amount_paid).gt(0)) return 'partially_paid'
  return 'pending'
}

/** One installment as a task (whatever its status, including completed). */
export function collectionTaskOf(i: LoanInstallmentRow, loan: LoanRow, customer: CustomerRow, today: string): CollectionTask {
  return {
    id: i.id, code: taskCode(loan.loan_code, i.installment_number), loanId: loan.id, loanCode: loan.loan_code, customerId: customer.id, customerCode: customer.customer_code, customerName: customer.name, customerMobile: customer.mobile,
    installmentNumber: i.installment_number, dueDate: i.due_date, installmentAmount: toMoney(i.installment_amount), pendingAmount: toMoney(i.remaining_amount), paidAmount: toMoney(i.amount_paid), status: taskStatus(i, today), partlyPaid: new Decimal(i.amount_paid).gt(0), daysOverdue: Math.max(0, daysBetween(i.due_date, today)),
  }
}

const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)

/**
 * Every collection task that is open as of `today`: an unpaid or partly paid installment that is due today or earlier, on a live loan of a
 * customer who is still on file, and not marked handled. `through` (default today) extends the list to installments due up to that date (the calendar looks ahead). A partly paid installment stays a task for what is still owed; a fully paid one is gone.
 */
export function openCollectionTasks(installments: LoanInstallmentRow[], loans: LoanRow[], customers: CustomerRow[], today: string, handledIds: ReadonlySet<string> = new Set(), through: string = today): CollectionTask[] {
  const loanById = new Map(loans.filter(isLiveLoan).map((l) => [l.id, l]))
  const customerById = new Map(customers.filter((c) => !c.deleted_at).map((c) => [c.id, c]))
  const tasks: CollectionTask[] = []
  for (const i of installments) {
    if (i.due_date > through || isTransferredHistory(i) || handledIds.has(i.id)) continue
    if (taskStatus(i, today) === 'completed') continue
    const loan = loanById.get(i.loan_id)
    const customer = loan ? customerById.get(loan.customer_id) : undefined
    if (!loan || !customer) continue
    tasks.push(collectionTaskOf(i, loan, customer, today))
  }
  return tasks.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.customerName.localeCompare(b.customerName) || a.installmentNumber - b.installmentNumber)
}

export interface TaskTotals { count: number; amount: Money; overdueCount: number; overdueAmount: Money; partlyPaidCount: number }
export function taskTotals(tasks: Pick<CollectionTask, 'pendingAmount' | 'status' | 'partlyPaid'>[]): TaskTotals {
  const overdue = tasks.filter((t) => t.status === 'overdue')
  return { count: tasks.length, amount: sumMoney(tasks.map((t) => t.pendingAmount)), overdueCount: overdue.length, overdueAmount: sumMoney(overdue.map((t) => t.pendingAmount)), partlyPaidCount: tasks.filter((t) => t.partlyPaid).length }
}

// ---------- Who gets reminded ----------

export function roleReceivesReminders(s: ReminderSettings, role: UserRole): boolean {
  return role === 'Manager' ? s.notifyManager : role === 'Staff' ? s.notifyStaff : s.notifyAdmin
}

// ---------- Wording ----------

/** 25000 -> "₹25,000"; 1234567.5 -> "₹12,34,567.50" (Indian grouping, paise only when there are some). Works on the exact money string. */
export function formatRupees(amount: string): string {
  const fixed = toMoney(amount)
  const [whole, paise] = fixed.split('.')
  const digits = whole.replace('-', '')
  const grouped = digits.length > 3 ? `${digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${digits.slice(-3)}` : digits
  return `${whole.startsWith('-') ? '-' : ''}₹${grouped}${paise && paise !== '00' ? `.${paise}` : ''}`
}

export const REMINDER_TITLE = 'Yavira Capital – Pending Collection Reminder'
export const PENDING_TASKS_URL = '/collections/pending'

/**
 * The notification text. Deliberately free of customer names and phone numbers: a lock screen is visible to anyone near the phone.
 * With exactly one task the loan code and installment number are added (they identify nothing on their own); everything else is one tap away after sign-in.
 */
export function buildReminderText(tasks: Pick<CollectionTask, 'pendingAmount' | 'loanCode' | 'installmentNumber'>[]): { title: string; body: string; count: number; amount: Money } {
  const totals = taskTotals(tasks.map((t) => ({ pendingAmount: t.pendingAmount, status: 'pending' as const, partlyPaid: false })))
  const lines = [`You have ${tasks.length} pending collection${tasks.length === 1 ? '' : 's'}.`]
  if (tasks.length === 1) lines.push(`${tasks[0].loanCode}, installment ${tasks[0].installmentNumber}`)
  lines.push(`Pending Amount: ${formatRupees(totals.amount)}`, 'Tap to view pending collection tasks.')
  return { title: REMINDER_TITLE, body: lines.join('\n'), count: tasks.length, amount: totals.amount }
}

/** Push-service errors that mean this token will never work again (uninstalled, permission revoked, expired): the device is removed. Anything else is retried next hour. */
const DEAD_TOKEN_CODES = new Set(['messaging/registration-token-not-registered', 'messaging/invalid-registration-token', 'messaging/invalid-argument', 'messaging/mismatched-credential', 'UNREGISTERED', 'INVALID_ARGUMENT'])
export const isDeadTokenError = (code: string | undefined): boolean => !!code && DEAD_TOKEN_CODES.has(code)
