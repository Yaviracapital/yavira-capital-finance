import type { LoanInstallmentRow } from '../types/database.types'
import { CommandError, asObject, money, reqStr, requireRole, auditId, writeAudit, type Actor, type ServerContext } from './core'

/**
 * Manager+. Records (or clears, with 0) a late-payment penalty on ONE installment (decision B-5: a manual figure, no formula).
 * A penalty is information only: it is never added to the outstanding balance, never collected through the payment flow, and
 * never touches the ledger -- exactly as in the IM original. Setting it again replaces the previous figure; the audit entry keeps the history.
 */
export async function setInstallmentPenalty(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<LoanInstallmentRow> {
  requireRole(actor, ['DB_Admin', 'Manager'])
  const input = asObject(rawInput)
  const installmentId = reqStr(input, 'installmentId', 140)
  const penalty = money(input, 'penaltyAmount', { allowZero: true })
  return ctx.db.runTransaction(async (tx) => {
    const ref = ctx.db.collection('loan_installments').doc(installmentId)
    const snap = await tx.get(ref)
    const before = snap.exists ? ({ id: installmentId, ...snap.data() } as LoanInstallmentRow) : undefined
    if (!before) throw new CommandError('Installment not found.', 404)
    const loanSnap = await tx.get(ctx.db.collection('loans').doc(before.loan_id))
    if (!loanSnap.exists || loanSnap.data()?.deleted_at) throw new CommandError('Loan not found.', 404)
    if ((before.penalty_amount ?? '0.00') === penalty) return before // nothing to change: no write, no audit noise
    const after: LoanInstallmentRow = { ...before, penalty_amount: penalty, updated_at: ctx.now().toISOString() }
    const doc: Partial<LoanInstallmentRow> = { ...after }
    delete doc.id
    tx.set(ref, doc)
    writeAudit(tx, ctx, auditId(ctx, `aud_pen_${installmentId}`), actor, 'update', 'loan_installments', installmentId, { penalty_amount: before.penalty_amount ?? '0.00', loan_id: before.loan_id, installment_number: before.installment_number }, { penalty_amount: penalty, loan_id: before.loan_id, installment_number: before.installment_number })
    return after
  })
}
