import { describe, expect, it } from 'vitest'
import { formatDateDMY, formatDateRangeDMY, formatDateTimeDMY } from './date'

describe('formatDateDMY', () => {
  it('formats a calendar date as DD/MM/YYYY, never MM/DD or ISO', () => {
    expect(formatDateDMY('2026-09-01')).toBe('01/09/2026')
    expect(formatDateDMY('2026-09-27')).toBe('27/09/2026')
    expect(formatDateDMY('2026-01-15')).toBe('15/01/2026')
  })

  it('never round-trips through Date() -- immune to timezone shifts', () => {
    // A naive `new Date('2026-08-10').toLocaleDateString()` can print 09/08/2026 in a
    // negative-UTC-offset timezone. Splitting the string instead must always give the exact
    // stored calendar day back, regardless of the machine's local timezone.
    expect(formatDateDMY('2026-08-10')).toBe('10/08/2026')
  })

  it('falls back for null/undefined/empty/malformed input', () => {
    expect(formatDateDMY(null)).toBe('—')
    expect(formatDateDMY(undefined)).toBe('—')
    expect(formatDateDMY('')).toBe('—')
    expect(formatDateDMY('not-a-date')).toBe('—')
    expect(formatDateDMY(null, 'Not Set')).toBe('Not Set')
  })
})

describe('formatDateRangeDMY', () => {
  it('formats both ends as DD/MM/YYYY', () => {
    expect(formatDateRangeDMY('2026-08-06', '2027-02-06')).toBe('06/08/2026 – 06/02/2027')
  })
})

describe('formatDateTimeDMY', () => {
  it('formats the date portion as DD/MM/YYYY regardless of locale, with a local time', () => {
    const formatted = formatDateTimeDMY('2026-09-27T11:32:00.000Z')
    expect(formatted).toMatch(/^27\/09\/2026, \d{1,2}:\d{2}\s?(am|pm)$/i)
  })

  it('falls back for null/undefined/empty/malformed input', () => {
    expect(formatDateTimeDMY(null)).toBe('—')
    expect(formatDateTimeDMY('')).toBe('—')
    expect(formatDateTimeDMY('garbage')).toBe('—')
  })
})
