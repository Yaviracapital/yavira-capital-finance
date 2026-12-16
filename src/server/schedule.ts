import type { LoanInstallmentRow, LoanRow, ScheduleRevisionRow, ScheduleSnapshotLine } from '../types/database.types'
import { sumMoney, toMoney } from '../engine/financialEngine'
import { isInstallmentLocked, splitScheduleAfterEdit, validateScheduleLines } from '../engine/scheduleEngine'
import { BUSINESS } from '../config/business'
import { todayInBusinessZone } from '../domain/businessDate'
import { nextLoanStatus } from './status'
import { CommandError, asObject, isoDate, money, reqStr, requestId, requireRole, str, writeAudit, type Actor, type ServerContext } from './core'

interface EditLine {
  installmentId: string | null
  dueDate: string
  amount: string
}

const snapshot = (rows: Pick<LoanInstallmentRow, 'installment_number' | 'due_date' | 'installment_amount' | 'principal_component' | 'interest_component' | 'amount_paid'>[]): ScheduleSnapshotLine[] =>
  rows.map((i) => ({ installment_number: i.installment_number, due_date: i.due_date, installment_amount: i.installment_amount, principal_component: i.principal_component, interest_component: i.interest_component, amount_paid: i.amount_paid }))

/**
 * Manager+. Corrects the repayment schedule of an ACTIVE loan, in one transaction.
 *
 *  - Only installments with NO payment on them can change (moved, re-amounted, removed, or added). Anything paid or part-paid is locked and keeps its date and amount.
 *  - The schedule must still add up to the loan's total repayment EXACTLY (an amount difference is refused, never spread).
 *  - Principal/interest are re-split with the same engine function loan creation uses (locked installments keep their stored split).
 *  - The change is stored as a new numbered revision (before + after + mandatory reason + who) and an audit entry; nothing in the cash ledger changes
 *    because no money moves.
 *  - `baseVersion` is the schedule version the user was looking at: a screen that is out of date, or a payment that landed on an installment
 *    in the meantime, is refused with a clear message instead of silently overwriting it. Idempotent on requestId.
 */
export async function correctLoanSchedule(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<{ loan: LoanRow; installments: LoanInstallmentRow[]; alreadyApplied: boolean }> {
  requireRole(actor, ['DB_Admin', 'Manager'])
  const input = asObject(rawInput)
  const loanId = reqStr(input, 'loanId', 100)
  const reason = str(input, 'reason', { required: true, max: 300 }) as string
  if (reason.length < 3) throw new CommandError('Give a reason for the change (at least 3 characters).')
  const baseVersion = Number(input.baseVersion)
  if (!Number.isInteger(baseVersion) || baseVersion < 1) throw new CommandError('baseVersion is required.')
  const reqId = requestId(input)
  if (!Array.isArray(input.lines)) throw new CommandError('lines must be a list.')
  if (input.lines.length > BUSINESS.limits.maxInstallments) throw new CommandError(`A schedule can have at most ${BUSINESS.limits.maxInstallments} installments.`)
  const lines: EditLine[] = input.lines.map((raw) => {
    const l = asObject(raw)
    return { installmentId: str(l, 'installmentId', { max: 140 }), dueDate: isoDate(l, 'dueDate') as string, amount: money(l, 'amount') }
  })
  const newVersion = baseVersion + 1

  return ctx.db.runTransaction(async (tx) => {
    const loanRef = ctx.db.collection('loans').doc(loanId)
    const nextRevisionRef = ctx.db.collection('schedule_revisions').doc(`${loanId}_v${newVersion}`)
    const [loanSnap, instSnap, nextRevision] = await Promise.all([tx.get(loanRef), tx.get(ctx.db.collection('loan_installments').where('loan_id', '==', loanId)), tx.get(nextRevisionRef)])
    const loan = loanSnap.exists ? ({ id: loanId, ...loanSnap.data() } as LoanRow) : undefined
    if (!loan || loan.deleted_at) throw new CommandError('Loan not found.', 404)
    const current = instSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as LoanInstallmentRow).sort((a, b) => a.installment_number - b.installment_number)

    if (nextRevision.exists) {
      // The version we were asked to create already exists: our own retry (success) or somebody else's correction (stale screen).
      if ((nextRevision.data() as ScheduleRevisionRow).request_id === reqId) return { loan, installments: current, alreadyApplied: true }
      throw new CommandError('This loan\'s schedule was changed by someone else after you opened it. Reload the page and make your change again.', 409)
    }
    if ((loan.schedule_version ?? 1) !== baseVersion) throw new CommandError('This loan\'s schedule was changed after you opened it. Reload the page and make your change again.', 409)
    if (loan.status === 'cancelled' || loan.status === 'consolidated') throw new CommandError('This loan\'s schedule cannot be changed.', 409)

    const byId = new Map(current.map((i) => [i.id, i]))
    const locked = current.filter(isInstallmentLocked)
    const editable = current.filter((i) => !isInstallmentLocked(i))
    if (editable.length === 0) throw new CommandError('Every installment of this loan already has a payment, so there is nothing left to change.', 409)
    const editableIds = new Set(editable.map((i) => i.id))

    const seen = new Set<string>()
    for (const l of lines) {
      if (!l.installmentId) continue
      if (seen.has(l.installmentId)) throw new CommandError('The same installment was listed twice.')
      seen.add(l.installmentId)
      if (!byId.has(l.installmentId)) throw new CommandError('An installment in your change does not belong to this loan.', 404)
      if (!editableIds.has(l.installmentId)) throw new CommandError(`Installment ${byId.get(l.installmentId)?.installment_number} has a payment on it now and can no longer be changed. Reload the page.`, 409)
    }
    const removed = editable.filter((i) => !seen.has(i.id))
    const penalised = removed.find((i) => Number(i.penalty_amount ?? '0') > 0)
    if (penalised) throw new CommandError(`Installment ${penalised.installment_number} has a penalty recorded. Clear the penalty first, then remove it.`, 409)

    type Planned = { kind: 'locked' | 'edit' | 'new'; inst: LoanInstallmentRow | null; dueDate: string; amount: string }
    const planned: Planned[] = [
      ...locked.map((i): Planned => ({ kind: 'locked', inst: i, dueDate: i.due_date, amount: i.installment_amount })),
      ...lines.map((l): Planned => ({ kind: l.installmentId ? 'edit' : 'new', inst: l.installmentId ? (byId.get(l.installmentId) as LoanInstallmentRow) : null, dueDate: l.dueDate, amount: l.amount })),
    ].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || (a.kind === 'locked' ? -1 : 1) - (b.kind === 'locked' ? -1 : 1))
    if (planned.length < 1 || planned.length > BUSINESS.limits.maxInstallments) throw new CommandError(`A schedule needs between 1 and ${BUSINESS.limits.maxInstallments} installments.`)

    const draft = planned.map((p, i) => ({ installmentNumber: i + 1, dueDate: p.dueDate, installmentAmount: p.amount, locked: p.kind === 'locked' }))
    const validation = validateScheduleLines(draft, loan.total_repayment)
    if (!validation.ok) throw new CommandError(validation.issues.map((i) => i.message).join(' '))
    let split
    try {
      split = splitScheduleAfterEdit(draft, loan.loan_amount, loan.interest_amount, planned.flatMap((p, i) => (p.kind === 'locked' && p.inst ? [{ installmentNumber: i + 1, principalComponent: p.inst.principal_component, interestComponent: p.inst.interest_component }] : [])))
    } catch (e) {
      throw new CommandError(e instanceof Error ? e.message : 'The schedule could not be recalculated.')
    }

    const now = ctx.now().toISOString()
    const after: LoanInstallmentRow[] = planned.map((p, i) => {
      const number = i + 1
      const base = p.inst
      const paid = base?.amount_paid ?? '0.00'
      return {
        id: base?.id ?? `${loanId}_c${newVersion}_${number}`,
        loan_id: loanId,
        installment_number: number,
        due_date: p.dueDate,
        installment_amount: toMoney(p.amount),
        amount_paid: paid,
        remaining_amount: p.kind === 'locked' && base ? base.remaining_amount : toMoney(p.amount),
        status: base?.status ?? 'unpaid',
        payment_date: base?.payment_date ?? null,
        remarks: base?.remarks ?? null,
        penalty_amount: base?.penalty_amount ?? '0.00',
        principal_component: split[i].principalComponent,
        interest_component: split[i].interestComponent,
        created_at: base?.created_at ?? now,
        updated_at: p.kind === 'locked' && base && base.installment_number === number ? base.updated_at : now,
      }
    })

    for (const row of after) {
      const doc: Partial<LoanInstallmentRow> = { ...row }
      delete doc.id
      tx.set(ctx.db.collection('loan_installments').doc(row.id), doc)
    }
    for (const gone of removed) tx.delete(ctx.db.collection('loan_installments').doc(gone.id))

    const updatedLoan: LoanRow = {
      ...loan,
      schedule_version: newVersion,
      number_of_installments: after.length,
      start_date: after[0].due_date,
      end_date: after[after.length - 1].due_date,
      status: nextLoanStatus(loan, after, todayInBusinessZone(ctx.now())),
      updated_at: now,
    }
    const loanDoc: Partial<LoanRow> = { ...updatedLoan }
    delete loanDoc.id
    tx.set(loanRef, loanDoc)

    const revision: Omit<ScheduleRevisionRow, 'id'> = {
      loan_id: loanId, version: newVersion, action: 'corrected', reason, before: snapshot(current), after: snapshot(after), draft_id: '', actor_id: actor.uid, request_id: reqId, created_at: now,
    }
    tx.set(nextRevisionRef, revision)
    writeAudit(
      tx, ctx, `aud_sched_${loanId}_v${newVersion}`, actor, 'schedule_corrected', 'loans', loanId,
      { schedule_version: baseVersion, number_of_installments: current.length, end_date: loan.end_date, total_repayment: sumMoney(current.map((i) => i.installment_amount)) },
      { schedule_version: newVersion, number_of_installments: after.length, end_date: updatedLoan.end_date, total_repayment: sumMoney(after.map((i) => i.installment_amount)), reason },
    )
    return { loan: updatedLoan, installments: after, alreadyApplied: false }
  })
}
