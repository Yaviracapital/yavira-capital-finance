import { useState } from 'react'
import { useAuth } from '../../auth/AuthContext'
import { useAsyncData } from '../../hooks/useAsyncData'
import { callCommand } from '../../lib/commandApi'
import { disablePush, enablePush, pushSupport, thisDeviceId } from '../../lib/pushClient'
import { Alert, ErrorNote, Icon, Loading, PageHeader } from '../../components/ui'
import { formatDateDMY } from '../../utils/date'
import { HistoryTab } from './HistoryTab'
import { SettingsTab } from './SettingsTab'

export interface MyState {
  reminders: boolean
  roleEnabled: boolean
  remindersEnabled: boolean
  window: { startTime: string; endTime: string; intervalMinutes: number; times: string[] }
  pushAvailable: boolean
  devices: { id: string; label: string; createdAt: string; lastSeenAt: string; lastSuccessAt: string | null; lastError: string | null }[]
}

const when = (iso: string | null) => (iso ? `${formatDateDMY(iso.slice(0, 10))} ${new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}` : '—')

/** Everyone: turn pending-collection reminders on for this device and choose whether to receive them. DB_Admin also gets the schedule settings and the delivery history. */
export function NotificationsPage() {
  const { role } = useAuth()
  const isAdmin = role === 'DB_Admin'
  const [tab, setTab] = useState<'mine' | 'settings' | 'history'>('mine')
  return (
    <div>
      <PageHeader title="Notifications" subtitle="Pending-collection reminders on your phone, every hour until the collection is done." />
      {isAdmin && (
        <div className="segmented" role="tablist" aria-label="Notification sections" style={{ marginBottom: '1.1rem' }}>
          {([['mine', 'My notifications'], ['settings', 'Reminder settings'], ['history', 'Delivery history']] as const).map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{label}</button>
          ))}
        </div>
      )}
      {tab === 'mine' && <Mine />}
      {isAdmin && tab === 'settings' && <SettingsTab />}
      {isAdmin && tab === 'history' && <HistoryTab />}
    </div>
  )
}

function Mine() {
  const { data, error, loading, reload } = useAsyncData(() => callCommand<MyState>('myNotificationState', {}), [])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error' | 'info'; text: string } | null>(null)
  const support = pushSupport()
  const here = thisDeviceId()

  async function act(work: () => Promise<string>) {
    setBusy(true); setMessage(null)
    try { setMessage({ tone: 'ok', text: await work() }) } catch (e) { setMessage({ tone: 'error', text: e instanceof Error ? e.message : 'That did not work.' }) } finally { setBusy(false); reload() }
  }

  if (loading && !data) return <Loading />
  if (!data) return <div className="card"><ErrorNote message={error ?? 'Could not load your notification settings.'} /></div>
  const thisDeviceOn = !!here && data.devices.some((d) => d.id === here)

  return (
    <>
      {!data.remindersEnabled && <Alert tone="warn">The administrator has switched the hourly reminders off for everyone at the moment.</Alert>}
      {data.remindersEnabled && !data.roleEnabled && <Alert tone="warn">The administrator has switched reminders off for your role, so you will not receive them even if this device is on.</Alert>}

      <section className="card" aria-label="This device">
        <h2>This device</h2>
        {!support.ok && !thisDeviceOn && <Alert tone={support.reason === 'blocked' ? 'error' : 'info'}>{support.message}</Alert>}
        <p className="muted">
          {thisDeviceOn ? <><Icon name="checkCircle" size={15} /> Reminders are turned <strong>on</strong> for this device. They arrive even when Yavira is closed.</> : 'Turn notifications on to get a reminder here for every pending collection.'}
        </p>
        <div className="form-actions">
          {!thisDeviceOn
            ? <button type="button" disabled={busy || !support.ok} onClick={() => void act(async () => { await enablePush(); return 'Notifications are on for this device. Press "Send a test notification" to check it.' })}><Icon name="bell" size={15} />Turn on notifications on this device</button>
            : <button type="button" className="secondary" disabled={busy} onClick={() => void act(async () => { await disablePush(); return 'Notifications are turned off for this device.' })}>Turn off on this device</button>}
          <button type="button" className="secondary" disabled={busy || data.devices.length === 0} onClick={() => void act(async () => {
            const r = await callCommand<{ sent: number; failed: number; removed: number; error: string | null }>('sendTestNotification', {})
            if (r.sent > 0) return `Test sent to ${r.sent} device${r.sent === 1 ? '' : 's'}. It should appear within a few seconds${r.failed ? ` (${r.failed} other device${r.failed === 1 ? '' : 's'} could not be reached)` : ''}.`
            throw new Error(`The test could not be delivered${r.removed ? ' and the device was removed because it is no longer valid; turn notifications on again' : ''}${r.error ? ` (${r.error})` : ''}.`)
          })}>Send a test notification</button>
        </div>
        {message && <Alert tone={message.tone}>{message.text}</Alert>}
      </section>

      <section className="card" aria-label="My reminder preference">
        <h2>Hourly reminders</h2>
        <label className="check-row">
          <input type="checkbox" checked={data.reminders} disabled={busy} onChange={(e) => void act(async () => { await callCommand('setMyReminderPreference', { enabled: e.target.checked }); return e.target.checked ? 'You will receive the hourly reminders.' : 'You will not receive the hourly reminders. Your devices stay registered.' })} />
          Send me the hourly pending-collection reminders
        </label>
        <p className="muted small">While collections are pending you get a reminder at {data.window.times.length ? data.window.times.join(', ') : 'the times set by the administrator'}, and then it resumes the next morning. A collection that has been paid in full stops appearing in the reminders straight away.</p>
      </section>

      <section className="card" aria-label="My devices">
        <h2>My devices</h2>
        {data.devices.length === 0 ? <p className="muted">No device is registered yet.</p> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Device</th><th>Added</th><th>Last used</th><th>Last delivery</th><th /></tr></thead>
              <tbody>
                {data.devices.map((d) => (
                  <tr key={d.id}>
                    <td>{d.label}{d.id === here && <> <span className="badge badge-info">This device</span></>}</td>
                    <td>{when(d.createdAt)}</td>
                    <td>{when(d.lastSeenAt)}</td>
                    <td>{d.lastError ? <span className="badge badge-bad" title={d.lastError}>Failed</span> : d.lastSuccessAt ? when(d.lastSuccessAt) : '—'}</td>
                    <td className="num"><button type="button" className="btn-sm secondary" disabled={busy} onClick={() => void act(async () => { await (d.id === here ? disablePush() : callCommand('removeDevice', { deviceId: d.id })); return 'Device removed.' })}>Remove</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  )
}
