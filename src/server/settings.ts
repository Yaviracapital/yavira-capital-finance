// Business details printed on receipts (name, address, phone, footer line). DB_Admin only. One document, `settings/business`,
// readable by every signed-in role (receipts need it) and written ONLY here, with an audit entry holding the before/after values.
// Saving identical values changes nothing and writes no audit entry.
import type { BusinessProfileRow } from '../types/database.types'
import { CommandError, asObject, auditId, reqStr, requireRole, str, writeAudit, type Actor, type ServerContext } from './core'

export const BUSINESS_PROFILE_DOC = 'business'

export async function updateBusinessProfile(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<BusinessProfileRow> {
  requireRole(actor, ['DB_Admin'])
  const input = asObject(rawInput)
  const displayName = reqStr(input, 'displayName', 80)
  const phone = str(input, 'phone', { max: 20 })
  if (phone && !/^[0-9+\-\s()]{6,20}$/.test(phone)) throw new CommandError('Phone may contain only digits, spaces and + - ( ).')
  const fields = { display_name: displayName, address: str(input, 'address', { max: 200 }) ?? '', phone: phone ?? '', receipt_footer: str(input, 'receiptFooter', { max: 200 }) ?? '' }
  return ctx.db.runTransaction(async (tx) => {
    const ref = ctx.db.collection('settings').doc(BUSINESS_PROFILE_DOC)
    const snap = await tx.get(ref)
    const before = snap.exists ? (snap.data() as Omit<BusinessProfileRow, 'id'>) : null
    if (before && before.display_name === fields.display_name && before.address === fields.address && before.phone === fields.phone && before.receipt_footer === fields.receipt_footer) {
      return { id: BUSINESS_PROFILE_DOC, ...before }
    }
    const after: Omit<BusinessProfileRow, 'id'> = { ...fields, updated_at: ctx.now().toISOString(), updated_by: actor.uid }
    tx.set(ref, after)
    const pick = (r: typeof before) => (r ? { display_name: r.display_name, address: r.address, phone: r.phone, receipt_footer: r.receipt_footer } : null)
    writeAudit(tx, ctx, auditId(ctx, 'aud_business_profile'), actor, 'settings_change', 'settings', BUSINESS_PROFILE_DOC, pick(before), pick(after))
    return { id: BUSINESS_PROFILE_DOC, ...after }
  })
}
