import { listInstallmentsDueBetween, listLoans } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { todayInBusinessZone } from '../../domain/businessDate'
import { monthSlots } from '../../domain/dashboardStats'
import { buildEfficiency, type EfficiencyMonth } from '../../domain/portfolioHealth'
import { sumMoney } from '../../engine/financialEngine'
import { BackLink, BarChart, ErrorNote, Loading, Money, PageHeader, StatCard } from '../../components/ui'
import { moneyCell, ReportTable, type ReportColumn } from '../../components/ReportTable'

const columns: ReportColumn<EfficiencyMonth>[] = [
  { header: 'Month', render: (r) => <>{r.label} {r.key.slice(0, 4)}{r.isCurrent && <span className="muted small"> (so far)</span>}</>, exportValue: (r) => r.key },
  { header: 'Due this month', align: 'right', render: (r) => <Money value={r.scheduled} />, exportValue: (r) => moneyCell(r.scheduled) },
  { header: 'Collected so far', align: 'right', render: (r) => <Money value={r.collected} />, exportValue: (r) => moneyCell(r.collected) },
  { header: 'Collection rate', align: 'right', render: (r) => (r.rate === null ? '—' : <strong>{r.rate}%</strong>), exportValue: (r) => (r.rate === null ? '' : Number(r.rate)) },
]

/** For each of the last 12 months: how much fell due and how much of it has been paid. Late payments count towards the month they were due. */
export function EfficiencyReportPage() {
  const today = todayInBusinessZone()
  const slots = monthSlots(today, 12)
  const { data, error, loading } = useAsyncData(async () => {
    const [installments, loans] = await Promise.all([listInstallmentsDueBetween(slots[0].from, slots[slots.length - 1].to), listLoans()])
    return buildEfficiency(slots, installments, loans, today)
  }, [today])
  const finished = (data ?? []).filter((m) => !m.isCurrent && m.rate !== null)
  const avg = finished.length ? (finished.reduce((a, m) => a + Number(m.rate), 0) / finished.length).toFixed(1) : null
  return (
    <div>
      <BackLink to="/reports">Reports</BackLink>
      <PageHeader title="Collection efficiency" subtitle="How much of each month's dues has been collected, month by month." />
      <ErrorNote message={error} />
      {loading || !data ? <Loading /> : (
        <>
          <div className="stat-grid">
            <StatCard label="Average rate (completed months)" value={avg === null ? '—' : `${avg}%`} hint={`${finished.length} month${finished.length === 1 ? '' : 's'} with dues`} icon="trendingUp" tone="ok" />
            <StatCard label="Due in the last 12 months" value={<Money value={sumMoney(data.map((m) => m.scheduled))} />} icon="calendar" />
            <StatCard label="Collected against it" value={<Money value={sumMoney(data.map((m) => m.collected))} />} icon="wallet" tone="ok" valueTone="ok" />
          </div>
          <section className="panel" style={{ marginBottom: '1.1rem' }}>
            <div className="panel-head"><div><span className="eyebrow">Trend</span><h2>Collection rate by month</h2></div></div>
            <div style={{ padding: '0.4rem 1.15rem 1rem' }}>
              <BarChart ariaLabel={data.map((m) => `${m.label}: ${m.rate ?? 'no dues'}`).join(', ')} bars={data.map((m) => ({ key: m.key, label: m.label, display: m.rate === null ? '—' : `${Math.round(Number(m.rate))}%`, height: m.rate === null ? 0 : Math.max(3, Math.min(100, Math.round(Number(m.rate)))), current: m.isCurrent }))} />
            </div>
          </section>
          <ReportTable title="Collection efficiency" columns={columns} rows={data} rowKey={(r) => r.key} />
        </>
      )}
    </div>
  )
}
