import type { CapitalTransactionRow, ExpenseCategoryRow, ExpenseRow, PaymentMode } from '../types/database.types'
import { BUSINESS } from '../config/business'
import { directionForCapitalTransactionType } from '../engine/capitalEngine'
import { loadOrPlanPool } from './pool'
import { CommandError, asObject, isoDate, money, reqStr, requestId, requireRole, str, writeAudit, type Actor, type ServerContext } from './core'

const PAYMENT_MODES: readonly PaymentMode[] = ['cash', 'cheque', 'upi', 'online', 'bank_transfer', 'rtgs', 'other']

const strip = <T extends { id: string }>(row: T): Omit<T, 'id'> => {
  const copy: Partial<T> = { ...row }
  delete copy.id
  return copy as Omit<T, 'id'>
}

function ledgerEntry(poolId: string, type: 'business_expense' | 'business_expense_reversal', date: string, amount: string, expenseId: string, actor: Actor, now: string, description: string | null): Omit<CapitalTransactionRow, 'id'> {
  return { capital_pool_id: poolId, date, type, direction: directionForCapitalTransactionType(type), amount, reference_type: 'expense', reference_id: expenseId, description, created_by: actor.uid, created_at: now }
}

function mode(input: Record<string, unknown>): PaymentMode {
  const m = reqStr(input, 'paymentMode') as PaymentMode
  if (!PAYMENT_MODES.includes(m)) throw new CommandError('Choose a valid payment mode.')
  return m
}

/**
 * Records a business expense and its cash-ledger posting in one transaction. Staff, Manager and DB_Admin may enter expenses
 * (the matrix grants Staff view+create); the server posts to the capital pool on their behalf, so Staff never needs capital access
 * (IM's client-side version failed for Staff after saving the expense, leaving it unposted). Idempotent on requestId.
 */
export async function createExpense(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<ExpenseRow> {
  requireRole(actor, ['DB_Admin', 'Manager', 'Staff'])
  const input = asObject(rawInput)
  const reqId = requestId(input)
  const fields = {
    expense_date: isoDate(input, 'expenseDate') as string,
    category_id: reqStr(input, 'categoryId', 100),
    description: str(input, 'description', { max: 300 }),
    amount: money(input, 'amount'),
    payment_mode: mode(input),
  }
  const id = `exp_${reqId}`
  return ctx.db.runTransaction(async (tx) => {
    const ref = ctx.db.collection('expenses').doc(id)
    const [existing, categorySnap] = await Promise.all([tx.get(ref), tx.get(ctx.db.collection('expense_categories').doc(fields.category_id))])
    if (existing.exists) return { id, ...existing.data() } as ExpenseRow
    const category = categorySnap.data() as Omit<ExpenseCategoryRow, 'id'> | undefined
    if (!category || !category.active) throw new CommandError('Choose an active expense category.')
    const { pool, commit } = await loadOrPlanPool(tx, ctx, actor, null)
    const now = ctx.now().toISOString()
    const row: ExpenseRow = { id, ...fields, capital_pool_id: pool.id, ledger_version: 1, created_by: actor.uid, created_at: now, updated_at: now, deleted_at: null, deleted_by: null }
    commit()
    tx.set(ref, strip(row))
    tx.set(ctx.db.collection('capital_transactions').doc(`exp_${id}_1`), ledgerEntry(pool.id, 'business_expense', fields.expense_date, fields.amount, id, actor, now, null))
    writeAudit(tx, ctx, `aud_${id}`, actor, 'create', 'expenses', id, null, row)
    return row
  })
}

/**
 * Manager+. The ledger is append-only, so a changed amount or date is carried over as an offsetting pair -- reverse what is posted,
 * post the new figures -- never an edit (same rule as IM). A change to description/category/mode alone posts nothing.
 */
export async function updateExpense(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<ExpenseRow> {
  requireRole(actor, ['DB_Admin', 'Manager'])
  const input = asObject(rawInput)
  const id = reqStr(input, 'expenseId', 120)
  const fields = {
    expense_date: isoDate(input, 'expenseDate') as string,
    category_id: reqStr(input, 'categoryId', 100),
    description: str(input, 'description', { max: 300 }),
    amount: money(input, 'amount'),
    payment_mode: mode(input),
  }
  return ctx.db.runTransaction(async (tx) => {
    const ref = ctx.db.collection('expenses').doc(id)
    const [snap, categorySnap] = await Promise.all([tx.get(ref), tx.get(ctx.db.collection('expense_categories').doc(fields.category_id))])
    const before = snap.exists ? ({ id, ...snap.data() } as ExpenseRow) : undefined
    if (!before || before.deleted_at) throw new CommandError('Expense not found.', 404)
    const category = categorySnap.data() as Omit<ExpenseCategoryRow, 'id'> | undefined
    if (!category || (!category.active && fields.category_id !== before.category_id)) throw new CommandError('Choose an active expense category.')
    const postingChanged = before.amount !== fields.amount || before.expense_date !== fields.expense_date
    const { pool, commit } = postingChanged ? await loadOrPlanPool(tx, ctx, actor, before.capital_pool_id) : { pool: null, commit: () => undefined }
    const now = ctx.now().toISOString()
    const version = postingChanged ? before.ledger_version + 1 : before.ledger_version
    const after: ExpenseRow = { ...before, ...fields, ledger_version: version, updated_at: now }
    commit()
    tx.set(ref, strip(after))
    if (pool) {
      tx.set(ctx.db.collection('capital_transactions').doc(`expr_${id}_${before.ledger_version}`), ledgerEntry(pool.id, 'business_expense_reversal', before.expense_date, before.amount, id, actor, now, 'Expense edited: previous amount/date reversed'))
      tx.set(ctx.db.collection('capital_transactions').doc(`exp_${id}_${version}`), ledgerEntry(pool.id, 'business_expense', fields.expense_date, fields.amount, id, actor, now, 'Expense edited: new amount/date posted'))
    }
    writeAudit(tx, ctx, `aud_upd_${id}_v${version}_${ctx.now().getTime()}`, actor, 'update', 'expenses', id, before, after)
    return after
  })
}

/** DB_Admin only. Archives the expense and reverses its CURRENT posting. Idempotent. */
export async function deleteExpense(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<{ deleted: true }> {
  requireRole(actor, ['DB_Admin'])
  const id = reqStr(asObject(rawInput), 'expenseId', 120)
  return ctx.db.runTransaction(async (tx) => {
    const ref = ctx.db.collection('expenses').doc(id)
    const snap = await tx.get(ref)
    const before = snap.exists ? ({ id, ...snap.data() } as ExpenseRow) : undefined
    if (!before) throw new CommandError('Expense not found.', 404)
    if (before.deleted_at) return { deleted: true as const }
    const { pool, commit } = await loadOrPlanPool(tx, ctx, actor, before.capital_pool_id)
    const now = ctx.now().toISOString()
    commit()
    tx.update(ref, { deleted_at: now, deleted_by: actor.uid, updated_at: now })
    tx.set(ctx.db.collection('capital_transactions').doc(`expr_${id}_${before.ledger_version}`), ledgerEntry(pool.id, 'business_expense_reversal', before.expense_date, before.amount, id, actor, now, 'Expense deleted'))
    writeAudit(tx, ctx, `aud_del_${id}`, actor, 'delete', 'expenses', id, before, null)
    return { deleted: true as const }
  })
}

// ---- categories --------------------------------------------------------------------------------------------------

/** Manager+. Names are unique (case-insensitive). Idempotent on requestId. */
export async function createExpenseCategory(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<ExpenseCategoryRow> {
  requireRole(actor, ['DB_Admin', 'Manager'])
  const input = asObject(rawInput)
  const name = reqStr(input, 'name', 80)
  const id = `cat_${requestId(input)}`
  return ctx.db.runTransaction(async (tx) => {
    const ref = ctx.db.collection('expense_categories').doc(id)
    const [self, all] = await Promise.all([tx.get(ref), tx.get(ctx.db.collection('expense_categories'))])
    if (self.exists) return { id, ...self.data() } as ExpenseCategoryRow
    if (all.docs.some((d) => String(d.data().name).toLowerCase() === name.toLowerCase())) throw new CommandError('A category with this name already exists.', 409)
    const row: ExpenseCategoryRow = { id, name, active: true, created_at: ctx.now().toISOString() }
    tx.set(ref, strip(row))
    writeAudit(tx, ctx, `aud_${id}`, actor, 'create', 'expense_categories', id, null, row)
    return row
  })
}

/** Manager+. Rename and/or (de)activate. A deactivated category stays on old expenses but cannot be chosen for new ones. */
export async function updateExpenseCategory(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<ExpenseCategoryRow> {
  requireRole(actor, ['DB_Admin', 'Manager'])
  const input = asObject(rawInput)
  const id = reqStr(input, 'categoryId', 100)
  const name = str(input, 'name', { max: 80 })
  const active = input.active === undefined ? undefined : input.active === true
  return ctx.db.runTransaction(async (tx) => {
    const ref = ctx.db.collection('expense_categories').doc(id)
    const [snap, all] = await Promise.all([tx.get(ref), tx.get(ctx.db.collection('expense_categories'))])
    const before = snap.exists ? ({ id, ...snap.data() } as ExpenseCategoryRow) : undefined
    if (!before) throw new CommandError('Category not found.', 404)
    if (name && all.docs.some((d) => d.id !== id && String(d.data().name).toLowerCase() === name.toLowerCase())) throw new CommandError('A category with this name already exists.', 409)
    const after: ExpenseCategoryRow = { ...before, name: name ?? before.name, active: active ?? before.active }
    tx.set(ref, strip(after))
    writeAudit(tx, ctx, `aud_upd_${id}_${ctx.now().getTime()}`, actor, 'update', 'expense_categories', id, before, after)
    return after
  })
}

/** Manager+. Seeds the starter list ONLY into an empty category list; a no-op afterwards (safe to call on every page load). */
export async function seedDefaultExpenseCategories(ctx: ServerContext, actor: Actor, _rawInput: unknown): Promise<{ created: number }> {
  requireRole(actor, ['DB_Admin', 'Manager'])
  return ctx.db.runTransaction(async (tx) => {
    const any = await tx.get(ctx.db.collection('expense_categories').limit(1))
    if (!any.empty) return { created: 0 }
    const now = ctx.now().toISOString()
    BUSINESS.defaultExpenseCategories.forEach((name, i) => {
      const id = `cat_default_${i + 1}`
      tx.set(ctx.db.collection('expense_categories').doc(id), { name, active: true, created_at: now })
    })
    writeAudit(tx, ctx, 'aud_seed_expense_categories', actor, 'create', 'expense_categories', null, null, { seeded: BUSINESS.defaultExpenseCategories })
    return { created: BUSINESS.defaultExpenseCategories.length }
  })
}
