// User management. Uses the Firebase Admin SDK for the Auth account and writes the profile + audit entry together.
// Who may do what (decision E-1/E-2 + IM's matrix): DB_Admin creates any role and manages every account; a Manager may create
// STAFF only and nothing else; Staff has no access. The role is read from Firestore for every call -- never trusted from the client.
//
// Safety rules added over the IM original: (1) the last active DB_Admin can never be demoted, disabled or deleted;
// (2) nobody can change their own role/status or delete themselves; (3) a Login ID that belonged to a DELETED user is never
// reused (IM re-adopted it, which silently merged two people's audit history); (4) setup codes are 10 unambiguous characters,
// shown once, never stored and never written to the audit log; (5) reset/disable/delete end the user's existing sessions.
import { randomInt } from 'node:crypto'
import type { Transaction } from 'firebase-admin/firestore'
import type { ProfileRow, UserRole } from '../types/database.types'
import { BUSINESS } from '../config/business'
import { usernameToEmail } from '../lib/usernameEmail'
import { CommandError, adminAuth, asObject, requestId, reqStr, requireRole, reserveCounter, str, writeAudit, type Actor, type ServerContext } from './core'

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // no 0/O, 1/I/L
export function generateSetupCode(length = 10): string {
  let out = ''
  for (let i = 0; i < length; i++) out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]
  return out
}

const LOGIN_ID = /^[A-Za-z0-9._-]{3,30}$/
const isRole = (v: string): v is UserRole => (BUSINESS.roles as readonly string[]).includes(v)
const stripId = (p: ProfileRow): Omit<ProfileRow, 'id'> => {
  const copy: Partial<ProfileRow> = { ...p }
  delete copy.id
  return copy as Omit<ProfileRow, 'id'>
}
const isNotFound = (e: unknown) => (e as { code?: string })?.code === 'auth/user-not-found'

function profileFields(input: Record<string, unknown>) {
  const phone = str(input, 'phone', { max: 20 })
  if (phone && !/^\d{10}$/.test(phone)) throw new CommandError('Phone must be exactly 10 digits.')
  return { full_name: reqStr(input, 'fullName', 80), phone }
}

/**
 * Reads, INSIDE the caller's transaction, the target profile and how many OTHER active DB_Admins exist. It also takes a shared guard
 * document, so two admins who demote/delete each other at the same instant cannot both pass the check and leave zero admins.
 */
async function loadTargetAndOtherAdmins(tx: Transaction, ctx: ServerContext, uid: string): Promise<{ target: ProfileRow; otherAdmins: number; commitGuard: () => void }> {
  const guard = await reserveCounter(tx, ctx.db, 'admin_guard')
  const [snap, admins] = await Promise.all([tx.get(ctx.db.collection('profiles').doc(uid)), tx.get(ctx.db.collection('profiles').where('role', '==', 'DB_Admin').where('active', '==', true))])
  const target = snap.exists ? ({ id: uid, ...snap.data() } as ProfileRow) : undefined
  if (!target || target.deleted_at) throw new CommandError('User not found.', 404)
  return { target, otherAdmins: admins.docs.filter((d) => d.id !== uid && !d.data().deleted_at).length, commitGuard: guard.commit }
}

async function loadTarget(ctx: ServerContext, uid: string): Promise<ProfileRow> {
  const snap = await ctx.db.collection('profiles').doc(uid).get()
  const row = snap.exists ? ({ id: uid, ...snap.data() } as ProfileRow) : undefined
  if (!row || row.deleted_at) throw new CommandError('User not found.', 404)
  return row
}

/**
 * Creates the login and its profile. Returns the one-time setup code (null if this exact request had already been completed, because
 * the code is never stored). The new user must choose their own password at first sign-in (must_change_password).
 */
export async function createUser(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<{ profile: ProfileRow; setupCode: string | null }> {
  requireRole(actor, ['DB_Admin', 'Manager'])
  const input = asObject(rawInput)
  const roleText = reqStr(input, 'role')
  if (!isRole(roleText)) throw new CommandError('Role must be DB_Admin, Manager or Staff.')
  if (actor.role === 'Manager' && roleText !== 'Staff') throw new CommandError('Managers can only create Staff accounts.', 403)
  const username = reqStr(input, 'username', 30)
  if (!LOGIN_ID.test(username)) throw new CommandError('Login ID must be 3-30 letters, digits, dots, dashes or underscores.')
  const fields = profileFields(input)
  const derivedUid = `usr_${requestId(input)}`
  const auth = adminAuth(ctx)
  const email = usernameToEmail(username)

  const done = await ctx.db.collection('profiles').doc(derivedUid).get()
  if (done.exists) return { profile: { id: derivedUid, ...done.data() } as ProfileRow, setupCode: null }

  let existing: Awaited<ReturnType<typeof auth.getUserByEmail>> | null = null
  try {
    existing = await auth.getUserByEmail(email)
  } catch (e) {
    if (!isNotFound(e)) throw e
  }
  if (existing) {
    const theirs = await ctx.db.collection('profiles').doc(existing.uid).get()
    if (theirs.exists) {
      const deleted = Boolean(theirs.data()?.deleted_at)
      throw new CommandError(deleted ? 'This Login ID belonged to a deleted user and cannot be reused. Choose another.' : 'Login ID already exists. Please choose another Login ID.', 409)
    }
    // An Auth account with NO profile is the leftover of an interrupted creation (no history can exist for it): finish it.
  }

  const setupCode = generateSetupCode()
  const uid = existing?.uid ?? derivedUid
  let createdAuth = false
  if (existing) await auth.updateUser(uid, { password: setupCode, displayName: fields.full_name, disabled: false })
  else {
    await auth.createUser({ uid, email, password: setupCode, displayName: fields.full_name })
    createdAuth = true
  }
  const now = ctx.now().toISOString()
  const profile: ProfileRow = {
    id: uid, username, role: roleText, active: true, last_login_at: null, created_at: now, updated_at: now, created_by: actor.uid,
    deleted_at: null, deleted_by: null, must_change_password: true, ...fields,
  }
  try {
    await ctx.db.runTransaction(async (tx) => {
      tx.set(ctx.db.collection('profiles').doc(uid), stripId(profile))
      writeAudit(tx, ctx, `aud_user_${uid}`, actor, 'create', 'profiles', uid, null, profile)
    })
  } catch (e) {
    if (createdAuth) await auth.deleteUser(uid).catch(() => undefined) // never leave a login with no profile behind
    throw e
  }
  return { profile, setupCode }
}

/** DB_Admin. Name, phone, role and active status. Login ID is immutable (it is the account's identity in Auth and in history). */
export async function updateUser(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<ProfileRow> {
  requireRole(actor, ['DB_Admin'])
  const input = asObject(rawInput)
  const uid = reqStr(input, 'userId', 128)
  const fields = profileFields(input)
  const roleText = reqStr(input, 'role')
  if (!isRole(roleText)) throw new CommandError('Role must be DB_Admin, Manager or Staff.')
  const active = input.active === true
  let statusChanged = false
  const after = await ctx.db.runTransaction(async (tx) => {
    const { target: before, otherAdmins, commitGuard } = await loadTargetAndOtherAdmins(tx, ctx, uid)
    const roleChanged = before.role !== roleText
    statusChanged = before.active !== active
    if (uid === actor.uid && (roleChanged || statusChanged)) throw new CommandError('You cannot change your own role or disable your own account.', 409)
    if (before.role === 'DB_Admin' && before.active && (roleChanged || !active) && otherAdmins === 0) throw new CommandError('This is the last active DB_Admin. Make another DB_Admin first.', 409)
    const updated: ProfileRow = { ...before, ...fields, role: roleText, active, updated_at: ctx.now().toISOString() }
    commitGuard()
    tx.set(ctx.db.collection('profiles').doc(uid), stripId(updated))
    writeAudit(tx, ctx, `aud_upd_user_${uid}_${ctx.now().getTime()}`, actor, 'update', 'profiles', uid, before, updated)
    return updated
  })
  if (statusChanged) {
    const auth = adminAuth(ctx)
    await auth.updateUser(uid, { disabled: !active })
    if (!active) await auth.revokeRefreshTokens(uid)
  }
  return after
}

/** DB_Admin. Issues a new one-time setup code, forces a password change at next sign-in and ends the user's current sessions. */
export async function resetUserPassword(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<{ setupCode: string }> {
  requireRole(actor, ['DB_Admin'])
  const uid = reqStr(asObject(rawInput), 'userId', 128)
  if (uid === actor.uid) throw new CommandError('Use "Change password" for your own account.', 409)
  const before = await loadTarget(ctx, uid)
  const auth = adminAuth(ctx)
  const setupCode = generateSetupCode()
  await auth.updateUser(uid, { password: setupCode })
  await auth.revokeRefreshTokens(uid)
  const now = ctx.now().toISOString()
  await ctx.db.runTransaction(async (tx) => {
    tx.update(ctx.db.collection('profiles').doc(uid), { must_change_password: true, updated_at: now })
    writeAudit(tx, ctx, `aud_pwreset_${uid}_${ctx.now().getTime()}`, actor, 'update', 'profiles', uid, { must_change_password: before.must_change_password }, { must_change_password: true, password_reset: true })
  })
  return { setupCode }
}

/** DB_Admin. Archives the profile (never a hard delete), disables the login and ends its sessions. The Login ID is never reused. */
export async function deleteUser(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<{ deleted: true }> {
  requireRole(actor, ['DB_Admin'])
  const uid = reqStr(asObject(rawInput), 'userId', 128)
  if (uid === actor.uid) throw new CommandError('You cannot delete your own account.', 409)
  const now = ctx.now().toISOString()
  await ctx.db.runTransaction(async (tx) => {
    const { target: before, otherAdmins, commitGuard } = await loadTargetAndOtherAdmins(tx, ctx, uid)
    if (before.role === 'DB_Admin' && before.active && otherAdmins === 0) throw new CommandError('This is the last active DB_Admin and cannot be deleted.', 409)
    commitGuard()
    tx.update(ctx.db.collection('profiles').doc(uid), { active: false, deleted_at: now, deleted_by: actor.uid, updated_at: now })
    writeAudit(tx, ctx, `aud_del_user_${uid}`, actor, 'delete', 'profiles', uid, before, null)
  })
  const auth = adminAuth(ctx)
  await auth.updateUser(uid, { disabled: true }).catch((e) => { if (!isNotFound(e)) throw e })
  await auth.revokeRefreshTokens(uid).catch(() => undefined)
  return { deleted: true }
}
