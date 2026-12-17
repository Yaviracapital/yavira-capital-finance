import { Fragment, useState } from 'react'
import { useAsyncData } from '../../hooks/useAsyncData'
import { callCommand } from '../../lib/commandApi'
import { ErrorNote, Loading, TableEmpty, TableWrap } from '../../components/ui'
import { formatDateTimeDMY } from '../../utils/date'
import type { ClientErrorView } from '../../server/clientErrors'

/** DB_Admin only. Problems the app itself reported from people's browsers, newest first. Empty is the goal. */
export function ErrorsCard() {
  const { data, error, loading, reload } = useAsyncData(() => callCommand<{ errors: ClientErrorView[] }>('listClientErrors', {}), [])
  const [open, setOpen] = useState<string | null>(null)
  return (
    <section className="card" aria-label="Recent errors">
      <div className="panel-head" style={{ padding: 0, border: 0, marginBottom: '0.8rem' }}>
        <div><span className="eyebrow">Health</span><h2>Recent errors</h2></div>
        <button type="button" className="secondary btn-sm" onClick={reload}>Refresh</button>
      </div>
      <p className="muted">Problems the application hit on someone's screen. Each shows who saw it, how often and where. Nothing here contains passwords or what was typed into forms.</p>
      <ErrorNote message={error} />
      {loading ? <Loading /> : (
        <TableWrap>
          <table className="table">
            <thead><tr><th>Last seen</th><th>Who</th><th>Page</th><th>Problem</th><th className="num">Times</th><th /></tr></thead>
            <tbody>
              {(data?.errors ?? []).map((e) => (
                <Fragment key={e.id}>
                  <tr><td>{formatDateTimeDMY(e.last_seen)}</td><td>{e.user_name}</td><td>{e.path || '—'}</td><td>{e.message}</td><td className="num">{e.count}</td><td><button type="button" className="secondary btn-sm" aria-expanded={open === e.id} onClick={() => setOpen(open === e.id ? null : e.id)}>{open === e.id ? 'Hide' : 'Details'}</button></td></tr>
                  {open === e.id && <tr className="audit-detail"><td colSpan={6}><pre className="stack">{e.stack || 'No details were captured.'}</pre><span className="muted small">Where it came from: {e.source}. First seen {formatDateTimeDMY(e.first_seen)}.</span></td></tr>}
                </Fragment>
              ))}
              {(data?.errors.length ?? 0) === 0 && <TableEmpty colSpan={6} icon="checkCircle" title="No errors reported">Everything is running cleanly.</TableEmpty>}
            </tbody>
          </table>
        </TableWrap>
      )}
    </section>
  )
}
