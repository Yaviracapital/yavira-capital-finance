// Loan consolidation and top-up (decision B-10; DB_Admin only). Rules and figures live in domain/consolidation.ts and are
// re-run here on the STORED records: the browser's preview is never trusted.
//
// One transaction creates the new loan (history rows already paid + the forward schedule), its first schedule revision, the cash
// ledger entry for the NEW MONEY only, marks every rolled loan 'consolidated', stores a consolidation record, and writes the audit
// entry. Nothing is copied or moved on the rolled loans: their installments and receipts stay exactly as they were.
import Decimal from 'decimal.js'
import type { CapitalTransactionRow, CollectionRow, ConsolidationRow, CustomerRow, LoanInstallmentRow, LoanRow, RepaymentFrequency, ScheduleRevisionRow } from '../types/database.types'
import { BUSINESS } from '../config/business'
import { directionForCapitalTransactionType } from '../engine/capitalEngine'
import { ConsolidationError, planConsolidation, type ConsolidationSource } from '../domain/consolidation'
import { createLoanStatusValue } from './status'
import { loadOrPlanPool } from './pool'
import { CommandError, asObject, auditId, formatCode, isoDate, money, reqStr, requestId, requireRole, reserveCounter, str, writeAudit, type Actor, type ServerContext } from './core'

const MAX_SOURCES = 10

function stringList(v: unknown, label: string, max: number): string[] {
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) throw new CommandError(`${label} must be a list of text values.`)
  if (v.length > max) throw new CommandError(`${label} may have at most ${max} entries.`)
  return v as string[]
}

export async function consolidateLoans(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<{ loan: LoanRow; installments: LoanInstallmentRow[]; alreadyDone: boolean }> {
  requireRole(actor, ['DB_Admin'])
  const input = asObject(rawInput)
  const reqId = requestId(input)
  const customerId = reqStr(input, 'customerId', 100)
  const sourceIds = [...new Set(stringList(input.sourceLoanIds, 'sourceLoanIds', MAX_SOURCES))]
  if (sourceIds.length === 0) throw new CommandError('Choose at least one loan to roll over.')
  const newMoney = money(input, 'newMoney', { allowZero: true })
  const newInterest = money(input, 'newInterest', { allowZero: true })
  const issueDate = isoDate(input, 'loanIssueDate') as string
  const frequency = reqStr(input, 'repaymentFrequency') as RepaymentFrequency
  if (!(BUSINESS.offeredFrequencies as readonly string[]).includes(frequency)) throw new CommandError(`Repayment frequency "${frequency}" is not offered.`)
  const customDays = input.customFrequencyDays === undefined || input.customFrequencyDays === null ? null : Number(input.customFrequencyDays)
  const forwardIn = asObject(input.forward)
  const forward = { dueDates: stringList(forwardIn.dueDates, 'forward.dueDates', BUSINESS.limits.maxInstallments), installmentAmounts: stringList(forwardIn.installmentAmounts, 'forward.installmentAmounts', BUSINESS.limits.maxInstallments) }
  const contactNumber = str(input, 'contactNumber', { max: 20 })
  if (contactNumber && !/^\d{10}$/.test(contactNumber)) throw new CommandError('Contact number must be exactly 10 digits.')
  const contactPerson = str(input, 'contactPerson', { max: 120 })

  const loanId = `loan_${reqId}`
  const consolidationId = `cons_${reqId}`
  return ctx.db.runTransaction(async (tx) => {
    const loanRef = ctx.db.collection('loans').doc(loanId)
    const [existing, customerSnap, sourceSnaps] = await Promise.all([tx.get(loanRef), tx.get(ctx.db.collection('customers').doc(customerId)), Promise.all(sourceIds.map((id) => tx.get(ctx.db.collection('loans').doc(id))))])
    if (existing.exists) {
      const instSnap = await tx.get(ctx.db.collection('loan_installments').where('loan_id', '==', loanId))
      const installments = instSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as LoanInstallmentRow).sort((a, b) => a.installment_number - b.installment_number)
      return { loan: { id: loanId, ...existing.data() } as LoanRow, installments, alreadyDone: true }
    }
    const customer = customerSnap.data() as CustomerRow | undefined
    if (!customer || customer.deleted_at || !customer.active) throw new CommandError('Customer not found or inactive.', 404)
    for (const [i, snap] of sourceSnaps.entries()) if (!snap.exists) throw new CommandError(`Loan ${sourceIds[i]} was not found.`, 404)

    const sources: ConsolidationSource[] = await Promise.all(sourceSnaps.map(async (snap) => {
      const [instSnap, colSnap] = await Promise.all([
        tx.get(ctx.db.collection('loan_installments').where('loan_id', '==', snap.id)),
        tx.get(ctx.db.collection('collections').where('loan_id', '==', snap.id).where('deleted_at', '==', null)),
      ])
      return {
        loan: { id: snap.id, ...snap.data() } as LoanRow,
        installments: instSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as LoanInstallmentRow),
        collections: colSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as CollectionRow),
      }
    }))

    let plan
    try {
      plan = planConsolidation(customerId, sources, { newMoney, newInterest, forward })
    } catch (e) {
      if (e instanceof ConsolidationError) throw new CommandError(e.message, 409)
      throw e
    }
    const { figures } = plan
    const { pool, commit: commitPool } = await loadOrPlanPool(tx, ctx, actor, null)
    const loanCounter = await reserveCounter(tx, ctx.db, 'loan_code')

    // ---- all reads done: writes ----
    const now = ctx.now().toISOString()
    commitPool()
    loanCounter.commit()
    const loan: LoanRow = {
      id: loanId, loan_code: formatCode(BUSINESS.codePrefixes.loan, loanCounter.value), customer_id: customerId,
      loan_amount: figures.loanAmount, interest_amount: figures.newInterest, total_repayment: figures.newTotal,
      number_of_installments: plan.dueDates.length, repayment_frequency: frequency, custom_frequency_days: customDays, monthly_payment_dates: null,
      start_date: plan.dueDates[0], end_date: plan.dueDates[plan.dueDates.length - 1], loan_issue_date: issueDate, status: createLoanStatusValue(),
      contact_person: contactPerson, contact_number: contactNumber, capital_pool_id: pool.id, schedule_version: 1,
      consolidated_from: sources.map((s) => s.loan.id), consolidated_into: null, consolidation_id: consolidationId,
      created_by: actor.uid, created_at: now, updated_at: now, deleted_at: null, deleted_by: null,
    }
    const loanDoc: Partial<LoanRow> = { ...loan }
    delete loanDoc.id
    tx.set(loanRef, loanDoc)

    const historyCount = plan.history.length
    const installments: LoanInstallmentRow[] = plan.dueDates.map((due, i) => {
      const isHistory = i < historyCount
      return {
        id: `${loanId}_i${i + 1}`, loan_id: loanId, installment_number: i + 1, due_date: due, installment_amount: plan.amounts[i],
        amount_paid: isHistory ? plan.amounts[i] : '0.00', remaining_amount: isHistory ? '0.00' : plan.amounts[i], status: isHistory ? 'paid' : 'unpaid',
        payment_date: isHistory ? due : null, remarks: isHistory ? 'Paid before the loans were consolidated' : null, penalty_amount: '0.00',
        principal_component: plan.splits[i].principalComponent, interest_component: plan.splits[i].interestComponent,
        ...(isHistory ? { consolidation_transfer_paid_amount: plan.transferred[i] } : {}),
        created_at: now, updated_at: now,
      }
    })
    for (const inst of installments) {
      const doc: Partial<LoanInstallmentRow> = { ...inst }
      delete doc.id
      tx.set(ctx.db.collection('loan_installments').doc(inst.id), doc)
    }

    // The ONLY cash movement: the new money handed over (carried balances and the interest on the new part move no cash).
    if (new Decimal(figures.cashDisbursed).greaterThan(0)) {
      const ledger: Omit<CapitalTransactionRow, 'id'> = {
        capital_pool_id: pool.id, date: issueDate, type: 'loan_disbursement', direction: directionForCapitalTransactionType('loan_disbursement'), amount: figures.cashDisbursed,
        reference_type: 'loan', reference_id: loanId, description: 'New money handed over when loans were consolidated', created_by: actor.uid, created_at: now,
      }
      tx.set(ctx.db.collection('capital_transactions').doc(`loan_disbursement_${loanId}`), ledger)
    }

    const revision: Omit<ScheduleRevisionRow, 'id'> = {
      loan_id: loanId, version: 1, action: 'activated', reason: 'Created by consolidating loans', before: null,
      after: installments.map((i) => ({ installment_number: i.installment_number, due_date: i.due_date, installment_amount: i.installment_amount, principal_component: i.principal_component, interest_component: i.interest_component, amount_paid: i.amount_paid })),
      draft_id: '', actor_id: actor.uid, created_at: now,
    }
    tx.set(ctx.db.collection('schedule_revisions').doc(`${loanId}_v1`), revision)

    const previousStatuses: ConsolidationRow['previous_statuses'] = {}
    for (const s of sources) {
      previousStatuses[s.loan.id] = s.loan.status
      tx.update(ctx.db.collection('loans').doc(s.loan.id), { status: 'consolidated', consolidated_into: loanId, consolidation_id: consolidationId, updated_at: now })
    }
    const record: Omit<ConsolidationRow, 'id'> = {
      customer_id: customerId, source_loan_ids: sources.map((s) => s.loan.id), new_loan_id: loanId, carried_forward: figures.carriedForward, history_paid: figures.historyPaid,
      pending_balance: figures.pendingBalance, new_money: figures.newMoney, new_interest: figures.newInterest, opening_outstanding: figures.openingOutstanding,
      previous_statuses: previousStatuses, created_by: actor.uid, created_at: now, reversed_at: null, reversed_by: null, reversal_reason: null,
    }
    tx.set(ctx.db.collection('loan_consolidations').doc(consolidationId), record)
    writeAudit(tx, ctx, `aud_consolidate_${loanId}`, actor, 'loan_creation', 'loans', loanId, null, { ...loan, rolled_loan_codes: sources.map((s) => s.loan.loan_code), carried_forward: figures.carriedForward, history_paid: figures.historyPaid, new_money: figures.newMoney, opening_outstanding: figures.openingOutstanding })
    return { loan, installments, alreadyDone: false }
  })
}

/**
 * DB_Admin only. Undoes a consolidation while nothing has been paid on the new loan: the new loan is archived, the cash for the new
 * money is reversed (an offsetting ledger entry, the original is never edited), and every rolled loan returns to the status it had.
 * Once a payment is recorded on the new loan the consolidation can no longer be undone, because the rolled loans' balances would be wrong.
 */
export async function reverseConsolidation(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<{ reversed: true; alreadyReversed: boolean }> {
  requireRole(actor, ['DB_Admin'])
  const input = asObject(rawInput)
  const loanId = reqStr(input, 'loanId', 100)
  const reason = str(input, 'reason', { required: true, max: 300 }) as string
  if (reason.length < 3) throw new CommandError('Give a reason (at least 3 characters).')
  return ctx.db.runTransaction(async (tx) => {
    const loanSnap = await tx.get(ctx.db.collection('loans').doc(loanId))
    const loan = loanSnap.exists ? ({ id: loanSnap.id, ...loanSnap.data() } as LoanRow) : undefined
    if (!loan) throw new CommandError('Loan not found.', 404)
    if (!loan.consolidated_from?.length || !loan.consolidation_id) throw new CommandError('This loan was not created by a consolidation.', 409)
    const recordRef = ctx.db.collection('loan_consolidations').doc(loan.consolidation_id)
    const [recordSnap, payments, disb, ...sourceSnaps] = await Promise.all([
      tx.get(recordRef),
      tx.get(ctx.db.collection('collections').where('loan_id', '==', loanId).where('deleted_at', '==', null).limit(1)),
      tx.get(ctx.db.collection('capital_transactions').doc(`loan_disbursement_${loanId}`)),
      ...loan.consolidated_from.map((id) => tx.get(ctx.db.collection('loans').doc(id))),
    ])
    const record = recordSnap.data() as Omit<ConsolidationRow, 'id'> | undefined
    if (!record) throw new CommandError('The consolidation record is missing. Contact the administrator.', 500)
    if (record.reversed_at || loan.deleted_at) return { reversed: true as const, alreadyReversed: true }
    if (!payments.empty) throw new CommandError('A payment has been recorded on the new loan, so the consolidation can no longer be undone. Reverse that payment first.', 409)
    for (const [i, snap] of sourceSnaps.entries()) {
      const s = snap.data() as Omit<LoanRow, 'id'> | undefined
      if (!s || s.status !== 'consolidated' || s.consolidated_into !== loanId) throw new CommandError(`${loan.consolidated_from?.[i]} is no longer in the state this consolidation left it; it cannot be undone automatically.`, 409)
    }

    const now = ctx.now().toISOString()
    tx.update(ctx.db.collection('loans').doc(loanId), { deleted_at: now, deleted_by: actor.uid, updated_at: now })
    if (disb.exists) {
      const d = disb.data() as Omit<CapitalTransactionRow, 'id'>
      tx.set(ctx.db.collection('capital_transactions').doc(`loan_disbursement_reversal_${loanId}`), {
        ...d, type: 'loan_disbursement_reversal', direction: directionForCapitalTransactionType('loan_disbursement_reversal'),
        description: 'Reversal of new money handed over -- consolidation undone', created_by: actor.uid, created_at: now,
      })
    }
    for (const id of loan.consolidated_from) {
      tx.update(ctx.db.collection('loans').doc(id), { status: record.previous_statuses[id] ?? 'active', consolidated_into: null, updated_at: now })
    }
    tx.update(recordRef, { reversed_at: now, reversed_by: actor.uid, reversal_reason: reason })
    writeAudit(tx, ctx, auditId(ctx, 'aud_unconsolidate'), actor, 'update', 'loans', loanId, loan, { consolidation_undone: true, reason, restored_loan_ids: loan.consolidated_from })
    return { reversed: true as const, alreadyReversed: false }
  })
}
