import { useAsyncData } from '../../hooks/useAsyncData'
import { callCommand } from '../../lib/commandApi'
import { Alert, ErrorNote, Loading, Money, TableWrap } from '../../components/ui'
import { formatDateDMY } from '../../utils/date'
import type { NotificationLogRow, ReminderRunRow } from '../../types/database.types'

export interface NotificationHistory { runs: (ReminderRunRow & { id: string })[]; deliveries: (NotificationLogRow & { id: string })[] }

const time = (iso: string | null) => (iso ? `${formatDateDMY(iso.slice(0, 10))} ${new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}` : '—')
const tone = (s: string) => (s === 'sent' || s === 'done' ? 'ok' : s === 'failed' ? 'bad' : 'warn')

/** DB_Admin: what the reminder job did (one row per reminder slot) and every notification it sent (one row per person per slot). */
export function HistoryTab() {
  const { data, error, loading } = useAsyncData(() => callCommand<NotificationHistory>('listNotificationHistory', {}), [])
  if (loading && !data) return <Loading />
  if (!data) return <div className="card"><ErrorNote message={error ?? 'Could not load the history.'} /></div>
  return (
    <>
      <section className="card" aria-label="Reminder runs">
        <h2>Reminder runs</h2>
        <p className="muted small">One row per reminder time. The most recent 40 are shown, India time.</p>
        {data.runs.length === 0 ? <Alert tone="info">No reminder run has been recorded yet.</Alert> : (
          <TableWrap>
            <table className="table" aria-label="Reminder runs">
              <thead><tr><th>Reminder time</th><th>Started</th><th>How</th><th className="num">Pending</th><th className="num">People</th><th className="num">Sent</th><th className="num">Failed</th><th>Status</th></tr></thead>
              <tbody>{data.runs.map((r) => (
                <tr key={r.id}>
                  <td>{formatDateDMY(r.date)} · #{r.slot_index + 1}</td><td>{time(r.started_at)}</td><td>{r.trigger === 'manual' ? 'By hand' : 'Scheduled'}</td>
                  <td className="num">{r.tasks}</td><td className="num">{r.recipients}</td><td className="num">{r.sent}</td><td className="num">{r.failed}</td>
                  <td><span className={`badge badge-${tone(r.status)}`} title={r.error ?? undefined}>{r.status}</span></td>
                </tr>))}</tbody>
            </table>
          </TableWrap>
        )}
      </section>
      <section className="card" aria-label="Notifications sent">
        <h2>Notifications sent</h2>
        <p className="muted small">The most recent 100. The notification itself never contains customer names; this table shows who received it.</p>
        {data.deliveries.length === 0 ? <Alert tone="info">Nothing has been sent yet.</Alert> : (
          <TableWrap>
            <table className="table" aria-label="Notifications sent">
              <thead><tr><th>When</th><th>Person</th><th>Kind</th><th className="num">Pending</th><th className="num">Amount</th><th className="num">Devices</th><th>Status</th></tr></thead>
              <tbody>{data.deliveries.map((d) => (
                <tr key={d.id}>
                  <td>{time(d.created_at)}</td><td>{d.user_name} <span className="muted small">({d.role})</span></td><td>{d.kind === 'test' ? 'Test' : 'Reminder'}</td>
                  <td className="num">{d.kind === 'test' ? '—' : `${d.task_count}${d.overdue_count ? ` (${d.overdue_count} overdue)` : ''}`}</td>
                  <td className="num">{d.kind === 'test' ? '—' : <Money value={d.pending_amount} />}</td>
                  <td className="num">{d.devices_ok}/{d.devices}{d.tokens_removed ? ` · ${d.tokens_removed} removed` : ''}</td>
                  <td><span className={`badge badge-${tone(d.status)}`} title={d.error ?? undefined}>{d.status}{d.attempts > 1 ? ` (try ${d.attempts})` : ''}</span></td>
                </tr>))}</tbody>
            </table>
          </TableWrap>
        )}
      </section>
    </>
  )
}
