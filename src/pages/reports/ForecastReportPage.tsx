import { getDefaultPool, listLedger, listLoans, listOpenInstallments } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { todayInBusinessZone } from '../../domain/businessDate'
import { buildForecast, type ForecastWeek } from '../../domain/portfolioHealth'
import { computeBusinessCash } from '../../engine/capitalEngine'
import { Alert, BackLink, BarChart, ErrorNote, Loading, Money, PageHeader, StatCard } from '../../components/ui'
import { moneyCell, ReportTable, type ReportColumn } from '../../components/ReportTable'
import { formatDateDMY } from '../../utils/date'
import { formatShortINR } from '../../domain/dashboardStats'

/** What the next 13 weeks should bring in, week by week, and what the cash balance would be if all of it arrives on time. Managers and DB Admins only. */
export function ForecastReportPage() {
  const today = todayInBusinessZone()
  const { data, error, loading } = useAsyncData(async () => {
    const [open, loans, pool] = await Promise.all([listOpenInstallments(), listLoans(), getDefaultPool()])
    const cash = pool ? computeBusinessCash(await listLedger(pool.id), pool.id) : null
    return { forecast: buildForecast(open, loans, today, cash), cash, reserve: pool?.minimum_reserve ?? null }
  }, [today])

  const reserve = data?.reserve ?? null
  const columns: ReportColumn<ForecastWeek>[] = [
    { header: 'Week', render: (r) => `${formatDateDMY(r.from)} – ${formatDateDMY(r.to)}`, exportValue: (r) => `${formatDateDMY(r.from)} - ${formatDateDMY(r.to)}` },
    { header: 'Expected', align: 'right', render: (r) => <Money value={r.expected} />, exportValue: (r) => moneyCell(r.expected) },
    { header: 'Running total', align: 'right', render: (r) => <Money value={r.cumulative} />, exportValue: (r) => moneyCell(r.cumulative) },
    ...(data?.cash != null ? [{ header: 'Cash if all collected', align: 'right' as const, render: (r: ForecastWeek) => <>{r.projectedCash && reserve && Number(r.projectedCash) < Number(reserve) && <span className="badge badge-bad">below reserve</span>}<Money value={r.projectedCash ?? '0'} /></>, exportValue: (r: ForecastWeek) => moneyCell(r.projectedCash ?? '0') }] : []),
  ]
  const max = data ? Math.max(...data.forecast.weeks.map((w) => Number(w.expected)), 0) : 0
  return (
    <div>
      <BackLink to="/reports">Reports</BackLink>
      <PageHeader title="Cash forecast" subtitle="What falls due over the next 13 weeks, and your cash if all of it is collected on time." />
      <ErrorNote message={error} />
      {loading || !data ? <Loading /> : (
        <>
          <Alert tone="info">This is what is <strong>due</strong>, not a prediction: it assumes every installment is paid on its due date, and it does not include new lending, expenses or owner drawings. Overdue money is shown on its own because it may or may not arrive.</Alert>
          <div className="stat-grid">
            <StatCard label="Business cash now" value={data.cash === null ? '—' : <Money value={data.cash} />} hint={reserve ? <>Minimum reserve <Money value={reserve} /></> : undefined} icon="trendingUp" tone="marigold" />
            <StatCard label="Due in 30 days" value={<Money value={data.forecast.within.days30} />} icon="calendar" />
            <StatCard label="Due in 60 days" value={<Money value={data.forecast.within.days60} />} icon="calendar" />
            <StatCard label="Due in 90 days" value={<Money value={data.forecast.within.days90} />} icon="calendar" tone="ok" />
            <StatCard label="Already overdue (not counted)" value={<Money value={data.forecast.overdueNow} />} icon="alert" tone="bad" valueTone={Number(data.forecast.overdueNow) > 0 ? 'bad' : undefined} />
          </div>
          <section className="panel" style={{ marginBottom: '1.1rem' }}>
            <div className="panel-head"><div><span className="eyebrow">Next 13 weeks</span><h2>Expected collections per week</h2></div></div>
            <div style={{ padding: '0.4rem 1.15rem 1rem' }}>
              <BarChart tone="plum" ariaLabel={data.forecast.weeks.map((w) => `${formatDateDMY(w.from)}: ${w.expected}`).join(', ')} bars={data.forecast.weeks.map((w, i) => ({ key: w.from, label: `W${i + 1}`, display: Number(w.expected) > 0 ? formatShortINR(w.expected) : '—', height: max === 0 ? 0 : Number(w.expected) === 0 ? 0 : Math.max(3, Math.round((Number(w.expected) / max) * 100)) }))} />
            </div>
          </section>
          <ReportTable title={`Cash forecast from ${today}`} columns={columns} rows={data.forecast.weeks} rowKey={(r) => r.from} />
        </>
      )}
    </div>
  )
}
