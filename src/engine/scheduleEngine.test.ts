import { describe, expect, it } from 'vitest'
import { isRealISODate, isValidAmount, splitScheduleAfterEdit, validateScheduleLines } from './scheduleEngine'

const line = (n: number, dueDate: string, installmentAmount: string, locked = false) => ({
  installmentNumber: n,
  dueDate,
  installmentAmount,
  locked,
})

describe('isRealISODate / isValidAmount', () => {
  it('rejects dates that do not exist instead of rolling them forward', () => {
    expect(isRealISODate('2026-02-28')).toBe(true)
    expect(isRealISODate('2028-02-29')).toBe(true)
    expect(isRealISODate('2026-02-29')).toBe(false)
    expect(isRealISODate('2026-02-30')).toBe(false)
    expect(isRealISODate('2026-04-31')).toBe(false)
    expect(isRealISODate('')).toBe(false)
    expect(isRealISODate('26-01-01')).toBe(false)
  })

  it('accepts only positive amounts with at most 2 decimals', () => {
    expect(isValidAmount('100')).toBe(true)
    expect(isValidAmount('100.50')).toBe(true)
    expect(isValidAmount('100.505')).toBe(false)
    expect(isValidAmount('0')).toBe(false)
    expect(isValidAmount('-5')).toBe(false)
    expect(isValidAmount('abc')).toBe(false)
    expect(isValidAmount('')).toBe(false)
  })
})

describe('validateScheduleLines', () => {
  const ok = [line(1, '2026-01-31', '500.00'), line(2, '2026-02-28', '500.00'), line(3, '2026-03-31', '500.00')]

  it('passes a valid, chronological schedule that sums exactly to the total', () => {
    const v = validateScheduleLines(ok, '1500.00')
    expect(v.ok).toBe(true)
    expect(v.scheduleTotal).toBe('1500.00')
    expect(v.difference).toBe('0.00')
  })

  it('blocks a duplicate due date', () => {
    const v = validateScheduleLines([ok[0], line(2, '2026-01-31', '500.00'), ok[2]], '1500.00')
    expect(v.ok).toBe(false)
    expect(v.issues.map((i) => i.code)).toContain('duplicate_date')
  })

  it('blocks dates out of chronological order', () => {
    const v = validateScheduleLines([ok[0], line(2, '2026-04-30', '500.00'), line(3, '2026-03-31', '500.00')], '1500.00')
    expect(v.issues.some((i) => i.code === 'out_of_order' && i.installmentNumber === 3)).toBe(true)
  })

  it('blocks an invalid date such as 30 Feb and a blank date', () => {
    const v = validateScheduleLines([ok[0], line(2, '2026-02-30', '500.00'), line(3, '', '500.00')], '1500.00')
    expect(v.issues.filter((i) => i.code === 'invalid_date').map((i) => i.installmentNumber)).toEqual([2, 3])
  })

  it('reports a total mismatch with the exact difference and never redistributes it', () => {
    const v = validateScheduleLines([ok[0], line(2, '2026-02-28', '499.99'), ok[2]], '1500.00')
    expect(v.ok).toBe(false)
    expect(v.scheduleTotal).toBe('1499.99')
    expect(v.difference).toBe('-0.01')
    expect(v.issues.some((i) => i.code === 'total_mismatch')).toBe(true)
  })

  it('does not cascade ordering errors from a single bad date', () => {
    const v = validateScheduleLines([ok[0], line(2, 'nonsense', '500.00'), ok[2]], '1500.00')
    expect(v.issues.map((i) => i.code)).toEqual(['invalid_date'])
  })
})

describe('splitScheduleAfterEdit', () => {
  it('matches the creation-time split exactly for a schedule with nothing locked', () => {
    const lines = [line(1, '2026-01-01', '350.00'), line(2, '2026-02-01', '350.00'), line(3, '2026-03-01', '300.00')]
    const split = splitScheduleAfterEdit(lines, '900.00', '100.00', [])
    expect(split.reduce((a, s) => a + Number(s.interestComponent), 0)).toBeCloseTo(100, 2)
    expect(split.reduce((a, s) => a + Number(s.principalComponent), 0)).toBeCloseTo(900, 2)
  })

  it('keeps locked components untouched and splits only the remaining interest across editable lines', () => {
    const lines = [line(1, '2026-01-01', '350.00', true), line(2, '2026-02-01', '400.00'), line(3, '2026-03-01', '250.00')]
    const split = splitScheduleAfterEdit(lines, '900.00', '100.00', [
      { installmentNumber: 1, principalComponent: '315.00', interestComponent: '35.00' },
    ])
    expect(split[0]).toMatchObject({ principalComponent: '315.00', interestComponent: '35.00' })
    expect(Number(split[1].interestComponent) + Number(split[2].interestComponent)).toBeCloseTo(65, 2)
  })

  it('refuses to guess when a locked line has no stored principal/interest split', () => {
    const lines = [line(1, '2026-01-01', '350.00', true), line(2, '2026-02-01', '650.00')]
    expect(() =>
      splitScheduleAfterEdit(lines, '900.00', '100.00', [{ installmentNumber: 1, principalComponent: '', interestComponent: '' }]),
    ).toThrow(/no stored principal\/interest split/)
  })
})
