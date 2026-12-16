import { describe, expect, it } from 'vitest'
import { businessDayStartUtc, todayInBusinessZone } from './businessDate'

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

describe('businessDayStartUtc', () => {
  it('IST days start at 18:30 UTC the previous evening', () => {
    expect(businessDayStartUtc('2027-02-10').toISOString()).toBe('2027-02-09T18:30:00.000Z')
    expect(businessDayStartUtc('2027-01-01').toISOString()).toBe('2026-12-31T18:30:00.000Z')
  })
  it('is the inverse of todayInBusinessZone at the boundary', () => {
    const start = businessDayStartUtc('2027-03-01')
    expect(todayInBusinessZone(new Date(start.getTime() - 1))).toBe('2027-02-28')
    expect(todayInBusinessZone(start)).toBe('2027-03-01')
  })
  it('handles UTC and negative offsets', () => {
    expect(businessDayStartUtc('2027-02-10', 'UTC').toISOString()).toBe('2027-02-10T00:00:00.000Z')
    expect(businessDayStartUtc('2027-02-10', 'America/New_York').toISOString()).toBe('2027-02-10T05:00:00.000Z')
  })
})
