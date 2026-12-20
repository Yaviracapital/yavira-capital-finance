// Connecting and disconnecting a person's own Google account, their calendar preferences, the owner's calendar settings and the history views.
// Tokens never reach a browser: the browser gets a Google sign-in address, and later only a status. The refresh token is stored encrypted.
import { calendarSettingsProblems, DEFAULT_CALENDAR_SETTINGS, DEFAULT_REMINDER_MINUTES, isValidReminder, type CalendarSettings } from '../domain/calendarEvents'
import type { CalendarConnectionRow, CalendarEventRow, CalendarSettingsRow, CalendarSyncLogRow, ProfileRow } from '../types/database.types'
import { CommandError, asObject, auditId, requireRole, str, writeAudit, type Actor, type ServerContext } from './core'
import { challengeFor, decryptToken, encryptToken, newNonce, newVerifier, signState, verifyState } from './calendarCrypto'
import type { CalendarDeps } from './calendarDeps'
import { CALENDAR_SCOPE, GoogleAuthError, readIdToken } from './google'
import { CALENDAR_SETTINGS_DOC, loadCalendarSettings, runCalendarSync, toCalendarSettings, type CalendarSweepSummary } from './calendarSync'

const STATE_TTL_MS = 10 * 60_000
const NOT_SET_UP = 'Google Calendar has not been set up on this server yet. The administrator needs to add the Google sign-in details (see docs/CALENDAR.md).'
const need = (ctx: ServerContext): CalendarDeps => { if (!ctx.calendar) throw new CommandError(NOT_SET_UP, 503); return ctx.calendar }

/** Step 1: the browser asks where to send the person. Returns Google's sign-in address (with a one-time, signed `state` and a PKCE challenge). */
export async function startGoogleConnect(ctx: ServerContext, actor: Actor): Promise<{ url: string }> {
  const cal = need(ctx)
  const nonce = newNonce()
  const verifier = newVerifier()
  const now = ctx.now()
  await ctx.db.collection('oauth_states').doc(nonce).create({ user_id: actor.uid, verifier, created_at: now.toISOString(), expires_at: new Date(now.getTime() + STATE_TTL_MS).toISOString() })
  return { url: cal.google.authUrl({ state: signState(cal.keys, nonce), challenge: challengeFor(verifier) }) }
}

export type ConnectOutcome = { ok: true } | { ok: false; reason: 'not_configured' | 'bad_state' | 'expired' | 'denied' | 'scope_missing' | 'no_refresh_token' | 'already_used_by_other' | 'google_error' }

/** Step 2 (the browser comes back from Google): trade the one-time code for tokens, store the refresh token encrypted, label the connection. Never logs codes or tokens. */
export async function completeGoogleConnect(ctx: ServerContext, params: { code?: string; state?: string; error?: string }): Promise<ConnectOutcome> {
  if (!ctx.calendar) return { ok: false, reason: 'not_configured' }
  const cal = ctx.calendar
  const nonce = params.state ? verifyState(cal.keys, params.state) : null
  if (!nonce) return { ok: false, reason: 'bad_state' }
  const ref = ctx.db.collection('oauth_states').doc(nonce)
  // Single use: the state is deleted the moment it is read, so a replayed link does nothing.
  const st = await ctx.db.runTransaction(async (tx) => { const s = await tx.get(ref); if (s.exists) tx.delete(ref); return s.data() as { user_id: string; verifier: string; expires_at: string } | undefined })
  if (!st) return { ok: false, reason: 'bad_state' }
  if (Date.parse(st.expires_at) < ctx.now().getTime()) return { ok: false, reason: 'expired' }
  if (params.error || !params.code) return { ok: false, reason: 'denied' }
  const uid = st.user_id
  let tokens
  try { tokens = await cal.google.exchangeCode(params.code, st.verifier) } catch { return { ok: false, reason: 'google_error' } }
  if (!tokens.scope.split(' ').includes(CALENDAR_SCOPE)) return { ok: false, reason: 'scope_missing' } // the person unticked the calendar permission
  if (!tokens.refreshToken) return { ok: false, reason: 'no_refresh_token' }
  const who = readIdToken(tokens.idToken)
  if (!who) return { ok: false, reason: 'google_error' }
  // One Google account serves one Yavira person: two people sharing one account would get duplicate events in the same calendar.
  const same = await ctx.db.collection('calendar_connections').where('google_sub', '==', who.sub).get()
  if (same.docs.some((d) => d.id !== uid)) return { ok: false, reason: 'already_used_by_other' }
  const prev = (await ctx.db.collection('calendar_connections').doc(uid).get()).data() as CalendarConnectionRow | undefined
  const row: CalendarConnectionRow = {
    user_id: uid, google_email: who.email, google_sub: who.sub, status: 'connected', refresh_token_enc: encryptToken(cal.keys, uid, tokens.refreshToken), scope: tokens.scope,
    auto_sync: prev?.auto_sync ?? true, reminder_minutes: prev ? prev.reminder_minutes : DEFAULT_REMINDER_MINUTES, connected_at: ctx.now().toISOString(), last_sync_at: null, last_success_at: null, last_error: null, lock_until: null,
  }
  await ctx.db.collection('calendar_connections').doc(uid).set(row)
  return { ok: true }
}

/** What the page shows. Contains no tokens, ever. */
export interface MyCalendarState {
  configured: boolean
  enabled: boolean
  settings: CalendarSettings
  connection: { status: 'connected' | 'needs_reconnect'; email: string; connectedAt: string; lastSyncAt: string | null; lastSuccessAt: string | null; lastError: string | null; autoSync: boolean; reminderMinutes: number | null; events: number } | null
  defaults: { reminderMinutes: number | null }
  history: (Omit<CalendarSyncLogRow, 'user_id'> & { id: string })[]
}

export async function myCalendarState(ctx: ServerContext, actor: Actor): Promise<MyCalendarState> {
  const history = async () => {
    const q = ctx.db.collection('calendar_sync_log').where('user_id', '==', actor.uid)
    try { return (await q.orderBy('finished_at', 'desc').limit(25).get()).docs } catch (e) {
      if ((e as { code?: number }).code !== 9) throw e // 9 = the (user_id, finished_at) index is not deployed yet: read a bounded set and sort here
      return (await q.limit(200).get()).docs.sort((a, b) => String(b.data().finished_at).localeCompare(String(a.data().finished_at))).slice(0, 25)
    }
  }
  const [settings, connSnap, histDocs, evSnap] = await Promise.all([
    loadCalendarSettings(ctx.db),
    ctx.db.collection('calendar_connections').doc(actor.uid).get(),
    history(),
    ctx.db.collection('calendar_events').where('user_id', '==', actor.uid).get(),
  ])
  const c = connSnap.data() as CalendarConnectionRow | undefined
  return {
    configured: !!ctx.calendar, enabled: settings.enabled, settings,
    connection: c ? { status: c.status, email: c.google_email, connectedAt: c.connected_at, lastSyncAt: c.last_sync_at, lastSuccessAt: c.last_success_at, lastError: c.last_error, autoSync: c.auto_sync, reminderMinutes: c.reminder_minutes, events: evSnap.docs.filter((d) => (d.data() as CalendarEventRow).state === 'open').length } : null,
    defaults: { reminderMinutes: DEFAULT_REMINDER_MINUTES },
    history: histDocs.map((d) => { const { user_id: _u, ...rest } = d.data() as CalendarSyncLogRow; return { id: d.id, ...rest } }),
  }
}

/** Automatic sync on/off and the pop-up reminder, for the person's own connection. Changing the reminder rewrites their events on the next sync. */
export async function setCalendarPreferences(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<{ autoSync: boolean; reminderMinutes: number | null }> {
  const input = asObject(rawInput)
  const patch: Partial<CalendarConnectionRow> = {}
  if (input.autoSync !== undefined) { if (typeof input.autoSync !== 'boolean') throw new CommandError('autoSync must be true or false.'); patch.auto_sync = input.autoSync }
  if (input.reminderMinutes !== undefined) { if (!isValidReminder(input.reminderMinutes)) throw new CommandError('Choose one of the listed reminder times.'); patch.reminder_minutes = input.reminderMinutes }
  const ref = ctx.db.collection('calendar_connections').doc(actor.uid)
  const snap = await ref.get()
  if (!snap.exists) throw new CommandError('Connect your Google Calendar first.')
  if (Object.keys(patch).length) await ref.update(patch)
  const c = { ...(snap.data() as CalendarConnectionRow), ...patch }
  return { autoSync: c.auto_sync, reminderMinutes: c.reminder_minutes }
}

/** "Sync now": the person's own calendar only. */
export async function syncMyCalendarNow(ctx: ServerContext, actor: Actor): Promise<CalendarSweepSummary> {
  need(ctx)
  const snap = await ctx.db.collection('calendar_connections').doc(actor.uid).get()
  if (!snap.exists) throw new CommandError('Connect your Google Calendar first.')
  if ((snap.data() as CalendarConnectionRow).status !== 'connected') throw new CommandError('Your Google connection has expired. Please reconnect.')
  return runCalendarSync(ctx, 'manual', actor.uid)
}

/** Disconnects the person's Google account. Optionally removes the Yavira events from their calendar first; always revokes Yavira's access at Google and forgets the tokens. */
export async function disconnectGoogleCalendar(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<{ removedEvents: number }> {
  const removeEvents = asObject(rawInput).removeEvents === true
  const ref = ctx.db.collection('calendar_connections').doc(actor.uid)
  const snap = await ref.get()
  if (!snap.exists) return { removedEvents: 0 }
  const conn = snap.data() as CalendarConnectionRow
  const events = (await ctx.db.collection('calendar_events').where('user_id', '==', actor.uid).get()).docs
  let removed = 0
  const cal = ctx.calendar
  if (cal) {
    let refreshToken: string | null = null
    try { refreshToken = decryptToken(cal.keys, actor.uid, conn.refresh_token_enc) } catch { refreshToken = null }
    if (refreshToken && removeEvents && conn.status === 'connected') {
      try {
        const access = (await cal.google.refresh(refreshToken)).accessToken
        for (const d of events.slice(0, 400)) {
          try { await cal.google.deleteEvent(access, (d.data() as CalendarEventRow).google_event_id); removed++ } catch (e) { if (e instanceof GoogleAuthError) break /* permission already gone */ }
        }
      } catch { /* the permission is already gone or Google is unreachable: the events stay, the connection is still removed */ }
    }
    if (refreshToken) await cal.google.revoke(refreshToken)
  }
  const batch = ctx.db.batch()
  events.forEach((d) => batch.delete(d.ref))
  batch.delete(ref)
  await batch.commit()
  const log: CalendarSyncLogRow = { user_id: actor.uid, user_name: actor.fullName, trigger: 'disconnect', status: 'ok', created: 0, updated: 0, completed: 0, deleted: removed, failed: 0, remaining: 0, error: null, started_at: ctx.now().toISOString(), finished_at: ctx.now().toISOString() }
  await ctx.db.collection('calendar_sync_log').add(log)
  return { removedEvents: removed }
}

// ---------- DB_Admin ----------

export async function updateCalendarSettings(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<CalendarSettings> {
  requireRole(actor, ['DB_Admin'])
  const input = asObject(rawInput)
  if (typeof input.enabled !== 'boolean') throw new CommandError('enabled must be true or false.')
  const next: CalendarSettings = { enabled: input.enabled, lookaheadDays: Number(input.lookaheadDays), completedPolicy: input.completedPolicy as CalendarSettings['completedPolicy'], eventTime: str(input, 'eventTime', { required: true, max: 5 }) as string, eventMinutes: Number(input.eventMinutes) }
  const problems = calendarSettingsProblems(next)
  if (problems.length) throw new CommandError(problems.join(' '))
  const row = (s: CalendarSettings, at: string, by: string | null): CalendarSettingsRow => ({ enabled: s.enabled, lookahead_days: s.lookaheadDays, completed_policy: s.completedPolicy, event_time: s.eventTime, event_minutes: s.eventMinutes, updated_at: at, updated_by: by })
  return ctx.db.runTransaction(async (tx) => {
    const ref = ctx.db.collection('settings').doc(CALENDAR_SETTINGS_DOC)
    const snap = await tx.get(ref)
    const before = snap.exists ? toCalendarSettings(snap.data() as Partial<CalendarSettingsRow>) : DEFAULT_CALENDAR_SETTINGS
    if (snap.exists && JSON.stringify(before) === JSON.stringify(next)) return before
    const at = ctx.now().toISOString()
    tx.set(ref, row(next, at, actor.uid))
    const strip = ({ updated_at: _a, updated_by: _b, ...rest }: CalendarSettingsRow) => rest
    writeAudit(tx, ctx, auditId(ctx, 'aud_calendar_settings'), actor, 'settings_change', 'settings', CALENDAR_SETTINGS_DOC, strip(row(before, at, null)), strip(row(next, at, null)))
    return next
  })
}

export interface CalendarOverview {
  connections: { userId: string; userName: string; role: string; email: string; status: string; autoSync: boolean; events: number; lastSuccessAt: string | null; lastError: string | null }[]
  logs: (CalendarSyncLogRow & { id: string })[]
}
export async function calendarOverview(ctx: ServerContext, actor: Actor): Promise<CalendarOverview> {
  requireRole(actor, ['DB_Admin'])
  const [conns, logs, events] = await Promise.all([
    ctx.db.collection('calendar_connections').get(),
    ctx.db.collection('calendar_sync_log').orderBy('finished_at', 'desc').limit(60).get(),
    ctx.db.collection('calendar_events').get(),
  ])
  const counts = new Map<string, number>()
  events.docs.forEach((d) => { const e = d.data() as CalendarEventRow; if (e.state === 'open') counts.set(e.user_id, (counts.get(e.user_id) ?? 0) + 1) })
  // getAll() refuses an empty list, so skip it until someone has connected.
  const profileSnaps = conns.empty ? [] : await ctx.db.getAll(...conns.docs.map((d) => ctx.db.collection('profiles').doc(d.id)))
  const profiles = new Map(profileSnaps.map((p) => [p.id, p.data() as ProfileRow | undefined]))
  return {
    connections: conns.docs.map((d) => { const c = d.data() as CalendarConnectionRow; const p = profiles.get(d.id); return { userId: d.id, userName: p?.full_name ?? 'Unknown user', role: p?.role ?? '', email: c.google_email, status: c.status, autoSync: c.auto_sync, events: counts.get(d.id) ?? 0, lastSuccessAt: c.last_success_at, lastError: c.last_error } }),
    logs: logs.docs.map((d) => ({ id: d.id, ...(d.data() as CalendarSyncLogRow) })),
  }
}
