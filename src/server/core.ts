// Shared building blocks for server commands. Commands run with the Firebase Admin SDK (which bypasses
// firestore.rules), so EVERY command must (1) resolve the actor's role from Firestore, (2) check it, (3) validate
// all input itself, and (4) write the audit entry in the same transaction as the change. Nothing here trusts the client.
import { randomBytes } from 'node:crypto'
import type { Auth } from 'firebase-admin/auth'
import type { Firestore, Transaction } from 'firebase-admin/firestore'
import type { UserRole, ProfileRow, AuditAction } from '../types/database.types'
import { BUSINESS } from '../config/business'
import { toMoney } from '../engine/financialEngine'
import type { PushSender } from './push'
import type { CalendarDeps } from './calendarDeps'

export class CommandError extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}

export interface ServerContext {
  db: Firestore
  /** Firebase Admin Auth: needed only by the user-management commands. */
  auth?: Auth
  /** Injectable clock so tests are deterministic. */
  now: () => Date
  /** Sends push notifications (Firebase Cloud Messaging). Absent in tests that do not need it; the reminder commands say so plainly when it is missing. */
  push?: PushSender
  /** Google Calendar link (client, keys). Absent until the owner has created the Google OAuth client; the calendar commands then say so plainly. */
  calendar?: CalendarDeps | null
}

export interface Actor {
  uid: string
  role: UserRole
  fullName: string
  /** Set when a DB_Admin is testing the app as a lower role ("View as"): their real role. */
  realRole?: UserRole
}

/** Roles a DB_Admin may switch to for testing. Only ever LOWER access: never to DB_Admin, never for anyone else. */
export const ACT_AS_ROLES: readonly UserRole[] = ['Manager', 'Staff']

/** "View as": a DB_Admin acting as Manager/Staff runs every command with that role. Anyone else's request is unchanged. */
export function applyActAs(actor: Actor, actAs: unknown): Actor {
  if (actAs == null || actAs === '' || actAs === actor.role) return actor
  if (actor.role !== 'DB_Admin' || !ACT_AS_ROLES.includes(actAs as UserRole)) throw new CommandError('Not authorized: you cannot switch to that role.', 403)
  return { ...actor, role: actAs as UserRole, realRole: actor.role }
}

export async function resolveActor(ctx: ServerContext, uid: string): Promise<Actor> {
  const snap = await ctx.db.collection('profiles').doc(uid).get()
  const profile = snap.data() as ProfileRow | undefined
  if (!profile || !profile.active || profile.deleted_at || !(BUSINESS.roles as readonly string[]).includes(profile.role)) {
    throw new CommandError('Not authorized: no active account for this action.', 403)
  }
  return { uid, role: profile.role, fullName: profile.full_name }
}

export function adminAuth(ctx: ServerContext): Auth {
  if (!ctx.auth) throw new CommandError('The authentication service is not available.', 500)
  return ctx.auth
}

export function requireRole(actor: Actor, allowed: readonly UserRole[]): void {
  if (!allowed.includes(actor.role)) throw new CommandError('Not authorized: your role does not permit this action.', 403)
}

// ---- input validation (no external dependency) -----------------------------------------------------------------

type Obj = Record<string, unknown>
export function asObject(value: unknown): Obj {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new CommandError('Invalid request body.')
  return value as Obj
}

export function str(input: Obj, key: string, opts: { required?: boolean; max?: number } = {}): string | null {
  const v = input[key]
  if (v === undefined || v === null || v === '') {
    if (opts.required) throw new CommandError(`${key} is required.`)
    return null
  }
  if (typeof v !== 'string') throw new CommandError(`${key} must be text.`)
  const t = v.trim()
  if (opts.required && !t) throw new CommandError(`${key} is required.`)
  if (t.length > (opts.max ?? 500)) throw new CommandError(`${key} is too long.`)
  return t || null
}

export function reqStr(input: Obj, key: string, max?: number): string {
  return str(input, key, { required: true, max }) as string
}

export function isoDate(input: Obj, key: string, required = true): string | null {
  const v = str(input, key, { required })
  if (v === null) return null
  const d = new Date(`${v}T00:00:00Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) throw new CommandError(`${key} must be a real date (YYYY-MM-DD).`)
  return v
}

/** A money string: digits with at most 2 decimals, returned in canonical 2-decimal form. `allowZero` for fields such as interest. */
export function money(input: Obj, key: string, opts: { allowZero?: boolean } = {}): string {
  const v = reqStr(input, key)
  if (!/^\d+(\.\d{1,2})?$/.test(v)) throw new CommandError(`${key} must be an amount with at most 2 decimals.`)
  if (!opts.allowZero && Number(v) <= 0) throw new CommandError(`${key} must be greater than zero.`)
  return toMoney(v) // canonical 2-decimal string: "4000" is stored as "4000.00" everywhere (ledger, receipts, audit)
}

export function requestId(input: Obj): string {
  const v = reqStr(input, 'requestId')
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(v)) throw new CommandError('Invalid requestId.')
  return v
}

// ---- counters + audit (both are server-only) ------------------------------------------------------------------

export function formatCode(prefix: string, value: number, width = 6): string {
  return `${prefix}-${String(value).padStart(width, '0')}`
}

/** Reads the counter inside the transaction; call `commit` after all reads. Codes never get reused or skipped on failure. */
export async function reserveCounter(tx: Transaction, db: Firestore, name: string): Promise<{ value: number; commit: () => void }> {
  const ref = db.collection('counters').doc(name)
  const snap = await tx.get(ref)
  const value = ((snap.data()?.value as number | undefined) ?? 0) + 1
  return { value, commit: () => tx.set(ref, { value }) }
}

/** Reserves `count` consecutive numbers at once (bulk import): the codes issued are first .. first+count-1. Call `commit` after all reads. */
export async function reserveCounterRange(tx: Transaction, db: Firestore, name: string, count: number): Promise<{ first: number; commit: () => void }> {
  const ref = db.collection('counters').doc(name)
  const snap = await tx.get(ref)
  const first = ((snap.data()?.value as number | undefined) ?? 0) + 1
  return { first, commit: () => tx.set(ref, { value: first + count - 1 }) }
}

/**
 * An audit id for an event that can legitimately happen more than once on the same record (an edit, a reset...): prefix + clock + random
 * suffix, so two events can never share an id. Events that must happen once use a deterministic id instead (see the callers).
 */
export function auditId(ctx: ServerContext, prefix: string): string {
  return `${prefix}_${ctx.now().getTime()}_${randomBytes(4).toString('hex')}`
}

/** Appends an audit entry. `create`, never `set`: the server can never overwrite an existing entry, so history cannot be rewritten. */
export function writeAudit(
  tx: Transaction,
  ctx: ServerContext,
  id: string,
  actor: Actor,
  action: AuditAction,
  module: string,
  recordId: string | null,
  oldData: unknown,
  newData: unknown,
): void {
  tx.create(ctx.db.collection('audit_logs').doc(id), {
    user_id: actor.uid,
    action,
    module,
    record_id: recordId,
    old_data: oldData === null || oldData === undefined ? null : JSON.parse(JSON.stringify(oldData)),
    new_data: newData === null || newData === undefined ? null : JSON.parse(JSON.stringify(newData)),
    created_at: ctx.now().toISOString(),
    // A DB_Admin testing as a lower role: the audit keeps who really did it and which role they were testing.
    ...(actor.realRole ? { acting_as: actor.role } : {}),
  })
}
