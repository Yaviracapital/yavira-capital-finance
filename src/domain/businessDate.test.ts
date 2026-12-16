import { describe, expect, it } from 'vitest'
import { todayInBusinessZone } from './businessDate'

describe('todayInBusinessZone (IST)', () => {
  it('rolls over to the next day at 18:30 UTC (00:00 IST), not at UTC midnight', () => {
    expect(todayInBusinessZone(new Date('2026-12-15T18:29:59Z'))).toBe('2026-12-15')
    expect(todayInBusinessZone(new Date('2026-12-15T18:30:00Z'))).toBe('2026-12-16')
  })
  it('handles month and year boundaries', () => {
    expect(todayInBusinessZone(new Date('2026-12-31T20:00:00Z'))).toBe('2027-01-01')
    expect(todayInBusinessZone(new Date('2027-02-28T19:00:00Z'))).toBe('2027-03-01')
  })
  it('honours an explicit time zone', () => {
    expect(todayInBusinessZone(new Date('2026-12-15T23:00:00Z'), 'UTC')).toBe('2026-12-15')
  })
})
