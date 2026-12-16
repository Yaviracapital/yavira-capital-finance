import { useState } from 'react'
import { Link } from 'react-router-dom'
import { listCollectionsOn, listCustomers, listLoans } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { todayInBusinessZone } from '../../domain/businessDate'
import { ErrorNote, Field, Loading, Money, PageHeader, StatCard, TableEmpty, TableWrap } from '../../components/ui'
import { sumMoney } from '../../engine/financialEngine'
import { paymentModeLabel } from '../../engine/paymentModes'
import { formatDateDMY } from '../../utils/date'

/** Payments received on one day (default today), with the day's total. Payments are recorded from the loan page. */
export function CollectionsPage() {
  const [date, setDate] = useState(todayInBusinessZone())
  const { data, error, loading } = useAsyncData(async () => {
    const [collections, customers, loans] = await Promise.all([listCollectionsOn(date), listCustomers(), listLoans()])
    return { collections, names: new Map(customers.map((c) => [c.id, c.name])), loanCodes: new Map(loans.map((l) => [l.id, l.loan_code])) }
  }, [date])
  const rows = data?.collections ?? []
  return (
    <div>
      <PageHeader title="Collections" subtitle="Record a payment from the loan's page (Loans → open a loan → Record payment)." />
      <div className="toolbar">
        <Field label="Date" htmlFor="date"><input id="date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      </div>
      <ErrorNote message={error} />
      {loading ? <Loading /> : (
        <>
          <div className="stat-grid">
            <StatCard label={`Received on ${formatDateDMY(date)}`} value={<Money value={sumMoney(rows.map((c) => c.payment_amount))} />} hint={`${rows.length} payment${rows.length === 1 ? '' : 's'}`} icon="wallet" tone="ok" />
          </div>
          <TableWrap>
            <table className="table">
              <thead><tr><th>Receipt</th><th>Customer</th><th>Loan</th><th className="num">Amount</th><th>Mode</th></tr></thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id}><td><Link to={`/receipts/${c.id}`}>{c.receipt_number}</Link></td><td>{data?.names.get(c.customer_id) ?? '—'}</td><td><Link to={`/loans/${c.loan_id}`}>{data?.loanCodes.get(c.loan_id) ?? '—'}</Link></td><td className="num"><Money value={c.payment_amount} /></td><td>{paymentModeLabel(c.payment_mode)}</td></tr>
                ))}
                {rows.length === 0 && <TableEmpty colSpan={5} icon="receipt" title="No payments on this date">Pick another date, or record a payment from a loan.</TableEmpty>}
              </tbody>
            </table>
          </TableWrap>
        </>
      )}
    </div>
  )
}
