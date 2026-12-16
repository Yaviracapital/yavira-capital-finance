import { describe, expect, it } from 'vitest'
import { buildDueRows, customerLoanOrdinals, datesWithDues, filterDueRows, groupByCustomer, normalizeRange, ordinal, presetRange, summarizeDueRows, type DueEntryInput } from './dueMessageEngine'
import { buildCustomerDueMessage, buildDueReminderMessage, toWhatsAppPhone } from '../utils/whatsappShare'

function entry(over: {
  id: string
  customer: string
  customerName?: string
  loan: string
  loanCode: string
  due: string
  emi: number
  remaining: string
  bucket?: DueEntryInput['bucket']
  partial?: boolean
  mobile?: string
}): DueEntryInput {
  return {
    installment: { id: over.id, due_date: over.due, installment_number: over.emi, remaining_amount: over.remaining },
    loan: { id: over.loan, loan_code: over.loanCode, customer_id: over.customer, number_of_installments: 12 },
    customer: { id: over.customer, name: over.customerName ?? over.customer, mobile: over.mobile ?? '9000000001' },
    bucket: over.bucket ?? 'upcoming',
    partial: over.partial ?? false,
  }
}

describe('ordinal', () => {
  it('handles st/nd/rd/th and the 11-13 exceptions', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '101st', '111th'])
  })
})

describe('customerLoanOrdinals', () => {
  it('numbers each customer\'s loans by loan code, independently per customer', () => {
    const ordinals = customerLoanOrdinals([
      { id: 'b', customer_id: 'c1', loan_code: 'LOAN-000010' },
      { id: 'a', customer_id: 'c1', loan_code: 'LOAN-000002' },
      { id: 'z', customer_id: 'c2', loan_code: 'LOAN-000005' },
    ])
    expect(ordinals.get('a')).toBe(1)
    expect(ordinals.get('b')).toBe(2)
    expect(ordinals.get('z')).toBe(1)
  })
})

const entries = [
  entry({ id: 'i1', customer: 'c1', customerName: 'Infix', loan: 'l1', loanCode: 'LOAN-000006', due: '2026-11-04', emi: 4, remaining: '200000.00' }),
  entry({ id: 'i2', customer: 'c1', customerName: 'Infix', loan: 'l2', loanCode: 'LOAN-000016', due: '2026-11-04', emi: 1, remaining: '250000.00', partial: true }),
  entry({ id: 'i3', customer: 'c2', customerName: 'Elohim', loan: 'l3', loanCode: 'LOAN-000013', due: '2026-11-04', emi: 5, remaining: '100000.00', bucket: 'overdue' }),
  entry({ id: 'i4', customer: 'c3', customerName: 'Paid Customer', loan: 'l4', loanCode: 'LOAN-000001', due: '2026-11-04', emi: 2, remaining: '0.00', bucket: 'collected' }),
  entry({ id: 'i5', customer: 'c2', customerName: 'Elohim', loan: 'l3', loanCode: 'LOAN-000013', due: '2026-11-09', emi: 6, remaining: '100000.00' }),
]
const ordinals = customerLoanOrdinals([
  { id: 'l1', customer_id: 'c1', loan_code: 'LOAN-000006' },
  { id: 'l2', customer_id: 'c1', loan_code: 'LOAN-000016' },
  { id: 'l3', customer_id: 'c2', loan_code: 'LOAN-000013' },
  { id: 'l4', customer_id: 'c3', loan_code: 'LOAN-000001' },
])

describe('due rows', () => {
  const rows = buildDueRows(entries, ordinals)

  it('never includes a collected instalment, and lists the rest by date then customer', () => {
    expect(rows.map((r) => r.id)).toEqual(['i3', 'i1', 'i2', 'i5'])
    expect(datesWithDues(rows)).toEqual(['2026-11-04', '2026-11-09'])
  })

  it('uses what is still owed, and the customer\'s own loan number', () => {
    expect(rows.find((r) => r.id === 'i2')).toMatchObject({ dueAmount: '250000.00', loanOrdinal: 2, partial: true })
  })

  it('filters by date, customer and search, and totals exactly', () => {
    const day = filterDueRows(rows, { from: '2026-11-04', to: '2026-11-04' })
    expect(summarizeDueRows(day)).toEqual({ count: 3, customers: 2, total: '550000.00' })
    expect(filterDueRows(rows, { from: '2026-11-04', to: '2026-11-04', customerId: 'c1' })).toHaveLength(2)
    expect(filterDueRows(rows, { from: '2026-11-04', to: '2026-11-04', search: 'loan-000013' }).map((r) => r.id)).toEqual(['i3'])
    expect(filterDueRows(rows, { from: '2026-11-04', to: '2026-11-04', search: 'nobody' })).toEqual([])
    expect(groupByCustomer(day).map((g) => [g.customerName, g.total])).toEqual([['Elohim', '100000.00'], ['Infix', '450000.00']])
  })
})

describe('messages', () => {
  const day = filterDueRows(buildDueRows(entries, ordinals), { from: '2026-11-04', to: '2026-11-04' })

  it('combined reminder groups by customer with totals', () => {
    const text = buildDueReminderMessage(day, '2026-11-04')
    expect(text).toContain('*Yavira Capital Finance – 4th November 2026 Due Reminder*')
    expect(text).toContain('*Elohim*\nLoan #1 (LOAN-000013) | 5th due | ₹1,00,000.00 | overdue')
    expect(text).toContain('Loan #2 (LOAN-000016) | 1st due | ₹2,50,000.00 (balance after part payment)')
    expect(text).not.toContain('Paid Customer')
    expect(text.endsWith('Total due entries: 3\nTotal due amount: ₹5,50,000.00')).toBe(true)
    expect(buildDueReminderMessage([], '2026-11-04')).toBe('No due entries for the selected date.')
  })

  it('customer message is addressed to that customer only and tense follows the date', () => {
    const infix = day.filter((r) => r.customerId === 'c1')
    const upcoming = buildCustomerDueMessage('Infix', infix, '2026-11-04', '2026-11-01')
    expect(upcoming).toContain('Dear Infix,')
    expect(upcoming).toContain('instalments fall due on 4th November 2026')
    expect(upcoming).toContain('Total due: ₹4,50,000.00')
    expect(upcoming).not.toContain('Elohim')
    expect(buildCustomerDueMessage('Infix', infix, '2026-11-04', '2026-11-10')).toContain('were due on 4th November 2026')
  })

  it('adds the country code to a bare 10-digit mobile only', () => {
    expect(toWhatsAppPhone('99445 05068')).toBe('919944505068')
    expect(toWhatsAppPhone('+91 99445 05068')).toBe('919944505068')
    expect(toWhatsAppPhone('')).toBeNull()
    expect(toWhatsAppPhone(null)).toBeNull()
  })
})

describe('date ranges', () => {
  const rows = buildDueRows(entries, ordinals)

  it('filters an inclusive From-To period (a whole month included)', () => {
    expect(filterDueRows(rows, { from: '2026-11-01', to: '2026-11-30' }).map((r) => r.id)).toEqual(['i3', 'i1', 'i2', 'i5'])
    expect(filterDueRows(rows, { from: '2026-11-05', to: '2026-11-09' }).map((r) => r.id)).toEqual(['i5'])
    expect(filterDueRows(rows, { from: '2026-11-04', to: '2026-11-09' })).toHaveLength(4)
    expect(filterDueRows(rows, { from: '2026-12-01', to: '2026-12-31' })).toEqual([])
  })

  it('normalises a reversed pair instead of dropping it', () => {
    expect(normalizeRange('2026-11-09', '2026-11-04')).toEqual({ from: '2026-11-04', to: '2026-11-09' })
    expect(normalizeRange('2026-11-04', '2026-11-09')).toEqual({ from: '2026-11-04', to: '2026-11-09' })
  })

  it('quick ranges', () => {
    expect(presetRange('today', '2026-10-31')).toEqual({ from: '2026-10-31', to: '2026-10-31' })
    expect(presetRange('next7', '2026-10-28')).toEqual({ from: '2026-10-28', to: '2026-11-03' })
    expect(presetRange('thisMonth', '2026-10-31')).toEqual({ from: '2026-10-01', to: '2026-10-31' })
    expect(presetRange('nextMonth', '2026-12-15')).toEqual({ from: '2027-01-01', to: '2027-01-31' })
  })

  it('multi-day reminder leads each line with its date and names the period; a single day is unchanged', () => {
    const period = filterDueRows(rows, { from: '2026-11-01', to: '2026-11-30' })
    const text = buildDueReminderMessage(period, '2026-11-01', '2026-11-30')
    expect(text).toContain('*Yavira Capital Finance – 1st November 2026 to 30th November 2026 Due Reminder*')
    expect(text).toContain('*Elohim*\n4th Nov | Loan #1 (LOAN-000013) | 5th due | ₹1,00,000.00 | overdue\n9th Nov | Loan #1 (LOAN-000013) | 6th due | ₹1,00,000.00')
    expect(text.endsWith('Total due entries: 4\nTotal due amount: ₹6,50,000.00')).toBe(true)
    expect(buildDueReminderMessage([], '2026-11-01', '2026-11-30')).toBe('No due entries for the selected period.')
    const day = filterDueRows(rows, { from: '2026-11-04', to: '2026-11-04' })
    expect(buildDueReminderMessage(day, '2026-11-04')).toContain('*Elohim*\nLoan #1 (LOAN-000013) | 5th due')
  })

  it('customer message wording follows the period against today', () => {
    const elohim = filterDueRows(rows, { from: '2026-11-01', to: '2026-11-30', customerId: 'c2' })
    expect(buildCustomerDueMessage('Elohim', elohim, '2026-11-01', '2026-10-31', '2026-11-30')).toContain('fall due between 1st November 2026 and 30th November 2026')
    expect(buildCustomerDueMessage('Elohim', elohim, '2026-11-01', '2026-11-20', '2026-11-30')).toContain('are due between')
    expect(buildCustomerDueMessage('Elohim', elohim, '2026-11-01', '2026-12-05', '2026-11-30')).toContain('were due between')
  })
})
