import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { getBusinessProfile, getCustomer, getLoan, listCollectionsForLoan, listInstallments } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { todayInBusinessZone } from '../../domain/businessDate'
import { buildLoanStatement, buildLoanStatementMessage } from '../../domain/statements'
import { effectiveLoanStatus, sumMoney } from '../../engine/financialEngine'
import { paymentModeLabel } from '../../engine/paymentModes'
import { BackLink, ErrorNote, Loading, Money, StatusBadge, TableWrap } from '../../components/ui'
import { formatDateDMY } from '../../utils/date'
import { openWhatsAppShare, toWhatsAppPhone } from '../../utils/whatsappShare'
import { StatementActions, StatementFooter, StatementHeader, SummaryStrip } from './StatementParts'

const BUCKET: Record<string, { label: string; tone: string }> = { collected: { label: 'Paid', tone: 'ok' }, overdue: { label: 'Overdue', tone: 'bad' }, pending: { label: 'Due today', tone: 'warn' }, upcoming: { label: 'Upcoming', tone: 'muted' } }
const FREQUENCY: Record<string, string> = { daily: 'Daily', weekly: 'Weekly', two_weeks: 'Every 2 weeks', monthly: 'Monthly', other: 'Custom' }

/** A printable statement for one loan: terms, the full schedule with what is paid and owed, and every payment received. */
export function LoanStatementPage() {
  const { id = '' } = useParams()
  const today = todayInBusinessZone()
  const [blocked, setBlocked] = useState(false)
  const { data, error, loading } = useAsyncData(async () => {
    const loan = await getLoan(id)
    if (!loan) return undefined
    const [installments, collections, customer, profile] = await Promise.all([listInstallments(id), listCollectionsForLoan(id), getCustomer(loan.customer_id), getBusinessProfile()])
    const sources = loan.consolidated_from?.length ? await Promise.all(loan.consolidated_from.map(async (sid) => ({ loan: await getLoan(sid), payments: await listCollectionsForLoan(sid) }))) : []
    const rolledInto = loan.consolidated_into ? await getLoan(loan.consolidated_into) : undefined
    return { loan, installments, collections, customer, profile, sources, rolledInto }
  }, [id])
  const st = useMemo(() => (data ? buildLoanStatement(data.loan, data.installments, data.collections, today) : null), [data, today])
  if (loading) return <Loading />
  if (error || !data || !st) return <div className="card"><ErrorNote message={error ?? 'Loan not found.'} /><BackLink to="/loans">Loans</BackLink></div>
  const { loan, customer, profile, sources, rolledInto } = data
  const transferred = sources.flatMap((s) => s.payments.map((p) => ({ p, code: s.loan?.loan_code ?? '' }))).sort((a, b) => a.p.payment_date.localeCompare(b.p.payment_date))
  const status = effectiveLoanStatus(loan, data.installments, today)
  const showPenalty = st.installments.some((i) => Number(i.penalty) > 0)
  const share = () => setBlocked(!openWhatsAppShare(buildLoanStatementMessage(st, customer?.name ?? ''), toWhatsAppPhone(customer?.mobile)))

  return (
    <div>
      <p className="no-print"><BackLink to={`/loans/${loan.id}`}>{loan.loan_code}</BackLink></p>
      <StatementActions onPrint={() => window.print()} onShare={share} blocked={blocked} canShare={Boolean(customer?.mobile)} />
      <article className="statement card" aria-label={`Statement for ${loan.loan_code}`}>
        <StatementHeader title="Loan statement" asOf={today} profile={profile} />
        <div className="statement-body">
          <div className="two-col statement-parties">
            <dl className="kv">
              <dt>Customer</dt><dd>{customer ? <Link to={`/customers/${customer.id}`}>{customer.name}</Link> : '—'}</dd>
              <dt>Customer code</dt><dd>{customer?.customer_code ?? '—'}</dd>
              <dt>Mobile</dt><dd>{customer?.mobile ?? '—'}</dd>
            </dl>
            <dl className="kv">
              <dt>Loan</dt><dd>{loan.loan_code} <StatusBadge status={status} /></dd>
              <dt>Issued</dt><dd>{formatDateDMY(loan.loan_issue_date)}</dd>
              <dt>Repayment</dt><dd>{loan.number_of_installments} × {FREQUENCY[loan.repayment_frequency] ?? loan.repayment_frequency}, {formatDateDMY(loan.start_date)} to {formatDateDMY(loan.end_date)}</dd>
              <dt>Loan / interest</dt><dd><Money value={loan.loan_amount} /> + <Money value={loan.interest_amount} /></dd>
            </dl>
          </div>
          {rolledInto && <p className="alert alert-info" role="note"><span>This loan was rolled into <Link to={`/loans/${rolledInto.id}/statement`}>{rolledInto.loan_code}</Link>; its balance now lives on that loan.</span></p>}
          <SummaryStrip items={[{ label: 'Total repayment', value: st.totalRepayment }, { label: 'Paid so far', value: st.collected, tone: 'ok' }, { label: 'Balance to pay', value: st.outstanding }, { label: 'Overdue now', value: st.overdue, tone: Number(st.overdue) > 0 ? 'bad' : undefined }]} />

          <h2>Repayment schedule</h2>
          <TableWrap>
            <table className="table">
              <thead><tr><th>#</th><th>Due date</th><th className="num">Amount</th><th className="num">Paid</th><th className="num">Remaining</th>{showPenalty && <th className="num">Penalty</th>}<th>Status</th></tr></thead>
              <tbody>
                {st.installments.map((i) => (
                  <tr key={i.id} className={i.bucket === 'overdue' ? 'row-late' : undefined}>
                    <td>{i.number}</td><td>{formatDateDMY(i.dueDate)}</td><td className="num"><Money value={i.amount} /></td><td className="num"><Money value={i.paid} /></td><td className="num"><Money value={i.remaining} /></td>
                    {showPenalty && <td className="num">{Number(i.penalty) > 0 ? <Money value={i.penalty} /> : '—'}</td>}
                    <td><span className={`badge badge-${BUCKET[i.bucket].tone}`}>{BUCKET[i.bucket].label}</span>{i.partial && i.bucket !== 'collected' && <span className="muted small"> part paid</span>}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><td colSpan={2}>Total</td><td className="num"><Money value={sumMoney(st.installments.map((i) => i.amount))} /></td><td className="num"><Money value={st.collected} /></td><td className="num"><Money value={st.outstanding} /></td>{showPenalty && <td className="num"><Money value={st.penalties} /></td>}<td /></tr></tfoot>
            </table>
          </TableWrap>
          {showPenalty && <p className="muted small">Penalties are recorded for information only and are not included in the balance.</p>}

          {transferred.length > 0 && (
            <>
              <h2>Payments made before the consolidation</h2>
              <p className="muted small">Made on the loans rolled into this one. They are already counted as paid in the schedule above and are not new cash.</p>
              <TableWrap>
                <table className="table">
                  <thead><tr><th>Receipt</th><th>Date</th><th>Loan</th><th className="num">Amount</th></tr></thead>
                  <tbody>{transferred.map(({ p, code }) => <tr key={p.id}><td><Link to={`/receipts/${p.id}`}>{p.receipt_number}</Link></td><td>{formatDateDMY(p.payment_date)}</td><td>{code}</td><td className="num"><Money value={p.payment_amount} /></td></tr>)}</tbody>
                  <tfoot><tr><td colSpan={3}>Total</td><td className="num"><Money value={sumMoney(transferred.map((t) => t.p.payment_amount))} /></td></tr></tfoot>
                </table>
              </TableWrap>
            </>
          )}

          <h2>Payments received</h2>
          <TableWrap>
            <table className="table">
              <thead><tr><th>Receipt</th><th>Date</th><th>Mode</th><th className="num">Amount</th></tr></thead>
              <tbody>
                {st.payments.map((p) => <tr key={p.id}><td><Link to={`/receipts/${p.id}`}>{p.receipt_number}</Link></td><td>{formatDateDMY(p.payment_date)}</td><td>{paymentModeLabel(p.payment_mode)}</td><td className="num"><Money value={p.payment_amount} /></td></tr>)}
                {st.payments.length === 0 && <tr className="table-empty"><td colSpan={4}><div className="empty-state"><h3>No payments received yet</h3></div></td></tr>}
              </tbody>
              {st.payments.length > 0 && <tfoot><tr><td colSpan={3}>Total received</td><td className="num"><Money value={sumMoney(st.payments.map((p) => p.payment_amount))} /></td></tr></tfoot>}
            </table>
          </TableWrap>
        </div>
        <StatementFooter profile={profile} />
      </article>
    </div>
  )
}
