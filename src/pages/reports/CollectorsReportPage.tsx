import { useState } from 'react'
import { listCollectionsBetween, listUsers } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { todayInBusinessZone } from '../../domain/businessDate'
import { buildCollectorReport, type CollectorRow } from '../../domain/portfolioHealth'
import { sumMoney } from '../../engine/financialEngine'
import { BackLink, ErrorNote, Field, Loading, Money, PageHeader, StatCard } from '../../components/ui'
import { moneyCell, ReportTable, type ReportColumn } from '../../components/ReportTable'
import { formatDateDMY } from '../../utils/date'

const columns: ReportColumn<CollectorRow>[] = [
  { header: 'Collected by', render: (r) => <strong>{r.name}</strong>, exportValue: (r) => r.name },
  { header: 'Payments', align: 'right', render: (r) => r.payments, exportValue: (r) => r.payments },
  { header: 'Amount collected', align: 'right', render: (r) => <Money value={r.total} />, exportValue: (r) => moneyCell(r.total) },
  { header: 'Share', align: 'right', render: (r) => `${r.sharePercent}%`, exportValue: (r) => Number(r.sharePercent) },
  { header: 'First payment', render: (r) => formatDateDMY(r.firstDate), exportValue: (r) => formatDateDMY(r.firstDate) },
  { header: 'Last payment', render: (r) => formatDateDMY(r.lastDate), exportValue: (r) => formatDateDMY(r.lastDate) },
]

/** Who recorded how much money in a period. Managers and DB Admins only. */
export function CollectorsReportPage() {
  const today = todayInBusinessZone()
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`)
  const [to, setTo] = useState(today)
  const { data, error, loading } = useAsyncData(async () => {
    const [collections, users] = await Promise.all([listCollectionsBetween(from, to), listUsers()])
    return buildCollectorReport(collections, new Map(users.map((u) => [u.id, u.full_name])))
  }, [from, to])
  return (
    <div>
      <BackLink to="/reports">Reports</BackLink>
      <PageHeader title="Collections by staff" subtitle="Money recorded by each person in the period. Reversed payments are not counted." />
      <div className="toolbar">
        <Field label="From" htmlFor="from"><input id="from" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To" htmlFor="to"><input id="to" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></Field>
      </div>
      <ErrorNote message={error} />
      {loading || !data ? <Loading /> : (
        <>
          <div className="stat-grid">
            <StatCard label="Total collected" value={<Money value={sumMoney(data.map((r) => r.total))} />} hint={`${data.reduce((a, r) => a + r.payments, 0)} payments`} icon="wallet" tone="ok" valueTone="ok" />
            <StatCard label="People collecting" value={String(data.length)} icon="users" />
          </div>
          <ReportTable title={`Collections by staff ${from} to ${to}`} columns={columns} rows={data} rowKey={(r) => r.collectorId ?? 'none'} emptyText="No payments in this period." />
        </>
      )}
    </div>
  )
}
