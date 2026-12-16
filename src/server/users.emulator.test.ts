// User management against the real Auth + Firestore emulators: who can create/manage whom, one-time setup codes,
// session revocation, and the safety rules (last admin, self-protection, no reuse of a deleted Login ID, no secrets in the audit log).
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getFirestore } from 'firebase-admin/firestore'
import { adminApp, adminAuthForTests, clearEmulators, closeClients, idTokenFor, seedUser, signInWith, TEST_PASSWORD } from '../test/emulator'
import { runCommand } from './router'
import { handleCommandRequest } from './http'
import { CommandError, type ServerContext } from './core'
import { generateSetupCode } from './users'
import type { AuditLogRow, ProfileRow } from '../types/database.types'

const clock = new Date('2027-02-10T06:00:00Z')
const ctx = (): ServerContext => ({ db: getFirestore(adminApp()), auth: adminAuthForTests(), now: () => clock })
let admin: string, admin2: string, manager: string, staff: string
let n = 0
const rid = () => `req-${Date.now()}-${n++}-abcdef`
const cmd = async <T = unknown>(uid: string, name: string, input: Record<string, unknown>): Promise<T> => (await runCommand(ctx(), uid, name, input)) as T
async function failure(p: Promise<unknown>): Promise<CommandError> {
  try { await p } catch (e) { return e as CommandError }
  throw new Error('expected the command to fail')
}
const profile = async (uid: string) => ({ id: uid, ...(await ctx().db.collection('profiles').doc(uid).get()).data() }) as ProfileRow
type Created = { profile: ProfileRow; setupCode: string | null }
const create = (uid: string, over: Record<string, unknown> = {}) => cmd<Created>(uid, 'createUser', { requestId: rid(), username: 'newuser', fullName: 'New User', role: 'Staff', ...over })

beforeEach(async () => {
  await clearEmulators()
  admin = await seedUser({ username: 'admin1', role: 'DB_Admin' })
  admin2 = await seedUser({ username: 'admin2', role: 'DB_Admin' })
  manager = await seedUser({ username: 'manager1', role: 'Manager' })
  staff = await seedUser({ username: 'staff1', role: 'Staff' })
})
afterEach(closeClients)

describe('setup codes', () => {
  it('are 10 unambiguous characters and different each time', () => {
    const codes = new Set(Array.from({ length: 200 }, () => generateSetupCode()))
    expect(codes.size).toBe(200)
    for (const c of codes) expect(c).toMatch(/^[A-HJ-NP-Z2-9]{10}$/)
  })
})

describe('createUser', () => {
  it('DB_Admin creates a user of any role; the one-time code works once and forces a password change', async () => {
    const { profile: p, setupCode } = await create(admin, { username: 'Ravi.K', role: 'Manager', phone: '9876543210' })
    expect(setupCode).toMatch(/^[A-HJ-NP-Z2-9]{10}$/)
    expect(p).toMatchObject({ role: 'Manager', active: true, must_change_password: true, created_by: admin, username: 'Ravi.K', phone: '9876543210' })
    expect(await signInWith('ravi.k', setupCode as string)).toBe(p.id) // login is case-insensitive
    await expect(signInWith('ravi.k', TEST_PASSWORD)).rejects.toBeTruthy()
  })
  it('a Manager can create Staff only; Staff cannot create anyone', async () => {
    expect((await create(manager, { username: 'staff2', role: 'Staff' })).profile.role).toBe('Staff')
    for (const role of ['Manager', 'DB_Admin']) expect((await failure(create(manager, { username: `x${role}`, role }))).status).toBe(403)
    expect((await failure(create(staff, { username: 'nope1' }))).status).toBe(403)
  })
  it('validates the Login ID, role, name and phone', async () => {
    expect((await failure(create(admin, { username: 'ab' }))).message).toMatch(/Login ID must be/)
    expect((await failure(create(admin, { username: 'has space' }))).message).toMatch(/Login ID must be/)
    expect((await failure(create(admin, { role: 'Partner' }))).message).toMatch(/Role must be/)
    expect((await failure(create(admin, { fullName: '' }))).message).toMatch(/fullName is required/)
    expect((await failure(create(admin, { phone: '123' }))).message).toMatch(/10 digits/)
  })
  it('rejects a duplicate Login ID case-insensitively', async () => {
    await create(admin, { username: 'sam' })
    expect((await failure(create(admin, { username: 'SAM' }))).status).toBe(409)
    expect((await failure(create(admin, { username: 'admin1' }))).status).toBe(409)
  })
  it('is idempotent per requestId: a retry returns the same user and never a second code', async () => {
    const input = { requestId: rid(), username: 'retry1', fullName: 'Retry', role: 'Staff' }
    const a = await cmd<Created>(admin, 'createUser', input)
    const b = await cmd<Created>(admin, 'createUser', input)
    expect(b.profile.id).toBe(a.profile.id)
    expect(b.setupCode).toBeNull()
    expect((await ctx().db.collection('profiles').get()).docs.filter((d) => d.data().username === 'retry1')).toHaveLength(1)
  })
  it('finishes an interrupted creation (an Auth account with no profile) instead of getting stuck', async () => {
    const orphan = await adminAuthForTests().createUser({ email: `orphan1@login.yavira-capital-finance.internal`, password: 'old-password-1' })
    const { profile: p, setupCode } = await create(admin, { username: 'orphan1' })
    expect(p.id).toBe(orphan.uid)
    expect(await signInWith('orphan1', setupCode as string)).toBe(orphan.uid)
    await expect(signInWith('orphan1', 'old-password-1')).rejects.toBeTruthy()
  })
  it('never reuses the Login ID of a DELETED user (their history stays theirs)', async () => {
    const { profile: p } = await create(admin, { username: 'leaver' })
    await cmd(admin, 'deleteUser', { userId: p.id })
    const err = await failure(create(admin, { username: 'leaver' }))
    expect(err.status).toBe(409)
    expect(err.message).toMatch(/deleted user/)
  })
  it('writes an audit entry that never contains the setup code', async () => {
    const { profile: p, setupCode } = await create(admin, { username: 'audited' })
    const logs = (await ctx().db.collection('audit_logs').get()).docs.map((d) => ({ id: d.id, ...d.data() }) as AuditLogRow)
    expect(logs.some((l) => l.record_id === p.id && l.action === 'create' && l.module === 'profiles')).toBe(true)
    expect(JSON.stringify(logs)).not.toContain(setupCode as string)
  })
})

describe('updateUser', () => {
  const update = (uid: string, userId: string, over: Record<string, unknown> = {}) => cmd<ProfileRow>(uid, 'updateUser', { userId, fullName: 'Edited', role: 'Staff', active: true, ...over })

  it('DB_Admin edits name, phone and role; Managers and Staff cannot', async () => {
    const after = await update(admin, staff, { fullName: 'Staff Renamed', role: 'Manager', phone: '9123456780' })
    expect(after).toMatchObject({ full_name: 'Staff Renamed', role: 'Manager', phone: '9123456780' })
    expect((await profile(staff)).role).toBe('Manager')
    expect((await failure(update(manager, staff))).status).toBe(403)
    expect((await failure(update(staff, staff))).status).toBe(403)
  })
  it('nobody can change their own role or status', async () => {
    expect((await failure(update(admin, admin, { role: 'Staff' }))).status).toBe(409)
    expect((await failure(update(admin, admin, { active: false }))).status).toBe(409)
    expect((await update(admin, admin, { role: 'DB_Admin', fullName: 'Just my name' })).full_name).toBe('Just my name') // own name/phone is fine
  })
  it('two admins demoting each other at the same instant: exactly one succeeds, an admin always remains', async () => {
    await cmd(admin, 'deleteUser', { userId: manager }) // keep the cast small: admin1 and admin2 are the only live admins besides staff
    const results = await Promise.allSettled([
      cmd(admin, 'updateUser', { userId: admin2, fullName: 'x', role: 'Staff', active: true }),
      cmd(admin2, 'updateUser', { userId: admin, fullName: 'x', role: 'Staff', active: true }),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const roles = [(await profile(admin)).role, (await profile(admin2)).role]
    expect(roles.filter((r) => r === 'DB_Admin')).toHaveLength(1)
  })
  it('two admins deleting each other at the same instant: exactly one succeeds', async () => {
    const results = await Promise.allSettled([cmd(admin, 'deleteUser', { userId: admin2 }), cmd(admin2, 'deleteUser', { userId: admin })])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const live = [await profile(admin), await profile(admin2)].filter((p) => !p.deleted_at && p.active && p.role === 'DB_Admin')
    expect(live).toHaveLength(1)
  })
  it('disabling ends sign-in and command access; re-enabling restores both', async () => {
    await update(admin, staff, { active: false })
    await expect(signInWith('staff1', TEST_PASSWORD)).rejects.toBeTruthy()
    expect((await failure(cmd(staff, 'recordCollection', { requestId: rid() }))).status).toBe(403)
    await update(admin, staff, { active: true })
    expect(await signInWith('staff1', TEST_PASSWORD)).toBe(staff)
  })
})

describe('resetUserPassword', () => {
  it('issues a new one-time code, forces a password change and ends existing sessions', async () => {
    const oldToken = await idTokenFor('staff1')
    await new Promise((r) => setTimeout(r, 1200)) // token timestamps have 1-second resolution
    const { setupCode } = await cmd<{ setupCode: string }>(admin, 'resetUserPassword', { userId: staff })
    expect(setupCode).toMatch(/^[A-HJ-NP-Z2-9]{10}$/)
    await expect(signInWith('staff1', TEST_PASSWORD)).rejects.toBeTruthy()
    expect(await signInWith('staff1', setupCode)).toBe(staff)
    expect((await profile(staff)).must_change_password).toBe(true)
    // the token issued before the reset no longer authenticates
    const out = await handleCommandRequest(
      { method: 'POST', headers: { authorization: `Bearer ${oldToken}` }, body: { name: 'createCustomer', input: {} } },
      { ctx: ctx(), verifyToken: async (t) => (await adminAuthForTests().verifyIdToken(t, true)).uid },
    )
    expect(out.status).toBe(401)
  })
  it('is DB_Admin only, refuses your own account, and never leaks the code into the audit log', async () => {
    expect((await failure(cmd(manager, 'resetUserPassword', { userId: staff }))).status).toBe(403)
    expect((await failure(cmd(admin, 'resetUserPassword', { userId: admin }))).status).toBe(409)
    const { setupCode } = await cmd<{ setupCode: string }>(admin, 'resetUserPassword', { userId: staff })
    expect(JSON.stringify((await ctx().db.collection('audit_logs').get()).docs.map((d) => d.data()))).not.toContain(setupCode)
  })
})

describe('deleteUser', () => {
  it('archives the profile, disables the login, keeps the record, and refuses self-deletion', async () => {
    await cmd(admin, 'deleteUser', { userId: staff })
    const row = await profile(staff)
    expect(row).toMatchObject({ active: false, deleted_by: admin })
    expect(row.deleted_at).not.toBeNull()
    await expect(signInWith('staff1', TEST_PASSWORD)).rejects.toBeTruthy()
    expect((await failure(cmd(admin, 'deleteUser', { userId: admin }))).status).toBe(409)
    expect((await failure(cmd(manager, 'deleteUser', { userId: admin }))).status).toBe(403)
    expect((await failure(cmd(admin, 'deleteUser', { userId: staff }))).status).toBe(404) // already archived
  })
})
