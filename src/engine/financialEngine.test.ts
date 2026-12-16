import { describe, expect, it } from 'vitest'
import {
  applyPayment,
  calculateOutstanding,
  calculateTotalRepayment,
  createLoanStatus,
  determineLoanStatus,
  effectiveLoanStatus,
  generateInstallmentAmounts,
  generateRepaymentSchedule,
  reversePayment,
  sumMoney,
  validateInstallmentAmounts,
} from './financialEngine'

describe('calculateTotalRepayment', () => {
  it('adds loan amount and interest amount, matching the spec example', () => {
    expect(calculateTotalRepayment('850000', '150000')).toBe('1000000.00')
  })
})

describe('generateInstallmentAmounts', () => {
  it('splits evenly when the total divides cleanly, matching the spec example', () => {
    const amounts = generateInstallmentAmounts('1000000.00', 10)
    expect(amounts).toEqual(new Array(10).fill('100000.00'))
  })

  it('distributes remainder cents so the sum matches the total exactly', () => {
    const amounts = generateInstallmentAmounts('1000000.00', 3)
    expect(sumMoney(amounts)).toBe('1000000.00')
    // 1,000,000 / 3 = 333,333.33 recurring -> extra paise land on the trailing installments.
    expect(amounts[0]).toBe('333333.33')
    expect(amounts[1]).toBe('333333.33')
    expect(amounts[2]).toBe('333333.34')
  })

  it('rejects a non-positive installment count', () => {
    expect(() => generateInstallmentAmounts('1000', 0)).toThrow()
  })
})

describe('calculateOutstanding', () => {
  it('matches the spec example', () => {
    expect(calculateOutstanding('1000000.00', '250000.00')).toBe('750000.00')
  })

  it('never goes negative on overpayment', () => {
    expect(calculateOutstanding('1000000.00', '1200000.00')).toBe('0.00')
  })
})

describe('loan status', () => {
  it('a new loan always starts ACTIVE', () => {
    expect(createLoanStatus()).toBe('active')
  })

  it('closes only when outstanding is zero', () => {
    expect(determineLoanStatus('0.00', false)).toBe('closed')
    expect(determineLoanStatus('100.00', false)).toBe('active')
    expect(determineLoanStatus('100.00', true)).toBe('overdue')
  })
})

describe('effectiveLoanStatus (what a screen shows)', () => {
  const loan = (status: 'active' | 'overdue' | 'closed' | 'cancelled' | 'consolidated') => ({ status, total_repayment: '3000.00' })
  const inst = (due_date: string, amount_paid: string, status: 'paid' | 'partial' | 'unpaid') => ({ due_date, amount_paid, status })
  const today = '2026-10-26'

  it('a stored-active loan with an instalment past due is overdue (the stale-status bug)', () => {
    const rows = [inst('2026-09-01', '1000.00', 'paid'), inst('2026-10-25', '0.00', 'unpaid'), inst('2026-11-25', '0.00', 'unpaid')]
    expect(effectiveLoanStatus(loan('active'), rows, today)).toBe('overdue')
  })

  it('an instalment due TODAY is not overdue yet; a partly paid one past due is', () => {
    expect(effectiveLoanStatus(loan('active'), [inst('2026-10-26', '0.00', 'unpaid')], today)).toBe('active')
    expect(effectiveLoanStatus(loan('active'), [inst('2026-10-25', '500.00', 'partial')], today)).toBe('overdue')
  })

  it('a stored-overdue loan whose past-due instalments are now paid goes back to active, and closes at zero outstanding', () => {
    expect(effectiveLoanStatus(loan('overdue'), [inst('2026-10-01', '1500.00', 'paid'), inst('2026-12-01', '0.00', 'unpaid')], today)).toBe('active')
    expect(effectiveLoanStatus(loan('active'), [inst('2026-10-01', '1500.00', 'paid'), inst('2026-12-01', '1500.00', 'paid')], today)).toBe('closed')
  })

  it("'cancelled' and 'consolidated' are authoritative and never derived", () => {
    const overdueRows = [inst('2026-01-01', '0.00', 'unpaid')]
    expect(effectiveLoanStatus(loan('cancelled'), overdueRows, today)).toBe('cancelled')
    expect(effectiveLoanStatus(loan('consolidated'), overdueRows, today)).toBe('consolidated')
  })

  it('agrees with the stored status whenever a payment just derived it (no drift for up-to-date loans)', () => {
    const rows = [inst('2026-09-01', '1500.00', 'paid'), inst('2026-12-01', '0.00', 'unpaid')]
    const outstanding = calculateOutstanding('3000.00', sumMoney(rows.map((r) => r.amount_paid)))
    expect(effectiveLoanStatus(loan('active'), rows, today)).toBe(determineLoanStatus(outstanding, false))
  })
})

describe('applyPayment', () => {
  it('handles the spec partial-payment example', () => {
    const first = applyPayment('100000.00', '0.00', '40000.00')
    expect(first).toEqual({ amountPaid: '40000.00', remainingAmount: '60000.00', status: 'partial' })

    const second = applyPayment('100000.00', first.amountPaid, '60000.00')
    expect(second).toEqual({ amountPaid: '100000.00', remainingAmount: '0.00', status: 'paid' })
  })

  it('rejects zero or negative payments', () => {
    expect(() => applyPayment('1000.00', '0.00', '0.00')).toThrow()
    expect(() => applyPayment('1000.00', '0.00', '-10.00')).toThrow()
  })

  it('rejects payments exceeding the remaining amount unless advances are allowed', () => {
    expect(() => applyPayment('1000.00', '900.00', '200.00')).toThrow()
    expect(applyPayment('1000.00', '900.00', '200.00', true).status).toBe('paid')
  })
})

describe('reversePayment', () => {
  it('is the exact inverse of applyPayment for a full reversal', () => {
    const applied = applyPayment('100000.00', '0.00', '40000.00')
    const reversed = reversePayment('100000.00', applied.amountPaid, '40000.00')
    expect(reversed).toEqual({ amountPaid: '0.00', remainingAmount: '100000.00', status: 'unpaid' })
  })

  it('drops a fully-paid installment back to partial when one of several payments is reversed', () => {
    const afterFirst = applyPayment('100000.00', '0.00', '40000.00')
    const afterSecond = applyPayment('100000.00', afterFirst.amountPaid, '60000.00')
    expect(afterSecond.status).toBe('paid')
    const reversed = reversePayment('100000.00', afterSecond.amountPaid, '60000.00')
    expect(reversed).toEqual({ amountPaid: '40000.00', remainingAmount: '60000.00', status: 'partial' })
  })

  it('never lets amountPaid go negative', () => {
    expect(reversePayment('1000.00', '100.00', '5000.00').amountPaid).toBe('0.00')
  })

  it('rejects a non-positive reversal amount', () => {
    expect(() => reversePayment('1000.00', '500.00', '0.00')).toThrow()
  })
})

describe('generateRepaymentSchedule', () => {
  it('steps daily/weekly/10-day/2-week frequencies by fixed offsets', () => {
    expect(generateRepaymentSchedule({ startDate: '2026-01-01', numberOfInstallments: 3, frequency: 'daily' })).toEqual([
      '2026-01-01',
      '2026-01-02',
      '2026-01-03',
    ])
    expect(generateRepaymentSchedule({ startDate: '2026-01-01', numberOfInstallments: 2, frequency: 'weekly' })).toEqual([
      '2026-01-01',
      '2026-01-08',
    ])
    // "ten_days" uses the 30-day-per-month banking convention for its step, but EMI #1 still
    // falls on the start date itself, same as every other frequency here.
    expect(generateRepaymentSchedule({ startDate: '2026-01-01', numberOfInstallments: 2, frequency: 'ten_days' })).toEqual([
      '2026-01-01',
      '2026-01-11',
    ])
    expect(generateRepaymentSchedule({ startDate: '2026-01-01', numberOfInstallments: 2, frequency: 'two_weeks' })).toEqual([
      '2026-01-01',
      '2026-01-15',
    ])
  })

  it('keeps the same day of month for monthly frequency, clamping short months', () => {
    expect(
      generateRepaymentSchedule({ startDate: '2026-01-31', numberOfInstallments: 3, frequency: 'monthly' }),
    ).toEqual(['2026-01-31', '2026-02-28', '2026-03-31'])
  })

  it('restores the original day after a short month and handles leap-year February', () => {
    expect(
      generateRepaymentSchedule({ startDate: '2028-01-31', numberOfInstallments: 5, frequency: 'monthly' }),
    ).toEqual(['2028-01-31', '2028-02-29', '2028-03-31', '2028-04-30', '2028-05-31'])
    expect(
      generateRepaymentSchedule({ startDate: '2026-01-30', numberOfInstallments: 3, frequency: 'monthly' }),
    ).toEqual(['2026-01-30', '2026-02-28', '2026-03-30'])
  })

  it('rolls monthly schedules across the year boundary without drifting', () => {
    expect(
      generateRepaymentSchedule({ startDate: '2026-11-30', numberOfInstallments: 5, frequency: 'monthly' }),
    ).toEqual(['2026-11-30', '2026-12-30', '2027-01-30', '2027-02-28', '2027-03-30'])
  })

  it('uses a custom interval for "other"', () => {
    expect(
      generateRepaymentSchedule({
        startDate: '2026-01-01',
        numberOfInstallments: 2,
        frequency: 'other',
        customIntervalDays: 15,
      }),
    ).toEqual(['2026-01-01', '2026-01-16'])
  })

  it('generates fixed calendar-date schedules from two dates per month', () => {
    const schedule = generateRepaymentSchedule({
      startDate: '2026-01-10',
      numberOfInstallments: 4,
      frequency: 'other',
      monthlyPaymentDates: [5, 20],
    })
    expect(schedule).toEqual(['2026-01-20', '2026-02-05', '2026-02-20', '2026-03-05'])
  })

  it('uses the last day of a short month for a calendar date that does not exist, then restores the requested day', () => {
    // 2026 is not a leap year, so February only has 28 days -- the 30th does not exist and lands
    // on Feb 28; March gets its own 30th again.
    const schedule = generateRepaymentSchedule({
      startDate: '2026-02-01',
      numberOfInstallments: 6,
      frequency: 'other',
      monthlyPaymentDates: [10, 20, 30],
    })
    expect(schedule).toEqual(['2026-02-10', '2026-02-20', '2026-02-28', '2026-03-10', '2026-03-20', '2026-03-30'])
  })

  it('uses Feb 29 in a leap year for the 30th', () => {
    const schedule = generateRepaymentSchedule({
      startDate: '2028-02-01',
      numberOfInstallments: 2,
      frequency: 'other',
      monthlyPaymentDates: [30],
    })
    expect(schedule).toEqual(['2028-02-29', '2028-03-30'])
  })

  it('uses April 30th for a requested 31st (April only has 30 days), then May 31st', () => {
    const schedule = generateRepaymentSchedule({
      startDate: '2026-04-01',
      numberOfInstallments: 2,
      frequency: 'other',
      monthlyPaymentDates: [31],
    })
    expect(schedule).toEqual(['2026-04-30', '2026-05-31'])
  })
})

describe('reference scenario: INELIX GLOBAL HEALTHCARE LLP loan (handwritten schedule sample)', () => {
  const loanAmount = '4350000'
  const interestAmount = '650000'

  it('Loan Amount + Interest Amount = Total Repayment', () => {
    expect(calculateTotalRepayment(loanAmount, interestAmount)).toBe('5000000.00')
  })

  it('generates the 15-installment "Every 10 Days" schedule from Loan Issued Date 15/08/2026, EMI #1 on the start date itself', () => {
    const schedule = generateRepaymentSchedule({
      startDate: '2026-08-15',
      numberOfInstallments: 15,
      frequency: 'ten_days',
    })
    expect(schedule).toEqual([
      '2026-08-15',
      '2026-08-25',
      '2026-09-05',
      '2026-09-15',
      '2026-09-25',
      '2026-10-05',
      '2026-10-15',
      '2026-10-25',
      '2026-11-05',
      '2026-11-15',
      '2026-11-25',
      '2026-12-05',
      '2026-12-15',
      '2026-12-25',
      '2027-01-05',
    ])
    // End Date is derived, never hard-coded: it's simply the final generated due date.
    expect(schedule[schedule.length - 1]).toBe('2027-01-05')
  })

  it('accepts the variable installment amounts (10 x 3,50,000 then 5 x 3,00,000) summing exactly to Total Repayment', () => {
    const totalRepayment = calculateTotalRepayment(loanAmount, interestAmount)
    const amounts = [...Array(10).fill('350000.00'), ...Array(5).fill('300000.00')]
    expect(() => validateInstallmentAmounts(totalRepayment, amounts)).not.toThrow()
    expect(sumMoney(amounts)).toBe(totalRepayment)
  })
})

describe('validateInstallmentAmounts', () => {
  it('rejects a schedule that does not sum to the total repayment', () => {
    expect(() => validateInstallmentAmounts('5000000.00', ['350000.00', '300000.00'])).toThrow()
  })

  it('rejects a zero or negative installment amount', () => {
    expect(() => validateInstallmentAmounts('1000.00', ['1000.00', '0.00'])).toThrow()
    expect(() => validateInstallmentAmounts('1000.00', ['1200.00', '-200.00'])).toThrow()
  })

  it('accepts an equal-split schedule from generateInstallmentAmounts', () => {
    const amounts = generateInstallmentAmounts('1000000.00', 3)
    expect(() => validateInstallmentAmounts('1000000.00', amounts)).not.toThrow()
  })
})
