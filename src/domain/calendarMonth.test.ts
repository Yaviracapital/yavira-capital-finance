import { describe, expect, it } from 'vitest'
import { buildCalendarModel, defaultSelectedDate } from './calendarMonth'
import type { CustomerRow, LoanInstallmentRow, LoanRow } from '../types/database.types'

const loan = (id: string, customer: string, code: string, deleted = false) => ({ id, customer_id: customer, loan_code: code, deleted_at: deleted ? 'x' : null }) as LoanRow
const cust = (id: string, name: string) => ({ id, name }) as CustomerRow
const inst = (id: string, loanId: string, n: number, due: string, amount: string, paid: string, status: 'unpaid' | 'partial' | 'paid') =>
  ({ id, loan_id: loanId, installment_number: n, due_date: due, installment_amount: amount, amount_paid: paid, remaining_amount: (Number(amount) - Number(paid)).toFixed(2), status }) as LoanInstallmentRow

const loans = [loan('L1', 'C1', 'LOAN-000001'), loan('L2', 'C2', 'LOAN-000002'), loan('L3', 'C1', 'LOAN-000003', true)]
const customers = [cust('C1', 'Ravi'), cust('C2', 'Anu')]
const rows = [
  inst('a', 'L1', 1, '2027-02-05', '1000.10', '1000.10', 'paid'),
  inst('b', 'L1', 2, '2027-02-10', '1000.20', '0.00', 'unpaid'),
  inst('c', 'L2', 1, '2027-02-10', '500.00', '200.00', 'partial'),
  inst('d', 'L2', 2, '2027-02-20', '500.00', '0.00', 'unpaid'),
  inst('x', 'L3', 1, '2027-02-10', '9999.00', '0.00', 'unpaid'), // deleted loan: never shown
  inst('y', 'L1', 3, '2027-03-10', '700.00', '0.00', 'unpaid'), // other month
]

describe('buildCalendarModel', () => {
  const m = buildCalendarModel('2027-02', rows, loans, customers, '2027-02-10')
  const cell = (date: string) => m.weeks.flat().find((c) => c.date === date)!

  it('lays out whole weeks and puts totals on the right dates only', () => {
    expect(m.weeks.every((w) => w.length === 7)).toBe(true)
    expect(cell('2027-02-10').totals.count).toBe(2)
    expect(cell('2027-02-12').totals.count).toBe(0)
    expect(m.weeks.flat().filter((c) => !c.inMonth).every((c) => c.totals.count === 0)).toBe(true)
  })

  it('colours each day by the most urgent thing due, relative to today', () => {
    expect(cell('2027-02-05').status).toBe('collected') // paid, before today
    expect(cell('2027-02-10').status).toBe('pending') // due today, unpaid
    expect(cell('2027-02-20').status).toBe('upcoming')
    expect(cell('2027-02-11').status).toBe('none')
    const later = buildCalendarModel('2027-02', rows, loans, customers, '2027-02-15')
    expect(later.weeks.flat().find((c) => c.date === '2027-02-10')!.status).toBe('overdue')
  })

  it('sums the month exactly, ignoring deleted loans and other months', () => {
    expect(m.month.count).toBe(4)
    expect(m.month.scheduled).toBe('3000.30')
    expect(m.month.collected).toBe('1200.10')
    expect(m.month.overdue).toBe('0.00')
    expect(m.month.pending).toBe('1800.20')
    expect(m.month.scheduled).toBe(
      (Number(m.month.collected) + Number(m.month.pending) + Number(m.month.overdue)).toFixed(2),
    )
  })

  it('orders a day by customer name then loan code', () => {
    expect(m.byDate.get('2027-02-10')!.map((e) => e.customer?.name)).toEqual(['Anu', 'Ravi'])
  })
})

describe('consolidation: rolled loans and transferred history never show as due or collected', () => {
  const rolled = { id: 'R1', customer_id: 'C1', loan_code: 'LOAN-000007', status: 'consolidated', deleted_at: null } as LoanRow
  const fresh = { id: 'N1', customer_id: 'C1', loan_code: 'LOAN-000008', status: 'active', deleted_at: null } as LoanRow
  const rows = [
    inst('r1', 'R1', 2, '2027-02-10', '1000.00', '0.00', 'unpaid'),
    { ...inst('h1', 'N1', 1, '2027-02-05', '500.00', '500.00', 'paid'), consolidation_transfer_paid_amount: '500.00' } as LoanInstallmentRow,
    inst('f1', 'N1', 2, '2027-02-20', '700.00', '0.00', 'unpaid'),
  ]
  const m = buildCalendarModel('2027-02', rows, [rolled, fresh], customers, '2027-02-10')
  it('counts only the new loan\'s forward installment', () => {
    expect(m.month.count).toBe(1)
    expect(m.month.scheduled).toBe('700.00')
    expect(m.month.overdue).toBe('0.00')
    expect(m.weeks.flat().find((c) => c.date === '2027-02-05')!.totals.count).toBe(0)
  })
})

describe('defaultSelectedDate', () => {
  const m = buildCalendarModel('2027-02', rows, loans, customers, '2027-03-01')
  it('uses today inside its own month, else the first due date, else the 1st', () => {
    expect(defaultSelectedDate('2027-02', m, '2027-02-18')).toBe('2027-02-18')
    expect(defaultSelectedDate('2027-02', m, '2027-03-01')).toBe('2027-02-05')
    expect(defaultSelectedDate('2027-04', buildCalendarModel('2027-04', [], loans, customers, '2027-03-01'), '2027-03-01')).toBe('2027-04-01')
  })
})
