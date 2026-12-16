// Lets the Daily Ledger show a repayment's principal vs interest portions: for each repayment ledger row it needs the installment
// the payment was applied to (the split is proportional to that installment's own principal/interest components).
// A pure port of IM's capitalLedgerService.buildCollectionSplitsFrom; the split maths itself is capitalEngine's.
import type { CollectionSplitLookup } from '../engine/capitalEngine'
import type { CapitalTransactionRow, CollectionRow, LoanInstallmentRow } from '../types/database.types'

const isRepayment = (t: CapitalTransactionRow) => t.type === 'loan_repayment' || t.type === 'loan_repayment_reversal'

export function buildCollectionSplits(transactions: CapitalTransactionRow[], collections: CollectionRow[], installments: LoanInstallmentRow[]): Map<string, CollectionSplitLookup> {
  const needed = new Set(transactions.filter(isRepayment).map((t) => t.reference_id))
  const byId = new Map(installments.map((i) => [i.id, i]))
  const splits = new Map<string, CollectionSplitLookup>()
  for (const collection of collections) {
    if (!needed.has(collection.id)) continue
    const installment = byId.get(collection.installment_id)
    if (!installment) continue
    splits.set(collection.id, {
      installmentAmount: installment.installment_amount,
      principalComponent: installment.principal_component,
      interestComponent: installment.interest_component,
      loanId: collection.loan_id,
    })
  }
  return splits
}
