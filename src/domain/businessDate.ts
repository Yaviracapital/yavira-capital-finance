// "Today" for business logic (overdue, due today, payment default date) is the BUSINESS day in the business time zone
// (decision G-1: fixed IST), never the device's clock and never UTC. IM Enterprises used the device's own time zone, so
// a wrong-clock phone or a server in UTC could compute a different overdue set. Server commands and the browser both call this.
import { BUSINESS } from '../config/business'

/** "YYYY-MM-DD" of `now` in the business time zone. */
export function todayInBusinessZone(now: Date = new Date(), timeZone: string = BUSINESS.locale.timeZone): string {
  // The 'en-CA' locale formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}
