import { describe, expect, it } from 'vitest'
import { buildCollectionSplits } from './collectionSplits'
import { computeDailyCapitalLedger } from '../engine/capitalEngine'
import type { CapitalTransactionRow, CollectionRow, LoanInstallmentRow } from '../types/database.types'

const tx = (o: Partial<CapitalTransactionRow>): CapitalTransactionRow => ({ id: 't', capital_pool_id: 'p', date: '2027-02-01', type: 'loan_repayment', direction: 'in', amount: '0.00', reference_type: 'collection', reference_id: 'c1', description: null, created_by: null, created_at: '2027-02-01T00:00:00Z', ...o })
const col = { id: 'c1', loan_id: 'L', installment_id: 'i1' } as CollectionRow
const inst = { id: 'i1', installment_amount: '40000.00', principal_component: '33333.33', interest_component: '6666.67' } as LoanInstallmentRow

describe('buildCollectionSplits', () => {
  it('maps a repayment to its installment so principal/interest are split proportionally in the daily ledger', () => {
    const txs = [tx({ amount: '20000.00' })]
    const splits = buildCollectionSplits(txs, [col], [inst])
    expect(splits.get('c1')).toMatchObject({ installmentAmount: '40000.00', loanId: 'L' })
    const [row] = computeDailyCapitalLedger(txs, 'p', splits)
    expect(row.interestCollected).toBe('3333.34')
    expect(row.principalCollected).toBe('16666.66') // repayment minus the rounded interest, so the pair adds up exactly
    expect(Number(row.principalCollected) + Number(row.interestCollected)).toBe(20000)
  })
  it('ignores collections that no repayment row refers to and installments that are missing', () => {
    expect(buildCollectionSplits([tx({ type: 'business_expense', reference_type: 'expense' })], [col], [inst]).size).toBe(0)
    expect(buildCollectionSplits([tx({})], [col], []).size).toBe(0)
  })
})
