// The reminder job: "every hour until the collection is done". Run by the scheduler (Cloud Scheduler -> Cloud Function, polling every 15
// minutes) and by the Run-now button; it is the same code, safe to run any number of times.
//
//   * A SLOT is one reminder time of one day (08:00, 09:00 ... 20:00 by default). Each slot is processed once: the run document
//     reminder_runs/{date_slot} is claimed first, so a second poll in the same slot (or a second scheduler) does nothing.
//   * Each person gets at most one notification per slot: notification_log/rem_{slot}_{user} is created BEFORE sending, so even two runs
//     racing each other cannot send twice.
//   * The open tasks are read fresh from the installments immediately before sending. An installment paid in full is no longer a task, so
//     it drops out of the very next reminder; a partly paid one stays, for what is still owed; other customers are unaffected.
//   * Dead devices (uninstalled, permission revoked) are removed; temporary failures are kept and retried within the slot.
import { FieldValue, type Firestore, type QueryDocumentSnapshot } from 'firebase-admin/firestore'
import { BUSINESS } from '../config/business'
import { todayInBusinessZone } from '../domain/businessDate'
import { buildReminderText, currentSlot, DEFAULT_REMINDER_SETTINGS, isDeadTokenError, openCollectionTasks, PENDING_TASKS_URL, roleReceivesReminders, taskTotals, type CollectionTask, type ReminderSettings, type ReminderSlot } from '../domain/reminders'
import type { CustomerRow, DeviceTokenRow, LoanInstallmentRow, LoanRow, NotificationLogRow, NotificationPrefRow, ProfileRow, ReminderRunRow, ReminderSettingsRow, ReminderTaskRow } from '../types/database.types'
import { CommandError, asObject, auditId, reqStr, requireRole, writeAudit, type Actor, type ServerContext } from './core'

export const REMINDER_SETTINGS_DOC = 'reminders'
const STALE_CLAIM_MS = 10 * 60_000
const MAX_ATTEMPTS = 3
const MAX_IDS_LOGGED = 200

export function toSettings(row: Partial<ReminderSettingsRow> | undefined): ReminderSettings {
  const d = DEFAULT_REMINDER_SETTINGS
  if (!row) return d
  return {
    enabled: row.enabled ?? d.enabled, startTime: row.start_time ?? d.startTime, endTime: row.end_time ?? d.endTime, intervalMinutes: row.interval_minutes ?? d.intervalMinutes,
    notifyManager: row.notify_manager ?? d.notifyManager, notifyStaff: row.notify_staff ?? d.notifyStaff, notifyAdmin: row.notify_admin ?? d.notifyAdmin,
  }
}
export async function loadReminderSettings(db: Firestore): Promise<ReminderSettings> {
  return toSettings((await db.collection('settings').doc(REMINDER_SETTINGS_DOC).get()).data() as Partial<ReminderSettingsRow> | undefined)
}

const chunk = <T,>(items: T[], size: number): T[][] => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, i * size + size))
export async function getAllByIds<T>(db: Firestore, collection: string, ids: string[]): Promise<(T & { id: string })[]> {
  const out: (T & { id: string })[] = []
  for (const part of chunk([...new Set(ids)], 300)) {
    const snaps = await db.getAll(...part.map((id) => db.collection(collection).doc(id)))
    for (const s of snaps) if (s.exists) out.push({ id: s.id, ...(s.data() as T) })
  }
  return out
}

/** Unpaid / partly paid installments due on or before `today`. Uses the (status, due_date) index; if that index has not been deployed yet it falls back to a wider read instead of failing. */
export async function dueInstallments(db: Firestore, today: string): Promise<LoanInstallmentRow[]> {
  const toRow = (d: QueryDocumentSnapshot) => ({ id: d.id, ...d.data() }) as LoanInstallmentRow
  try {
    return (await db.collection('loan_installments').where('status', 'in', ['unpaid', 'partial']).where('due_date', '<=', today).get()).docs.map(toRow)
  } catch (e) {
    if ((e as { code?: number }).code !== 9) throw e // 9 = FAILED_PRECONDITION: the composite index is missing
    const [unpaid, partial] = await Promise.all(['unpaid', 'partial'].map((s) => db.collection('loan_installments').where('status', '==', s).get()))
    return [...unpaid.docs, ...partial.docs].map(toRow).filter((i) => i.due_date <= today)
  }
}

/** Every collection task open right now: the single source of truth for the reminder, the history and (through the same domain function) the screen. */
export async function loadOpenTasks(ctx: ServerContext, today: string): Promise<{ tasks: CollectionTask[]; handledIds: Set<string> }> {
  const installments = await dueInstallments(ctx.db, today)
  const loans = await getAllByIds<LoanRow>(ctx.db, 'loans', installments.map((i) => i.loan_id))
  const customers = await getAllByIds<CustomerRow>(ctx.db, 'customers', loans.map((l) => l.customer_id))
  const handled = await ctx.db.collection('reminder_tasks').where('handled', '==', true).get()
  const handledIds = new Set(handled.docs.map((d) => d.id))
  return { tasks: openCollectionTasks(installments, loans, customers, today, handledIds), handledIds }
}

interface Recipient { uid: string; name: string; role: ProfileRow['role']; tokens: { id: string; token: string; label: string }[] }

async function loadRecipients(ctx: ServerContext, settings: ReminderSettings): Promise<Recipient[]> {
  const devices = (await ctx.db.collection('device_tokens').where('active', '==', true).get()).docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DeviceTokenRow, 'id'>) }))
  const byUser = new Map<string, Recipient['tokens']>()
  for (const d of devices) byUser.set(d.user_id, [...(byUser.get(d.user_id) ?? []), { id: d.id, token: d.token, label: d.label }])
  if (!byUser.size) return []
  const uids = [...byUser.keys()]
  const profiles = await getAllByIds<ProfileRow>(ctx.db, 'profiles', uids)
  const prefs = new Map((await getAllByIds<NotificationPrefRow>(ctx.db, 'notification_prefs', uids)).map((p) => [p.id, p]))
  return profiles
    .filter((p) => p.active && !p.deleted_at && roleReceivesReminders(settings, p.role) && prefs.get(p.id)?.hourly_reminders !== false)
    .map((p) => ({ uid: p.id, name: p.full_name, role: p.role, tokens: byUser.get(p.id) ?? [] }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** Creates the notification record before anything is sent. Returns the attempt number to use, or null when this person was already notified (or is being notified) for the slot. */
async function claimNotification(ctx: ServerContext, id: string, row: NotificationLogRow): Promise<number | null> {
  const ref = ctx.db.collection('notification_log').doc(id)
  return ctx.db.runTransaction(async (tx) => {
    const snap = await tx.get(ref)
    if (!snap.exists) { tx.create(ref, row); return 1 }
    const cur = snap.data() as NotificationLogRow
    if (cur.status === 'sent') return null
    const stale = cur.status === 'sending' && ctx.now().getTime() - Date.parse(cur.created_at) > STALE_CLAIM_MS
    if (cur.status === 'sending' && !stale) return null
    if (cur.attempts >= MAX_ATTEMPTS) return null
    tx.update(ref, { status: 'sending', attempts: cur.attempts + 1, created_at: cur.created_at, error: null })
    return cur.attempts + 1
  })
}

interface DeliveryResult { ok: number; failed: number; removed: number; firstError: string | null }
/** Sends to one person's devices and housekeeps the device list: dead tokens are removed, others record their last error. */
export async function deliver(ctx: ServerContext, recipient: Recipient, message: { title: string; body: string; url: string; tag: string }): Promise<DeliveryResult> {
  if (!ctx.push) throw new CommandError('Push notifications are not available on this server.', 500)
  const outcomes = await ctx.push.send({ tokens: recipient.tokens.map((t) => t.token), ...message })
  const at = ctx.now().toISOString()
  const res: DeliveryResult = { ok: 0, failed: 0, removed: 0, firstError: null }
  const batch = ctx.db.batch()
  for (const o of outcomes) {
    const device = recipient.tokens.find((t) => t.token === o.token)
    if (!device) continue
    const ref = ctx.db.collection('device_tokens').doc(device.id)
    if (o.ok) { res.ok++; batch.update(ref, { last_success_at: at, last_error: null }) } else {
      res.failed++
      res.firstError ??= o.errorCode ?? 'unknown'
      if (isDeadTokenError(o.errorCode)) { res.removed++; batch.delete(ref) } else batch.update(ref, { last_error: o.errorCode ?? 'unknown' })
    }
  }
  await batch.commit()
  return res
}

export interface SweepSummary { status: 'disabled' | 'outside_window' | 'already_done' | 'in_progress' | 'done' | 'partial' | 'failed'; slotKey: string | null; tasks: number; recipients: number; sent: number; failed: number; skipped: number; error?: string }

/** One pass of the reminder job. Safe to call at any time and any number of times. */
export async function runReminderSweep(ctx: ServerContext, trigger: 'schedule' | 'manual' = 'schedule'): Promise<SweepSummary> {
  const settings = await loadReminderSettings(ctx.db)
  const empty = { slotKey: null, tasks: 0, recipients: 0, sent: 0, failed: 0, skipped: 0 }
  if (!settings.enabled) return { status: 'disabled', ...empty }
  const now = ctx.now()
  const slot = currentSlot(settings, now, BUSINESS.locale.timeZone)
  if (!slot) return { status: 'outside_window', ...empty }
  if (!ctx.push) throw new CommandError('Push notifications are not available on this server.', 500)

  // 1. Claim the slot. A finished slot (or one another run is working on) is left alone; a failed or partial one is picked up again.
  const runRef = ctx.db.collection('reminder_runs').doc(slot.key)
  const claim = await ctx.db.runTransaction(async (tx) => {
    const snap = await tx.get(runRef)
    const at = now.toISOString()
    const fresh: ReminderRunRow = { slot_key: slot.key, date: slot.date, slot_index: slot.index, status: 'running', trigger, tasks: 0, recipients: 0, sent: 0, failed: 0, skipped: 0, error: null, started_at: at, finished_at: null }
    if (!snap.exists) { tx.create(runRef, fresh); return 'go' as const }
    const cur = snap.data() as ReminderRunRow
    if (cur.status === 'done') return 'done' as const
    if (cur.status === 'running' && now.getTime() - Date.parse(cur.started_at) < STALE_CLAIM_MS) return 'busy' as const
    tx.update(runRef, { status: 'running', started_at: at, finished_at: null, error: null })
    return 'go' as const
  })
  if (claim === 'done') return { status: 'already_done', slotKey: slot.key, tasks: 0, recipients: 0, sent: 0, failed: 0, skipped: 0 }
  if (claim === 'busy') return { status: 'in_progress', slotKey: slot.key, tasks: 0, recipients: 0, sent: 0, failed: 0, skipped: 0 }

  const summary: SweepSummary = { status: 'done', slotKey: slot.key, tasks: 0, recipients: 0, sent: 0, failed: 0, skipped: 0 }
  try {
    const today = todayInBusinessZone(now)
    const recipients = await loadRecipients(ctx, settings)
    summary.recipients = recipients.length
    // 2. Read the open tasks fresh, right before sending: whatever has been paid by now is not in this list.
    const { tasks } = recipients.length ? await loadOpenTasks(ctx, today) : { tasks: [] as CollectionTask[] }
    summary.tasks = tasks.length
    const remindedTaskIds = new Set<string>()
    if (tasks.length) {
      const totals = taskTotals(tasks)
      const text = buildReminderText(tasks)
      for (const r of recipients) {
        const id = `rem_${slot.key}_${r.uid}`
        const row: NotificationLogRow = {
          kind: 'reminder', slot_key: slot.key, user_id: r.uid, user_name: r.name, role: r.role, status: 'sending', attempts: 1, task_count: tasks.length, overdue_count: totals.overdueCount, pending_amount: totals.amount,
          task_ids: tasks.slice(0, MAX_IDS_LOGGED).map((t) => t.id), devices: r.tokens.length, devices_ok: 0, devices_failed: 0, tokens_removed: 0, error: null, created_at: ctx.now().toISOString(), finished_at: null,
        }
        const attempt = await claimNotification(ctx, id, row)
        if (attempt === null) { summary.skipped++; continue }
        try {
          const out = await deliver(ctx, r, { title: text.title, body: text.body, url: PENDING_TASKS_URL, tag: 'yavira-pending-collections' })
          const ok = out.ok > 0
          await ctx.db.collection('notification_log').doc(id).update({ status: ok ? 'sent' : 'failed', devices_ok: out.ok, devices_failed: out.failed, tokens_removed: out.removed, error: ok ? null : out.firstError ?? 'no device accepted the message', finished_at: ctx.now().toISOString() })
          if (ok) { summary.sent++; tasks.forEach((t) => remindedTaskIds.add(t.id)) } else summary.failed++
        } catch (e) {
          summary.failed++
          await ctx.db.collection('notification_log').doc(id).update({ status: 'failed', error: e instanceof Error ? e.message.slice(0, 200) : 'send failed', finished_at: ctx.now().toISOString() })
        }
      }
      await recordReminded(ctx, tasks.filter((t) => remindedTaskIds.has(t.id)), slot)
    }
    summary.status = summary.failed ? 'partial' : 'done'
  } catch (e) {
    summary.status = 'failed'
    summary.error = e instanceof Error ? e.message.slice(0, 300) : 'The reminder run failed.'
  }
  await runRef.update({ status: summary.status, tasks: summary.tasks, recipients: summary.recipients, sent: summary.sent, failed: summary.failed, skipped: summary.skipped, error: summary.error ?? null, finished_at: ctx.now().toISOString() })
  return summary
}

/** Per-task tracking: when it was first and last reminded and how many reminders it has had. Counted once per slot even if the slot is retried. */
async function recordReminded(ctx: ServerContext, tasks: CollectionTask[], slot: ReminderSlot): Promise<void> {
  const at = ctx.now().toISOString()
  for (const part of chunk(tasks, 400)) {
    const refs = part.map((t) => ctx.db.collection('reminder_tasks').doc(t.id))
    const snaps = await ctx.db.getAll(...refs)
    const batch = ctx.db.batch()
    snaps.forEach((snap, i) => {
      const cur = snap.data() as ReminderTaskRow | undefined
      if (cur?.last_slot_key === slot.key) return
      if (!cur) {
        const fresh: ReminderTaskRow = { loan_id: part[i].loanId, installment_number: part[i].installmentNumber, first_reminded_at: at, last_reminded_at: at, last_slot_key: slot.key, reminder_count: 1, handled: false, handled_at: null, handled_by: null, handled_reason: null, reopened_at: null, reopened_by: null }
        batch.set(refs[i], fresh)
      } else batch.update(refs[i], { first_reminded_at: cur.first_reminded_at ?? at, last_reminded_at: at, last_slot_key: slot.key, reminder_count: FieldValue.increment(1) })
    })
    await batch.commit()
  }
}

// ---------- Manual completion / correction of a reminder task (Manager and DB_Admin, audited) ----------

async function setHandled(ctx: ServerContext, actor: Actor, rawInput: unknown, handled: boolean): Promise<{ installmentId: string; handled: boolean }> {
  requireRole(actor, ['DB_Admin', 'Manager'])
  const input = asObject(rawInput)
  const installmentId = reqStr(input, 'installmentId', 200)
  const reason = reqStr(input, 'reason', 200)
  if (reason.length < 5) throw new CommandError('Please give a short reason (at least 5 characters).')
  return ctx.db.runTransaction(async (tx) => {
    const instRef = ctx.db.collection('loan_installments').doc(installmentId)
    const taskRef = ctx.db.collection('reminder_tasks').doc(installmentId)
    const [inst, task] = await Promise.all([tx.get(instRef), tx.get(taskRef)])
    if (!inst.exists) throw new CommandError('That collection task does not exist.', 404)
    const i = inst.data() as LoanInstallmentRow
    const before = task.data() as ReminderTaskRow | undefined
    if (handled && i.status === 'paid') throw new CommandError('This installment is already fully paid; there is nothing left to remind.')
    if (handled === (before?.handled === true)) throw new CommandError(handled ? 'Reminders for this task are already stopped.' : 'Reminders for this task are already running.')
    const at = ctx.now().toISOString()
    const patch: Partial<ReminderTaskRow> = handled
      ? { handled: true, handled_at: at, handled_by: actor.uid, handled_reason: reason }
      : { handled: false, reopened_at: at, reopened_by: actor.uid }
    if (before) tx.update(taskRef, patch)
    else tx.set(taskRef, { loan_id: i.loan_id, installment_number: i.installment_number, first_reminded_at: null, last_reminded_at: null, last_slot_key: null, reminder_count: 0, handled: false, handled_at: null, handled_by: null, handled_reason: null, reopened_at: null, reopened_by: null, ...patch } satisfies ReminderTaskRow)
    writeAudit(tx, ctx, auditId(ctx, handled ? 'aud_task_handled' : 'aud_task_reopened'), actor, 'update', 'reminder_tasks', installmentId, { handled: before?.handled === true, reason: before?.handled_reason ?? null }, { handled, reason, loan_id: i.loan_id, installment_number: i.installment_number })
    return { installmentId, handled }
  })
}

/** Stop the hourly reminders for one collection task (it was settled outside the system, the customer is being followed up another way...). Money, schedule and status are untouched. */
export const markTaskHandled = (ctx: ServerContext, actor: Actor, input: unknown) => setHandled(ctx, actor, input, true)
/** Undo markTaskHandled: reminders for the task resume at the next slot. */
export const reopenTask = (ctx: ServerContext, actor: Actor, input: unknown) => setHandled(ctx, actor, input, false)
