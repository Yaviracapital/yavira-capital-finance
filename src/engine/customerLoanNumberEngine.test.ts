import { describe, expect, it } from 'vitest'
import { customerLoanOrdinals, formatCustomerLoanNumber } from './customerLoanNumberEngine'

describe('customer loan numbers', () => {
  const loans = [
    { id: 'a', customer_id: 'c1', loan_code: 'LOAN-000016' },
    { id: 'b', customer_id: 'c1', loan_code: 'LOAN-000006' },
    { id: 'c', customer_id: 'c2', loan_code: 'LOAN-000009' },
    { id: 'd', customer_id: 'c1', loan_code: 'LOAN-000100' },
  ]

  it('numbers each customer\'s loans from 1 by loan code, independently per customer', () => {
    const n = customerLoanOrdinals(loans)
    expect([n.get('b'), n.get('a'), n.get('d')]).toEqual([1, 2, 3])
    expect(n.get('c')).toBe(1)
  })

  it('orders codes numerically, not alphabetically (LOAN-000100 after LOAN-000016)', () => {
    const n = customerLoanOrdinals(loans)
    expect(n.get('d')! > n.get('a')!).toBe(true)
  })

  it('does not depend on input order', () => {
    expect(customerLoanOrdinals([...loans].reverse())).toEqual(customerLoanOrdinals(loans))
  })

  it('formats a number, and an em dash when the loan is unknown', () => {
    expect(formatCustomerLoanNumber(2)).toBe('Loan #2')
    expect(formatCustomerLoanNumber(undefined)).toBe('—')
  })
})
