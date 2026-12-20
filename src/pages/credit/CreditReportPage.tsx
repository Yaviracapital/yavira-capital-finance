import { Link, useParams } from 'react-router-dom'
import { useAsyncData } from '../../hooks/useAsyncData'
import { todayInBusinessZone } from '../../domain/businessDate'
import { DECISION_LABEL } from '../../domain/creditCheck'
import { CREDIT_POLICY } from '../../config/creditPolicy'
import { Alert, BackLink, ErrorNote, Loading, Money, PageHeader, StatCard, StatusBadge, TableEmpty, TableWrap } from '../../components/ui'
import { formatDateDMY } from '../../utils/date'
import { GradeBadge, loadCustomerCredit } from './creditShared'

/** One customer's credit report: verdict, reasons, how the score was built, and each loan's repayment record. */
export function CreditReportPage() {
  const { customerId = '' } = useParams()
  const today = todayInBusinessZone()
  const { data: r, error, loading } = useAsyncData(() => loadCustomerCredit(customerId, today), [customerId, today])
  if (loading) return <Loading what="Analysing repayment record" />
  if (error || !r) return <div className="card"><ErrorNote message={error ?? 'Customer not found.'} /><BackLink to="/credit-check">Credit check</BackLink></div>
  const t = r.timing
  const tone = r.decision === 'lend' ? 'ok' : r.decision === 'caution' ? 'warn' : r.decision === 'decline' ? 'error' : 'info'

  return (
    <div>
      <BackLink to="/credit-check">Credit check</BackLink>
      <PageHeader
        title={`Credit report: ${r.customerName}`}
        subtitle={`${r.customerCode} · ${r.customerMobile} · as of ${formatDateDMY(r.today)}`}
        actions={<>
          <Link className="btn secondary" to={`/customers/${r.customerId}`}>Customer</Link>
          <button type="button" className="secondary no-print" onClick={() => window.print()}>Print</button>
        </>}
      />
      <Alert tone={tone}>
        <strong>{DECISION_LABEL[r.decision]}</strong> · <GradeBadge grade={r.grade} />{r.score !== null && <> · Score <strong>{r.score}</strong>/100</>}
        <ul style={{ margin: '0.4rem 0 0', paddingLeft: '1.2rem' }}>{r.reasons.map((x) => <li key={x}>{x}</li>)}</ul>
      </Alert>

      <div className="stat-grid">
        <StatCard label="Paid on time" value={r.onTimePercent ? `${r.onTimePercent}%` : '—'} hint={`${t.onTime} of ${t.timed} installments with a known payment date`} icon="clock" tone={Number(r.onTimePercent ?? 0) >= 90 ? 'ok' : 'warn'} />
        <StatCard label="Dues recovered" value={r.recoveryPercent ? `${r.recoveryPercent}%` : '—'} hint={<><Money value={r.maturedPaid} /> of <Money value={r.maturedDue} /> due so far</>} icon="wallet" tone="plum" />
        <StatCard label="Overdue now" value={<Money value={r.overdue} />} hint={r.oldestOverdueDays ? `Oldest ${r.oldestOverdueDays} days late` : 'Nothing overdue'} icon="alert" tone={r.oldestOverdueDays ? 'bad' : 'ok'} valueTone={r.oldestOverdueDays ? 'bad' : undefined} />
        <StatCard label="Outstanding" value={<Money value={r.outstanding} />} hint={<>Borrowed <Money value={r.totalBorrowed} /> · repaid <Money value={r.totalRepaid} /></>} icon="landmark" tone="marigold" />
      </div>

      {r.factors.length > 0 && (
        <section className="section">
          <h2>How the score was built</h2>
          <TableWrap>
            <table className="table">
              <thead><tr><th>Factor</th><th>What we found</th><th className="num">Points</th></tr></thead>
              <tbody>
                {r.factors.map((f) => <tr key={f.key}><td>{f.label}</td><td>{f.detail}</td><td className="num">{f.max ? `${f.points} / ${f.max}` : f.points}</td></tr>)}
              </tbody>
              <tfoot><tr><td colSpan={2}><strong>Score</strong> (A ≥ 80, B ≥ 65, C ≥ 50, D ≥ 35, else E; over {CREDIT_POLICY.declineIfOverdueOverDays} days overdue is always "do not lend")</td><td className="num"><strong>{r.score} / 100</strong></td></tr></tfoot>
            </table>
          </TableWrap>
        </section>
      )}

      <section className="section">
        <h2>Payment timing</h2>
        <dl className="kv">
          <dt>Installments due so far</dt><dd>{t.matured}{t.matured !== t.timed && ` (${t.matured - t.timed} paid before this system, timing unknown)`}</dd>
          <dt>On time</dt><dd>{t.onTime}</dd>
          <dt>1-30 days late</dt><dd>{t.late1to30}</dd>
          <dt>31-60 days late</dt><dd>{t.late31to60}</dd>
          <dt>Over 60 days late</dt><dd>{t.lateOver60}</dd>
          <dt>Average days late</dt><dd>{t.averageDaysLate}</dd>
          <dt>Worst delay</dt><dd>{t.worstDaysLate} days</dd>
          <dt>Loans</dt><dd>{r.loans.total} in all: {r.loans.active} active, {r.loans.overdue} overdue, {r.loans.closed} repaid, {r.loans.consolidated} rolled over</dd>
        </dl>
      </section>

      <section className="section">
        <h2>Loans</h2>
        <TableWrap>
          <table className="table">
            <thead><tr><th>Loan</th><th>Issued</th><th>Status</th><th className="num">Amount</th><th className="num">Due so far</th><th className="num">On time</th><th className="num">Worst delay (days)</th><th className="num">Overdue</th><th className="num">Outstanding</th></tr></thead>
            <tbody>
              {r.loanDetails.map((l) => (
                <tr key={l.loanId}>
                  <td><Link to={`/loans/${l.loanId}`}>{l.loanCode}</Link></td><td>{formatDateDMY(l.issueDate)}</td><td><StatusBadge status={l.status} /></td>
                  <td className="num"><Money value={l.loanAmount} /></td><td className="num">{l.timing.matured}</td><td className="num">{l.onTimePercent ? `${l.onTimePercent}%` : '—'}</td>
                  <td className="num">{l.timing.worstDaysLate || '—'}</td><td className="num"><Money value={l.overdue} /></td><td className="num"><Money value={l.outstanding} /></td>
                </tr>
              ))}
              {r.loanDetails.length === 0 && <TableEmpty colSpan={9} icon="landmark" title="No loans yet">This customer has not borrowed from Yavira.</TableEmpty>}
            </tbody>
          </table>
        </TableWrap>
      </section>
      <p className="muted small">Built only from records in this app. It does not include credit-bureau data, income or loans from other lenders.</p>
    </div>
  )
}
