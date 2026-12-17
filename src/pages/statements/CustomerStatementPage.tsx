import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { getBusinessProfile, getCustomer, listCollectionsForLoan, listInstallmentsForLoans, listLoans } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { todayInBusinessZone } from '../../domain/businessDate'
import { buildCustomerStatement, buildCustomerStatementMessage } from '../../domain/statements'
import { effectiveLoanStatus, sumMoney } from '../../engine/financialEngine'
import { paymentModeLabel } from '../../engine/paymentModes'
import { BackLink, ErrorNote, Loading, Money, StatusBadge, TableWrap } from '../../components/ui'
import { formatDateDMY } from '../../utils/date'
import { openWhatsAppShare, toWhatsAppPhone } from '../../utils/whatsappShare'
import { StatementActions, StatementFooter, StatementHeader, SummaryStrip } from './StatementParts'

/** A printable account summary for one customer: every loan with what is paid and owed, then every payment across them. */
export function CustomerStatementPage() {
  const { id = '' } = useParams()
  const today = todayInBusinessZone()
  const [blocked, setBlocked] = useState(false)
  const { data, error, loading } = useAsyncData(async () => {
    const customer = await getCustomer(id)
    if (!customer) return undefined
    const loans = (await listLoans(id)).filter((l) => !l.deleted_at)
    const [installments, collections, profile] = await Promise.all([listInstallmentsForLoans(loans.map((l) => l.id)), Promise.all(loans.map((l) => listCollectionsForLoan(l.id))).then((x) => x.flat()), getBusinessProfile()])
    return { customer, loans, installments, collections, profile }
  }, [id])
  const st = useMemo(() => (data ? buildCustomerStatement(data.customer, data.loans, data.installments, data.collections, today) : null), [data, today])
  if (loading) return <Loading />
  if (error || !data || !st) return <div className="card"><ErrorNote message={error ?? 'Customer not found.'} /><BackLink to="/customers">Customers</BackLink></div>
  const { customer, profile } = data
  const share = () => setBlocked(!openWhatsAppShare(buildCustomerStatementMessage(st), toWhatsAppPhone(customer.mobile)))

  return (
    <div>
      <p className="no-print"><BackLink to={`/customers/${customer.id}`}>{customer.name}</BackLink></p>
      <StatementActions onPrint={() => window.print()} onShare={share} blocked={blocked} canShare={Boolean(customer.mobile)} />
      <article className="statement card" aria-label={`Account statement for ${customer.name}`}>
        <StatementHeader title="Account statement" asOf={today} profile={profile} />
        <div className="statement-body">
          <dl className="kv">
            <dt>Customer</dt><dd>{customer.name} ({customer.customer_code})</dd>
            <dt>Mobile</dt><dd>{customer.mobile}</dd>
            <dt>Address</dt><dd>{[customer.address, customer.area, customer.district, customer.state].filter(Boolean).join(', ') || '—'}</dd>
          </dl>
          <SummaryStrip items={[{ label: 'Total repayment', value: st.totalRepayment }, { label: 'Paid so far', value: st.collected, tone: 'ok' }, { label: 'Balance to pay', value: st.outstanding }, { label: 'Overdue now', value: st.overdue, tone: Number(st.overdue) > 0 ? 'bad' : undefined }]} />

          <h2>Loans</h2>
          <TableWrap>
            <table className="table">
              <thead><tr><th>Loan</th><th>Issued</th><th className="num">Total repayment</th><th className="num">Paid</th><th className="num">Balance</th><th className="num">Overdue</th><th>Status</th></tr></thead>
              <tbody>
                {st.loans.map((l) => (
                  <tr key={l.loan.id}>
                    <td><Link to={`/loans/${l.loan.id}/statement`}>{l.loan.loan_code}</Link></td><td>{formatDateDMY(l.loan.loan_issue_date)}</td>
                    {l.loan.status === 'consolidated' ? <td className="num muted" colSpan={4}>Rolled into a newer loan</td> : <><td className="num"><Money value={l.totalRepayment} /></td><td className="num"><Money value={l.collected} /></td><td className="num"><Money value={l.outstanding} /></td><td className="num"><Money value={l.overdue} /></td></>}
                    <td><StatusBadge status={effectiveLoanStatus(l.loan, data.installments.filter((i) => i.loan_id === l.loan.id), today)} /></td>
                  </tr>
                ))}
                {st.loans.length === 0 && <tr className="table-empty"><td colSpan={7}><div className="empty-state"><h3>No loans yet</h3></div></td></tr>}
              </tbody>
              {st.loans.length > 0 && <tfoot><tr><td colSpan={2}>Total</td><td className="num"><Money value={st.totalRepayment} /></td><td className="num"><Money value={st.collected} /></td><td className="num"><Money value={st.outstanding} /></td><td className="num"><Money value={st.overdue} /></td><td /></tr></tfoot>}
            </table>
          </TableWrap>

          <h2>Payments received</h2>
          <TableWrap>
            <table className="table">
              <thead><tr><th>Receipt</th><th>Date</th><th>Loan</th><th>Mode</th><th className="num">Amount</th></tr></thead>
              <tbody>
                {st.payments.map((p) => <tr key={p.id}><td><Link to={`/receipts/${p.id}`}>{p.receipt_number}</Link></td><td>{formatDateDMY(p.payment_date)}</td><td>{p.loanCode}</td><td>{paymentModeLabel(p.payment_mode)}</td><td className="num"><Money value={p.payment_amount} /></td></tr>)}
                {st.payments.length === 0 && <tr className="table-empty"><td colSpan={5}><div className="empty-state"><h3>No payments received yet</h3></div></td></tr>}
              </tbody>
              {st.payments.length > 0 && <tfoot><tr><td colSpan={4}>Total received</td><td className="num"><Money value={sumMoney(st.payments.map((p) => p.payment_amount))} /></td></tr></tfoot>}
            </table>
          </TableWrap>
        </div>
        <StatementFooter profile={profile} />
      </article>
    </div>
  )
}
