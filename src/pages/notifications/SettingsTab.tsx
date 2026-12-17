import { useState } from 'react'
import { getReminderSettings } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { callCommand } from '../../lib/commandApi'
import { currentSlot, MAX_INTERVAL_MINUTES, MIN_INTERVAL_MINUTES, reminderSettingsProblems, slotTimes, type ReminderSettings } from '../../domain/reminders'
import { Alert, ErrorNote, Field, Loading } from '../../components/ui'
import type { NotificationHistory } from './HistoryTab'

const INTERVALS = [15, 30, 45, 60, 90, 120, 180, 240]

/** DB_Admin: when reminders go out and to whom. */
export function SettingsTab() {
  const { data, error, loading } = useAsyncData(async () => ({ settings: await getReminderSettings(), history: await callCommand<NotificationHistory>('listNotificationHistory', {}) }), [])
  if (loading && !data) return <Loading />
  if (!data) return <div className="card"><ErrorNote message={error ?? 'Could not load the reminder settings.'} /></div>
  return <Form initial={data.settings} history={data.history} />
}

function Form({ initial, history }: { initial: ReminderSettings; history: NotificationHistory }) {
  const [s, setS] = useState<ReminderSettings>(initial)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error' | 'info'; text: string } | null>(null)
  const problems = reminderSettingsProblems(s)
  const set = <K extends keyof ReminderSettings>(k: K, v: ReminderSettings[K]) => { setS({ ...s, [k]: v }); setMsg(null) }
  const lastScheduled = history.runs.find((r) => r.trigger === 'schedule')
  const ago = lastScheduled ? Math.round((Date.now() - Date.parse(lastScheduled.started_at)) / 60_000) : null

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setMsg(null)
    try { await callCommand('updateReminderSettings', { ...s }); setMsg({ tone: 'ok', text: 'Saved. The new schedule applies from the next reminder.' }) } catch (err) { setMsg({ tone: 'error', text: err instanceof Error ? err.message : 'Could not save.' }) } finally { setBusy(false) }
  }
  async function runNow() {
    setBusy(true); setMsg(null)
    try {
      const r = await callCommand<{ status: string; tasks: number; recipients: number; sent: number; failed: number }>('runReminderCheckNow', {})
      const text = r.status === 'outside_window' ? 'Now is outside the daily reminder window, so nothing was sent.' : r.status === 'disabled' ? 'Reminders are switched off.' : r.status === 'already_done' ? 'This hour\'s reminder has already been sent; nothing was repeated.' : r.status === 'in_progress' ? 'A reminder run is already in progress.' : r.status === 'failed' ? 'The run failed; see Delivery history.' : `Checked ${r.tasks} pending collection${r.tasks === 1 ? '' : 's'}: ${r.sent} notification${r.sent === 1 ? '' : 's'} sent${r.failed ? `, ${r.failed} failed` : ''}${r.recipients === 0 ? ' (nobody has turned notifications on yet)' : ''}.`
      setMsg({ tone: r.status === 'failed' || r.failed ? 'error' : 'info', text })
    } catch (err) { setMsg({ tone: 'error', text: err instanceof Error ? err.message : 'Could not run the check.' }) } finally { setBusy(false) }
  }

  return (
    <>
      {!lastScheduled
        ? <Alert tone="warn"><strong>The scheduler has not run yet.</strong> Reminders are sent automatically by a Firebase Cloud Function every 15 minutes. It has not been deployed, or has not reported in. Setup steps are in <code>docs/REMINDERS.md</code>. Until then, "Run the check now" below sends this hour's reminder by hand.</Alert>
        : ago !== null && ago > 90 && currentSlot(s, new Date()) !== null && s.enabled && <Alert tone="warn">The last scheduled run was {ago} minutes ago. If this continues, check the Cloud Function in the Firebase console.</Alert>}
      <form className="card form-card" onSubmit={save} aria-label="Reminder settings">
        <h2>Hourly collection reminders</h2>
        <label className="check-row"><input type="checkbox" checked={s.enabled} onChange={(e) => set('enabled', e.target.checked)} /> Send pending-collection reminders</label>
        <div className="form-grid" style={{ marginTop: '0.9rem' }}>
          <Field label="First reminder of the day" htmlFor="start"><input id="start" type="time" value={s.startTime} onChange={(e) => set('startTime', e.target.value)} required /></Field>
          <Field label="Last reminder of the day" htmlFor="end" hint="No reminders overnight; they resume the next morning."><input id="end" type="time" value={s.endTime} onChange={(e) => set('endTime', e.target.value)} required /></Field>
          <Field label="Repeat every" htmlFor="interval" hint={`${MIN_INTERVAL_MINUTES}–${MAX_INTERVAL_MINUTES} minutes. Default 60.`}>
            <select id="interval" value={s.intervalMinutes} onChange={(e) => set('intervalMinutes', Number(e.target.value))}>
              {(INTERVALS.includes(s.intervalMinutes) ? INTERVALS : [...INTERVALS, s.intervalMinutes].sort((a, b) => a - b)).map((m) => <option key={m} value={m}>{m === 60 ? '1 hour' : m % 60 === 0 ? `${m / 60} hours` : `${m} minutes`}</option>)}
            </select>
          </Field>
        </div>
        <p className="muted small">Times are India time (Asia/Kolkata). {problems.length ? '' : `Reminders go out at: ${slotTimes(s).join(' · ')}`}</p>
        <fieldset className="plain" style={{ marginTop: '0.8rem' }}>
          <legend>Who receives reminders</legend>
          <label className="check-row"><input type="checkbox" checked={s.notifyManager} onChange={(e) => set('notifyManager', e.target.checked)} /> Managers</label>
          <label className="check-row"><input type="checkbox" checked={s.notifyStaff} onChange={(e) => set('notifyStaff', e.target.checked)} /> Staff</label>
          <label className="check-row"><input type="checkbox" checked={s.notifyAdmin} onChange={(e) => set('notifyAdmin', e.target.checked)} /> Administrators</label>
          <p className="muted small">Everyone who has turned notifications on receives the same reminder for all pending collections. Each person can also opt out for themselves on their own Notifications page.</p>
        </fieldset>
        {problems.map((p) => <Alert key={p} tone="error">{p}</Alert>)}
        {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
        <div className="form-actions">
          <button type="submit" disabled={busy || problems.length > 0}>{busy ? 'Working…' : 'Save settings'}</button>
          <button type="button" className="secondary" disabled={busy} onClick={() => void runNow()}>Run the check now</button>
        </div>
      </form>
    </>
  )
}
