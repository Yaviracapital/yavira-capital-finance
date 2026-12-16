import { useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { getCustomer, getLoan, listCollectionsForLoan, listInstallments, listRevisions, listUsers } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { useAuth } from '../../auth/AuthContext'
import { can } from '../../auth/roles'
import { callCommand, newRequestId } from '../../lib/commandApi'
import { calculateOutstanding, effectiveLoanStatus, sumMoney } from '../../engine/financialEngine'
import { COLLECTION_PAYMENT_MODE_OPTIONS, paymentModeLabel } from '../../engine/paymentModes'
import { todayInBusinessZone } from '../../domain/businessDate'
import { BackLink, cleanMoneyInput, ErrorNote, Field, Loading, Money, PageHeader, StatusBadge } from '../../components/ui'
import { formatDateDMY, formatDateTimeDMY } from '../../utils/date'
import { buildLoanCreatedMessage, openWhatsAppShare, toWhatsAppPhone } from '../../utils/whatsappShare'
import type { CollectionRow, LoanInstallmentRow, PaymentMode } from '../../types/database.types'

const FREQUENCY_TEXT: Record<string, string> = { daily: 'Daily', weekly: 'Weekly', two_weeks: 'Every 2 weeks', monthly: 'Monthly', other: 'Custom' }

export function LoanDetailPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const { role } = useAuth()
  const { data, error, loading, reload } = useAsyncData(async () => {
    const loan = await getLoan(id)
    if (!loan) return undefined
    const [installments, collections, customer] = await Promise.all([listInstallments(id), listCollectionsForLoan(id), getCustomer(loan.customer_id)])
    // Schedule history is Manager+ only (security rules), so Staff never request it.
    const [revisions, users] = can(role, 'loans', 'update') ? await Promise.all([listRevisions(id), listUsers()]) : [[], []]
    return { loan, installments, collections, customer, revisions, users }
  }, [id])
  const [paying, setPaying] = useState<LoanInstallmentRow | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  if (loading) return <Loading />
  if (error || !data) return <div className="card"><ErrorNote message={error ?? 'Loan not found.'} /><BackLink to="/loans">Loans</BackLink></div>
  const { loan, installments, collections, customer, revisions, users } = data
  const userName = new Map(users.map((u) => [u.id, u.full_name]))
  const today = todayInBusinessZone()
  const collected = sumMoney(installments.map((i) => i.amount_paid))
  const outstanding = calculateOutstanding(loan.total_repayment, collected)
  const status = effectiveLoanStatus(loan, installments, today)
  const penaltyTotal = sumMoney(installments.map((i) => i.penalty_amount ?? '0.00'))

  async function reverse(c: CollectionRow) {
    if (!window.confirm(`Reverse payment ${c.receipt_number}? The receipt will be archived and the installment reopened.`)) return
    try {
      await callCommand('reverseCollection', { collectionId: c.id })
      reload()
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Could not reverse.')
    }
  }
  async function setPenalty(i: LoanInstallmentRow) {
    const entered = window.prompt(`Penalty for installment ${i.installment_number} in rupees (enter 0 to clear). It is recorded for information only and is not added to the balance:`, i.penalty_amount ?? '0.00')
    if (entered === null) return
    setActionError(null)
    try {
      await callCommand('setInstallmentPenalty', { installmentId: i.id, penaltyAmount: entered.trim() || '0' })
      reload()
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Could not save the penalty.')
    }
  }
  function shareLoan() {
    const message = buildLoanCreatedMessage({ customerName: customer?.name ?? '', loanCode: loan.loan_code, loanAmount: loan.loan_amount, interestAmount: loan.interest_amount, totalRepayment: loan.total_repayment, numberOfInstallments: loan.number_of_installments, repaymentFrequency: FREQUENCY_TEXT[loan.repayment_frequency] ?? loan.repayment_frequency, startDate: loan.start_date, endDate: loan.end_date })
    if (!openWhatsAppShare(message, toWhatsAppPhone(customer?.mobile))) setActionError('Your browser blocked the WhatsApp window. Allow pop-ups for this site and try again.')
  }
  async function removeLoan() {
    if (!window.confirm(`Delete loan ${loan.loan_code}? Its disbursement will be reversed in the ledger.`)) return
    try {
      await callCommand('deleteLoan', { loanId: loan.id })
      navigate('/loans')
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Could not delete.')
    }
  }

  return (
    <div>
      <BackLink to="/loans">Loans</BackLink>
      <PageHeader
        title={loan.loan_code}
        subtitle={customer ? `${customer.name} · ${customer.mobile}` : undefined}
        actions={<>
          <StatusBadge status={status} />
          <button type="button" className="secondary no-print" onClick={() => window.print()}>Print schedule</button>
          <button type="button" className="secondary no-print" onClick={shareLoan}>Send on WhatsApp</button>
          {can(role, 'loans', 'update') && status !== 'closed' && installments.some((i) => !(i.status !== 'unpaid' || Number(i.amount_paid) > 0)) && <Link className="btn secondary no-print" to={`/loans/${loan.id}/correct-schedule`}>Correct schedule</Link>}
          {can(role, 'loans', 'delete') && <button type="button" className="secondary no-print" onClick={() => void removeLoan()}>Delete loan</button>}
        </>}
      />
      <ErrorNote message={actionError} />
      <div className="stat-grid">
        <div className="card"><span className="muted small">Loan amount</span><br /><Money value={loan.loan_amount} /></div>
        <div className="card"><span className="muted small">Interest</span><br /><Money value={loan.interest_amount} /></div>
        <div className="card"><span className="muted small">Total repayment</span><br /><Money value={loan.total_repayment} /></div>
        <div className="card"><span className="muted small">Collected</span><br /><Money value={collected} /></div>
        <div className="card"><span className="muted small">Outstanding</span><br /><strong><Money value={outstanding} /></strong></div>
      </div>
      <p className="muted small">Issued {formatDateDMY(loan.loan_issue_date)} · {loan.number_of_installments} installments · {formatDateDMY(loan.start_date)} to {formatDateDMY(loan.end_date)}</p>

      <h2>Repayment schedule</h2>
      {penaltyTotal !== '0.00' && <p className="muted small">Penalties recorded: <Money value={penaltyTotal} /> — information only, not included in the outstanding balance.</p>}
      <table className="table">
        <thead><tr><th>#</th><th>Due</th><th>Amount</th><th>Paid</th><th>Remaining</th><th>Penalty</th><th>Status</th><th /></tr></thead>
        <tbody>
          {installments.map((i) => {
            const late = i.status !== 'paid' && i.due_date < today
            return (
              <tr key={i.id} className={late ? 'row-late' : undefined}>
                <td>{i.installment_number}</td><td>{formatDateDMY(i.due_date)}</td><td><Money value={i.installment_amount} /></td><td><Money value={i.amount_paid} /></td><td><Money value={i.remaining_amount} /></td>
                <td>{Number(i.penalty_amount ?? 0) > 0 ? <Money value={i.penalty_amount} /> : '—'}{can(role, 'installments', 'update') && <button type="button" className="secondary no-print small-btn" onClick={() => void setPenalty(i)}>{Number(i.penalty_amount ?? 0) > 0 ? 'Edit' : 'Set'}</button>}</td>
                <td><StatusBadge status={i.status} />{late && <span className="badge badge-bad">overdue</span>}</td>
                <td className="no-print">{i.status !== 'paid' && can(role, 'collections', 'create') && status !== 'closed' && <button type="button" onClick={() => setPaying(i)}>Record payment</button>}</td>
              </tr>
            )
          })}
        </tbody>
      </table>

      {paying && <PaymentForm key={paying.id} loanId={loan.id} installment={paying} onClose={() => setPaying(null)} onDone={() => { setPaying(null); reload() }} />}

      {revisions.length > 1 && (
        <section className="no-print">
          <h2>Schedule history</h2>
          <table className="table">
            <thead><tr><th>Version</th><th>When</th><th>By</th><th>What</th><th>Reason</th></tr></thead>
            <tbody>
              {revisions.map((r) => (
                <tr key={r.id}><td>v{r.version}</td><td>{formatDateTimeDMY(r.created_at)}</td><td>{userName.get(r.actor_id) ?? '—'}</td><td>{r.action === 'activated' ? 'Loan created' : `Corrected: ${r.before?.length ?? 0} → ${r.after.length} installments, ends ${formatDateDMY(r.after[r.after.length - 1]?.due_date)}`}</td><td>{r.reason ?? '—'}</td></tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <h2>Payments</h2>
      <table className="table">
        <thead><tr><th>Receipt</th><th>Date</th><th>Amount</th><th>Mode</th><th /></tr></thead>
        <tbody>
          {collections.map((c) => (
            <tr key={c.id}>
              <td><Link to={`/receipts/${c.id}`}>{c.receipt_number}</Link></td><td>{formatDateDMY(c.payment_date)}</td><td><Money value={c.payment_amount} /></td><td>{paymentModeLabel(c.payment_mode)}</td>
              <td>{can(role, 'collections', 'delete') && <button type="button" className="secondary" onClick={() => void reverse(c)}>Reverse</button>}</td>
            </tr>
          ))}
          {collections.length === 0 && <tr><td colSpan={5} className="muted">No payments yet.</td></tr>}
        </tbody>
      </table>
    </div>
  )
}

function PaymentForm({ loanId, installment, onClose, onDone }: { loanId: string; installment: LoanInstallmentRow; onClose: () => void; onDone: () => void }) {
  const navigate = useNavigate()
  const requestId = useRef(newRequestId()) // identical on every retry of this payment form
  const [amount, setAmount] = useState(installment.remaining_amount)
  const [date, setDate] = useState(todayInBusinessZone())
  const [mode, setMode] = useState<PaymentMode>('cash')
  const [notes, setNotes] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      const out = await callCommand<{ collection: CollectionRow }>('recordCollection', { requestId: requestId.current, loanId, installmentId: installment.id, paymentAmount: amount, paymentDate: date, paymentMode: mode, notes })
      onDone()
      navigate(`/receipts/${out.collection.id}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record the payment.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="card" onSubmit={submit} aria-label="Record payment">
      <h3>Record payment — installment {installment.installment_number} (remaining <Money value={installment.remaining_amount} />)</h3>
      <div className="form-grid">
        <Field label="Amount (₹) *" htmlFor="payAmount"><input id="payAmount" inputMode="decimal" value={amount} onChange={(e) => setAmount(cleanMoneyInput(e.target.value))} required /></Field>
        <Field label="Payment date *" htmlFor="payDate"><input id="payDate" type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></Field>
        <Field label="Mode *" htmlFor="payMode">
          <select id="payMode" value={mode} onChange={(e) => setMode(e.target.value as PaymentMode)}>
            {COLLECTION_PAYMENT_MODE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </Field>
        <Field label="Notes" htmlFor="payNotes"><input id="payNotes" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      </div>
      <ErrorNote message={error} />
      <button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save payment'}</button>{' '}
      <button type="button" className="secondary" onClick={onClose}>Cancel</button>
    </form>
  )
}
