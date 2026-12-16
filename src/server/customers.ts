import type { CustomerRow } from '../types/database.types'
import { BUSINESS } from '../config/business'
import { formatCode, reserveCounter, writeAudit, CommandError, asObject, reqStr, str, requestId, requireRole, type Actor, type ServerContext } from './core'


function customerFields(input: Record<string, unknown>) {
  const mobile = reqStr(input, 'mobile', 20)
  if (!/^\d{10}$/.test(mobile)) throw new CommandError('Mobile number must be exactly 10 digits.')
  const altMobile = str(input, 'altMobile', { max: 20 })
  const refMobile = str(input, 'referenceMobile', { max: 20 })
  for (const [label, v] of [['Alternate mobile', altMobile], ['Reference mobile', refMobile]] as const) {
    if (v && !/^\d{10}$/.test(v)) throw new CommandError(`${label} must be exactly 10 digits.`)
  }
  return {
    name: reqStr(input, 'name', 120),
    mobile,
    short_name: str(input, 'shortName', { max: 60 }),
    alt_mobile: altMobile,
    address: str(input, 'address', { max: 300 }),
    area: str(input, 'area', { max: 100 }),
    district: str(input, 'district', { max: 100 }),
    state: str(input, 'state', { max: 100 }),
    occupation: str(input, 'occupation', { max: 100 }),
    reference_name: str(input, 'referenceName', { max: 120 }),
    reference_mobile: refMobile,
    notes: str(input, 'notes', { max: 1000 }),
  }
}

/** Manager+ (decision E-2: Staff cannot create customers). Idempotent on requestId. */
export async function createCustomer(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<CustomerRow> {
  requireRole(actor, ['DB_Admin', 'Manager'])
  const input = asObject(rawInput)
  const fields = customerFields(input)
  const reqId = requestId(input)
  const id = `cust_${reqId}`
  return ctx.db.runTransaction(async (tx) => {
    const ref = ctx.db.collection('customers').doc(id)
    const existing = await tx.get(ref)
    if (existing.exists) return { id, ...existing.data() } as CustomerRow // retry of the same request
    const counter = await reserveCounter(tx, ctx.db, 'customer_code')
    const now = ctx.now().toISOString()
    const row: CustomerRow = {
      id,
      customer_code: formatCode(BUSINESS.codePrefixes.customer, counter.value),
      ...fields,
      country: BUSINESS.locale.country,
      active: true,
      created_by: actor.uid,
      created_at: now,
      updated_at: now,
      deleted_at: null,
      deleted_by: null,
    }
    const doc: Partial<CustomerRow> = { ...row }
    delete doc.id
    tx.set(ref, doc)
    counter.commit()
    writeAudit(tx, ctx, `aud_${id}`, actor, 'create', 'customers', id, null, row)
    return row
  })
}

export async function updateCustomer(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<CustomerRow> {
  requireRole(actor, ['DB_Admin', 'Manager'])
  const input = asObject(rawInput)
  const id = reqStr(input, 'customerId', 100)
  const fields = customerFields(input)
  return ctx.db.runTransaction(async (tx) => {
    const ref = ctx.db.collection('customers').doc(id)
    const snap = await tx.get(ref)
    const before = snap.data() as Omit<CustomerRow, 'id'> | undefined
    if (!before || before.deleted_at) throw new CommandError('Customer not found.', 404)
    const after = { ...before, ...fields, updated_at: ctx.now().toISOString() }
    tx.set(ref, after)
    writeAudit(tx, ctx, `aud_upd_${id}_${ctx.now().getTime()}`, actor, 'update', 'customers', id, { id, ...before }, { id, ...after })
    return { id, ...after } as CustomerRow
  })
}

/** DB_Admin only; refused while the customer still has live loans. */
export async function deleteCustomer(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<{ deleted: true }> {
  requireRole(actor, ['DB_Admin'])
  const id = reqStr(asObject(rawInput), 'customerId', 100)
  return ctx.db.runTransaction(async (tx) => {
    const ref = ctx.db.collection('customers').doc(id)
    const snap = await tx.get(ref)
    const before = snap.data() as Omit<CustomerRow, 'id'> | undefined
    if (!before) throw new CommandError('Customer not found.', 404)
    if (before.deleted_at) return { deleted: true as const }
    const loans = await tx.get(ctx.db.collection('loans').where('customer_id', '==', id).where('deleted_at', '==', null).limit(1))
    if (!loans.empty) throw new CommandError('This customer still has loans. Delete or close them first.', 409)
    const now = ctx.now().toISOString()
    tx.update(ref, { deleted_at: now, deleted_by: actor.uid, updated_at: now })
    writeAudit(tx, ctx, `aud_del_${id}`, actor, 'delete', 'customers', id, { id, ...before }, null)
    return { deleted: true as const }
  })
}
