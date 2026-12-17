import { useState } from 'react'
import { Link } from 'react-router-dom'
import { listCustomers, listLoans, listOpenInstallments } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { todayInBusinessZone } from '../../domain/businessDate'
import { buildDueRows, type DueRow } from '../../domain/reportRows'
import { sumMoney } from '../../engine/financialEngine'
import { BackLink, ErrorNote, Loading, Money, PageHeader } from '../../components/ui'
import { moneyCell, ReportTable, type ReportColumn } from '../../components/ReportTable'
import { formatDateDMY } from '../../utils/date'
import { makeReminderUrlBuilder } from '../../domain/dueReminders'

const baseColumns: ReportColumn<DueRow>[] = [
  { header: 'Due date', render: (r) => formatDateDMY(r.dueDate), exportValue: (r) => formatDateDMY(r.dueDate) },
  { header: 'Customer', render: (r) => r.customerName, exportValue: (r) => r.customerName },
  { header: 'Mobile', render: (r) => r.customerMobile, exportValue: (r) => r.customerMobile },
  { header: 'Loan', render: (r) => <Link to={`/loans/${r.loanId}`}>{r.loanCode}</Link>, exportValue: (r) => r.loanCode },
  { header: 'Installment', render: (r) => `${r.installmentNumber} of ${r.installmentCount}`, exportValue: (r) => `${r.installmentNumber} of ${r.installmentCount}` },
  { header: 'Amount due', align: 'right', render: (r) => <><Money value={r.remaining} />{r.partlyPaid && <span className="muted small"> (part paid)</span>}</>, exportValue: (r) => moneyCell(r.remaining) },
  { header: 'Days overdue', align: 'right', render: (r) => (r.daysOverdue > 0 ? <span className="error">{r.daysOverdue}</span> : '—'), exportValue: (r) => r.daysOverdue },
]

/** Installments due in a date range (default today), or everything overdue. Collectors work from this list. */
export function DuesReportPage() {
  const today = todayInBusinessZone()
  const [view, setView] = useState<'range' | 'overdue'>('range')
  const [from, setFrom] = useState(today)
  const [to, setTo] = useState(today)
  const { data, error, loading } = useAsyncData(async () => {
    const [open, loans, customers] = await Promise.all([listOpenInstallments(), listLoans(), listCustomers()])
    return { open, loans, customers }
  }, [])
  const rows = data ? buildDueRows(data.open, data.loans, data.customers, today, view === 'overdue' ? { kind: 'overdue' } : { kind: 'range', from, to }) : []

  const reminderUrl = makeReminderUrlBuilder(rows, data?.loans ?? [], today)
  const columns: ReportColumn<DueRow>[] = [
    ...baseColumns,
    { header: 'Reminder', render: (r) => (r.customerMobile ? <a className="no-print" href={reminderUrl(r.customerId)} target="_blank" rel="noreferrer">WhatsApp</a> : '—'), exportValue: () => '' },
  ]
  return (
    <div>
      <BackLink to="/reports">Reports</BackLink>
      <PageHeader title="Dues and overdue" />
      <div className="toolbar">
        <div className="field"><label htmlFor="view">Show</label><select id="view" value={view} onChange={(e) => setView(e.target.value as 'range' | 'overdue')}><option value="range">Due in a date range</option><option value="overdue">All overdue</option></select></div>
        {view === 'range' && <>
          <div className="field"><label htmlFor="from">From</label><input id="from" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></div>
          <div className="field"><label htmlFor="to">To</label><input id="to" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></div>
        </>}
      </div>
      <ErrorNote message={error} />
      {loading ? <Loading /> : <ReportTable title={view === 'overdue' ? 'Overdue installments' : 'Installments due'} columns={columns} rows={rows} rowKey={(r) => r.installmentId}
        summary={<p>{rows.length} installment{rows.length === 1 ? '' : 's'} · <strong><Money value={sumMoney(rows.map((r) => r.remaining))} /></strong> to collect</p>} emptyText={view === 'overdue' ? 'Nothing is overdue.' : 'Nothing falls due in this range.'} />}
    </div>
  )
}
