import type { CapitalTransactionRow, CollectionRow, LoanInstallmentRow, LoanRow, PaymentMode, ReceiptRow } from '../types/database.types'
import { applyPayment, calculateOutstanding, reversePayment, sumMoney } from '../engine/financialEngine'
import { directionForCapitalTransactionType } from '../engine/capitalEngine'
import { COLLECTION_PAYMENT_MODES } from '../engine/paymentModes'
import { todayInBusinessZone } from '../domain/businessDate'
import { nextLoanStatus } from './status'
import { BUSINESS } from '../config/business'
import { CommandError, asObject, formatCode, isoDate, money, reqStr, requestId, requireRole, reserveCounter, str, writeAudit, type Actor, type ServerContext } from './core'

const stripId = <T extends { id: string }>(row: T): Omit<T, 'id'> => {
  const copy: Partial<T> = { ...row }
  delete copy.id
  return copy as Omit<T, 'id'>
}

/**
 * Records a payment against ONE installment. Staff, Manager and DB_Admin may collect. In a single transaction: the
 * installment's new paid/remaining/status, the collection, its receipt (with before/after outstanding), the next receipt
 * number, the cash-ledger `loan_repayment` entry, the loan's derived status and the audit entry are written together or not
 * at all. Idempotent on requestId: a retry (timeout, double click, two tabs) returns the first result and writes nothing.
 * Decision B-4: the payment may not exceed the installment's remaining balance (no advance payments in the MVP).
 */
export async function recordCollection(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<{ collection: CollectionRow; receipt: ReceiptRow; alreadyRecorded: boolean }> {
  requireRole(actor, ['DB_Admin', 'Manager', 'Staff'])
  const input = asObject(rawInput)
  const reqId = requestId(input)
  const loanId = reqStr(input, 'loanId', 100)
  const installmentId = reqStr(input, 'installmentId', 120)
  const paymentAmount = money(input, 'paymentAmount')
  const paymentDate = isoDate(input, 'paymentDate', false) ?? todayInBusinessZone(ctx.now())
  const mode = reqStr(input, 'paymentMode') as PaymentMode
  if (!COLLECTION_PAYMENT_MODES.includes(mode)) throw new CommandError('Choose a valid payment mode.')
  const notes = str(input, 'notes', { max: 500 })

  const collectionId = `col_${reqId}`
  return ctx.db.runTransaction(async (tx) => {
    const collectionRef = ctx.db.collection('collections').doc(collectionId)
    const receiptRef = ctx.db.collection('receipts').doc(`rcpt_${collectionId}`)
    const [collectionSnap, receiptSnap, loanSnap, instSnap] = await Promise.all([
      tx.get(collectionRef),
      tx.get(receiptRef),
      tx.get(ctx.db.collection('loans').doc(loanId)),
      tx.get(ctx.db.collection('loan_installments').where('loan_id', '==', loanId)),
    ])

    if (collectionSnap.exists) {
      const existing = { id: collectionId, ...collectionSnap.data() } as CollectionRow
      if (existing.loan_id !== loanId || existing.installment_id !== installmentId || existing.payment_amount !== paymentAmount) {
        throw new CommandError('This request was already used for a different payment. Reload the page and try again.', 409)
      }
      if (!receiptSnap.exists) throw new CommandError('A payment exists for this request but its receipt is missing. Contact the administrator.', 500)
      return { collection: existing, receipt: { id: receiptSnap.id, ...receiptSnap.data() } as ReceiptRow, alreadyRecorded: true }
    }

    const loan = loanSnap.exists ? ({ id: loanSnap.id, ...loanSnap.data() } as LoanRow) : undefined
    if (!loan || loan.deleted_at) throw new CommandError('Loan not found.', 404)
    if (loan.status === 'cancelled' || loan.status === 'consolidated') throw new CommandError('Payments cannot be recorded on this loan.', 409)
    const installments = instSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as LoanInstallmentRow)
    const target = installments.find((i) => i.id === installmentId)
    if (!target) throw new CommandError('Installment not found for this loan.', 404)

    const counter = await reserveCounter(tx, ctx.db, 'receipt_number')
    const previousOutstanding = calculateOutstanding(loan.total_repayment, sumMoney(installments.map((i) => i.amount_paid)))
    let result
    try {
      result = applyPayment(target.installment_amount, target.amount_paid, paymentAmount)
    } catch (e) {
      throw new CommandError(e instanceof Error ? e.message : 'Invalid payment.')
    }
    const updated = installments.map((i) => (i.id === target.id ? { ...i, amount_paid: result.amountPaid, remaining_amount: result.remainingAmount, status: result.status } : i))
    const currentOutstanding = calculateOutstanding(loan.total_repayment, sumMoney(updated.map((i) => i.amount_paid)))

    const now = ctx.now().toISOString()
    const receiptNumber = formatCode(BUSINESS.codePrefixes.receipt, counter.value)
    const collection: CollectionRow = {
      id: collectionId, receipt_number: receiptNumber, loan_id: loanId, customer_id: loan.customer_id, installment_id: installmentId,
      payment_amount: paymentAmount, payment_date: paymentDate, payment_mode: mode, collector_id: actor.uid, notes, created_at: now, deleted_at: null, deleted_by: null,
    }
    const receipt: ReceiptRow = {
      id: receiptRef.id, collection_id: collectionId, receipt_number: receiptNumber, previous_outstanding: previousOutstanding,
      current_outstanding: currentOutstanding, generated_at: now, generated_by: actor.uid, deleted_at: null, deleted_by: null,
    }
    const ledger: Omit<CapitalTransactionRow, 'id'> = {
      capital_pool_id: loan.capital_pool_id, date: paymentDate, type: 'loan_repayment', direction: directionForCapitalTransactionType('loan_repayment'),
      amount: paymentAmount, reference_type: 'collection', reference_id: collectionId, description: null, created_by: actor.uid, created_at: now,
    }

    tx.update(ctx.db.collection('loan_installments').doc(target.id), { amount_paid: result.amountPaid, remaining_amount: result.remainingAmount, status: result.status, payment_date: paymentDate, updated_at: now })
    tx.set(collectionRef, stripId(collection))
    tx.set(receiptRef, stripId(receipt))
    tx.set(ctx.db.collection('capital_transactions').doc(`led_${collectionId}`), ledger)
    counter.commit()
    const newStatus = nextLoanStatus(loan, updated, todayInBusinessZone(ctx.now()))
    if (newStatus !== loan.status) tx.update(ctx.db.collection('loans').doc(loanId), { status: newStatus, updated_at: now })
    writeAudit(tx, ctx, `aud_${collectionId}`, actor, 'collection', 'collections', collectionId, null, collection)
    return { collection, receipt, alreadyRecorded: false }
  })
}

/**
 * DB_Admin only. Reverses a recorded payment in one transaction: the installment's paid amount is rolled back, the
 * collection and its receipt are archived (never hard-deleted), an offsetting `loan_repayment_reversal` ledger entry is
 * appended (dated like the original so the pair nets out), the loan status is recomputed, and the audit entry is written.
 * Idempotent: reversing an already-reversed collection changes nothing.
 */
export async function reverseCollection(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<{ reversed: true; alreadyReversed: boolean }> {
  requireRole(actor, ['DB_Admin'])
  const collectionId = reqStr(asObject(rawInput), 'collectionId', 120)
  return ctx.db.runTransaction(async (tx) => {
    const collectionRef = ctx.db.collection('collections').doc(collectionId)
    const collectionSnap = await tx.get(collectionRef)
    const before = collectionSnap.data() as Omit<CollectionRow, 'id'> | undefined
    if (!before) throw new CommandError('Collection not found.', 404)
    if (before.deleted_at) return { reversed: true as const, alreadyReversed: true }

    const receiptRef = ctx.db.collection('receipts').doc(`rcpt_${collectionId}`)
    const [loanSnap, instSnap, receiptSnap] = await Promise.all([
      tx.get(ctx.db.collection('loans').doc(before.loan_id)),
      tx.get(ctx.db.collection('loan_installments').where('loan_id', '==', before.loan_id)),
      tx.get(receiptRef),
    ])
    const loan = loanSnap.exists ? ({ id: loanSnap.id, ...loanSnap.data() } as LoanRow) : undefined
    if (!loan) throw new CommandError('Loan not found.', 404)
    if (loan.status === 'consolidated') throw new CommandError('This loan was rolled into another loan, so its payments are part of that loan\'s history and cannot be reversed. Undo the consolidation first.', 409)
    const installments = instSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as LoanInstallmentRow)
    const target = installments.find((i) => i.id === before.installment_id)
    if (!target) throw new CommandError('Installment not found for this loan.', 404)

    const result = reversePayment(target.installment_amount, target.amount_paid, before.payment_amount)
    const updated = installments.map((i) => (i.id === target.id ? { ...i, amount_paid: result.amountPaid, remaining_amount: result.remainingAmount, status: result.status } : i))
    const now = ctx.now().toISOString()

    tx.update(ctx.db.collection('loan_installments').doc(target.id), {
      amount_paid: result.amountPaid, remaining_amount: result.remainingAmount, status: result.status,
      payment_date: result.status === 'unpaid' ? null : target.payment_date, updated_at: now,
    })
    tx.update(collectionRef, { deleted_at: now, deleted_by: actor.uid })
    if (receiptSnap.exists) tx.update(receiptRef, { deleted_at: now, deleted_by: actor.uid })
    const ledger: Omit<CapitalTransactionRow, 'id'> = {
      capital_pool_id: loan.capital_pool_id, date: before.payment_date, type: 'loan_repayment_reversal', direction: directionForCapitalTransactionType('loan_repayment_reversal'),
      amount: before.payment_amount, reference_type: 'collection', reference_id: collectionId, description: 'Reversal of a recorded payment', created_by: actor.uid, created_at: now,
    }
    tx.set(ctx.db.collection('capital_transactions').doc(`rev_${collectionId}`), ledger)
    const newStatus = nextLoanStatus(loan, updated, todayInBusinessZone(ctx.now()))
    if (newStatus !== loan.status) tx.update(ctx.db.collection('loans').doc(loan.id), { status: newStatus, updated_at: now })
    writeAudit(tx, ctx, `aud_del_${collectionId}`, actor, 'delete', 'collections', collectionId, { id: collectionId, ...before }, null)
    return { reversed: true as const, alreadyReversed: false }
  })
}
