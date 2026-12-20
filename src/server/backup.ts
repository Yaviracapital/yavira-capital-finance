// Full-data backup, read page by page by the browser (DB_Admin only) and assembled into one JSON file on the owner's device.
// Server-side because browsers cannot read every collection (counters, consolidation records, error reports are closed to them), and
// paged because a function response is limited in size. Reads only: nothing is changed except one audit entry when a backup starts.
import { FieldPath } from 'firebase-admin/firestore'
import { asObject, auditId, requireRole, str, writeAudit, type Actor, type ServerContext } from './core'
import { CommandError } from './core'

/** Every collection the system owns. A new collection must be added here AND covered by the test that compares this list with the rules.
 *  Push device tokens and the notification logs are left out on purpose: tokens are credentials that re-register themselves, and the logs are regenerable. */
export const BACKUP_COLLECTIONS = [
  'profiles', 'customers', 'loans', 'loan_installments', 'schedule_revisions', 'loan_consolidations', 'collections', 'receipts',
  'expense_categories', 'expenses', 'capital_pools', 'capital_transactions', 'audit_logs', 'settings', 'counters', 'client_errors', 'reminder_tasks', 'notification_prefs',
  'credit_assessments',
] as const
const PAGE = 400

export interface BackupPage { collection: string; docs: { id: string; data: Record<string, unknown> }[]; next: string | null }

export async function exportCollectionPage(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<BackupPage> {
  requireRole(actor, ['DB_Admin'])
  const input = asObject(rawInput)
  const name = str(input, 'collection', { required: true }) as string
  if (!(BACKUP_COLLECTIONS as readonly string[]).includes(name)) throw new CommandError('Unknown collection.', 400)
  const after = str(input, 'after', { max: 200 })
  const base = ctx.db.collection(name).orderBy(FieldPath.documentId())
  const snap = await (after ? base.startAfter(after) : base).limit(PAGE).get()
  const docs = snap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }))
  if (input.begin === true && !after) {
    await ctx.db.runTransaction(async (tx) => {
      writeAudit(tx, ctx, auditId(ctx, 'aud_backup'), actor, 'update', 'backup', null, null, { downloaded_full_backup: true })
    })
  }
  return { collection: name, docs, next: snap.size === PAGE ? docs[docs.length - 1].id : null }
}
