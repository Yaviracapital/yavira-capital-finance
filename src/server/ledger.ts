import Decimal from 'decimal.js'
import type { CapitalPoolRow, CapitalTransactionRow, CapitalTransactionType } from '../types/database.types'
import { computeBusinessCash, directionForCapitalTransactionType } from '../engine/capitalEngine'
import { BUSINESS } from '../config/business'
import { loadOrPlanPool } from './pool'
import { CommandError, asObject, isoDate, money, reqStr, requestId, requireRole, reserveCounter, str, writeAudit, type Actor, type ServerContext } from './core'

/** The manual cash movements that exist in the ledger and the Daily Ledger columns (decision D-7 / G-5). */
const MANUAL_KINDS = {
  owner_capital: 'additional_capital',
  other_income: 'other_income',
  other_expense: 'other_expense',
  owner_drawing: 'owner_drawing',
} as const satisfies Record<string, CapitalTransactionType>

/** Which entry type reverses which. Only manual entries are reversible here; a reversal itself is never reversed. */
const REVERSAL_OF = {
  additional_capital: 'additional_capital_reversal',
  other_income: 'other_income_reversal',
  other_expense: 'other_expense_reversal',
  owner_drawing: 'owner_drawing_reversal',
} as const satisfies Partial<Record<CapitalTransactionType, CapitalTransactionType>>

/**
 * Manager+. Records owner capital put in, owner drawings taken out, or income/expense that is not a loan or an expense-register item
 * (bank interest, a bank charge, ...). Append-only and idempotent on requestId; a description is mandatory because these entries
 * have no other record behind them. A wrong entry is corrected with reverseManualLedgerEntry (DB_Admin).
 * A drawing that would take Business Cash below the minimum reserve is refused (BUSINESS.drawingsMayBreachReserve, open decision D-10).
 */
export async function recordManualLedgerEntry(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<CapitalTransactionRow> {
  requireRole(actor, ['DB_Admin', 'Manager'])
  const input = asObject(rawInput)
  const kind = reqStr(input, 'kind') as keyof typeof MANUAL_KINDS
  if (!Object.prototype.hasOwnProperty.call(MANUAL_KINDS, kind)) throw new CommandError('Choose owner capital, owner drawing, other income or other expense.')
  const date = isoDate(input, 'date') as string
  const amount = money(input, 'amount')
  const description = reqStr(input, 'description', 300)
  if (description.length < 3) throw new CommandError('Describe what this entry is for (at least 3 characters).')
  const id = `manual_${requestId(input)}`
  const type = MANUAL_KINDS[kind]
  return ctx.db.runTransaction(async (tx) => {
    const ref = ctx.db.collection('capital_transactions').doc(id)
    const existing = await tx.get(ref)
    if (existing.exists) return { id, ...existing.data() } as CapitalTransactionRow
    const { pool, commit } = await loadOrPlanPool(tx, ctx, actor, null)
    // Drawings take a shared guard document so two simultaneous drawings cannot both pass the cash check.
    const guard = kind === 'owner_drawing' ? await reserveCounter(tx, ctx.db, 'drawing_guard') : null
    if (kind === 'owner_drawing' && !BUSINESS.drawingsMayBreachReserve) {
      const rows = (await tx.get(ctx.db.collection('capital_transactions').where('capital_pool_id', '==', pool.id))).docs.map((d) => ({ id: d.id, ...d.data() }) as CapitalTransactionRow)
      const cashAfter = new Decimal(computeBusinessCash(rows, pool.id)).minus(amount)
      if (cashAfter.lessThan(pool.minimum_reserve)) {
        throw new CommandError(`This drawing would take Business Cash to ${cashAfter.toFixed(2)}, below the minimum reserve of ${pool.minimum_reserve}. Nothing was saved.`, 409)
      }
    }
    const now = ctx.now().toISOString()
    guard?.commit()
    const row: CapitalTransactionRow = { id, capital_pool_id: pool.id, date, type, direction: directionForCapitalTransactionType(type), amount, reference_type: 'manual', reference_id: id, description, created_by: actor.uid, created_at: now }
    commit()
    const doc: Partial<CapitalTransactionRow> = { ...row }
    delete doc.id
    tx.set(ref, doc)
    writeAudit(tx, ctx, `aud_${id}`, actor, 'create', 'capital_transactions', id, null, row)
    return row
  })
}

/** Manager+. Sets the minimum cash the business wants to keep (drives the low-cash warning). Creates the pool if it does not exist yet. */
export async function setMinimumReserve(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<CapitalPoolRow> {
  requireRole(actor, ['DB_Admin', 'Manager'])
  const minimumReserve = money(asObject(rawInput), 'minimumReserve', { allowZero: true })
  return ctx.db.runTransaction(async (tx) => {
    const { pool, commit } = await loadOrPlanPool(tx, ctx, actor, null)
    commit()
    const now = ctx.now().toISOString()
    const after: CapitalPoolRow = { ...pool, minimum_reserve: minimumReserve, updated_at: now }
    const doc: Partial<CapitalPoolRow> = { ...after }
    delete doc.id
    tx.set(ctx.db.collection('capital_pools').doc(pool.id), doc)
    writeAudit(tx, ctx, `aud_pool_reserve_${ctx.now().getTime()}`, actor, 'settings_change', 'capital_pools', pool.id, { minimum_reserve: pool.minimum_reserve }, { minimum_reserve: minimumReserve })
    return after
  })
}

/**
 * DB_Admin only. Corrects a mistaken manual entry by appending an offsetting entry of the matching reversal type (same pool, same
 * date, so the pair nets out in the Daily Ledger); the original row is never edited. A reason is mandatory. Idempotent: reversing an
 * already-reversed entry returns the existing reversal. Loan, payment and expense postings are not reversible here (they have their own flows).
 */
export async function reverseManualLedgerEntry(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<CapitalTransactionRow> {
  requireRole(actor, ['DB_Admin'])
  const input = asObject(rawInput)
  const entryId = reqStr(input, 'entryId', 140)
  const reason = str(input, 'reason', { required: true, max: 300 }) as string
  if (reason.length < 3) throw new CommandError('Give a reason (at least 3 characters).')
  const reversalId = `manualrev_${entryId}`
  return ctx.db.runTransaction(async (tx) => {
    const [originalSnap, reversalSnap] = await Promise.all([tx.get(ctx.db.collection('capital_transactions').doc(entryId)), tx.get(ctx.db.collection('capital_transactions').doc(reversalId))])
    if (reversalSnap.exists) return { id: reversalId, ...reversalSnap.data() } as CapitalTransactionRow
    const original = originalSnap.exists ? ({ id: entryId, ...originalSnap.data() } as CapitalTransactionRow) : undefined
    if (!original) throw new CommandError('Ledger entry not found.', 404)
    const reversalType = original.reference_type === 'manual' ? (REVERSAL_OF as Partial<Record<CapitalTransactionType, CapitalTransactionType>>)[original.type] : undefined
    if (!reversalType) throw new CommandError('Only manual cash entries can be reversed here. Reverse loans, payments and expenses from their own pages.', 409)
    const now = ctx.now().toISOString()
    const row: CapitalTransactionRow = {
      id: reversalId, capital_pool_id: original.capital_pool_id, date: original.date, type: reversalType, direction: directionForCapitalTransactionType(reversalType),
      amount: original.amount, reference_type: 'manual', reference_id: entryId, description: `Reversal: ${reason}`, created_by: actor.uid, created_at: now,
    }
    const doc: Partial<CapitalTransactionRow> = { ...row }
    delete doc.id
    tx.set(ctx.db.collection('capital_transactions').doc(reversalId), doc)
    writeAudit(tx, ctx, `aud_${reversalId}`, actor, 'update', 'capital_transactions', entryId, original, row)
    return row
  })
}
