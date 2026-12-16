import { useState } from 'react'
import { listExpenseCategories, listExpenses } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { todayInBusinessZone } from '../../domain/businessDate'
import { buildExpenseReport } from '../../domain/reportRows'
import { paymentModeLabel } from '../../engine/paymentModes'
import { BackLink, ErrorNote, Loading, Money, PageHeader, TableEmpty, TableWrap } from '../../components/ui'
import { moneyCell, ReportTable, type ReportColumn } from '../../components/ReportTable'
import { formatDateDMY } from '../../utils/date'

type Row = ReturnType<typeof buildExpenseReport>['rows'][number]
const columns: ReportColumn<Row>[] = [
  { header: 'Date', render: (r) => formatDateDMY(r.date), exportValue: (r) => formatDateDMY(r.date) },
  { header: 'Category', render: (r) => r.category, exportValue: (r) => r.category },
  { header: 'Description', render: (r) => r.description || '—', exportValue: (r) => r.description },
  { header: 'Paid by', render: (r) => paymentModeLabel(r.mode), exportValue: (r) => paymentModeLabel(r.mode) },
  { header: 'Amount', align: 'right', render: (r) => <Money value={r.amount} />, exportValue: (r) => moneyCell(r.amount) },
]

export function ExpensesReportPage() {
  const today = todayInBusinessZone()
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`)
  const [to, setTo] = useState(today)
  const { data, error, loading } = useAsyncData(async () => buildExpenseReport(await listExpenses(from, to), await listExpenseCategories()), [from, to])
  return (
    <div>
      <BackLink to="/reports">Reports</BackLink>
      <PageHeader title="Expenses report" />
      <div className="toolbar">
        <div className="field"><label htmlFor="from">From</label><input id="from" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></div>
        <div className="field"><label htmlFor="to">To</label><input id="to" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></div>
      </div>
      <ErrorNote message={error} />
      {loading || !data ? <Loading /> : (
        <>
          <section className="section"><h2>By category</h2></section>
          <TableWrap>
          <table className="table">
            <thead><tr><th>Category</th><th className="num">Expenses</th><th className="num">Amount</th></tr></thead>
            <tbody>
              {data.byCategory.map((c) => <tr key={c.categoryId}><td>{c.name}</td><td className="num">{c.count}</td><td className="num"><Money value={c.amount} /></td></tr>)}
              {data.byCategory.length === 0 && <TableEmpty colSpan={3} icon="banknote" title="No expenses in this period" />}
            </tbody>
            {data.byCategory.length > 0 && <tfoot><tr><td>Total</td><td className="num">{data.rows.length}</td><td className="num"><strong><Money value={data.total} /></strong></td></tr></tfoot>}
          </table>
          </TableWrap>
          <section className="section"><h2>All expenses</h2></section>
          <ReportTable title="Expenses report" columns={columns} rows={data.rows} rowKey={(r) => r.id} />
        </>
      )}
    </div>
  )
}
