import { describe, expect, it } from 'vitest'
import { generateInstallmentAmounts, generateRepaymentSchedule, planScheduleByRule, sumMoney, MAX_SCHEDULE_INSTALLMENTS } from './financialEngine'

const MON = 1, TUE = 2, WED = 3, FRI = 5
const base = { startDate: '2026-11-02', frequency: 'weekly' as const, totalRepayment: '16350000.00' } // 2 Nov 2026 is a Monday

const weekdayOf = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay()

describe('planScheduleByRule -- ending by number of instalments', () => {
  it('without weekdays it is exactly the existing generator and amount splitter', () => {
    for (const frequency of ['daily', 'weekly', 'ten_days', 'two_weeks', 'monthly'] as const) {
      const plan = planScheduleByRule({ ...base, frequency, ending: { kind: 'count', count: 7 } })
      expect(plan.dueDates).toEqual(generateRepaymentSchedule({ startDate: base.startDate, numberOfInstallments: 7, frequency }))
      expect(plan.installmentAmounts).toEqual(generateInstallmentAmounts(base.totalRepayment, 7))
    }
  })

  it('specific weekdays (Mon, Wed, Fri) give that many instalments on those days, in date order, adding up to the total', () => {
    const plan = planScheduleByRule({ ...base, weekdays: [MON, WED, FRI], ending: { kind: 'count', count: 20 } })
    expect(plan.dueDates).toHaveLength(20)
    expect(plan.dueDates.slice(0, 6)).toEqual(['2026-11-02', '2026-11-04', '2026-11-06', '2026-11-09', '2026-11-11', '2026-11-13'])
    expect(plan.dueDates.every((d) => [MON, WED, FRI].includes(weekdayOf(d)))).toBe(true)
    expect([...plan.dueDates].sort()).toEqual(plan.dueDates)
    expect(sumMoney(plan.installmentAmounts)).toBe('16350000.00')
  })

  it('starts on the first selected weekday ON OR AFTER the start date', () => {
    const tuesdayStart = planScheduleByRule({ ...base, startDate: '2026-11-03', weekdays: [MON], ending: { kind: 'count', count: 3 } })
    expect(tuesdayStart.dueDates).toEqual(['2026-11-09', '2026-11-16', '2026-11-23'])
    const sameDay = planScheduleByRule({ ...base, startDate: '2026-11-03', weekdays: [TUE, FRI], ending: { kind: 'count', count: 3 } })
    expect(sameDay.dueDates).toEqual(['2026-11-03', '2026-11-06', '2026-11-10'])
  })

  it('a repeated weekday counts once', () => {
    const plan = planScheduleByRule({ ...base, weekdays: [MON, MON, MON], ending: { kind: 'count', count: 3 } })
    expect(plan.dueDates).toEqual(['2026-11-02', '2026-11-09', '2026-11-16'])
  })

  it('rejects a zero, fractional or too-large count', () => {
    for (const count of [0, -1, 2.5]) expect(() => planScheduleByRule({ ...base, ending: { kind: 'count', count } })).toThrow(/whole number/)
    expect(() => planScheduleByRule({ ...base, ending: { kind: 'count', count: MAX_SCHEDULE_INSTALLMENTS + 1 } })).toThrow(/more than 300/)
    expect(planScheduleByRule({ ...base, ending: { kind: 'count', count: MAX_SCHEDULE_INSTALLMENTS } }).dueDates).toHaveLength(MAX_SCHEDULE_INSTALLMENTS)
  })
})

describe('planScheduleByRule -- ending by date', () => {
  it('includes every date up to and including the end date', () => {
    const plan = planScheduleByRule({ ...base, weekdays: [MON, WED, FRI], ending: { kind: 'endDate', endDate: '2026-11-13' } })
    expect(plan.dueDates).toEqual(['2026-11-02', '2026-11-04', '2026-11-06', '2026-11-09', '2026-11-11', '2026-11-13'])
    expect(sumMoney(plan.installmentAmounts)).toBe('16350000.00')
    expect(plan.installmentAmounts).toHaveLength(6)
  })

  it('works for a plain monthly schedule too (end date on a due date is included)', () => {
    const plan = planScheduleByRule({ ...base, frequency: 'monthly', ending: { kind: 'endDate', endDate: '2027-02-02' } })
    expect(plan.dueDates).toEqual(['2026-11-02', '2026-12-02', '2027-01-02', '2027-02-02'])
  })

  it('refuses an end date before the start, one that leaves no instalment, and one needing more than 300', () => {
    expect(() => planScheduleByRule({ ...base, ending: { kind: 'endDate', endDate: '2026-10-31' } })).toThrow(/before the start/)
    expect(() => planScheduleByRule({ ...base, weekdays: [TUE], ending: { kind: 'endDate', endDate: '2026-11-02' } })).toThrow(/No instalment falls/)
    expect(() => planScheduleByRule({ ...base, frequency: 'daily', ending: { kind: 'endDate', endDate: '2030-01-01' } })).toThrow(/more than 300/)
  })
})

describe('planScheduleByRule -- ending by target instalment amount', () => {
  it('every instalment is the target except the last, which takes the remainder', () => {
    const plan = planScheduleByRule({ ...base, ending: { kind: 'targetAmount', targetAmount: '600000' } }) // 1,63,50,000 / 6,00,000 = 27.25 -> 28
    expect(plan.dueDates).toHaveLength(28)
    expect(plan.installmentAmounts.slice(0, 27).every((a) => a === '600000.00')).toBe(true)
    expect(plan.installmentAmounts[27]).toBe('150000.00')
    expect(sumMoney(plan.installmentAmounts)).toBe('16350000.00')
  })

  it('an exact multiple has no short last instalment', () => {
    const plan = planScheduleByRule({ ...base, totalRepayment: '1200000.00', ending: { kind: 'targetAmount', targetAmount: '400000' } })
    expect(plan.installmentAmounts).toEqual(['400000.00', '400000.00', '400000.00'])
  })

  it('a target at or above the total is one instalment of the whole total', () => {
    const plan = planScheduleByRule({ ...base, totalRepayment: '500000.00', ending: { kind: 'targetAmount', targetAmount: '900000' } })
    expect(plan.installmentAmounts).toEqual(['500000.00'])
    expect(plan.dueDates).toEqual(['2026-11-02'])
  })

  it('keeps paise exact', () => {
    const plan = planScheduleByRule({ ...base, totalRepayment: '1000.05', ending: { kind: 'targetAmount', targetAmount: '333.33' } })
    expect(sumMoney(plan.installmentAmounts)).toBe('1000.05')
    expect(plan.installmentAmounts).toEqual(['333.33', '333.33', '333.33', '0.06'])
  })

  it('rejects a zero/negative target and one that needs more than 300 instalments', () => {
    expect(() => planScheduleByRule({ ...base, ending: { kind: 'targetAmount', targetAmount: '0' } })).toThrow(/greater than zero/)
    expect(() => planScheduleByRule({ ...base, ending: { kind: 'targetAmount', targetAmount: '-5' } })).toThrow(/greater than zero/)
    expect(() => planScheduleByRule({ ...base, ending: { kind: 'targetAmount', targetAmount: '1000' } })).toThrow(/more than 300/)
  })
})

describe('planScheduleByRule -- input checks', () => {
  it('weekdays only apply to a weekly schedule, and must be real weekdays', () => {
    expect(() => planScheduleByRule({ ...base, frequency: 'monthly', weekdays: [MON], ending: { kind: 'count', count: 3 } })).toThrow(/weekly/)
    expect(() => planScheduleByRule({ ...base, weekdays: [7], ending: { kind: 'count', count: 3 } })).toThrow(/Sunday to Saturday/)
  })

  it('needs a positive total and a valid start date', () => {
    expect(() => planScheduleByRule({ ...base, totalRepayment: '0', ending: { kind: 'count', count: 3 } })).toThrow(/greater than zero/)
    expect(() => planScheduleByRule({ ...base, startDate: '', ending: { kind: 'count', count: 3 } })).toThrow(/valid start date/)
  })

  it("'other' frequency and fixed monthly dates still work through the same planner", () => {
    const custom = planScheduleByRule({ ...base, frequency: 'other', customIntervalDays: 3, ending: { kind: 'count', count: 3 } })
    expect(custom.dueDates).toEqual(['2026-11-02', '2026-11-05', '2026-11-08'])
    const fixed = planScheduleByRule({ ...base, frequency: 'monthly', monthlyPaymentDates: [5, 20], ending: { kind: 'count', count: 4 } })
    expect(fixed.dueDates).toEqual(['2026-11-05', '2026-11-20', '2026-12-05', '2026-12-20'])
  })
})
