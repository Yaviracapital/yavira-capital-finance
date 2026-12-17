// Keeps each connected person's Google Calendar in step with the collection tasks. It is a RECONCILER: every run compares what should be in a
// calendar (the tasks as they are right now) with what Yavira has put there, and makes only the difference. Because of that it needs no hooks in
// the loan or payment code, a missed run changes nothing but timing, and running it twice cannot create duplicates.
//
//   * One event per (task, person): Google event id = hash(task id, user id), supplied by us, so even a crash between "created in Google" and
//     "saved in Firestore" cannot produce a second event (the retry gets "already exists" and updates it).
//   * A person's calendar is only ever touched with THAT person's own token (decrypted with their user id), never with anyone else's.
//   * Reschedule / amount change -> the same event is patched. Paid in full -> marked collected or deleted (setting). Loan cancelled,
//     customer removed, task no longer in the window, person disabled or disconnected -> event deleted.
//   * Revoked or expired Google permission -> the connection is marked "needs reconnect" and not retried until the person reconnects.
//     Temporary Google trouble (rate limit, outage) -> that person's run stops and carries on at the next run; nothing is lost.
import type { Firestore } from 'firebase-admin/firestore'
import { todayInBusinessZone } from '../domain/businessDate'
import { buildEventBody, DEFAULT_CALENDAR_SETTINGS, type CalendarSettings, type EventPhase } from '../domain/calendarEvents'
import { eventHash, eventIdFor, mappingIdFor } from './calendarIds'
import { collectionTaskOf, openCollectionTasks, type CollectionTask } from '../domain/reminders'
import { isLiveLoan } from '../domain/liveLoans'
import type { CalendarConnectionRow, CalendarEventRow, CalendarSettingsRow, CalendarSyncLogRow, CustomerRow, LoanInstallmentRow, LoanRow, ProfileRow } from '../types/database.types'
import { decryptToken, encryptToken } from './calendarCrypto'
import type { CalendarDeps } from './calendarDeps'
import { GoogleApiError, GoogleAuthError } from './google'
import type { ServerContext } from './core'
import { dueInstallments, getAllByIds } from './reminders'

export const CALENDAR_SETTINGS_DOC = 'calendar'
const MAX_OPS_PER_USER = 60
const LOCK_MS = 5 * 60_000
const MAX_ERROR_LEN = 200

export function toCalendarSettings(row: Partial<CalendarSettingsRow> | undefined): CalendarSettings {
  const d = DEFAULT_CALENDAR_SETTINGS
  if (!row) return d
  return { enabled: row.enabled ?? d.enabled, lookaheadDays: row.lookahead_days ?? d.lookaheadDays, completedPolicy: row.completed_policy ?? d.completedPolicy, eventTime: row.event_time ?? d.eventTime, eventMinutes: row.event_minutes ?? d.eventMinutes }
}
export async function loadCalendarSettings(db: Firestore): Promise<CalendarSettings> {
  return toCalendarSettings((await db.collection('settings').doc(CALENDAR_SETTINGS_DOC).get()).data() as Partial<CalendarSettingsRow> | undefined)
}

const addDays = (date: string, days: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
const safeMessage = (e: unknown): string => (e instanceof Error ? e.message : 'Unknown error').replace(/[A-Za-z0-9_\-]{40,}/g, '[removed]').slice(0, MAX_ERROR_LEN)

interface Snapshot { today: string; through: string; open: Map<string, CollectionTask>; handledIds: Set<string> }
async function loadSnapshot(ctx: ServerContext, settings: CalendarSettings): Promise<Snapshot> {
  const today = todayInBusinessZone(ctx.now())
  const through = addDays(today, settings.lookaheadDays)
  const installments = await dueInstallments(ctx.db, through)
  const loans = await getAllByIds<LoanRow>(ctx.db, 'loans', installments.map((i) => i.loan_id))
  const customers = await getAllByIds<CustomerRow>(ctx.db, 'customers', loans.map((l) => l.customer_id))
  const handledIds = new Set((await ctx.db.collection('reminder_tasks').where('handled', '==', true).get()).docs.map((d) => d.id))
  const open = new Map(openCollectionTasks(installments, loans, customers, today, new Set(), through).map((t) => [t.id, t]))
  return { today, through, open, handledIds }
}

/** Why a task that has an event is no longer an open task: paid in full, reminders stopped by hand, or gone (loan/customer removed, moved out of the window). */
async function resolveAbsent(ctx: ServerContext, today: string, taskIds: string[]): Promise<Map<string, { kind: 'collected' | 'settled' | 'gone'; task?: CollectionTask }>> {
  const out = new Map<string, { kind: 'collected' | 'settled' | 'gone'; task?: CollectionTask }>()
  if (!taskIds.length) return out
  const installments = await getAllByIds<LoanInstallmentRow>(ctx.db, 'loan_installments', taskIds)
  const byId = new Map(installments.map((i) => [i.id, i]))
  const loans = new Map((await getAllByIds<LoanRow>(ctx.db, 'loans', installments.map((i) => i.loan_id))).map((l) => [l.id, l]))
  const customers = new Map((await getAllByIds<CustomerRow>(ctx.db, 'customers', [...loans.values()].map((l) => l.customer_id))).map((c) => [c.id, c]))
  const handled = new Set((await ctx.db.collection('reminder_tasks').where('handled', '==', true).get()).docs.map((d) => d.id))
  for (const id of taskIds) {
    const i = byId.get(id)
    const loan = i ? loans.get(i.loan_id) : undefined
    const customer = loan ? customers.get(loan.customer_id) : undefined
    if (!i || !loan || !customer || !isLiveLoan(loan) || customer.deleted_at) { out.set(id, { kind: 'gone' }); continue }
    const task = collectionTaskOf(i, loan, customer, today)
    if (task.status === 'completed') out.set(id, { kind: 'collected', task })
    else if (handled.has(id)) out.set(id, { kind: 'settled', task })
    else out.set(id, { kind: 'gone' })
  }
  return out
}

interface RunResult { created: number; updated: number; completed: number; deleted: number; failed: number; remaining: number; status: CalendarSyncLogRow['status']; error: string | null }
const emptyResult = (): RunResult => ({ created: 0, updated: 0, completed: 0, deleted: 0, failed: 0, remaining: 0, status: 'ok', error: null })

type Op =
  | { kind: 'upsert'; task: CollectionTask; phase: EventPhase; existing?: CalendarEventRow }
  | { kind: 'delete'; taskId: string; existing: CalendarEventRow }

/** Syncs ONE person's calendar. Never throws: whatever happens is recorded on the connection and in the sync log. */
async function syncUser(ctx: ServerContext, cal: CalendarDeps, conn: CalendarConnectionRow, settings: CalendarSettings, snap: Snapshot, trigger: CalendarSyncLogRow['trigger']): Promise<RunResult & { skipped?: boolean }> {
  const { db } = ctx
  const uid = conn.user_id
  const connRef = db.collection('calendar_connections').doc(uid)
  const startedAt = ctx.now().toISOString()
  // Claim the person's sync (a scheduled run and a "Sync now" must not overlap).
  const claimed = await db.runTransaction(async (tx) => {
    const cur = (await tx.get(connRef)).data() as CalendarConnectionRow | undefined
    if (!cur || cur.status !== 'connected') return false
    if (cur.lock_until && Date.parse(cur.lock_until) > ctx.now().getTime()) return false
    tx.update(connRef, { lock_until: new Date(ctx.now().getTime() + LOCK_MS).toISOString() })
    return true
  })
  if (!claimed) return { ...emptyResult(), skipped: true }

  const result = emptyResult()
  const profile = (await db.collection('profiles').doc(uid).get()).data() as ProfileRow | undefined
  const eligible = !!profile && profile.active && !profile.deleted_at
  const ownerName = profile?.full_name ?? 'Yavira user'
  let accessToken = ''
  let refreshedOnce = false
  let refreshToken = ''
  try { refreshToken = decryptToken(cal.keys, uid, conn.refresh_token_enc) } catch { result.status = 'needs_reconnect'; result.error = 'The stored Google connection could not be read. Please reconnect.' }

  const getAccess = async (): Promise<string> => {
    const t = await cal.google.refresh(refreshToken)
    if (t.refreshToken && t.refreshToken !== refreshToken) { refreshToken = t.refreshToken; await connRef.update({ refresh_token_enc: encryptToken(cal.keys, uid, refreshToken) }) }
    return t.accessToken
  }
  /** Runs a Google call; on "token rejected" refreshes the access token once and retries. */
  const call = async <T,>(fn: (token: string) => Promise<T>): Promise<T> => {
    try { return await fn(accessToken) } catch (e) {
      if (e instanceof GoogleAuthError && !refreshedOnce) { refreshedOnce = true; accessToken = await getAccess(); return fn(accessToken) }
      throw e
    }
  }

  let stop = false
  try {
    if (result.status !== 'needs_reconnect') {
      accessToken = await getAccess()
      const mappingSnap = await db.collection('calendar_events').where('user_id', '==', uid).get()
      const mappings = new Map(mappingSnap.docs.map((d) => [(d.data() as CalendarEventRow).task_id, d.data() as CalendarEventRow]))
      const ops: Op[] = []

      if (eligible) {
        const wanted = [...snap.open.values()].filter((t) => !snap.handledIds.has(t.id))
        const ordered = [...wanted.filter((t) => t.dueDate >= snap.today).sort((a, b) => a.dueDate.localeCompare(b.dueDate)), ...wanted.filter((t) => t.dueDate < snap.today).sort((a, b) => b.dueDate.localeCompare(a.dueDate))]
        for (const task of ordered) {
          const existing = mappings.get(task.id)
          const hash = eventHash(buildEventBody({ task, phase: 'open', settings, appUrl: cal.appUrl, ownerName, reminderMinutes: conn.reminder_minutes, userId: uid }))
          if (!existing || existing.hash !== hash || existing.state !== 'open') ops.push({ kind: 'upsert', task, phase: 'open', existing })
        }
      }
      // Events whose task is no longer an open task in the window (or whose owner may no longer receive them).
      const wantedIds = new Set(eligible ? [...snap.open.keys()].filter((id) => !snap.handledIds.has(id)) : [])
      const absentOpen = [...mappings.values()].filter((m) => !wantedIds.has(m.task_id) && m.state === 'open')
      const resolved = eligible ? await resolveAbsent(ctx, snap.today, absentOpen.map((m) => m.task_id)) : new Map()
      for (const m of absentOpen) {
        const r = resolved.get(m.task_id)
        if (!r || r.kind === 'gone' || settings.completedPolicy === 'delete') ops.push({ kind: 'delete', taskId: m.task_id, existing: m })
        else if (r.task) ops.push({ kind: 'upsert', task: r.task, phase: r.kind === 'collected' ? 'collected' : 'settled', existing: m })
      }
      // A disabled person keeps no Yavira events at all.
      if (!eligible) for (const m of mappings.values()) if (m.state === 'done') ops.push({ kind: 'delete', taskId: m.task_id, existing: m })

      const todo = ops.slice(0, MAX_OPS_PER_USER)
      result.remaining = Math.max(0, ops.length - todo.length)
      for (const op of todo) {
        if (stop) { result.remaining++; continue }
        const taskId = op.kind === 'upsert' ? op.task.id : op.taskId
        const mapId = mappingIdFor(taskId, uid)
        const mapRef = db.collection('calendar_events').doc(mapId)
        try {
          if (op.kind === 'delete') {
            await call((t) => cal.google.deleteEvent(t, op.existing.google_event_id))
            await mapRef.delete()
            result.deleted++
          } else {
            const body = buildEventBody({ task: op.task, phase: op.phase, settings, appUrl: cal.appUrl, ownerName, reminderMinutes: conn.reminder_minutes, userId: uid })
            const prior = op.existing
            let generation = prior?.generation ?? 0
            let eventId = prior?.google_event_id ?? eventIdFor(taskId, uid, generation)
            let placed = false
            let wasNew = false
            if (prior && prior.hash) placed = await call((t) => cal.google.patchEvent(t, eventId, { ...body, status: 'confirmed' })) // the usual case: update what we made
            if (!placed) {
              const r = await call((t) => cal.google.insertEvent(t, { id: eventId, ...body }))
              if (r === 'created') { placed = true; wasNew = !prior?.hash }
              else if (await call((t) => cal.google.patchEvent(t, eventId, { ...body, status: 'confirmed' }))) placed = true // already there (an earlier run was cut off): just update it
            }
            if (!placed) { // the id is taken by an event the person deleted: make a fresh one under the next generation
              generation++
              eventId = eventIdFor(taskId, uid, generation)
              if ((await call((t) => cal.google.insertEvent(t, { id: eventId, ...body }))) !== 'created') throw new GoogleApiError('The calendar event could not be created.', 409, false)
              wasNew = !prior?.hash
            }
            if (op.phase !== 'open') result.completed++; else if (wasNew) result.created++; else result.updated++
            const row: CalendarEventRow = { task_id: taskId, user_id: uid, google_event_id: eventId, generation, state: op.phase === 'open' ? 'open' : 'done', due_date: op.task.dueDate, hash: eventHash(body), attempts: 0, last_error: null, updated_at: ctx.now().toISOString() }
            await mapRef.set(row)
          }
        } catch (e) {
          if (e instanceof GoogleAuthError) throw e
          result.failed++
          result.error = safeMessage(e)
          if (op.kind === 'upsert') await mapRef.set({ task_id: taskId, user_id: uid, google_event_id: op.existing?.google_event_id ?? eventIdFor(taskId, uid, op.existing?.generation ?? 0), generation: op.existing?.generation ?? 0, state: op.existing?.state ?? 'open', due_date: op.task.dueDate, hash: op.existing?.hash ?? '', attempts: (op.existing?.attempts ?? 0) + 1, last_error: safeMessage(e), updated_at: ctx.now().toISOString() } satisfies CalendarEventRow)
          if (e instanceof GoogleApiError && e.retryable) stop = true // rate limit / outage: stop now, continue at the next run
        }
      }
    }
  } catch (e) {
    if (e instanceof GoogleAuthError) { result.status = 'needs_reconnect'; result.error = 'Google no longer allows Yavira to use this calendar. Please reconnect.' } else { result.failed++; result.error = safeMessage(e) }
  }

  if (result.status !== 'needs_reconnect') result.status = result.failed ? (result.created + result.updated + result.completed + result.deleted ? 'partial' : 'error') : 'ok'
  const finishedAt = ctx.now().toISOString()
  const changes = result.created + result.updated + result.completed + result.deleted
  await connRef.update({
    lock_until: null, last_sync_at: finishedAt, last_error: result.error,
    ...(result.status === 'ok' ? { last_success_at: finishedAt } : {}),
    ...(result.status === 'needs_reconnect' ? { status: 'needs_reconnect' as const } : {}),
  })
  if (changes || result.failed || result.status === 'needs_reconnect') {
    const log: CalendarSyncLogRow = { user_id: uid, user_name: ownerName, trigger, status: result.status, created: result.created, updated: result.updated, completed: result.completed, deleted: result.deleted, failed: result.failed, remaining: result.remaining, error: result.error, started_at: startedAt, finished_at: finishedAt }
    await db.collection('calendar_sync_log').add(log)
  }
  return result
}

export interface CalendarSweepSummary { status: 'not_configured' | 'disabled' | 'done'; users: number; created: number; updated: number; completed: number; deleted: number; failed: number }

/** One pass over every connected person (or just `onlyUser`). Safe to run at any time and any number of times. */
export async function runCalendarSync(ctx: ServerContext, trigger: CalendarSyncLogRow['trigger'] = 'schedule', onlyUser?: string): Promise<CalendarSweepSummary> {
  const sum: CalendarSweepSummary = { status: 'done', users: 0, created: 0, updated: 0, completed: 0, deleted: 0, failed: 0 }
  if (!ctx.calendar) return { ...sum, status: 'not_configured' }
  const settings = await loadCalendarSettings(ctx.db)
  if (!settings.enabled) return { ...sum, status: 'disabled' }
  const docs = onlyUser
    ? [await ctx.db.collection('calendar_connections').doc(onlyUser).get()].filter((d) => d.exists)
    : (await ctx.db.collection('calendar_connections').where('status', '==', 'connected').get()).docs
  const conns = docs.map((d) => d.data() as CalendarConnectionRow).filter((c) => c.status === 'connected' && (onlyUser || c.auto_sync !== false))
  if (!conns.length) return sum
  const snap = await loadSnapshot(ctx, settings)
  for (const conn of conns) {
    const r = await syncUser(ctx, ctx.calendar, conn, settings, snap, trigger)
    if (r.skipped) continue
    sum.users++; sum.created += r.created; sum.updated += r.updated; sum.completed += r.completed; sum.deleted += r.deleted; sum.failed += r.failed
  }
  return sum
}

