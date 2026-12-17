// Errors that happen in people's browsers, reported by the app itself (no third-party service, nothing leaves the Yavira project).
// Any signed-in user may report; only a DB_Admin may read. One document per (user, error, path, hour) with a repeat counter, so a
// render loop or a retry storm cannot flood the database. Stored text is truncated and contains no passwords, tokens or form values:
// only the error message, a trimmed stack and the page path (query strings are dropped).
import { createHash } from 'node:crypto'
import type { ClientErrorRow, ProfileRow } from '../types/database.types'
import { CommandError, asObject, requireRole, type Actor, type ServerContext } from './core'

const SOURCES = ['render', 'window', 'promise'] as const

/** Free text from a browser: never rejected for being long (the report is best effort), just trimmed. */
const clip = (v: unknown, max: number): string => (typeof v === 'string' ? v : '').slice(0, max)

export async function reportClientError(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<{ recorded: true }> {
  requireRole(actor, ['DB_Admin', 'Manager', 'Staff'])
  const input = asObject(rawInput)
  const message = clip(input.message, 300).trim()
  if (!message) throw new CommandError('message is required.')
  const stack = clip(input.stack, 2000)
  const path = clip(input.path, 200).split('?')[0].split('#')[0]
  const source = (SOURCES as readonly string[]).includes(String(input.source)) ? (String(input.source) as ClientErrorRow['source']) : 'window'
  const now = ctx.now()
  const hour = Math.floor(now.getTime() / 3_600_000)
  const id = `err_${createHash('sha1').update(`${actor.uid}|${message}|${path}`).digest('hex').slice(0, 20)}_${hour}`
  const ref = ctx.db.collection('client_errors').doc(id)
  await ctx.db.runTransaction(async (tx) => {
    const snap = await tx.get(ref)
    const at = now.toISOString()
    if (snap.exists) tx.update(ref, { count: ((snap.data()?.count as number | undefined) ?? 1) + 1, last_seen: at })
    else tx.create(ref, { user_id: actor.uid, role: actor.role, message, stack, path, source, count: 1, first_seen: at, last_seen: at })
  })
  return { recorded: true }
}

export interface ClientErrorView extends ClientErrorRow { id: string; user_name: string }

/** DB_Admin only: the 50 most recently seen errors, with the reporter's name. */
export async function listClientErrors(ctx: ServerContext, actor: Actor): Promise<{ errors: ClientErrorView[] }> {
  requireRole(actor, ['DB_Admin'])
  const snap = await ctx.db.collection('client_errors').orderBy('last_seen', 'desc').limit(50).get()
  const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ClientErrorRow & { id: string })
  const uids = [...new Set(rows.map((r) => r.user_id))]
  const profiles = uids.length ? await ctx.db.getAll(...uids.map((u) => ctx.db.collection('profiles').doc(u))) : []
  const names = new Map(profiles.map((p) => [p.id, (p.data() as ProfileRow | undefined)?.full_name ?? 'Unknown user']))
  return { errors: rows.map((r) => ({ ...r, user_name: names.get(r.user_id) ?? 'Unknown user' })) }
}
