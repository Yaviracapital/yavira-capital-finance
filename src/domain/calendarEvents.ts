// What a collection task looks like as a Google Calendar event, as pure functions: the settings rules, the unique event id, the event
// content (and a hash of it, so unchanged events cost no API call) and what happens to an event when its task is completed.
import { BUSINESS } from '../config/business'
import { clockToMinutes, formatRupees, minutesToClock, type CollectionTask } from './reminders'

// ---------- Settings ----------

export interface CalendarSettings {
  /** Master switch: when off, nothing is created or changed in anyone's calendar. */
  enabled: boolean
  /** Tasks due up to this many days ahead get an event (overdue tasks always do). */
  lookaheadDays: number
  /** What happens to the event when its task is paid in full: keep it, marked as collected, or delete it. */
  completedPolicy: 'mark' | 'delete'
  /** Start time of the event on the due date, "HH:MM" India time. */
  eventTime: string
  eventMinutes: number
}
export const DEFAULT_CALENDAR_SETTINGS: CalendarSettings = { enabled: true, lookaheadDays: 7, completedPolicy: 'mark', eventTime: '09:00', eventMinutes: 30 }
export const MAX_LOOKAHEAD_DAYS = 60
export const REMINDER_CHOICES: { minutes: number | null; label: string }[] = [
  { minutes: null, label: 'No reminder' }, { minutes: 10, label: '10 minutes before' }, { minutes: 30, label: '30 minutes before' }, { minutes: 60, label: '1 hour before' }, { minutes: 120, label: '2 hours before' }, { minutes: 1440, label: '1 day before' },
]
export const DEFAULT_REMINDER_MINUTES = 30

export function calendarSettingsProblems(s: CalendarSettings): string[] {
  const problems: string[] = []
  const start = clockToMinutes(s.eventTime)
  if (start === null) problems.push('Event time must be a time such as 09:00.')
  if (!Number.isInteger(s.lookaheadDays) || s.lookaheadDays < 0 || s.lookaheadDays > MAX_LOOKAHEAD_DAYS) problems.push(`Look-ahead must be a whole number of days from 0 to ${MAX_LOOKAHEAD_DAYS}.`)
  if (!Number.isInteger(s.eventMinutes) || s.eventMinutes < 15 || s.eventMinutes > 240) problems.push('Event length must be between 15 and 240 minutes.')
  else if (start !== null && start + s.eventMinutes > 24 * 60 - 1) problems.push('The event must end before midnight.')
  if (s.completedPolicy !== 'mark' && s.completedPolicy !== 'delete') problems.push('Choose what happens to a collected event.')
  return problems
}
export const isValidReminder = (m: unknown): m is number | null => m === null || (typeof m === 'number' && REMINDER_CHOICES.some((c) => c.minutes === m))

// ---------- Event content ----------

export const EVENT_TITLE = 'Yavira Capital – Customer Collection Due'
export const taskLink = (appUrl: string, taskId: string): string => `${appUrl.replace(/\/$/, '')}/collections/pending?task=${encodeURIComponent(taskId)}`

export type EventPhase = 'open' | 'collected' | 'settled'
export interface EventInput {
  task: CollectionTask
  phase: EventPhase
  settings: CalendarSettings
  appUrl: string
  /** Name of the person whose calendar this is. */
  ownerName: string
  reminderMinutes: number | null
  userId: string
}

const dmy = (iso: string): string => { const [y, m, d] = iso.split('-'); return `${d} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m) - 1]} ${y}` }
const addMinutes = (hhmm: string, add: number): string => minutesToClock((clockToMinutes(hhmm) as number) + add)

/** The Google Calendar event body (also what is hashed). No attendees, so Google never e-mails anyone. */
export function buildEventBody(input: EventInput) {
  const { task, phase, settings, appUrl } = input
  const status = phase === 'collected' ? 'Collected in full' : phase === 'settled' ? 'Settled: reminders stopped' : task.status === 'overdue' ? `OVERDUE by ${task.daysOverdue} day${task.daysOverdue === 1 ? '' : 's'}${task.partlyPaid ? ', partly paid' : ''}` : task.partlyPaid ? 'Partly paid' : 'Due'
  const title = phase === 'collected' ? `✔ Collected – ${EVENT_TITLE}` : phase === 'settled' ? `✔ Settled – ${EVENT_TITLE}` : EVENT_TITLE
  const lines = [
    `Customer: ${task.customerName}`,
    `Customer ID: ${task.customerCode}`,
    `Loan reference: ${task.loanCode}`,
    `Installment number: ${task.installmentNumber}`,
    `Due amount: ${formatRupees(phase === 'open' ? task.pendingAmount : task.installmentAmount)}${phase === 'open' && task.partlyPaid ? ` (installment ${formatRupees(task.installmentAmount)}, already paid ${formatRupees(task.paidAmount)})` : ''}`,
    `Due date: ${dmy(task.dueDate)}`,
    `Status: ${status}`,
    `Calendar of: ${input.ownerName}`,
    `Collection task ID: ${task.id} (${task.code})`,
    '',
    `Open in Yavira Capital: ${taskLink(appUrl, task.id)}`,
    '',
    'Kept up to date automatically by Yavira Capital. Changes made here are not saved back.',
  ]
  const startTime = settings.eventTime
  return {
    summary: title,
    description: lines.join('\n'),
    start: { dateTime: `${task.dueDate}T${startTime}:00`, timeZone: BUSINESS.locale.timeZone },
    end: { dateTime: `${task.dueDate}T${addMinutes(startTime, settings.eventMinutes)}:00`, timeZone: BUSINESS.locale.timeZone },
    reminders: { useDefault: false, overrides: input.reminderMinutes === null ? [] : [{ method: 'popup', minutes: input.reminderMinutes }] },
    colorId: phase === 'open' ? (task.status === 'overdue' ? '11' : '5') : '10', // tomato when overdue, banana (marigold-like) when due, basil when done
    visibility: 'private', // anyone the calendar is shared with sees only "busy"
    transparency: 'transparent', // does not block the person's availability
    source: { title: 'Yavira Capital', url: taskLink(appUrl, task.id) },
    extendedProperties: { private: { yaviraTask: task.id, yaviraUser: input.userId } },
  }
}
export type EventBody = ReturnType<typeof buildEventBody>
