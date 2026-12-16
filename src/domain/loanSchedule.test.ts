import { describe, expect, it } from 'vitest'
import { buildLoanSchedule } from './loanSchedule'
import { sumMoney } from '../engine/financialEngine'

const base = { loanAmount: '100000.00', interestAmount: '20000.00', numberOfInstallments: 12, repaymentFrequency: 'monthly' as const, startDate: '2027-01-31' }

describe('buildLoanSchedule', () => {
  it('splits total repayment exactly and generates month-end-safe monthly dates', () => {
    const s = buildLoanSchedule(base)
    expect(s.totalRepayment).toBe('120000.00')
    expect(s.installmentAmounts).toHaveLength(12)
    expect(sumMoney(s.installmentAmounts)).toBe('120000.00')
    expect(s.dueDates.slice(0, 4)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30'])
  })
  it('refuses the ten_days frequency (decision B-2: not offered) even though the engine supports it', () => {
    expect(() => buildLoanSchedule({ ...base, repaymentFrequency: 'ten_days' })).toThrow(/not offered/)
  })
  it('enforces the installment count limits', () => {
    expect(() => buildLoanSchedule({ ...base, numberOfInstallments: 0 })).toThrow(/whole number/)
    expect(() => buildLoanSchedule({ ...base, numberOfInstallments: 301 })).toThrow(/whole number/)
    expect(() => buildLoanSchedule({ ...base, numberOfInstallments: 2.5 })).toThrow(/whole number/)
  })
  it('accepts a manual schedule only if it sums exactly and dates are valid and increasing', () => {
    const ok = buildLoanSchedule({ ...base, numberOfInstallments: 2, scheduleOverride: { dueDates: ['2027-02-01', '2027-03-01'], installmentAmounts: ['70000.00', '50000.00'] } })
    expect(ok.installmentAmounts).toEqual(['70000.00', '50000.00'])
    expect(() => buildLoanSchedule({ ...base, numberOfInstallments: 2, scheduleOverride: { dueDates: ['2027-02-01', '2027-03-01'], installmentAmounts: ['70000.00', '49999.99'] } })).toThrow(/sum exactly/)
    expect(() => buildLoanSchedule({ ...base, numberOfInstallments: 2, scheduleOverride: { dueDates: ['2027-03-01', '2027-02-01'], installmentAmounts: ['60000.00', '60000.00'] } })).toThrow(/due before/)
    expect(() => buildLoanSchedule({ ...base, numberOfInstallments: 2, scheduleOverride: { dueDates: ['2027-02-30', '2027-03-01'], installmentAmounts: ['60000.00', '60000.00'] } })).toThrow(/not a valid date/)
  })
  it('manual amounts with generated dates must also sum exactly', () => {
    expect(() => buildLoanSchedule({ ...base, numberOfInstallments: 2, installmentAmounts: ['1.00', '2.00'] })).toThrow(/sum exactly/)
  })
})
