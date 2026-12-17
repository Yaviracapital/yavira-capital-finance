import { useState } from 'react'
import { listCollectionsForInstallments, listCustomers, listInstallmentsDueBetween, listLoans } from '../../data/read'
import { isLiveLoan, isTransferredHistory } from '../../domain/liveLoans'
import { useAsyncData } from '../../hooks/useAsyncData'
import { todayInBusinessZone } from '../../domain/businessDate'
import { buildCollectionReport, formatDueDayOrdinal } from '../../engine/collectionReportEngine'
import { monthBounds } from '../../engine/collectionCalendarEngine'
import { BackLink, ErrorNote, Loading, Money, PageHeader, StatCard, TableEmpty, TableWrap } from '../../components/ui'
import { moneyCell, ReportTable, type ReportColumn } from '../../components/ReportTable'
import type { FollowUpRow } from '../../engine/collectionReportEngine'

/** For one month: how much was due, how much came in, the split by payment mode and who still has to pay. Reuses the ported, tested engine. */
export function CollectionSummaryPage() {
  const today = todayInBusinessZone()
  const [month, setMonth] = useState(today.slice(0, 7))
  const { data, error, loading } = useAsyncData(async () => {
    const { from, to } = monthBounds(month)
    const [installments, loans, customers] = await Promise.all([listInstallmentsDueBetween(from, to), listLoans(), listCustomers()])
    const loanById = new Map(loans.filter(isLiveLoan).map((l) => [l.id, l]))
    const names = new Map(customers.map((c) => [c.id, c.name]))
    const entries = installments.filter((i) => loanById.has(i.loan_id) && !isTransferredHistory(i)).map((i) => {
      const customerId = (loanById.get(i.loan_id) as { customer_id: string }).customer_id
      return { installment: i, customerId, customerName: names.get(customerId) ?? 'Unknown customer' }
    })
    const payments = await listCollectionsForInstallments(entries.map((e) => e.installment.id))
    return buildCollectionReport(entries, payments, today)
  }, [month])

  const columns: ReportColumn<FollowUpRow>[] = [
    { header: 'Customer', render: (r) => r.customerName, exportValue: (r) => r.customerName },
    { header: 'Due on', render: (r) => r.dueDates.map(formatDueDayOrdinal).join(', '), exportValue: (r) => r.dueDates.map(formatDueDayOrdinal).join(', ') },
    { header: 'Installments', align: 'right', render: (r) => r.entryCount, exportValue: (r) => r.entryCount },
    { header: 'Still to collect', align: 'right', render: (r) => <Money value={r.amount} />, exportValue: (r) => moneyCell(r.amount) },
  ]
  return (
    <div>
      <BackLink to="/reports">Reports</BackLink>
      <PageHeader title="Collection summary" subtitle="Installments that fall due in the chosen month, and what has been collected against them." />
      <div className="toolbar"><div className="field"><label htmlFor="month">Month</label><input id="month" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} /></div></div>
      <ErrorNote message={error} />
      {loading || !data ? <Loading /> : (
        <>
          <div className="stat-grid">
            <StatCard label="Scheduled" value={<Money value={data.totals.scheduled} />} icon="calendar" />
            <StatCard label="Collected" value={<Money value={data.totals.collected} />} icon="wallet" tone="ok" valueTone="ok" />
            <StatCard label="Overdue" value={<Money value={data.totals.overdue} />} icon="alert" tone="bad" valueTone="bad" />
            <StatCard label="Not yet due" value={<Money value={data.totals.pending} />} icon="clock" tone="marigold" />
            <StatCard label="Collection rate" value={`${data.collectionRatePercent}%`} icon="trendingUp" tone="ok" />
          </div>
          <section className="section"><h2>By payment mode</h2></section>
          <TableWrap>
          <table className="table">
            <thead><tr><th>Mode</th><th className="num">Payments</th><th className="num">Amount</th></tr></thead>
            <tbody>
              {data.modes.map((m) => <tr key={m.mode}><td>{m.label}</td><td className="num">{m.payments}</td><td className="num"><Money value={m.amount} /></td></tr>)}
              {data.modes.length === 0 && <TableEmpty colSpan={3} icon="wallet" title="No payments yet">No payments against this month's installments.</TableEmpty>}
            </tbody>
            {data.modes.length > 0 && <tfoot><tr><td>Total</td><td className="num">{data.modesTotal.payments}</td><td className="num"><Money value={data.modesTotal.amount} /></td></tr></tfoot>}
          </table>
          </TableWrap>
          <section className="section"><h2>Customers to follow up</h2></section>
          <ReportTable title={`Collection follow-up ${month}`} columns={columns} rows={data.followUp} rowKey={(r) => r.customerId} emptyText="Everything due this month has been collected." />
        </>
      )}
    </div>
  )
}
