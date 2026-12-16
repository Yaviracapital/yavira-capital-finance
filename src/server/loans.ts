import type { Firestore, Transaction } from 'firebase-admin/firestore'
import type { CapitalPoolRow, CapitalTransactionRow, CustomerRow, LoanInstallmentRow, LoanRow, RepaymentFrequency, ScheduleRevisionRow } from '../types/database.types'
import { BUSINESS } from '../config/business'
import { createLoanStatusValue } from './status'
import { splitInstallmentPrincipalInterest, directionForCapitalTransactionType } from '../engine/capitalEngine'
import { buildLoanSchedule, type LoanTerms } from '../domain/loanSchedule'
import { CommandError, asObject, formatCode, isoDate, money, reqStr, requestId, requireRole, reserveCounter, str, writeAudit, type Actor, type ServerContext } from './core'

/** The single default capital pool, created on first use inside the caller's transaction (reads first, then `create`). */
async function readDefaultPool(tx: Transaction, db: Firestore, explicitId: string | null): Promise<CapitalPoolRow | null> {
  if (explicitId) {
    const snap = await tx.get(db.collection('capital_pools').doc(explicitId))
    if (!snap.exists) throw new CommandError('Capital pool not found.', 404)
    return { id: snap.id, ...snap.data() } as CapitalPoolRow
  }
  const q = await tx.get(db.collection('capital_pools').where('is_default', '==', true).limit(1))
  return q.empty ? null : ({ id: q.docs[0].id, ...q.docs[0].data() } as CapitalPoolRow)
}

function parseTerms(input: Record<string, unknown>): LoanTerms & { customerId: string; loanIssueDate: string; contactPerson: string | null; contactNumber: string | null; capitalPoolId: string | null } {
  const frequency = reqStr(input, 'repaymentFrequency') as RepaymentFrequency
  const n = Number(input.numberOfInstallments)
  const arrOfStrings = (v: unknown, label: string): string[] | undefined => {
    if (v === undefined || v === null) return undefined
    if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) throw new CommandError(`${label} must be a list of text values.`)
    return v as string[]
  }
  const override = input.scheduleOverride === undefined || input.scheduleOverride === null ? undefined : asObject(input.scheduleOverride)
  const contactNumber = str(input, 'contactNumber', { max: 20 })
  if (contactNumber && !/^\d{10}$/.test(contactNumber)) throw new CommandError('Contact number must be exactly 10 digits.')
  const customDays = input.customFrequencyDays === undefined || input.customFrequencyDays === null ? undefined : Number(input.customFrequencyDays)
  const dates = input.monthlyPaymentDates === undefined || input.monthlyPaymentDates === null ? undefined : (input.monthlyPaymentDates as unknown[]).map(Number)
  return {
    customerId: reqStr(input, 'customerId', 100),
    loanAmount: money(input, 'loanAmount'),
    interestAmount: money(input, 'interestAmount', { allowZero: true }),
    numberOfInstallments: n,
    repaymentFrequency: frequency,
    customFrequencyDays: customDays,
    monthlyPaymentDates: dates,
    startDate: isoDate(input, 'startDate') as string,
    loanIssueDate: isoDate(input, 'loanIssueDate') as string,
    contactPerson: str(input, 'contactPerson', { max: 120 }),
    contactNumber,
    capitalPoolId: str(input, 'capitalPoolId', { max: 100 }),
    installmentAmounts: arrOfStrings(input.installmentAmounts, 'installmentAmounts'),
    scheduleOverride: override ? { dueDates: arrOfStrings(override.dueDates, 'dueDates') ?? [], installmentAmounts: arrOfStrings(override.installmentAmounts, 'installmentAmounts') ?? [] } : undefined,
  }
}

/**
 * Creates a loan, its installments (with the principal/interest split), the disbursement ledger entry, the first schedule
 * revision and the audit entry in ONE transaction -- all or nothing. Manager+ only. Idempotent on requestId (a retry returns
 * the loan the first attempt created). The schedule is RE-DERIVED here from the terms with the same engine code the browser
 * used for its preview, and the preview (scheduleOverride) is re-validated -- the client's numbers are never trusted.
 */
export async function createLoan(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<{ loan: LoanRow; installments: LoanInstallmentRow[] }> {
  requireRole(actor, ['DB_Admin', 'Manager'])
  const input = asObject(rawInput)
  const terms = parseTerms(input)
  const reqId = requestId(input)
  let schedule
  try {
    schedule = buildLoanSchedule(terms)
  } catch (e) {
    throw new CommandError(e instanceof Error ? e.message : 'Invalid loan terms.')
  }
  const { limits } = BUSINESS
  if (limits.minLoanAmount && Number(schedule.loanAmount) < Number(limits.minLoanAmount)) throw new CommandError(`Loan amount is below the minimum of ${limits.minLoanAmount}.`)
  if (limits.maxLoanAmount && Number(schedule.loanAmount) > Number(limits.maxLoanAmount)) throw new CommandError(`Loan amount is above the maximum of ${limits.maxLoanAmount}.`)
  const splits = splitInstallmentPrincipalInterest(schedule.installmentAmounts, schedule.interestAmount)
  const loanId = `loan_${reqId}`

  return ctx.db.runTransaction(async (tx) => {
    const loanRef = ctx.db.collection('loans').doc(loanId)
    const [existing, customerSnap] = await Promise.all([tx.get(loanRef), tx.get(ctx.db.collection('customers').doc(terms.customerId))])
    if (existing.exists) {
      const instSnap = await tx.get(ctx.db.collection('loan_installments').where('loan_id', '==', loanId))
      const installments = instSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as LoanInstallmentRow).sort((a, b) => a.installment_number - b.installment_number)
      return { loan: { id: loanId, ...existing.data() } as LoanRow, installments }
    }
    const customer = customerSnap.data() as CustomerRow | undefined
    if (!customer || customer.deleted_at || !customer.active) throw new CommandError('Customer not found or inactive.', 404)
    let pool = await readDefaultPool(tx, ctx.db, terms.capitalPoolId)
    if (pool && pool.status !== 'active') throw new CommandError('The capital pool is inactive.')
    const poolCounter = pool ? null : await reserveCounter(tx, ctx.db, 'pool_code')
    const loanCounter = await reserveCounter(tx, ctx.db, 'loan_code')

    const now = ctx.now().toISOString()
    if (!pool) {
      const poolId = 'pool_default'
      pool = {
        id: poolId,
        pool_code: formatCode(BUSINESS.codePrefixes.pool, (poolCounter as { value: number }).value),
        name: 'Main Pool',
        is_default: true,
        minimum_reserve: BUSINESS.defaultMinimumReserve,
        status: 'active',
        created_by: actor.uid,
        created_at: now,
        updated_at: now,
      }
      const { id: _poolId, ...poolDoc } = pool
      void _poolId
      tx.set(ctx.db.collection('capital_pools').doc(poolId), poolDoc)
      poolCounter?.commit()
    }

    const dueDates = schedule.dueDates
    const loan: LoanRow = {
      id: loanId,
      loan_code: formatCode(BUSINESS.codePrefixes.loan, loanCounter.value),
      customer_id: terms.customerId,
      loan_amount: schedule.loanAmount,
      interest_amount: schedule.interestAmount,
      total_repayment: schedule.totalRepayment,
      number_of_installments: terms.numberOfInstallments,
      repayment_frequency: terms.repaymentFrequency,
      custom_frequency_days: terms.customFrequencyDays ?? null,
      monthly_payment_dates: terms.monthlyPaymentDates ?? null,
      start_date: dueDates[0],
      end_date: dueDates[dueDates.length - 1],
      loan_issue_date: terms.loanIssueDate,
      status: createLoanStatusValue(),
      contact_person: terms.contactPerson,
      contact_number: terms.contactNumber,
      capital_pool_id: pool.id,
      schedule_version: 1,
      created_by: actor.uid,
      created_at: now,
      updated_at: now,
      deleted_at: null,
      deleted_by: null,
    }
    const loanDoc: Partial<LoanRow> = { ...loan }
    delete loanDoc.id
    tx.set(loanRef, loanDoc)
    loanCounter.commit()

    const installments: LoanInstallmentRow[] = dueDates.map((due, i) => ({
      id: `${loanId}_i${i + 1}`,
      loan_id: loanId,
      installment_number: i + 1,
      due_date: due,
      installment_amount: schedule.installmentAmounts[i],
      amount_paid: '0.00',
      remaining_amount: schedule.installmentAmounts[i],
      status: 'unpaid',
      payment_date: null,
      remarks: null,
      penalty_amount: '0.00',
      principal_component: splits[i].principalComponent,
      interest_component: splits[i].interestComponent,
      created_at: now,
      updated_at: now,
    }))
    for (const inst of installments) {
      const doc: Partial<LoanInstallmentRow> = { ...inst }
      delete doc.id
      tx.set(ctx.db.collection('loan_installments').doc(inst.id), doc)
    }

    // Interest never leaves the pool: the cash out is the loan amount only.
    const ledger: Omit<CapitalTransactionRow, 'id'> = {
      capital_pool_id: pool.id,
      date: terms.loanIssueDate,
      type: 'loan_disbursement',
      direction: directionForCapitalTransactionType('loan_disbursement'),
      amount: schedule.loanAmount,
      reference_type: 'loan',
      reference_id: loanId,
      description: null,
      created_by: actor.uid,
      created_at: now,
    }
    tx.set(ctx.db.collection('capital_transactions').doc(`loan_disbursement_${loanId}`), ledger)

    const revision: Omit<ScheduleRevisionRow, 'id'> = {
      loan_id: loanId,
      version: 1,
      action: 'activated',
      reason: null,
      before: null,
      after: installments.map((i) => ({ installment_number: i.installment_number, due_date: i.due_date, installment_amount: i.installment_amount, principal_component: i.principal_component, interest_component: i.interest_component, amount_paid: '0.00' })),
      draft_id: '',
      actor_id: actor.uid,
      created_at: now,
    }
    tx.set(ctx.db.collection('schedule_revisions').doc(`${loanId}_v1`), revision)
    writeAudit(tx, ctx, `aud_loan_${loanId}`, actor, 'loan_creation', 'loans', loanId, null, loan)
    return { loan, installments }
  })
}

/**
 * DB_Admin only. Archives a loan that has NO payments and appends an offsetting ledger entry for its disbursement
 * (append-only: the original entry is never edited). A loan with payments must have those collections reversed first.
 */
export async function deleteLoan(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<{ deleted: true }> {
  requireRole(actor, ['DB_Admin'])
  const loanId = reqStr(asObject(rawInput), 'loanId', 100)
  return ctx.db.runTransaction(async (tx) => {
    const loanRef = ctx.db.collection('loans').doc(loanId)
    const [loanSnap, payments, disb] = await Promise.all([
      tx.get(loanRef),
      tx.get(ctx.db.collection('collections').where('loan_id', '==', loanId).where('deleted_at', '==', null).limit(1)),
      tx.get(ctx.db.collection('capital_transactions').doc(`loan_disbursement_${loanId}`)),
    ])
    const before = loanSnap.data() as Omit<LoanRow, 'id'> | undefined
    if (!before) throw new CommandError('Loan not found.', 404)
    if (before.deleted_at) return { deleted: true as const }
    if (!payments.empty) throw new CommandError('This loan has recorded payments. Reverse those collections first, then delete the loan.', 409)
    const now = ctx.now().toISOString()
    tx.update(loanRef, { deleted_at: now, deleted_by: actor.uid, updated_at: now })
    if (disb.exists) {
      const d = disb.data() as Omit<CapitalTransactionRow, 'id'>
      tx.set(ctx.db.collection('capital_transactions').doc(`loan_disbursement_reversal_${loanId}`), {
        ...d,
        type: 'loan_disbursement_reversal',
        direction: directionForCapitalTransactionType('loan_disbursement_reversal'),
        description: 'Reversal of loan disbursement -- loan deleted',
        created_by: actor.uid,
        created_at: now,
      })
    }
    writeAudit(tx, ctx, `aud_del_${loanId}`, actor, 'delete', 'loans', loanId, { id: loanId, ...before }, null)
    return { deleted: true as const }
  })
}
