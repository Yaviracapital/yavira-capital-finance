// The ONLY place user-facing dates are formatted for display anywhere in this app -- every
// page/component must call these instead of rendering a raw stored date string or reaching for
// toLocaleDateString()/toISOString() itself, so the display format can never drift screen to
// screen. This is display-only: every calculation, sort, filter, and comparison in the app
// continues to work directly off the stored ISO strings (financialEngine.ts, capitalEngine.ts,
// and every repository/service), which this file never touches.
//
// Two distinct kinds of stored date value exist in this schema, and each needs its own function:
//   - A pure calendar date ("business date"), stored as "YYYY-MM-DD" with no time component --
//     due_date, payment_date, loan_issue_date, start_date, end_date, joining_date, expense_date,
//     a capital ledger row's date, a partner transaction's date, a date filter's value, etc.
//     These must NEVER go through `new Date(...)`: parsing "2026-08-10" with the Date
//     constructor treats it as UTC midnight, and re-reading it back out via a
//     timezone-converting method in a browser west of UTC (e.g. US timezones) can print the
//     previous day -- silently shifting a real business date. Splitting the string is the only
//     safe way to reformat it without ever touching a timezone.
//   - A true instant, stored as a full ISO timestamp with a time component -- created_at,
//     updated_at, approved_at, deleted_at, last_login_at. These genuinely represent "when did
//     this happen" in real time, so converting to the viewer's local time zone for display is
//     correct (not a bug) -- these go through formatDateTimeDMY, which does use a real Date
//     object, deliberately.

/** "2026-08-10" -> { year: '2026', month: '08', day: '10' }, or null if not a plain calendar
 *  date string (e.g. already empty, or a full timestamp that slipped in by mistake). */
function splitCalendarDate(value: string): { year: string; month: string; day: string } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value)
  if (!match) return null
  return { year: match[1], month: match[2], day: match[3] }
}

/** "2026-08-10" -> "10/08/2026". Never parses through `Date` -- see file header. Returns
 *  `fallback` (default "—") for null/undefined/empty/unparseable input, so a call site can
 *  render this directly without its own null check. */
export function formatDateDMY(value: string | null | undefined, fallback = '—'): string {
  if (!value) return fallback
  const parts = splitCalendarDate(value)
  if (!parts) return fallback
  return `${parts.day}/${parts.month}/${parts.year}`
}

/** Formats a full ISO timestamp (created_at/updated_at/approved_at/...) as "10/08/2026, 5:02 pm"
 *  -- date portion always DD/MM/YYYY regardless of the viewer's browser/OS locale (never
 *  `toLocaleDateString`, whose output format depends on that locale), time portion in the
 *  viewer's local time since a timestamp is a real instant, not a fixed calendar date. */
export function formatDateTimeDMY(value: string | null | undefined, fallback = '—'): string {
  if (!value) return fallback
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return fallback
  const day = String(date.getDate()).padStart(2, '0')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const year = date.getFullYear()
  const time = date.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true })
  return `${day}/${month}/${year}, ${time}`
}

/** A date RANGE, e.g. "10/08/2026 – 10/02/2027" (loan start_date/end_date). */
export function formatDateRangeDMY(start: string | null | undefined, end: string | null | undefined, fallback = '—'): string {
  return `${formatDateDMY(start, fallback)} – ${formatDateDMY(end, fallback)}`
}

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** "2026-11-02" -> "Monday". Read from the calendar date itself (UTC), never through a local-time Date, so it cannot shift by timezone. */
export function weekdayName(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  return WEEKDAY_NAMES[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] ?? ''
}
