import { Link } from 'react-router-dom'
import { listCustomers, listLoans, listOpenInstallments } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { todayInBusinessZone } from '../../domain/businessDate'
import { AGEING_BUCKETS, buildAgeing, type AgeingRow } from '../../domain/portfolioHealth'
import { Alert, BackLink, ErrorNote, Loading, Money, PageHeader, StatCard } from '../../components/ui'
import { moneyCell, ReportTable, type ReportColumn } from '../../components/ReportTable'

const columns: ReportColumn<AgeingRow>[] = [
  { header: 'Customer', render: (r) => <Link to={`/customers/${r.customerId}`}>{r.customerName}</Link>, exportValue: (r) => r.customerName },
  { header: 'Mobile', render: (r) => r.customerMobile, exportValue: (r) => r.customerMobile },
  { header: 'Loans', align: 'right', render: (r) => r.loanCount, exportValue: (r) => r.loanCount },
  ...AGEING_BUCKETS.map((b): ReportColumn<AgeingRow> => ({ header: b.label, align: 'right', render: (r) => (Number(r.buckets[b.key]) > 0 ? <Money value={r.buckets[b.key]} /> : '—'), exportValue: (r) => moneyCell(r.buckets[b.key]) })),
  { header: 'Total overdue', align: 'right', render: (r) => <strong><Money value={r.total} /></strong>, exportValue: (r) => moneyCell(r.total) },
  { header: 'Oldest (days)', align: 'right', render: (r) => <span className={r.oldestDays > 60 ? 'error' : undefined}>{r.oldestDays}</span>, exportValue: (r) => r.oldestDays },
]

const TONES = ['marigold', 'warn', 'bad', 'bad'] as const

/** How late the overdue money is: four ageing buckets, the share of the book that is at risk, and each customer worst first. */
export function AgeingReportPage() {
  const today = todayInBusinessZone()
  const { data, error, loading } = useAsyncData(async () => {
    const [open, loans, customers] = await Promise.all([listOpenInstallments(), listLoans(), listCustomers()])
    return buildAgeing(open, loans, customers, today)
  }, [today])
  return (
    <div>
      <BackLink to="/reports">Reports</BackLink>
      <PageHeader title="Overdue ageing" subtitle="How long the overdue money has been late. The older it gets, the harder it is to collect." />
      <ErrorNote message={error} />
      {loading || !data ? <Loading /> : (
        <>
          <div className="stat-grid">
            <StatCard label="Total overdue" value={<Money value={data.totalOverdue} />} hint={<>of <Money value={data.outstanding} /> outstanding</>} icon="alert" tone="bad" valueTone={Number(data.totalOverdue) > 0 ? 'bad' : undefined} />
            {data.buckets.map((b, i) => <StatCard key={b.key} label={b.label} value={<Money value={b.amount} />} hint={`${b.count} installment${b.count === 1 ? '' : 's'} · ${b.sharePercent}% of overdue`} icon="clock" tone={TONES[i]} />)}
            <StatCard label="Portfolio at risk (30+ days)" value={`${data.par30.percent}%`} hint="Whole balance of loans with an installment over 30 days late, as a share of everything outstanding" icon="shield" tone={Number(data.par30.percent) > 10 ? 'bad' : 'ok'} valueTone={Number(data.par30.percent) > 10 ? 'bad' : undefined} />
          </div>
          {Number(data.par30.percent) > 10 && <Alert tone="warn">More than 10% of what is owed to you sits on loans that are over 30 days late. Start with the customers at the top of the list below.</Alert>}
          <ReportTable title={`Overdue ageing ${data.today}`} columns={columns} rows={data.rows} rowKey={(r) => r.customerId} emptyText="Nothing is overdue." />
        </>
      )}
    </div>
  )
}
