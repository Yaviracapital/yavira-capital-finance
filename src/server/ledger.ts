import type { CapitalPoolRow, CapitalTransactionRow, CapitalTransactionType } from '../types/database.types'
import { directionForCapitalTransactionType } from '../engine/capitalEngine'
import { loadOrPlanPool } from './pool'
import { CommandError, asObject, isoDate, money, reqStr, requestId, requireRole, writeAudit, type Actor, type ServerContext } from './core'

/** The manual cash movements that exist in the ledger and the Daily Ledger columns (decision D-7 / G-5). */
const MANUAL_KINDS = {
  owner_capital: 'additional_capital',
  other_income: 'other_income',
  other_expense: 'other_expense',
} as const satisfies Record<string, CapitalTransactionType>

/**
 * Manager+. Records owner capital put into the business, or income/expense that is not a loan or an expense-register item
 * (bank interest, a bank charge, ...). Append-only and idempotent on requestId; a description is mandatory because these entries
 * have no other record behind them. NOTE: there is deliberately no way to take money back out as "owner drawings" and no
 * reversal of a manual entry yet -- the engines have no ledger type for them; adding one is an open decision (D-8).
 */
export async function recordManualLedgerEntry(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<CapitalTransactionRow> {
  requireRole(actor, ['DB_Admin', 'Manager'])
  const input = asObject(rawInput)
  const kind = reqStr(input, 'kind') as keyof typeof MANUAL_KINDS
  if (!Object.prototype.hasOwnProperty.call(MANUAL_KINDS, kind)) throw new CommandError('Choose owner capital, other income or other expense.')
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
    const now = ctx.now().toISOString()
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
