import { describe, expect, it } from 'vitest'
import { buildEmiSchedule, cadenceLabel, dueRuleText, ordinal, repeatingMonthDays, shortWeekday } from './emiSchedule'

// The sample borrower copy: 12 twice-monthly EMIs, Jan-Jun 2027, 8 x 42,500 then 4 x 40,000 = 5,00,000.
const dates = ['2027-01-01', '2027-01-16', '2027-02-01', '2027-02-16', '2027-03-01', '2027-03-16', '2027-04-01', '2027-04-16', '2027-05-01', '2027-05-16', '2027-06-01', '2027-06-16']
const sample = dates.map((due_date, i) => ({ installment_number: i + 1, due_date, installment_amount: i < 8 ? '42500.00' : '40000.00' }))

describe('buildEmiSchedule', () => {
  const s = buildEmiSchedule(sample)

  it('matches the sample schedule: running totals, total, bands', () => {
    expect(s.total).toBe('500000.00')
    expect(s.lines.map((l) => l.runningTotal)).toEqual(['42500.00', '85000.00', '127500.00', '170000.00', '212500.00', '255000.00', '297500.00', '340000.00', '380000.00', '420000.00', '460000.00', '500000.00'])
    expect(s.bands).toEqual([
      { amount: '42500.00', from: 1, to: 8, count: 8, subtotal: '340000.00' },
      { amount: '40000.00', from: 9, to: 12, count: 4, subtotal: '160000.00' },
    ])
    expect(s.lines.map((l) => l.band)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1])
  })

  it('gives the weekday, first and last due date and the months covered', () => {
    expect(s.lines.map((l) => l.day)).toEqual(['Fri', 'Sat', 'Mon', 'Tue', 'Mon', 'Tue', 'Thu', 'Fri', 'Sat', 'Sun', 'Tue', 'Wed'])
    expect([s.firstDue, s.lastDue, s.months]).toEqual(['2027-01-01', '2027-06-16', 6])
    expect(s.monthDays).toEqual([1, 16])
    expect(dueRuleText(s, 'other')).toBe('Due on the 1st and 16th of every month')
    expect(cadenceLabel(s, 'other')).toBe('Twice-monthly instalments')
  })

  it('orders by instalment number and adds paise exactly', () => {
    const t = buildEmiSchedule([
      { installment_number: 2, due_date: '2027-02-10', installment_amount: '0.20' },
      { installment_number: 1, due_date: '2027-01-10', installment_amount: '0.10' },
      { installment_number: 3, due_date: '2027-03-10', installment_amount: '0.20' },
    ])
    expect(t.lines.map((l) => l.number)).toEqual([1, 2, 3])
    expect(t.lines.map((l) => l.runningTotal)).toEqual(['0.10', '0.30', '0.50'])
    expect(t.bands.map((b) => [b.from, b.to])).toEqual([[1, 1], [2, 3]])
  })

  it('handles an empty schedule', () => {
    expect(buildEmiSchedule([])).toMatchObject({ lines: [], bands: [], total: '0.00', firstDue: null, lastDue: null, months: 0 })
  })
})

describe('repeatingMonthDays', () => {
  it('finds a monthly pattern and rejects irregular ones', () => {
    expect(repeatingMonthDays(['2027-01-05', '2027-02-05', '2027-03-05'])).toEqual([5])
    expect(repeatingMonthDays(['2027-01-05', '2027-03-05'])).toBeNull() // skips February
    expect(repeatingMonthDays(['2027-01-01', '2027-01-16', '2027-02-01'])).toBeNull() // February has one date
    expect(repeatingMonthDays(['2027-01-05', '2027-01-12', '2027-01-19', '2027-01-26'])).toBeNull() // weekly: 4 days
    expect(repeatingMonthDays(['2027-01-05'])).toBeNull()
  })

  it('falls back to the loan frequency', () => {
    expect(dueRuleText({ monthDays: null }, 'weekly')).toBe('Due every week')
    expect(dueRuleText({ monthDays: null }, 'other', 15)).toBe('Due every 15 days')
    expect(cadenceLabel({ monthDays: null }, 'two_weeks')).toBe('Fortnightly instalments')
  })
})

it('formats ordinals and weekdays', () => {
  expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 31].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '31st'])
  expect(shortWeekday('2026-12-14')).toBe('Mon')
})
