// "Today" for business logic (overdue, due today, payment default date) is the BUSINESS day in the business time zone
// (decision G-1: fixed IST), never the device's clock and never UTC. IM Enterprises used the device's own time zone, so
// a wrong-clock phone or a server in UTC could compute a different overdue set. Server commands and the browser both call this.
import { BUSINESS } from '../config/business'

/** "YYYY-MM-DD" of `now` in the business time zone. */
export function todayInBusinessZone(now: Date = new Date(), timeZone: string = BUSINESS.locale.timeZone): string {
  // The 'en-CA' locale formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

/**
 * The UTC instant at which business day `date` begins in the business time zone (e.g. 2027-02-10 starts at 2027-02-09T18:30:00Z in IST).
 * Used to turn a date range chosen on screen into bounds for timestamp queries (audit log). Exact for zones without a DST change at midnight (IST).
 */
export function businessDayStartUtc(date: string, timeZone: string = BUSINESS.locale.timeZone): Date {
  const guess = new Date(`${date}T00:00:00Z`)
  const label = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' }).formatToParts(guess).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT'
  const m = /GMT(?:([+-])(\d{1,2})(?::(\d{2}))?)?/.exec(label)
  const minutes = m && m[1] ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) : 0
  return new Date(guess.getTime() - minutes * 60_000)
}
