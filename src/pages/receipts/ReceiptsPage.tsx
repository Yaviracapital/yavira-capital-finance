import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { listCollectionsBetween, listCustomers, listLoans } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { todayInBusinessZone } from '../../domain/businessDate'
import { sumMoney } from '../../engine/financialEngine'
import { paymentModeLabel } from '../../engine/paymentModes'
import { ErrorNote, Field, Loading, Money, PageHeader, SearchField, StatCard } from '../../components/ui'
import { moneyCell, ReportTable, type ReportColumn } from '../../components/ReportTable'
import { formatDateDMY } from '../../utils/date'
import type { CollectionRow } from '../../types/database.types'

interface Row { collection: CollectionRow; customer: string; loanCode: string; reversed: boolean }

const columns: ReportColumn<Row>[] = [
  { header: 'Receipt', render: (r) => <Link to={`/receipts/${r.collection.id}`}>{r.collection.receipt_number}</Link>, exportValue: (r) => r.collection.receipt_number },
  { header: 'Date', render: (r) => formatDateDMY(r.collection.payment_date), exportValue: (r) => formatDateDMY(r.collection.payment_date) },
  { header: 'Customer', render: (r) => r.customer, exportValue: (r) => r.customer },
  { header: 'Loan', render: (r) => <Link to={`/loans/${r.collection.loan_id}`}>{r.loanCode}</Link>, exportValue: (r) => r.loanCode },
  { header: 'Mode', render: (r) => paymentModeLabel(r.collection.payment_mode), exportValue: (r) => paymentModeLabel(r.collection.payment_mode) },
  { header: 'Amount', align: 'right', render: (r) => <Money value={r.collection.payment_amount} />, exportValue: (r) => moneyCell(r.collection.payment_amount) },
  { header: 'Status', render: (r) => (r.reversed ? <span className="badge badge-bad">Reversed</span> : <span className="badge badge-ok">Valid</span>), exportValue: (r) => (r.reversed ? 'Reversed' : 'Valid') },
]

/** Every receipt issued in a date range, valid or reversed, searchable and exportable. Each one opens the printable receipt. */
export function ReceiptsPage() {
  const today = todayInBusinessZone()
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`)
  const [to, setTo] = useState(today)
  const [status, setStatus] = useState<'all' | 'valid' | 'reversed'>('all')
  const [q, setQ] = useState('')
  const { data, error, loading } = useAsyncData(async () => {
    const [collections, customers, loans] = await Promise.all([listCollectionsBetween(from, to), listCustomers(), listLoans()])
    const names = new Map(customers.map((c) => [c.id, c.name]))
    const codes = new Map(loans.map((l) => [l.id, l.loan_code]))
    return collections
      .sort((a, b) => b.payment_date.localeCompare(a.payment_date) || b.created_at.localeCompare(a.created_at))
      .map((collection): Row => ({ collection, customer: names.get(collection.customer_id) ?? '—', loanCode: codes.get(collection.loan_id) ?? '—', reversed: Boolean(collection.deleted_at) }))
  }, [from, to])

  const needle = q.trim().toLowerCase()
  const rows = useMemo(() => (data ?? []).filter((r) => (status === 'all' || (status === 'reversed') === r.reversed) && (!needle || `${r.collection.receipt_number} ${r.customer} ${r.loanCode}`.toLowerCase().includes(needle))), [data, status, needle])
  const valid = rows.filter((r) => !r.reversed)

  return (
    <div>
      <PageHeader title="Receipts" subtitle="Every receipt issued, with its status. Open one to print it or send it on WhatsApp." />
      <div className="toolbar">
        <SearchField label="Search receipts" placeholder="Receipt number, customer or loan" value={q} onChange={setQ} />
        <Field label="From" htmlFor="from"><input id="from" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To" htmlFor="to"><input id="to" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></Field>
        <Field label="Status" htmlFor="rstatus">
          <select id="rstatus" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}><option value="all">All</option><option value="valid">Valid</option><option value="reversed">Reversed</option></select>
        </Field>
      </div>
      <ErrorNote message={error} />
      {loading ? <Loading /> : (
        <>
          <div className="stat-grid">
            <StatCard label="Valid receipts" value={String(valid.length)} icon="receipt" tone="ok" />
            <StatCard label="Amount received" value={<Money value={sumMoney(valid.map((r) => r.collection.payment_amount))} />} hint="Reversed payments excluded" icon="wallet" tone="ok" valueTone="ok" />
            <StatCard label="Reversed" value={String(rows.length - valid.length)} icon="history" tone={rows.length - valid.length ? 'bad' : 'plum'} />
          </div>
          <ReportTable title={`Receipts ${from} to ${to}`} columns={columns} rows={rows} rowKey={(r) => r.collection.id} emptyText="No receipts match these filters." />
        </>
      )}
    </div>
  )
}
