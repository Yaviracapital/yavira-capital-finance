import { useState } from 'react'
import { Link } from 'react-router-dom'
import { listCollectionsBetween, listCustomers, listLoans, listUsers } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { todayInBusinessZone } from '../../domain/businessDate'
import { buildPaymentRows, type PaymentReportRow } from '../../domain/reportRows'
import { sumMoney } from '../../engine/financialEngine'
import { COLLECTION_PAYMENT_MODE_OPTIONS, paymentModeLabel } from '../../engine/paymentModes'
import { BackLink, ErrorNote, Loading, Money, PageHeader } from '../../components/ui'
import { moneyCell, ReportTable, type ReportColumn } from '../../components/ReportTable'
import { formatDateDMY } from '../../utils/date'
import type { PaymentMode } from '../../types/database.types'

const columns: ReportColumn<PaymentReportRow>[] = [
  { header: 'Date', render: (r) => formatDateDMY(r.date), exportValue: (r) => formatDateDMY(r.date) },
  { header: 'Receipt', render: (r) => <Link to={`/receipts/${r.collectionId}`}>{r.receiptNumber}</Link>, exportValue: (r) => r.receiptNumber },
  { header: 'Customer', render: (r) => r.customerName, exportValue: (r) => r.customerName },
  { header: 'Loan', render: (r) => r.loanCode, exportValue: (r) => r.loanCode },
  { header: 'Mode', render: (r) => paymentModeLabel(r.mode), exportValue: (r) => paymentModeLabel(r.mode) },
  { header: 'Collected by', render: (r) => r.collectedBy, exportValue: (r) => r.collectedBy },
  { header: 'Amount', align: 'right', render: (r) => <Money value={r.amount} />, exportValue: (r) => moneyCell(r.amount) },
]

export function PaymentsReportPage() {
  const today = todayInBusinessZone()
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`)
  const [to, setTo] = useState(today)
  const [mode, setMode] = useState<PaymentMode | ''>('')
  const { data, error, loading } = useAsyncData(async () => {
    const [collections, customers, loans, users] = await Promise.all([listCollectionsBetween(from, to), listCustomers(), listLoans(), listUsers()])
    return { collections, customers, loans, users }
  }, [from, to])
  const rows = data ? buildPaymentRows(data.collections, data.customers, data.loans, data.users, { mode }) : []
  return (
    <div>
      <BackLink to="/reports">Reports</BackLink>
      <PageHeader title="Payments received" subtitle="Reversed payments are not included." />
      <div className="form-grid">
        <div className="field"><label htmlFor="from">From</label><input id="from" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></div>
        <div className="field"><label htmlFor="to">To</label><input id="to" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></div>
        <div className="field"><label htmlFor="mode">Mode</label><select id="mode" value={mode} onChange={(e) => setMode(e.target.value as PaymentMode | '')}><option value="">All modes</option>{COLLECTION_PAYMENT_MODE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
      </div>
      <ErrorNote message={error} />
      {loading ? <Loading /> : <ReportTable title="Payments received" columns={columns} rows={rows} rowKey={(r) => r.collectionId}
        summary={<p>{rows.length} payment{rows.length === 1 ? '' : 's'} · Total <strong><Money value={sumMoney(rows.map((r) => r.amount))} /></strong></p>} emptyText="No payments in this period." />}
    </div>
  )
}
