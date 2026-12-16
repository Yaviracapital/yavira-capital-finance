import { Fragment, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { listAuditLogs, listUsers } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { businessDayStartUtc, todayInBusinessZone } from '../../domain/businessDate'
import { describeAudit, diffAudit } from '../../domain/auditView'
import { ErrorNote, Loading, PageHeader, Alert, TableEmpty, TableWrap } from '../../components/ui'
import { formatDateTimeDMY } from '../../utils/date'

const MAX_ROWS = 500
const MODULES: [string, string][] = [
  ['', 'All areas'], ['customers', 'Customers'], ['loans', 'Loans'], ['collections', 'Payments'], ['expenses', 'Expenses'], ['loan_installments', 'Penalties'], ['expense_categories', 'Expense categories'],
  ['capital_transactions', 'Cash ledger entries'], ['capital_pools', 'Cash reserve'], ['profiles', 'Users'],
]

function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** Who did what, and when. Every change in the system is written here by the server in the same transaction as the change itself. Manager+ only. */
export function AuditLogPage() {
  const today = todayInBusinessZone()
  const [from, setFrom] = useState(shiftDate(today, -6))
  const [to, setTo] = useState(today)
  const [module, setModule] = useState('')
  const [userId, setUserId] = useState('')
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState<string | null>(null)

  const { data, error, loading } = useAsyncData(async () => {
    const [logs, users] = await Promise.all([listAuditLogs(businessDayStartUtc(from).toISOString(), businessDayStartUtc(shiftDate(to, 1)).toISOString(), MAX_ROWS), listUsers()])
    return { logs, users }
  }, [from, to])

  const names = useMemo(() => new Map((data?.users ?? []).map((u) => [u.id, u.full_name])), [data])
  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase()
    return (data?.logs ?? [])
      .filter((l) => (!module || l.module === module) && (!userId || l.user_id === userId))
      .map((l) => ({ log: l, desc: describeAudit(l), who: l.user_id ? names.get(l.user_id) ?? 'Unknown user' : 'System' }))
      .filter((r) => !needle || `${r.desc.title} ${r.who} ${r.log.record_id ?? ''}`.toLowerCase().includes(needle))
  }, [data, module, userId, search, names])

  return (
    <div>
      <PageHeader title="Audit log" subtitle="Every change in the system, who made it and when. Entries cannot be edited or deleted." />
      <div className="toolbar">
        <div className="field"><label htmlFor="from">From</label><input id="from" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></div>
        <div className="field"><label htmlFor="to">To</label><input id="to" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></div>
        <div className="field"><label htmlFor="module">Area</label><select id="module" value={module} onChange={(e) => setModule(e.target.value)}>{MODULES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
        <div className="field"><label htmlFor="who">Person</label><select id="who" value={userId} onChange={(e) => setUserId(e.target.value)}><option value="">Everyone</option>{(data?.users ?? []).map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}</select></div>
        <div className="field"><label htmlFor="search">Search</label><input id="search" placeholder="Loan code, name, amount…" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
      </div>
      <ErrorNote message={error} />
      {loading ? <Loading /> : (
        <>
          {(data?.logs.length ?? 0) >= MAX_ROWS && <Alert tone="warn">Showing the latest {MAX_ROWS} entries in this period. Narrow the dates to see older ones.</Alert>}
          <p className="muted small">{rows.length} entr{rows.length === 1 ? 'y' : 'ies'}</p>
          <TableWrap>
          <table className="table">
            <thead><tr><th>When</th><th>Who</th><th>What</th><th /></tr></thead>
            <tbody>
              {rows.map(({ log, desc, who }) => {
                const changes = diffAudit(log.old_data, log.new_data)
                const expanded = open === log.id
                return (
                  <Fragment key={log.id}>
                    <tr>
                      <td>{formatDateTimeDMY(log.created_at)}</td><td>{who}</td>
                      <td>{desc.link ? <Link to={desc.link}>{desc.title}</Link> : desc.title}</td>
                      <td>{changes.length > 0 && <button type="button" className="secondary btn-sm" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : log.id)}>{expanded ? 'Hide' : 'Details'}</button>}</td>
                    </tr>
                    {expanded && (
                      <tr className="audit-detail"><td colSpan={4}>
                        <table className="table">
                          <thead><tr><th>Field</th><th>Before</th><th>After</th></tr></thead>
                          <tbody>{changes.map((c) => <tr key={c.field}><td>{c.field}</td><td>{c.before}</td><td>{c.after}</td></tr>)}</tbody>
                        </table>
                      </td></tr>
                    )}
                  </Fragment>
                )
              })}
              {rows.length === 0 && <TableEmpty colSpan={4} icon="history" title="No entries match">Try a wider date range or clear the filters.</TableEmpty>}
            </tbody>
          </table>
          </TableWrap>
        </>
      )}
    </div>
  )
}
