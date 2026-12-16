// A customer's own loan number: the 1-based position of a loan among THAT customer's loans
// ("Loan #2" = their second loan), ordered by loan code. It is derived, never stored -- the loan code
// stays the business-wide identifier, this is just a human-friendly "which of their loans" label.

export interface LoanNumberInput {
  id: string
  customer_id: string
  loan_code: string
}

/** loan id -> its 1-based number among that customer's loans, ordered by loan code so the numbering is stable
 *  (a closed or consolidated loan keeps its number; it never shifts the others). */
export function customerLoanOrdinals(loans: LoanNumberInput[]): Map<string, number> {
  const byCustomer = new Map<string, LoanNumberInput[]>()
  for (const loan of loans) {
    const list = byCustomer.get(loan.customer_id) ?? []
    list.push(loan)
    byCustomer.set(loan.customer_id, list)
  }
  const ordinals = new Map<string, number>()
  for (const list of byCustomer.values()) {
    list.sort((a, b) => a.loan_code.localeCompare(b.loan_code, undefined, { numeric: true }))
    list.forEach((loan, index) => ordinals.set(loan.id, index + 1))
  }
  return ordinals
}

/** "Loan #2", or an em dash when the loan is unknown. */
export function formatCustomerLoanNumber(n: number | undefined): string {
  return n ? `Loan #${n}` : '—'
}
