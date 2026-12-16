// Business details for receipts: DB_Admin only, validated, audited, and a repeat save with identical values is a true no-op.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getFirestore } from 'firebase-admin/firestore'
import { adminApp, clearEmulators, closeClients, seedUser } from '../test/emulator'
import { runCommand } from './router'
import { CommandError, type ServerContext } from './core'
import type { AuditLogRow } from '../types/database.types'

let tick = 0
const ctx = (): ServerContext => ({ db: getFirestore(adminApp()), now: () => new Date(Date.UTC(2027, 1, 10, 6, 0, tick++)) })
let admin: string, manager: string, staff: string
const save = (uid: string, over: Record<string, unknown> = {}) =>
  runCommand(ctx(), uid, 'updateBusinessProfile', { requestId: `req-${tick}-abcdefgh`, displayName: 'Yavira Capital', address: '12 Market Road, Chennai', phone: '+91 98765 43210', receiptFooter: 'Thank you.', ...over })
async function failure(p: Promise<unknown>): Promise<CommandError> {
  try { await p } catch (e) { return e as CommandError }
  throw new Error('expected the command to fail')
}
const audits = async () => (await ctx().db.collection('audit_logs').where('module', '==', 'settings').get()).docs.map((d) => d.data() as AuditLogRow)

beforeEach(async () => {
  await clearEmulators()
  admin = await seedUser({ username: 'admin1', role: 'DB_Admin' })
  manager = await seedUser({ username: 'manager1', role: 'Manager' })
  staff = await seedUser({ username: 'staff1', role: 'Staff' })
})
afterEach(closeClients)

describe('updateBusinessProfile', () => {
  it('lets DB_Admin save the details and records an audit entry with before and after', async () => {
    await save(admin)
    const doc = (await ctx().db.collection('settings').doc('business').get()).data()
    expect(doc).toMatchObject({ display_name: 'Yavira Capital', address: '12 Market Road, Chennai', phone: '+91 98765 43210', receipt_footer: 'Thank you.', updated_by: admin })
    await save(admin, { displayName: 'Yavira Capital Finance' })
    const log = await audits()
    expect(log).toHaveLength(2)
    expect(log.find((l) => (l.old_data as { display_name?: string } | null)?.display_name === 'Yavira Capital')?.new_data).toMatchObject({ display_name: 'Yavira Capital Finance' })
  })

  it('saving identical values changes nothing and writes no second audit entry', async () => {
    await save(admin)
    const first = (await ctx().db.collection('settings').doc('business').get()).data()
    await save(admin)
    expect((await ctx().db.collection('settings').doc('business').get()).data()).toEqual(first)
    expect(await audits()).toHaveLength(1)
  })

  it('refuses Manager and Staff, and writes nothing', async () => {
    for (const uid of [manager, staff]) expect((await failure(save(uid))).status).toBe(403)
    expect((await ctx().db.collection('settings').doc('business').get()).exists).toBe(false)
    expect(await audits()).toHaveLength(0)
  })

  it('rejects a missing name, an over-long field and a phone with letters', async () => {
    expect((await failure(save(admin, { displayName: '  ' }))).status).toBe(400)
    expect((await failure(save(admin, { address: 'x'.repeat(201) }))).status).toBe(400)
    expect((await failure(save(admin, { phone: 'call me' }))).status).toBe(400)
    expect((await ctx().db.collection('settings').doc('business').get()).exists).toBe(false)
  })

  it('accepts blank optional fields', async () => {
    await save(admin, { address: '', phone: '', receiptFooter: '' })
    expect((await ctx().db.collection('settings').doc('business').get()).data()).toMatchObject({ address: '', phone: '', receipt_footer: '' })
  })
})
