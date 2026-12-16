import { describe, expect, it } from 'vitest'
import {
  computeBusinessCash,
  directionForCapitalTransactionType,
  computeDailyCapitalLedger,
  computeDayLedgerLines,
  hideNettedDeletedPayments,
  computeInterestSummary,
  computeLiquidity,
  formatAccountingMonthLabel,
  isValidAccountingMonth,
  lastCompletedAccountingMonth,
  lastDayOfAccountingMonth,
  monthRange,
  splitInstallmentPrincipalInterest,
} from './capitalEngine'
import { generateInstallmentAmounts, sumMoney } from './financialEngine'
import type { CapitalTransactionRow, LoanInstallmentRow, LoanRow } from '../types/database.types'

function loan(overrides: Partial<LoanRow>): LoanRow {
  return {
    id: overrides.id ?? Math.random().toString(36).slice(2),
    loan_code: 'LOAN-000001',
    customer_id: 'customer-1',
    loan_amount: '0.00',
    interest_amount: '0.00',
    total_repayment: '0.00',
    number_of_installments: 1,
    repayment_frequency: 'monthly',
    custom_frequency_days: null,
    monthly_payment_dates: null,
    start_date: '2026-01-01',
    end_date: '2026-01-01',
    loan_issue_date: '2026-01-01',
    status: 'active',
    contact_person: null,
    contact_number: null,
    capital_pool_id: 'pool-1',
    schedule_version: 1,
    created_by: null,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    deleted_at: null,
    deleted_by: null,
    ...overrides,
  }
}

function installment(overrides: Partial<LoanInstallmentRow>): LoanInstallmentRow {
  return {
    id: overrides.id ?? Math.random().toString(36).slice(2),
    loan_id: 'loan-1',
    installment_number: 1,
    due_date: '2026-01-01',
    installment_amount: '0.00',
    amount_paid: '0.00',
    remaining_amount: '0.00',
    status: 'unpaid',
    payment_date: null,
    remarks: null,
    penalty_amount: '0.00',
    principal_component: '0.00',
    interest_component: '0.00',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

function tx(overrides: Partial<CapitalTransactionRow>): CapitalTransactionRow {
  return {
    id: overrides.id ?? Math.random().toString(36).slice(2),
    capital_pool_id: 'pool-1',
    date: '2026-09-01',
    type: 'additional_capital',
    direction: 'in',
    amount: '0.00',
    reference_type: 'manual',
    reference_id: 'ref-1',
    description: null,
    created_by: null,
    created_at: '2026-09-01T00:00:00.000Z',
    ...overrides,
  }
}

describe('splitInstallmentPrincipalInterest', () => {
  it('splits an equal-split schedule proportionally, matching the spec example', () => {
    // Cash Given 34L + Interest 6L = Total 40L, tenure 10, EMI 4L -- interest_component per
    // installment = 4,00,000 x (6,00,000 / 40,00,000) = 60,000; principal = 3,40,000.
    const amounts = generateInstallmentAmounts('4000000.00', 10)
    const splits = splitInstallmentPrincipalInterest(amounts, '600000.00')
    expect(splits).toEqual(new Array(10).fill({ principalComponent: '340000.00', interestComponent: '60000.00' }))
  })

  it('sums exactly to the loan amount and interest amount even when they do not divide evenly', () => {
    const loanAmount = '850000.00'
    const interestAmount = '150000.00'
    const totalRepayment = '1000000.00'
    const amounts = generateInstallmentAmounts(totalRepayment, 3)
    const splits = splitInstallmentPrincipalInterest(amounts, interestAmount)
    expect(sumMoney(splits.map((s) => s.interestComponent))).toBe(interestAmount)
    expect(sumMoney(splits.map((s) => s.principalComponent))).toBe(loanAmount)
  })

  it('works on a manual/variable installment schedule, not just an equal split', () => {
    const amounts = ['350000.00', '350000.00', '300000.00', '300000.00']
    const interestAmount = '130000.00'
    expect(sumMoney(amounts)).toBe('1300000.00')
    const splits = splitInstallmentPrincipalInterest(amounts, interestAmount)
    expect(sumMoney(splits.map((s) => s.interestComponent))).toBe(interestAmount)
    expect(sumMoney(splits.map((s) => s.principalComponent))).toBe('1170000.00')
  })

  it('returns an empty array for an empty schedule', () => {
    expect(splitInstallmentPrincipalInterest([], '0.00')).toEqual([])
  })
})

describe('hideNettedDeletedPayments', () => {
  const pay = (id: string, type: CapitalTransactionRow['type'], amount: string, ref: string, date: string) =>
    tx({ id, type, direction: type === 'loan_repayment' ? 'in' : 'out', amount, reference_type: 'collection', reference_id: ref, date })

  it('hides a deleted payment together with its reversal, keeps everything else, and leaves Business Cash unchanged', () => {
    const rows = [
      tx({ id: 'inv', type: 'additional_capital', amount: '1000000.00', date: '2026-10-01' }),
      pay('p1', 'loan_repayment', '300000.00', 'col-deleted', '2026-10-09'),
      pay('r1', 'loan_repayment_reversal', '300000.00', 'col-deleted', '2026-10-24'),
      pay('p2', 'loan_repayment', '300000.00', 'col-reentered', '2026-10-09'),
    ]
    const shown = hideNettedDeletedPayments(rows, new Set(['col-deleted']))
    expect(shown.map((t) => t.id)).toEqual(['inv', 'p2'])
    expect(computeBusinessCash(shown, 'pool-1')).toBe(computeBusinessCash(rows, 'pool-1'))
    // the day of the deletion disappears from the daily ledger; 9 Oct counts the payment once
    const ledger = computeDailyCapitalLedger(shown, 'pool-1')
    expect(ledger.map((r) => r.date)).toEqual(['2026-10-01', '2026-10-09'])
    expect(ledger.find((r) => r.date === '2026-10-09')!.loanRepayment).toBe('300000.00')
  })

  it('keeps a deleted payment whose rows do not cancel (or have no reversal) so the anomaly stays visible', () => {
    const half = [pay('p1', 'loan_repayment', '300000.00', 'col-x', '2026-10-09')]
    expect(hideNettedDeletedPayments(half, new Set(['col-x']))).toHaveLength(1)
    const unequal = [pay('p1', 'loan_repayment', '300000.00', 'col-y', '2026-10-09'), pay('r1', 'loan_repayment_reversal', '100000.00', 'col-y', '2026-10-24')]
    expect(hideNettedDeletedPayments(unequal, new Set(['col-y']))).toHaveLength(2)
  })

  it('never hides the rows of a payment that is not deleted', () => {
    const rows = [pay('p1', 'loan_repayment', '300000.00', 'col-live', '2026-10-09'), pay('r1', 'loan_repayment_reversal', '300000.00', 'col-live', '2026-10-24')]
    expect(hideNettedDeletedPayments(rows, new Set(['someone-else']))).toHaveLength(2)
    expect(hideNettedDeletedPayments(rows, new Set())).toBe(rows)
  })
})

describe('computeDayLedgerLines', () => {
  it('lines sum to exactly the Daily Ledger row for every column, including a split repayment and reversals', () => {
    const transactions: CapitalTransactionRow[] = [
      tx({ id: 'a', date: '2026-09-01', type: 'additional_capital', amount: '1000000.00' }),
      tx({ id: 'b', date: '2026-09-02', type: 'loan_disbursement', amount: '500000.00' }),
      tx({ id: 'c', date: '2026-09-02', type: 'loan_repayment', amount: '60000.00', reference_type: 'collection', reference_id: 'col-1' }),
      tx({ id: 'd', date: '2026-09-02', type: 'loan_repayment', amount: '40000.00', reference_type: 'collection', reference_id: 'col-1' }),
      tx({ id: 'e', date: '2026-09-02', type: 'business_expense', amount: '1000.00' }),
      tx({ id: 'f', date: '2026-09-02', type: 'business_expense_reversal', amount: '250.00' }),
      tx({ id: 'g', date: '2026-09-02', type: 'other_income', amount: '77.00' }),
    ]
    const splits = new Map([['col-1', { installmentAmount: '100000.00', principalComponent: '85000.00', interestComponent: '15000.00', loanId: 'l1' }]])
    const row = computeDailyCapitalLedger(transactions, 'pool-1', splits).find((r) => r.date === '2026-09-02')!
    const lines = computeDayLedgerLines(transactions, 'pool-1', '2026-09-02', splits)
    expect(lines).toHaveLength(6)
    const column = (c: string) => sumMoney(lines.flatMap((l) => l.columns.filter((x) => x.column === c).map((x) => x.amount)))
    expect(column('loanDisbursement')).toBe(row.loanDisbursement)
    expect(column('principalCollected')).toBe(row.principalCollected)
    expect(column('interestCollected')).toBe(row.interestCollected)
    expect(column('businessExpense')).toBe(row.businessExpense)
    expect(column('otherIncome')).toBe(row.otherIncome)
    expect(column('additionalCapital')).toBe(row.additionalCapital)
  })
})

describe('computeDailyCapitalLedger', () => {
  it('matches the spec worked example: Sep 1 loan-out, Sep 2 loan-out + repayment', () => {
    const transactions: CapitalTransactionRow[] = [
      tx({ id: 't0', date: '2026-08-31', type: 'additional_capital', amount: '10000000.00' }), // 100L opening capital
      tx({ id: 't1', date: '2026-09-01', type: 'loan_disbursement', amount: '850000.00' }),
      tx({ id: 't2', date: '2026-09-02', type: 'loan_disbursement', amount: '2550000.00' }),
      tx({ id: 't3', date: '2026-09-02', type: 'loan_repayment', amount: '100000.00' }),
    ]
    const rows = computeDailyCapitalLedger(transactions, 'pool-1')
    expect(rows).toHaveLength(3)
    expect(rows[0]).toMatchObject({ date: '2026-08-31', opening: '0.00', closing: '10000000.00' })
    expect(rows[1]).toMatchObject({ date: '2026-09-01', opening: '10000000.00', loanDisbursement: '850000.00', closing: '9150000.00' })
    expect(rows[2]).toMatchObject({
      date: '2026-09-02',
      opening: '9150000.00',
      loanDisbursement: '2550000.00',
      loanRepayment: '100000.00',
      closing: '6700000.00',
    })
  })

  it("each day's opening equals the previous row's closing, with no gaps or manual edits possible", () => {
    const transactions: CapitalTransactionRow[] = [
      tx({ id: 't1', date: '2026-01-01', type: 'additional_capital', amount: '500000.00' }),
      tx({ id: 't2', date: '2026-01-05', type: 'business_expense', amount: '20000.00' }),
      tx({ id: 't3', date: '2026-01-10', type: 'loan_repayment', amount: '30000.00' }),
    ]
    const rows = computeDailyCapitalLedger(transactions, 'pool-1')
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i].opening).toBe(rows[i - 1].closing)
    }
  })

  it('a loan_repayment_reversal moves cash back out, and business_expense_reversal moves it back in', () => {
    const transactions: CapitalTransactionRow[] = [
      tx({ id: 't1', date: '2026-01-01', type: 'additional_capital', amount: '100000.00' }),
      tx({ id: 't2', date: '2026-01-02', type: 'loan_repayment', amount: '5000.00' }),
      tx({ id: 't3', date: '2026-01-02', type: 'loan_repayment_reversal', amount: '5000.00' }),
      tx({ id: 't4', date: '2026-01-03', type: 'business_expense', amount: '2000.00' }),
      tx({ id: 't5', date: '2026-01-03', type: 'business_expense_reversal', amount: '2000.00' }),
    ]
    const rows = computeDailyCapitalLedger(transactions, 'pool-1')
    expect(rows[rows.length - 1].closing).toBe('100000.00')
  })

  it('ignores transactions belonging to a different pool', () => {
    const transactions: CapitalTransactionRow[] = [
      tx({ id: 't1', date: '2026-01-01', capital_pool_id: 'pool-1', type: 'additional_capital', amount: '100000.00' }),
      tx({ id: 't2', date: '2026-01-01', capital_pool_id: 'pool-2', type: 'additional_capital', amount: '999999.00' }),
    ]
    const rows = computeDailyCapitalLedger(transactions, 'pool-1')
    expect(rows).toHaveLength(1)
    expect(rows[0].closing).toBe('100000.00')
  })

  it('a date-range filter slices the output without resetting the opening balance', () => {
    const transactions: CapitalTransactionRow[] = [
      tx({ id: 't1', date: '2026-01-01', type: 'additional_capital', amount: '100000.00' }),
      tx({ id: 't2', date: '2026-01-02', type: 'loan_disbursement', amount: '40000.00' }),
      tx({ id: 't3', date: '2026-01-03', type: 'loan_repayment', amount: '10000.00' }),
    ]
    const rows = computeDailyCapitalLedger(transactions, 'pool-1', new Map(), '2026-01-02', '2026-01-03')
    expect(rows).toHaveLength(2)
    // Still 100000.00, computed from the full history even though Jan 1 itself isn't in the slice.
    expect(rows[0].opening).toBe('100000.00')
  })

  it("splits loanRepayment into principalCollected/interestCollected, matching the user's worked example (Rs 8.5L loan + Rs 1.5L interest, 10 EMIs of Rs 1L each: Rs 85,000 principal / Rs 15,000 interest per EMI)", () => {
    const collectionSplits = new Map([
      ['collection-1', { installmentAmount: '100000.00', principalComponent: '85000.00', interestComponent: '15000.00' }],
    ])
    const transactions: CapitalTransactionRow[] = [
      tx({ id: 't1', date: '2026-09-01', type: 'loan_repayment', amount: '100000.00', reference_type: 'collection', reference_id: 'collection-1' }),
    ]
    const rows = computeDailyCapitalLedger(transactions, 'pool-1', collectionSplits)
    expect(rows[0]).toMatchObject({ loanRepayment: '100000.00', principalCollected: '85000.00', interestCollected: '15000.00' })
  })

  it('reverses a repayment reversal\'s principal/interest split the same way it reverses the total', () => {
    const collectionSplits = new Map([
      ['collection-1', { installmentAmount: '100000.00', principalComponent: '85000.00', interestComponent: '15000.00' }],
    ])
    const transactions: CapitalTransactionRow[] = [
      tx({ id: 't1', date: '2026-09-01', type: 'loan_repayment', amount: '100000.00', reference_type: 'collection', reference_id: 'collection-1' }),
      tx({ id: 't2', date: '2026-09-01', type: 'loan_repayment_reversal', amount: '100000.00', reference_type: 'collection', reference_id: 'collection-1' }),
    ]
    const rows = computeDailyCapitalLedger(transactions, 'pool-1', collectionSplits)
    expect(rows[rows.length - 1]).toMatchObject({ loanRepayment: '0.00', principalCollected: '0.00', interestCollected: '0.00' })
  })

  it('falls back to all-principal/zero-interest when no split is on file for the collection (unsplit installment, or a lookup the caller never fetched)', () => {
    const transactions: CapitalTransactionRow[] = [
      tx({ id: 't1', date: '2026-09-01', type: 'loan_repayment', amount: '100000.00', reference_type: 'collection', reference_id: 'collection-unknown' }),
    ]
    const rows = computeDailyCapitalLedger(transactions, 'pool-1')
    expect(rows[0]).toMatchObject({ loanRepayment: '100000.00', principalCollected: '100000.00', interestCollected: '0.00' })
  })
})

describe('Daily Ledger: principal + interest received always equal the repayment total (documented invariant)', () => {
  it("holds when a payment's interest share lands on exactly half a paisa", () => {
    // 20,000 paid on a 40,000 installment whose interest is 6,666.67: the interest share is 3,333.335 -- a half-paisa tie.
    const splits = new Map([['c1', { installmentAmount: '40000.00', principalComponent: '33333.33', interestComponent: '6666.67' }]])
    const [row] = computeDailyCapitalLedger([tx({ id: 'r', type: 'loan_repayment', direction: 'in', amount: '20000.00', reference_type: 'collection', reference_id: 'c1' })], 'pool-1', splits)
    expect(row.loanRepayment).toBe('20000.00')
    expect(sumMoney([row.principalCollected, row.interestCollected])).toBe(row.loanRepayment)
  })
  it('holds across many odd payments and a reversal', () => {
    const splits = new Map([['c1', { installmentAmount: '7.00', principalComponent: '5.00', interestComponent: '2.00' }], ['c2', { installmentAmount: '3.00', principalComponent: '2.00', interestComponent: '1.00' }]])
    const txs = [
      tx({ id: 'a', type: 'loan_repayment', direction: 'in', amount: '1.01', reference_type: 'collection', reference_id: 'c1' }),
      tx({ id: 'b', type: 'loan_repayment', direction: 'in', amount: '2.03', reference_type: 'collection', reference_id: 'c2' }),
      tx({ id: 'c', type: 'loan_repayment', direction: 'in', amount: '0.05', reference_type: 'collection', reference_id: 'c1' }),
      tx({ id: 'd', type: 'loan_repayment_reversal', direction: 'out', amount: '1.01', reference_type: 'collection', reference_id: 'c1' }),
    ]
    const [row] = computeDailyCapitalLedger(txs, 'pool-1', splits)
    expect(sumMoney([row.principalCollected, row.interestCollected])).toBe(row.loanRepayment)
  })
})

describe('Daily Master Capital Ledger closing equals Business Cash for every ledger type', () => {
  const TYPES = [
    'loan_disbursement', 'loan_disbursement_reversal', 'loan_repayment', 'loan_repayment_reversal',
    'business_expense', 'business_expense_reversal', 'additional_capital', 'other_income', 'other_expense',
    'owner_drawing', 'additional_capital_reversal', 'other_income_reversal', 'other_expense_reversal', 'owner_drawing_reversal',
  ] as const

  it('closing equals Business Cash for every ledger type', () => {
    const transactions: CapitalTransactionRow[] = TYPES.map((type, i) => tx({ id: `t${i}`, date: `2026-10-${String(i + 1).padStart(2, '0')}`, type, amount: `${(i + 1) * 1000}.00` }))
    const rows = computeDailyCapitalLedger(transactions, 'pool-1')
    expect(rows[rows.length - 1].closing).toBe(computeBusinessCash(transactions, 'pool-1'))
  })


  it('a date-filtered view still opens from the true balance, so a slice agrees with Business Cash at its end', () => {
    const transactions: CapitalTransactionRow[] = [
      tx({ id: 'a', date: '2026-10-01', type: 'additional_capital', amount: '1000000.00' }),
      tx({ id: 'b', date: '2026-10-11', type: 'loan_disbursement', amount: '300000.00' }),
    ]
    const slice = computeDailyCapitalLedger(transactions, 'pool-1', undefined, '2026-10-11', '2026-10-11')
    expect(slice).toHaveLength(1)
    expect(slice[0]).toMatchObject({ opening: '1000000.00', closing: '700000.00' })
  })

})

describe('owner drawings and manual-entry reversals (decision D-8)', () => {
  it('direction: a drawing and the reversals of capital/income move cash OUT; reversals of a drawing/expense move it IN', () => {
    for (const type of ['owner_drawing', 'additional_capital_reversal', 'other_income_reversal'] as const) expect(directionForCapitalTransactionType(type)).toBe('out')
    for (const type of ['owner_drawing_reversal', 'other_expense_reversal'] as const) expect(directionForCapitalTransactionType(type)).toBe('in')
  })
  it('Business Cash and the Daily Ledger both reflect a drawing, and a reversal nets its column back to zero', () => {
    const txs = [
      tx({ id: 'a', date: '2026-10-01', type: 'additional_capital', amount: '500000.00' }),
      tx({ id: 'b', date: '2026-10-02', type: 'owner_drawing', direction: 'out', amount: '120000.00' }),
      tx({ id: 'c', date: '2026-10-03', type: 'owner_drawing_reversal', direction: 'in', amount: '120000.00' }),
      tx({ id: 'd', date: '2026-10-04', type: 'additional_capital_reversal', direction: 'out', amount: '50000.00' }),
    ]
    expect(computeBusinessCash(txs, 'pool-1')).toBe('450000.00')
    const rows = computeDailyCapitalLedger(txs, 'pool-1')
    expect(rows.map((r) => [r.date, r.ownerDrawing, r.additionalCapital, r.closing])).toEqual([
      ['2026-10-01', '0.00', '500000.00', '500000.00'],
      ['2026-10-02', '120000.00', '0.00', '380000.00'],
      ['2026-10-03', '-120000.00', '0.00', '500000.00'],
      ['2026-10-04', '0.00', '-50000.00', '450000.00'],
    ])
    expect(rows[rows.length - 1].closing).toBe(computeBusinessCash(txs, 'pool-1'))
  })
  it('the per-day line breakdown feeds the same columns', () => {
    const lines = computeDayLedgerLines([tx({ id: 'b', date: '2026-10-02', type: 'owner_drawing', direction: 'out', amount: '120000.00' })], 'pool-1', '2026-10-02')
    expect(lines[0].columns).toEqual([{ column: 'ownerDrawing', amount: '120000.00' }])
    expect(lines[0].direction).toBe('out')
  })
})

describe('computeBusinessCash', () => {
  it('nets every transaction for the pool regardless of order', () => {
    const transactions: CapitalTransactionRow[] = [
      tx({ id: 't1', date: '2026-01-03', type: 'loan_repayment', amount: '10000.00' }),
      tx({ id: 't2', date: '2026-01-01', type: 'additional_capital', amount: '100000.00' }),
      tx({ id: 't3', date: '2026-01-02', type: 'loan_disbursement', amount: '40000.00' }),
    ]
    expect(computeBusinessCash(transactions, 'pool-1')).toBe('70000.00')
  })

  it('is zero for a pool with no transactions', () => {
    expect(computeBusinessCash([], 'pool-1')).toBe('0.00')
  })
})

describe('computeLiquidity', () => {
  it('is not a warning and shows the full excess when cash comfortably exceeds the reserve', () => {
    const result = computeLiquidity('2500000.00', '500000.00')
    expect(result).toEqual({ availableForLending: '2000000.00', isWarning: false })
  })

  it('flags a warning and floors available-for-lending at zero when cash is below the reserve', () => {
    const result = computeLiquidity('400000.00', '500000.00')
    expect(result).toEqual({ availableForLending: '0.00', isWarning: true })
  })

  it('is not a warning when cash exactly equals the reserve (available is zero, not negative)', () => {
    const result = computeLiquidity('500000.00', '500000.00')
    expect(result).toEqual({ availableForLending: '0.00', isWarning: false })
  })
})

describe('computeInterestSummary', () => {
  it('a fully paid installment counts its full interest_component as collected', () => {
    const loans = [loan({ id: 'loan-1', interest_amount: '150000.00' })]
    const installments = [
      installment({
        loan_id: 'loan-1',
        installment_amount: '100000.00',
        amount_paid: '100000.00',
        principal_component: '85000.00',
        interest_component: '15000.00',
      }),
    ]
    const summary = computeInterestSummary(loans, installments)
    expect(summary.interestContracted).toBe('150000.00')
    expect(summary.interestCollected).toBe('15000.00')
    expect(summary.interestOutstanding).toBe('135000.00')
  })


  it('a partial payment collects interest proportional to its own share of the installment', () => {
    const loans = [loan({ id: 'loan-1', interest_amount: '150000.00' })]
    const installments = [
      installment({
        loan_id: 'loan-1',
        installment_amount: '100000.00',
        amount_paid: '40000.00', // 40% of the installment paid
        principal_component: '85000.00',
        interest_component: '15000.00',
      }),
    ]
    const summary = computeInterestSummary(loans, installments)
    expect(summary.interestCollected).toBe('6000.00') // 40% of 15000
  })

  it('an un-backfilled installment (empty split) contributes zero rather than throwing', () => {
    const loans = [loan({ id: 'loan-1', interest_amount: '10000.00' })]
    const installments = [
      installment({
        loan_id: 'loan-1',
        installment_amount: '50000.00',
        amount_paid: '50000.00',
        principal_component: '',
        interest_component: '',
      }),
    ]
    const summary = computeInterestSummary(loans, installments)
    expect(summary.interestCollected).toBe('0.00')
    expect(summary.interestOutstanding).toBe('10000.00')
  })

  it('never goes negative even if collected somehow exceeded contracted', () => {
    const loans = [loan({ id: 'loan-1', interest_amount: '1000.00' })]
    const installments = [
      installment({
        loan_id: 'loan-1',
        installment_amount: '10000.00',
        amount_paid: '10000.00',
        principal_component: '5000.00',
        interest_component: '5000.00',
      }),
    ]
    const summary = computeInterestSummary(loans, installments)
    expect(summary.interestOutstanding).toBe('0.00')
  })
})

describe('isValidAccountingMonth', () => {
  it('accepts exactly YYYY-MM with a real month number', () => {
    expect(isValidAccountingMonth('2026-10')).toBe(true)
    expect(isValidAccountingMonth('2026-01')).toBe(true)
    expect(isValidAccountingMonth('2026-12')).toBe(true)
  })

  it('rejects anything else', () => {
    expect(isValidAccountingMonth('2026-13')).toBe(false)
    expect(isValidAccountingMonth('2026-00')).toBe(false)
    expect(isValidAccountingMonth('2026-10-01')).toBe(false)
    expect(isValidAccountingMonth('not-a-month')).toBe(false)
    expect(isValidAccountingMonth('')).toBe(false)
  })
})

describe('lastDayOfAccountingMonth', () => {
  it('returns the correct last calendar day for 30/31-day months and February, including leap years', () => {
    expect(lastDayOfAccountingMonth('2026-10')).toBe('2026-10-31')
    expect(lastDayOfAccountingMonth('2026-04')).toBe('2026-04-30')
    expect(lastDayOfAccountingMonth('2026-02')).toBe('2026-02-28')
    expect(lastDayOfAccountingMonth('2024-02')).toBe('2024-02-29') // 2024 is a leap year
    expect(lastDayOfAccountingMonth('2000-02')).toBe('2000-02-29') // divisible by 400 -> leap
    expect(lastDayOfAccountingMonth('1900-02')).toBe('1900-02-28') // divisible by 100, not 400 -> not leap
  })
})

describe('formatAccountingMonthLabel', () => {
  it('formats YYYY-MM as a human-readable month and year', () => {
    expect(formatAccountingMonthLabel('2026-10')).toBe('October 2026')
    expect(formatAccountingMonthLabel('2026-01')).toBe('January 2026')
  })
})

describe('monthRange', () => {
  it('matches the spec worked example: an investment made in August, run in October, spans Aug/Sep/Oct', () => {
    expect(monthRange('2026-08', '2026-10')).toEqual(['2026-08', '2026-09', '2026-10'])
  })

  it('is inclusive of both endpoints and returns a single month when start equals end', () => {
    expect(monthRange('2026-10', '2026-10')).toEqual(['2026-10'])
  })

  it('rolls over a calendar year boundary', () => {
    expect(monthRange('2025-11', '2026-02')).toEqual(['2025-11', '2025-12', '2026-01', '2026-02'])
  })

  it('returns an empty array when startMonth is after endMonth', () => {
    expect(monthRange('2026-10', '2026-08')).toEqual([])
  })
})

describe('lastCompletedAccountingMonth', () => {
  it('returns the previous month when today is any day before the current month\'s last day', () => {
    expect(lastCompletedAccountingMonth('2026-10-07')).toBe('2026-09')
    expect(lastCompletedAccountingMonth('2026-10-01')).toBe('2026-09')
    expect(lastCompletedAccountingMonth('2026-10-30')).toBe('2026-09')
  })

  it('returns the current month when today IS that month\'s own last day', () => {
    expect(lastCompletedAccountingMonth('2026-10-31')).toBe('2026-10')
    expect(lastCompletedAccountingMonth('2026-02-28')).toBe('2026-02') // 2026 is not a leap year
    expect(lastCompletedAccountingMonth('2024-02-29')).toBe('2024-02') // 2024 is a leap year
  })

  it('rolls back over a calendar year boundary', () => {
    expect(lastCompletedAccountingMonth('2026-01-15')).toBe('2025-12')
  })
})
