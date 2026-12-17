// Devices, personal preference, the admin's reminder settings and delivery history. Browsers never write these collections: they call these commands.
import { createHash } from 'node:crypto'
import { BUSINESS } from '../config/business'
import { currentSlot, DEFAULT_REMINDER_SETTINGS, reminderSettingsProblems, roleReceivesReminders, slotTimes, type ReminderSettings } from '../domain/reminders'
import type { DeviceTokenRow, NotificationLogRow, NotificationPrefRow, ReminderRunRow, ReminderSettingsRow } from '../types/database.types'
import { CommandError, asObject, auditId, reqStr, requireRole, str, writeAudit, type Actor, type ServerContext } from './core'
import { deliver, loadReminderSettings, REMINDER_SETTINGS_DOC, runReminderSweep, toSettings, type SweepSummary } from './reminders'

const MAX_DEVICES_PER_USER = 10
const TEST_COOLDOWN_MS = 20_000

const deviceId = (token: string) => createHash('sha256').update(token).digest('hex').slice(0, 40)
const bool = (input: Record<string, unknown>, key: string): boolean => {
  if (typeof input[key] !== 'boolean') throw new CommandError(`${key} must be true or false.`)
  return input[key] as boolean
}

/** This browser/phone can now receive notifications for the signed-in user. Called after the person taps "Turn on notifications". Safe to repeat. */
export async function registerDevice(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<{ deviceId: string; reminders: boolean }> {
  const input = asObject(rawInput)
  const token = reqStr(input, 'token', 4096)
  if (token.length < 50 || !/^[A-Za-z0-9_\-:.]+$/.test(token)) throw new CommandError('That does not look like a valid notification token.')
  const label = str(input, 'label', { max: 60 }) ?? 'Browser'
  const id = deviceId(token)
  const now = ctx.now().toISOString()
  return ctx.db.runTransaction(async (tx) => {
    const ref = ctx.db.collection('device_tokens').doc(id)
    const prefRef = ctx.db.collection('notification_prefs').doc(actor.uid)
    const own = ctx.db.collection('device_tokens').where('user_id', '==', actor.uid)
    const [snap, prefSnap, mine] = await Promise.all([tx.get(ref), tx.get(prefRef), tx.get(own)])
    // A device belongs to whoever signed in on it last (a shared phone must not keep notifying the previous person).
    if (snap.exists) tx.update(ref, { user_id: actor.uid, label, active: true, last_seen_at: now, last_error: null })
    else {
      if (mine.size >= MAX_DEVICES_PER_USER) throw new CommandError(`You already have ${MAX_DEVICES_PER_USER} devices registered. Remove one you no longer use first.`)
      const row: Omit<DeviceTokenRow, 'id'> = { user_id: actor.uid, token, label, active: true, created_at: now, last_seen_at: now, last_success_at: null, last_error: null }
      tx.create(ref, row)
    }
    let reminders = true
    if (prefSnap.exists) reminders = (prefSnap.data() as NotificationPrefRow).hourly_reminders !== false
    else tx.create(prefRef, { user_id: actor.uid, hourly_reminders: true, updated_at: now } satisfies NotificationPrefRow)
    return { deviceId: id, reminders }
  })
}

/** Remove one of your own devices (turned off, sold, lost). */
export async function removeDevice(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<{ removed: boolean }> {
  const id = reqStr(asObject(rawInput), 'deviceId', 80)
  const ref = ctx.db.collection('device_tokens').doc(id)
  return ctx.db.runTransaction(async (tx) => {
    const snap = await tx.get(ref)
    if (!snap.exists) return { removed: false }
    if ((snap.data() as DeviceTokenRow).user_id !== actor.uid) throw new CommandError('That device is not yours.', 403)
    tx.delete(ref)
    return { removed: true }
  })
}

/** Opt in or out of the hourly reminders for yourself (all your devices). */
export async function setMyReminderPreference(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<{ reminders: boolean }> {
  const enabled = bool(asObject(rawInput), 'enabled')
  await ctx.db.collection('notification_prefs').doc(actor.uid).set({ user_id: actor.uid, hourly_reminders: enabled, updated_at: ctx.now().toISOString() }, { merge: true })
  return { reminders: enabled }
}

export interface MyNotificationState {
  reminders: boolean
  /** Whether this role is switched on by the owner in the reminder settings. */
  roleEnabled: boolean
  remindersEnabled: boolean
  window: { startTime: string; endTime: string; intervalMinutes: number; times: string[] }
  pushAvailable: boolean
  devices: { id: string; label: string; createdAt: string; lastSeenAt: string; lastSuccessAt: string | null; lastError: string | null }[]
}

export async function myNotificationState(ctx: ServerContext, actor: Actor): Promise<MyNotificationState> {
  const [settings, prefSnap, devSnap] = await Promise.all([
    loadReminderSettings(ctx.db),
    ctx.db.collection('notification_prefs').doc(actor.uid).get(),
    ctx.db.collection('device_tokens').where('user_id', '==', actor.uid).get(),
  ])
  const devices = devSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DeviceTokenRow, 'id'>) })).sort((a, b) => b.last_seen_at.localeCompare(a.last_seen_at))
  return {
    reminders: (prefSnap.data() as NotificationPrefRow | undefined)?.hourly_reminders !== false,
    roleEnabled: roleReceivesReminders(settings, actor.role),
    remindersEnabled: settings.enabled,
    window: { startTime: settings.startTime, endTime: settings.endTime, intervalMinutes: settings.intervalMinutes, times: slotTimes(settings) },
    pushAvailable: !!ctx.push,
    devices: devices.map((d) => ({ id: d.id, label: d.label, createdAt: d.created_at, lastSeenAt: d.last_seen_at, lastSuccessAt: d.last_success_at, lastError: d.last_error })),
  }
}

/** Sends a real notification to all of the caller's devices right now, so they can see that push works on their phone. Reports what happened per device. */
export async function sendTestNotification(ctx: ServerContext, actor: Actor): Promise<{ sent: number; failed: number; removed: number; error: string | null }> {
  if (!ctx.push) throw new CommandError('Push notifications are not available on this server yet.', 500)
  const prefRef = ctx.db.collection('notification_prefs').doc(actor.uid)
  const now = ctx.now()
  const last = ((await prefRef.get()).data() as NotificationPrefRow | undefined)?.last_test_at
  if (last && now.getTime() - Date.parse(last) < TEST_COOLDOWN_MS) throw new CommandError('A test was just sent. Please wait a few seconds and try again.', 429)
  const devSnap = await ctx.db.collection('device_tokens').where('user_id', '==', actor.uid).where('active', '==', true).get()
  if (devSnap.empty) throw new CommandError('No device is registered for you yet. Turn on notifications on this device first.')
  await prefRef.set({ user_id: actor.uid, last_test_at: now.toISOString() }, { merge: true })
  const tokens = devSnap.docs.map((d) => ({ id: d.id, token: (d.data() as DeviceTokenRow).token, label: (d.data() as DeviceTokenRow).label }))
  const out = await deliver(ctx, { uid: actor.uid, name: actor.fullName, role: actor.role, tokens }, { title: 'Yavira Capital – Test notification', body: 'Notifications are working on this device.', url: '/notifications', tag: 'yavira-test' })
  const log: NotificationLogRow = {
    kind: 'test', slot_key: null, user_id: actor.uid, user_name: actor.fullName, role: actor.role, status: out.ok > 0 ? 'sent' : 'failed', attempts: 1, task_count: 0, overdue_count: 0, pending_amount: '0.00', task_ids: [],
    devices: tokens.length, devices_ok: out.ok, devices_failed: out.failed, tokens_removed: out.removed, error: out.ok > 0 ? null : out.firstError, created_at: now.toISOString(), finished_at: ctx.now().toISOString(),
  }
  await ctx.db.collection('notification_log').doc(auditId(ctx, 'test')).create(log)
  return { sent: out.ok, failed: out.failed, removed: out.removed, error: out.firstError }
}

// ---------- DB_Admin: settings, history, run now ----------

export async function updateReminderSettings(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<ReminderSettings> {
  requireRole(actor, ['DB_Admin'])
  const input = asObject(rawInput)
  const next: ReminderSettings = {
    enabled: bool(input, 'enabled'), startTime: reqStr(input, 'startTime', 5), endTime: reqStr(input, 'endTime', 5), intervalMinutes: Number(input.intervalMinutes),
    notifyManager: bool(input, 'notifyManager'), notifyStaff: bool(input, 'notifyStaff'), notifyAdmin: bool(input, 'notifyAdmin'),
  }
  const problems = reminderSettingsProblems(next)
  if (problems.length) throw new CommandError(problems.join(' '))
  const row = (s: ReminderSettings, by: string | null, at: string): ReminderSettingsRow => ({ enabled: s.enabled, start_time: s.startTime, end_time: s.endTime, interval_minutes: s.intervalMinutes, notify_manager: s.notifyManager, notify_staff: s.notifyStaff, notify_admin: s.notifyAdmin, updated_at: at, updated_by: by })
  return ctx.db.runTransaction(async (tx) => {
    const ref = ctx.db.collection('settings').doc(REMINDER_SETTINGS_DOC)
    const snap = await tx.get(ref)
    const before = snap.exists ? toSettings(snap.data() as Partial<ReminderSettingsRow>) : DEFAULT_REMINDER_SETTINGS
    if (snap.exists && JSON.stringify(before) === JSON.stringify(next)) return before
    const at = ctx.now().toISOString()
    tx.set(ref, row(next, actor.uid, at))
    const strip = ({ updated_at: _a, updated_by: _b, ...rest }: ReminderSettingsRow) => rest
    writeAudit(tx, ctx, auditId(ctx, 'aud_reminder_settings'), actor, 'settings_change', 'settings', REMINDER_SETTINGS_DOC, strip(row(before, null, at)), strip(row(next, null, at)))
    return next
  })
}

export interface NotificationHistory {
  runs: (ReminderRunRow & { id: string })[]
  deliveries: (NotificationLogRow & { id: string })[]
}
export async function listNotificationHistory(ctx: ServerContext, actor: Actor): Promise<NotificationHistory> {
  requireRole(actor, ['DB_Admin'])
  const [runs, deliveries] = await Promise.all([
    ctx.db.collection('reminder_runs').orderBy('started_at', 'desc').limit(40).get(),
    ctx.db.collection('notification_log').orderBy('created_at', 'desc').limit(100).get(),
  ])
  return {
    runs: runs.docs.map((d) => ({ id: d.id, ...(d.data() as ReminderRunRow) })),
    deliveries: deliveries.docs.map((d) => ({ id: d.id, ...(d.data() as NotificationLogRow) })),
  }
}

/** Runs the reminder check immediately (the same code the scheduler runs). Does nothing outside the daily window, and never repeats a slot that was already sent. */
export async function runReminderCheckNow(ctx: ServerContext, actor: Actor): Promise<SweepSummary & { window: string }> {
  requireRole(actor, ['DB_Admin'])
  const settings = await loadReminderSettings(ctx.db)
  const summary = await runReminderSweep(ctx, 'manual')
  await ctx.db.runTransaction(async (tx) => {
    writeAudit(tx, ctx, auditId(ctx, 'aud_reminder_run'), actor, 'create', 'notifications', summary.slotKey, null, { trigger: 'manual', status: summary.status, tasks: summary.tasks, recipients: summary.recipients, sent: summary.sent, failed: summary.failed })
  })
  const slot = currentSlot(settings, ctx.now(), BUSINESS.locale.timeZone)
  return { ...summary, window: slot ? slot.key : `${settings.startTime}-${settings.endTime}` }
}
