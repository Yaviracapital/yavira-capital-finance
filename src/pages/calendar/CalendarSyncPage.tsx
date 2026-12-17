import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useAuth } from '../../auth/AuthContext'
import { useAsyncData } from '../../hooks/useAsyncData'
import { callCommand } from '../../lib/commandApi'
import { calendarSettingsProblems, MAX_LOOKAHEAD_DAYS, REMINDER_CHOICES, type CalendarSettings } from '../../domain/calendarEvents'
import { Alert, ErrorNote, Field, Icon, Loading, PageHeader, TableWrap, useDialogs } from '../../components/ui'
import { formatDateDMY } from '../../utils/date'
import type { CalendarOverview, MyCalendarState } from '../../server/calendarConnect'

const when = (iso: string | null) => (iso ? `${formatDateDMY(iso.slice(0, 10))} ${new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}` : '—')
const REASONS: Record<string, string> = {
  denied: 'Google sign-in was cancelled, so nothing was connected.',
  scope_missing: 'The calendar permission was not ticked on Google\'s screen. Connect again and leave the calendar box ticked.',
  no_refresh_token: 'Google did not give a lasting permission. Remove Yavira from your Google account\'s third-party access list, then connect again.',
  already_used_by_other: 'This Google account is already connected to another Yavira user. Each person needs their own Google account.',
  expired: 'The sign-in took too long. Please try again.',
  bad_state: 'That sign-in link was not valid or had already been used. Please try again.',
  not_configured: 'Google Calendar has not been set up on this server yet.',
  google_error: 'Google did not accept the sign-in. Please try again in a moment.',
}
const BADGE = { ok: 'ok', partial: 'warn', error: 'bad', needs_reconnect: 'bad' } as const

/** Everyone: connect your OWN Google Calendar so collection tasks appear in it. DB_Admin also sees the settings and who is connected. */
export function CalendarSyncPage() {
  const { role } = useAuth()
  const [params, setParams] = useSearchParams()
  const { data, error, loading, reload } = useAsyncData(() => callCommand<MyCalendarState>('myCalendarState', {}), [])
  const [busy, setBusy] = useState(false)
  const [removeOnDisconnect, setRemoveOnDisconnect] = useState(true)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error' | 'info'; text: string } | null>(null)
  const dialogs = useDialogs()
  const handledReturn = useRef(false)

  async function act(work: () => Promise<string>) {
    setBusy(true); setMessage(null)
    try { setMessage({ tone: 'ok', text: await work() }) } catch (e) { setMessage({ tone: 'error', text: e instanceof Error ? e.message : 'That did not work.' }) } finally { setBusy(false); reload() }
  }
  const syncNow = async () => {
    const r = await callCommand<{ created: number; updated: number; completed: number; deleted: number; failed: number }>('syncMyCalendarNow', {})
    if (r.failed) throw new Error('Some events could not be saved to Google yet. They will be retried automatically; see the history below.')
    const parts = [r.created && `${r.created} added`, r.updated && `${r.updated} updated`, r.completed && `${r.completed} marked collected`, r.deleted && `${r.deleted} removed`].filter(Boolean)
    return parts.length ? `Calendar updated: ${parts.join(', ')}.` : 'Your calendar is already up to date.'
  }

  // Coming back from Google: report the result, then bring the calendar up to date once.
  useEffect(() => {
    const result = params.get('google')
    if (!result || handledReturn.current) return
    handledReturn.current = true
    setParams({}, { replace: true })
    if (result === 'connected') void act(async () => `Connected. ${await syncNow()}`)
    else setMessage({ tone: 'error', text: REASONS[result] ?? REASONS.google_error })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (loading && !data) return <Loading />
  if (!data) return <div className="card"><ErrorNote message={error ?? 'Could not load your calendar settings.'} /></div>
  const c = data.connection

  return (
    <div>
      <PageHeader title="Google Calendar" subtitle="Collection tasks appear in your own Google Calendar and stay up to date: moved, changed, collected or cancelled." />
      {!data.configured && <Alert tone="warn">Google Calendar has not been set up on this server yet, so it cannot be connected. The administrator needs to add the Google sign-in details (see <code>docs/CALENDAR.md</code>).</Alert>}
      {data.configured && !data.enabled && <Alert tone="warn">The administrator has switched calendar sync off for everyone at the moment.</Alert>}
      {message && <Alert tone={message.tone}>{message.text}</Alert>}

      <section className="card" aria-label="Google Calendar connection">
        <h2>Connection</h2>
        {!c && <p className="muted">Not connected. Connect your own Google account and Yavira will add a calendar event for each collection task, in your main calendar. It asks Google only for permission to create and change events; nothing else in your Google account.</p>}
        {c?.status === 'connected' && <p><Icon name="checkCircle" size={15} /> Connected as <strong>{c.email}</strong>. <span className="muted">{c.events} open task{c.events === 1 ? '' : 's'} in your calendar.</span></p>}
        {c?.status === 'needs_reconnect' && <Alert tone="error">Google no longer allows Yavira to use <strong>{c.email}</strong> (access was removed, or it expired). Your calendar is not being updated. Press <strong>Reconnect</strong> to continue.</Alert>}
        <div className="form-actions">
          {(!c || c.status === 'needs_reconnect') && <button type="button" disabled={busy || !data.configured} onClick={() => void act(async () => { const { url } = await callCommand<{ url: string }>('startGoogleConnect', {}); window.location.assign(url); return 'Opening Google…' })}><Icon name="calendar" size={15} />{c ? 'Reconnect Google Calendar' : 'Connect Google Calendar'}</button>}
          {c?.status === 'connected' && <button type="button" disabled={busy || !data.enabled} onClick={() => void act(syncNow)}>Sync now</button>}
          {c && <button type="button" className="secondary" disabled={busy} onClick={() => void (async () => {
            const ok = await dialogs.confirm({ title: 'Disconnect Google Calendar?', message: `Yavira will stop adding and updating events and will give up its access to your Google account. ${removeOnDisconnect ? 'The Yavira events now in your calendar will be removed.' : 'The Yavira events now in your calendar will stay, but will no longer be updated.'}`, confirmLabel: 'Disconnect', danger: true })
            if (!ok) return
            await act(async () => { const r = await callCommand<{ removedEvents: number }>('disconnectGoogleCalendar', { removeEvents: removeOnDisconnect }); return removeOnDisconnect ? `Disconnected. ${r.removedEvents} event${r.removedEvents === 1 ? '' : 's'} removed from your calendar.` : 'Disconnected. Existing events were left in your calendar.' })
          })()}>Disconnect Google Calendar</button>}
        </div>
        {c && <label className="check-row"><input type="checkbox" checked={removeOnDisconnect} onChange={(e) => setRemoveOnDisconnect(e.target.checked)} /> When I disconnect, also remove the Yavira events from my calendar</label>}
        {c && (
          <dl className="kv" style={{ marginTop: '1rem' }}>
            <dt>Last successful sync</dt><dd>{when(c.lastSuccessAt)}</dd>
            <dt>Last sync attempt</dt><dd>{when(c.lastSyncAt)}{c.lastError && <> <span className="badge badge-bad" title={c.lastError}>{c.lastError}</span></>}</dd>
            <dt>Connected on</dt><dd>{when(c.connectedAt)}</dd>
          </dl>
        )}
      </section>

      {c && (
        <section className="card" aria-label="My calendar preferences">
          <h2>My preferences</h2>
          <label className="check-row"><input type="checkbox" checked={c.autoSync} disabled={busy} onChange={(e) => void act(async () => { await callCommand('setCalendarPreferences', { autoSync: e.target.checked }); return e.target.checked ? 'Automatic sync is on.' : 'Automatic sync is off. Your calendar will not change until you turn it on or press Sync now.' })} /> Keep my calendar up to date automatically</label>
          <div className="form-grid" style={{ marginTop: '0.9rem' }}>
            <Field label="Default event reminder" htmlFor="reminder" hint="A pop-up from Google Calendar on your phone, before the event starts.">
              <select id="reminder" value={c.reminderMinutes === null ? '' : String(c.reminderMinutes)} disabled={busy} onChange={(e) => void act(async () => { await callCommand('setCalendarPreferences', { reminderMinutes: e.target.value === '' ? null : Number(e.target.value) }); return 'Reminder saved. Your events are updated at the next sync.' })}>
                {REMINDER_CHOICES.map((r) => <option key={String(r.minutes)} value={r.minutes === null ? '' : String(r.minutes)}>{r.label}</option>)}
              </select>
            </Field>
          </div>
          <p className="muted small">Events start at {data.settings.eventTime} India time on the due date and run {data.settings.eventMinutes} minutes. Tasks due in the next {data.settings.lookaheadDays} day{data.settings.lookaheadDays === 1 ? '' : 's'} and any overdue ones are added. When a task is paid in full its event is {data.settings.completedPolicy === 'mark' ? 'marked as collected and kept' : 'removed'}. Events are private (people who can see your calendar see only "busy"), invite nobody, and never contain phone numbers.</p>
        </section>
      )}

      <section className="card" aria-label="Sync history">
        <h2>Sync history</h2>
        {data.history.length === 0 ? <p className="muted">Nothing has been synced yet.</p> : (
          <TableWrap>
            <table className="table" aria-label="Calendar sync history">
              <thead><tr><th>When</th><th>How</th><th className="num">Added</th><th className="num">Updated</th><th className="num">Collected</th><th className="num">Removed</th><th className="num">Failed</th><th>Result</th></tr></thead>
              <tbody>{data.history.map((h) => (
                <tr key={h.id}>
                  <td>{when(h.finished_at)}</td><td>{h.trigger === 'schedule' ? 'Automatic' : h.trigger === 'manual' ? 'Sync now' : h.trigger === 'disconnect' ? 'Disconnect' : 'Connect'}</td>
                  <td className="num">{h.created}</td><td className="num">{h.updated}</td><td className="num">{h.completed}</td><td className="num">{h.deleted}</td><td className="num">{h.failed}{h.remaining ? ` (+${h.remaining} waiting)` : ''}</td>
                  <td><span className={`badge badge-${BADGE[h.status]}`} title={h.error ?? undefined}>{h.status === 'needs_reconnect' ? 'reconnect needed' : h.status}</span></td>
                </tr>))}</tbody>
            </table>
          </TableWrap>
        )}
      </section>

      {role === 'DB_Admin' && <AdminSection settings={data.settings} onChanged={reload} />}
    </div>
  )
}

function AdminSection({ settings, onChanged }: { settings: CalendarSettings; onChanged: () => void }) {
  const [s, setS] = useState(settings)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const overview = useAsyncData(() => callCommand<CalendarOverview>('calendarOverview', {}), [])
  const problems = calendarSettingsProblems(s)
  const set = <K extends keyof CalendarSettings>(k: K, v: CalendarSettings[K]) => { setS({ ...s, [k]: v }); setMsg(null) }
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setMsg(null)
    try { await callCommand('updateCalendarSettings', { ...s }); setMsg({ tone: 'ok', text: 'Saved. The next sync applies it.' }); onChanged() } catch (err) { setMsg({ tone: 'error', text: err instanceof Error ? err.message : 'Could not save.' }) } finally { setBusy(false) }
  }
  return (
    <>
      <form className="card form-card" onSubmit={save} aria-label="Calendar settings">
        <h2>Calendar settings (Administrator)</h2>
        <label className="check-row"><input type="checkbox" checked={s.enabled} onChange={(e) => set('enabled', e.target.checked)} /> Sync collection tasks to connected Google Calendars</label>
        <div className="form-grid" style={{ marginTop: '0.9rem' }}>
          <Field label="Add tasks due within" htmlFor="lookahead" hint={`Days ahead, 0–${MAX_LOOKAHEAD_DAYS}. Overdue tasks are always added.`}><input id="lookahead" type="number" min={0} max={MAX_LOOKAHEAD_DAYS} value={s.lookaheadDays} onChange={(e) => set('lookaheadDays', Number(e.target.value))} /></Field>
          <Field label="When a task is paid in full" htmlFor="policy"><select id="policy" value={s.completedPolicy} onChange={(e) => set('completedPolicy', e.target.value as CalendarSettings['completedPolicy'])}><option value="mark">Keep the event, marked as collected</option><option value="delete">Remove the event</option></select></Field>
          <Field label="Event start time" htmlFor="etime" hint="India time, on the due date."><input id="etime" type="time" value={s.eventTime} onChange={(e) => set('eventTime', e.target.value)} /></Field>
          <Field label="Event length (minutes)" htmlFor="elen"><input id="elen" type="number" min={15} max={240} step={5} value={s.eventMinutes} onChange={(e) => set('eventMinutes', Number(e.target.value))} /></Field>
        </div>
        {problems.map((p) => <Alert key={p} tone="error">{p}</Alert>)}
        {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
        <div className="form-actions"><button type="submit" disabled={busy || problems.length > 0}>{busy ? 'Saving…' : 'Save calendar settings'}</button></div>
      </form>
      <section className="card" aria-label="Who is connected">
        <h2>Who is connected</h2>
        {overview.loading && !overview.data ? <Loading /> : overview.data && overview.data.connections.length === 0 ? <p className="muted">Nobody has connected a Google Calendar yet.</p> : (
          <TableWrap>
            <table className="table" aria-label="Connected calendars">
              <thead><tr><th>Person</th><th>Google account</th><th className="num">Open events</th><th>Last successful sync</th><th>Status</th></tr></thead>
              <tbody>{overview.data?.connections.map((c) => (
                <tr key={c.userId}><td>{c.userName} <span className="muted small">({c.role})</span></td><td>{c.email}</td><td className="num">{c.events}</td><td>{when(c.lastSuccessAt)}</td>
                  <td><span className={`badge badge-${c.status === 'connected' ? (c.lastError ? 'warn' : 'ok') : 'bad'}`} title={c.lastError ?? undefined}>{c.status === 'connected' ? (c.autoSync ? (c.lastError ? 'error' : 'connected') : 'auto sync off') : 'reconnect needed'}</span></td></tr>))}</tbody>
            </table>
          </TableWrap>
        )}
      </section>
    </>
  )
}
