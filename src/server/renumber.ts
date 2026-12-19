// "Renumber codes (one-time cleanup)": gives every live customer, loan and receipt a clean code in creation order starting at 1, and puts the counters
// right after the last one, so numbering has no gaps left by test data. Modelled on the IM Enterprises tool, with one difference: IM left deleted
// records with their old numbers and set the counter above them (which keeps a gap at the end); here deleted records move to their own series
// (CUST-D000001, LOAN-D000001, RCPT-D000001) so the next real code is simply "last live code + 1".
//
//   * Live = not soft-deleted. Order = created_at, then the record id (always the same order for the same data).
//   * Receipt numbers belong to the payment (collections.receipt_number); the receipt document just mirrors it.
//   * DB_Admin only. A preview shows exactly what would change and gives a fingerprint; applying needs that same fingerprint (so it only ever does what
//     was previewed) and the typed word RENUMBER. Applying is NOT reversible and changes codes that may already have been shared or printed.
//   * Ids never change, so every link between records stays intact. Calendar events pick up the new codes at the next sync.
import { createHash } from 'node:crypto'
import type { DocumentReference, Firestore } from 'firebase-admin/firestore'
import { BUSINESS } from '../config/business'
import { CommandError, asObject, auditId, formatCode, requireRole, writeAudit, type Actor, type ServerContext } from './core'

interface Series { kind: 'customer' | 'loan' | 'receipt'; collection: string; field: string; counter: string; prefix: string }
const SERIES: Series[] = [
  { kind: 'customer', collection: 'customers', field: 'customer_code', counter: 'customer_code', prefix: BUSINESS.codePrefixes.customer },
  { kind: 'loan', collection: 'loans', field: 'loan_code', counter: 'loan_code', prefix: BUSINESS.codePrefixes.loan },
  { kind: 'receipt', collection: 'collections', field: 'receipt_number', counter: 'receipt_number', prefix: BUSINESS.codePrefixes.receipt },
]
const BATCH = 400

export interface RenumberChange { kind: Series['kind']; id: string; label: string; from: string; to: string; deleted: boolean }
interface Plan {
  changes: RenumberChange[]
  updates: { ref: DocumentReference; data: Record<string, unknown> }[]
  counters: { name: string; current: number; next: number }[]
  totals: Record<Series['kind'], { live: number; deleted: number; changed: number }>
  fingerprint: string
}

const deletedCode = (prefix: string, n: number) => `${prefix}-D${String(n).padStart(6, '0')}`

async function buildPlan(db: Firestore): Promise<Plan> {
  const changes: RenumberChange[] = []
  const updates: Plan['updates'] = []
  const counters: Plan['counters'] = []
  const totals = {} as Plan['totals']
  const finger: string[] = []
  const customerNames = new Map((await db.collection('customers').get()).docs.map((d) => [d.id, String(d.data().name ?? '')]))
  const loanCustomer = new Map<string, string>()
  const receiptsByCollection = new Map((await db.collection('receipts').get()).docs.map((d) => [String(d.data().collection_id ?? ''), d.ref]))

  for (const s of SERIES) {
    const docs = (await db.collection(s.collection).get()).docs
      .sort((a, b) => String(a.data().created_at ?? '').localeCompare(String(b.data().created_at ?? '')) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    if (s.kind === 'loan') docs.forEach((d) => loanCustomer.set(d.id, customerNames.get(String(d.data().customer_id)) ?? ''))
    let live = 0
    let gone = 0
    let changed = 0
    for (const d of docs) {
      const isDeleted = !!d.data().deleted_at
      const to = isDeleted ? deletedCode(s.prefix, ++gone) : formatCode(s.prefix, ++live)
      const from = String(d.data()[s.field] ?? '')
      finger.push(`${s.kind}|${d.id}|${from}`)
      if (from === to) continue
      changed++
      const label = s.kind === 'customer' ? String(d.data().name ?? '') : s.kind === 'loan' ? customerNames.get(String(d.data().customer_id)) ?? '' : loanCustomer.get(String(d.data().loan_id)) ?? ''
      changes.push({ kind: s.kind, id: d.id, label, from, to, deleted: isDeleted })
      updates.push({ ref: d.ref, data: { [s.field]: to } })
      if (s.kind === 'receipt') { const r = receiptsByCollection.get(d.id); if (r) updates.push({ ref: r, data: { receipt_number: to } }) }
    }
    const cur = (await db.collection('counters').doc(s.counter).get()).data()?.value ?? 0
    counters.push({ name: s.counter, current: cur, next: live })
    totals[s.kind] = { live, deleted: gone, changed }
  }
  return { changes, updates, counters, totals, fingerprint: createHash('sha1').update(finger.join('\n')).digest('hex').slice(0, 20), }
}

export interface RenumberPreview { changes: RenumberChange[]; changeCount: number; shown: number; totals: Plan['totals']; counters: Plan['counters']; fingerprint: string; nothingToDo: boolean }

/** Shows exactly what renumbering would change. Writes nothing. */
export async function previewRenumberCodes(ctx: ServerContext, actor: Actor): Promise<RenumberPreview> {
  requireRole(actor, ['DB_Admin'])
  const plan = await buildPlan(ctx.db)
  const shown = plan.changes.slice(0, 300)
  return { changes: shown, changeCount: plan.changes.length, shown: shown.length, totals: plan.totals, counters: plan.counters, fingerprint: plan.fingerprint, nothingToDo: plan.changes.length === 0 && plan.counters.every((c) => c.current === c.next) }
}

/** Applies the previewed renumbering. Irreversible; needs the preview's fingerprint and the typed confirmation. */
export async function renumberCodes(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<{ changed: number; totals: Plan['totals']; counters: Plan['counters'] }> {
  requireRole(actor, ['DB_Admin'])
  const input = asObject(rawInput)
  if (input.confirm !== 'RENUMBER') throw new CommandError('Type RENUMBER to confirm.')
  const plan = await buildPlan(ctx.db)
  if (typeof input.fingerprint !== 'string' || input.fingerprint !== plan.fingerprint) throw new CommandError('The data changed since you previewed it (someone added or deleted a record). Preview again, check the list, and then apply.', 409)
  for (let i = 0; i < plan.updates.length; i += BATCH) {
    const b = ctx.db.batch()
    plan.updates.slice(i, i + BATCH).forEach((u) => b.update(u.ref, u.data))
    await b.commit()
  }
  for (const c of plan.counters) await ctx.db.collection('counters').doc(c.name).set({ value: c.next })
  await ctx.db.runTransaction(async (tx) => {
    writeAudit(tx, ctx, auditId(ctx, 'aud_renumber'), actor, 'settings_change', 'settings', 'renumber', { counters: Object.fromEntries(plan.counters.map((c) => [c.name, c.current])) }, { counters: Object.fromEntries(plan.counters.map((c) => [c.name, c.next])), changed: plan.changes.length, totals: plan.totals })
  })
  return { changed: plan.changes.length, totals: plan.totals, counters: plan.counters }
}
