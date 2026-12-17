import { useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { listCollectionsForLoan, listCustomers, listInstallmentsForLoans, listLoans } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { callCommand, newRequestId } from '../../lib/commandApi'
import { todayInBusinessZone } from '../../domain/businessDate'
import { buildLoanSchedule } from '../../domain/loanSchedule'
import { ConsolidationError, buildHistoryRows, consolidationFigures, planConsolidation, sourcePaid, sourceProblem, type ConsolidationSource } from '../../domain/consolidation'
import { BUSINESS } from '../../config/business'
import { sumMoney, toMoney } from '../../engine/financialEngine'
import { Alert, BackLink, cleanMoneyInput, ErrorNote, Field, Loading, Money, PageHeader, StatusBadge, TableWrap } from '../../components/ui'
import { SummaryStrip } from '../statements/StatementParts'
import { formatDateDMY } from '../../utils/date'
import type { LoanRow, RepaymentFrequency } from '../../types/database.types'

const FREQUENCY_LABEL: Record<string, string> = { daily: 'Daily', weekly: 'Weekly', two_weeks: 'Every 2 weeks', monthly: 'Monthly', other: 'Custom' }
const isAmount = (v: string) => /^\d+(\.\d{1,2})?$/.test(v)
const addMonth = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1); return d.toISOString().slice(0, 10) }
const addDay = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)

/** DB_Admin only. Rolls several open loans of one customer into a new loan, optionally with new money (a top-up of a single loan is the same thing). */
export function ConsolidatePage() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const today = todayInBusinessZone()
  const requestId = useRef(newRequestId()) // identical on every retry of this confirmation
  const [customerId, setCustomerId] = useState(params.get('customer') ?? '')
  const [picked, setPicked] = useState<Set<string>>(() => new Set(params.get('loan') ? [params.get('loan') as string] : []))
  const [newMoney, setNewMoney] = useState('')
  const [newInterest, setNewInterest] = useState('')
  const [issueDate, setIssueDate] = useState(today)
  const [count, setCount] = useState('3')
  const [frequency, setFrequency] = useState<RepaymentFrequency>('monthly')
  const [startDate, setStartDate] = useState('')
  const [rows, setRows] = useState<{ date: string; amount: string }[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const customers = useAsyncData(listCustomers, [])
  const book = useAsyncData(async () => {
    if (!customerId) return { sources: [] as ConsolidationSource[] }
    const loans = (await listLoans(customerId)).filter((l) => !l.deleted_at)
    const [installments, collections] = await Promise.all([listInstallmentsForLoans(loans.map((l) => l.id)), Promise.all(loans.map((l) => listCollectionsForLoan(l.id)))])
    return { sources: loans.map((loan, i): ConsolidationSource => ({ loan, installments: installments.filter((x) => x.loan_id === loan.id), collections: collections[i] })).sort((a, b) => a.loan.loan_code.localeCompare(b.loan.loan_code)) }
  }, [customerId])

  const sources = book.data?.sources ?? []
  const chosen = sources.filter((s) => picked.has(s.loan.id) && !sourceProblem(s))
  const moneyOk = (newMoney === '' || isAmount(newMoney)) && (newInterest === '' || isAmount(newInterest))
  const figures = useMemo(() => (chosen.length && moneyOk ? consolidationFigures(chosen, toMoney(newMoney || '0'), toMoney(newInterest || '0')) : null), [chosen, moneyOk, newMoney, newInterest])
  const history = useMemo(() => buildHistoryRows(chosen), [chosen])
  const lastPayment = history.length ? history[history.length - 1].dueDate : null

  function resetPlan() { setRows(null); setError(null) }
  function toggle(id: string) {
    setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n })
    resetPlan()
  }
  function generate() {
    if (!figures) return
    setError(null)
    try {
      let start = startDate || addMonth(today)
      if (lastPayment && start <= lastPayment) start = addDay(lastPayment)
      setStartDate(start)
      const built = buildLoanSchedule({ loanAmount: figures.openingOutstanding, interestAmount: '0.00', numberOfInstallments: Number(count), repaymentFrequency: frequency, startDate: start })
      setRows(built.dueDates.map((date, i) => ({ date, amount: built.installmentAmounts[i] })))
    } catch (e) {
      setRows(null)
      setError(e instanceof Error ? e.message : 'Could not build the schedule.')
    }
  }

  // The same validator the server runs: it is the single source of truth for whether Confirm is allowed.
  const check = useMemo(() => {
    if (!figures || !rows) return { ok: false, message: null as string | null, forwardTotal: null as string | null }
    const amounts = rows.map((r) => r.amount)
    const forwardTotal = amounts.every(isAmount) ? sumMoney(amounts) : null
    try {
      planConsolidation(customerId, chosen, { newMoney: figures.newMoney, newInterest: figures.newInterest, forward: { dueDates: rows.map((r) => r.date), installmentAmounts: amounts } })
      return { ok: true, message: null, forwardTotal }
    } catch (e) {
      return { ok: false, message: e instanceof ConsolidationError ? e.message : 'The schedule is not valid.', forwardTotal }
    }
  }, [figures, rows, chosen, customerId])

  async function confirm() {
    if (!figures || !rows) return
    setBusy(true)
    setError(null)
    try {
      const out = await callCommand<{ loan: LoanRow }>('consolidateLoans', {
        requestId: requestId.current, customerId, sourceLoanIds: chosen.map((s) => s.loan.id), newMoney: figures.newMoney, newInterest: figures.newInterest, loanIssueDate: issueDate, repaymentFrequency: frequency,
        forward: { dueDates: rows.map((r) => r.date), installmentAmounts: rows.map((r) => r.amount) },
      })
      navigate(`/loans/${out.loan.id}`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not consolidate.')
    } finally {
      setBusy(false)
    }
  }

  const eligibleCount = sources.filter((s) => !sourceProblem(s)).length
  return (
    <div>
      <BackLink to="/loans">Loans</BackLink>
      <PageHeader title="Consolidate loans or top up" subtitle="Roll a customer's open loans into one new loan, with or without new money. Payments already made are kept as history; only the new money leaves the cash ledger." />
      <Alert tone="info">The new loan carries the old loans' <strong>original agreed repayment</strong> plus the new money and its interest. What the customer has already paid is deducted, and each past payment appears as a paid row on the new loan. You can undo this until the first payment is recorded on the new loan.</Alert>

      <section className="card">
        <h2>1. Customer and loans</h2>
        <div className="form-grid">
          <Field label="Customer" htmlFor="customer" required>
            <select id="customer" value={customerId} onChange={(e) => { setCustomerId(e.target.value); setPicked(new Set()); resetPlan() }}>
              <option value="">Select…</option>
              {(customers.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name} ({c.customer_code})</option>)}
            </select>
          </Field>
        </div>
        {customerId && (book.loading ? <Loading /> : (
          <TableWrap>
            <table className="table">
              <thead><tr><th /><th>Loan</th><th>Issued</th><th className="num">Original repayment</th><th className="num">Paid so far</th><th className="num">Pending balance</th><th>Status</th></tr></thead>
              <tbody>
                {sources.map((s) => {
                  const problem = sourceProblem(s)
                  const paid = sourcePaid(s)
                  return (
                    <tr key={s.loan.id} className={problem ? 'muted' : undefined}>
                      <td><input type="checkbox" aria-label={`Roll over ${s.loan.loan_code}`} checked={picked.has(s.loan.id) && !problem} disabled={Boolean(problem)} onChange={() => toggle(s.loan.id)} /></td>
                      <td>{s.loan.loan_code}{problem && <div className="muted small">{problem}</div>}</td>
                      <td>{formatDateDMY(s.loan.loan_issue_date)}</td>
                      <td className="num"><Money value={s.loan.total_repayment} /></td>
                      <td className="num"><Money value={paid} /></td>
                      <td className="num"><Money value={toMoney(Number(s.loan.total_repayment) - Number(paid))} /></td>
                      <td><StatusBadge status={s.loan.status} /></td>
                    </tr>
                  )
                })}
                {sources.length === 0 && <tr className="table-empty"><td colSpan={7}><div className="empty-state"><h3>This customer has no loans</h3></div></td></tr>}
              </tbody>
            </table>
          </TableWrap>
        ))}
        {customerId && !book.loading && eligibleCount === 0 && sources.length > 0 && <Alert tone="warn">None of this customer's loans can be rolled over right now.</Alert>}
      </section>

      {chosen.length > 0 && (
        <section className="card">
          <h2>2. New money (optional)</h2>
          <p className="muted">Leave both empty to only merge the loans (choose at least two). Add the cash handed over now to top up; the interest is a flat amount on that new money.</p>
          <div className="form-grid">
            <Field label="New money handed over (₹)" htmlFor="newMoney"><input id="newMoney" inputMode="decimal" value={newMoney} onChange={(e) => { setNewMoney(cleanMoneyInput(e.target.value)); resetPlan() }} /></Field>
            <Field label="Interest on the new money (₹)" htmlFor="newInterest" hint="Flat amount, not a rate"><input id="newInterest" inputMode="decimal" value={newInterest} onChange={(e) => { setNewInterest(cleanMoneyInput(e.target.value)); resetPlan() }} /></Field>
            <Field label="Date of this consolidation" htmlFor="issueDate" required><input id="issueDate" type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} required /></Field>
          </div>
          {figures && (
            <>
              <SummaryStrip items={[{ label: 'Carried forward', value: figures.carriedForward }, { label: 'Already paid', value: figures.historyPaid, tone: 'ok' }, { label: 'New loan total', value: figures.newTotal }, { label: 'Still to repay', value: figures.openingOutstanding }]} />
              <p className="muted small">New loan = <Money value={figures.carriedForward} /> carried + <Money value={figures.newComponent} /> new ({<Money value={figures.newMoney} />} money + <Money value={figures.newInterest} /> interest). Cash leaving the business: <strong><Money value={figures.cashDisbursed} /></strong>.</p>
            </>
          )}
        </section>
      )}

      {figures && (
        <section className="card">
          <h2>3. Schedule for what is still owed</h2>
          <p className="muted">The new installments must add up to exactly <strong><Money value={figures.openingOutstanding} /></strong> and start after the last payment already made{lastPayment ? ` (${formatDateDMY(lastPayment)})` : ''}.</p>
          <div className="form-grid">
            <Field label="Number of installments" htmlFor="count" required><input id="count" type="number" min={1} max={BUSINESS.limits.maxInstallments} value={count} onChange={(e) => { setCount(e.target.value); resetPlan() }} /></Field>
            <Field label="Repayment frequency" htmlFor="frequency" required>
              <select id="frequency" value={frequency} onChange={(e) => { setFrequency(e.target.value as RepaymentFrequency); resetPlan() }}>{BUSINESS.offeredFrequencies.filter((f) => f !== 'other').map((f) => <option key={f} value={f}>{FREQUENCY_LABEL[f]}</option>)}</select>
            </Field>
            <Field label="First new installment due" htmlFor="startDate" required><input id="startDate" type="date" value={startDate} min={lastPayment ? addDay(lastPayment) : undefined} onChange={(e) => { setStartDate(e.target.value); resetPlan() }} /></Field>
          </div>
          <div className="form-actions"><button type="button" onClick={generate}>Preview schedule</button></div>
          <ErrorNote message={rows ? null : error} />

          {rows && (
            <div className="preview-box" aria-label="Schedule preview">
              <h3>Payments already made (history)</h3>
              <TableWrap>
                <table className="table">
                  <thead><tr><th>Paid on</th><th className="num">Amount</th></tr></thead>
                  <tbody>{history.map((h) => <tr key={h.dueDate}><td>{formatDateDMY(h.dueDate)}</td><td className="num"><Money value={h.amount} /></td></tr>)}{history.length === 0 && <tr className="table-empty"><td colSpan={2}><div className="empty-state"><h3>No payments were made on these loans</h3></div></td></tr>}</tbody>
                </table>
              </TableWrap>
              <h3 style={{ marginTop: '1rem' }}>New installments</h3>
              <TableWrap>
                <table className="table">
                  <thead><tr><th>#</th><th>Due date</th><th>Amount (₹)</th></tr></thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={i}>
                        <td>{history.length + i + 1}</td>
                        <td><input aria-label={`Due date ${i + 1}`} type="date" value={r.date} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, date: e.target.value } : x)))} /></td>
                        <td><input aria-label={`Amount ${i + 1}`} inputMode="decimal" value={r.amount} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, amount: cleanMoneyInput(e.target.value) } : x)))} /></td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot><tr><td colSpan={2}>Sum</td><td>{check.forwardTotal ?? '—'} <span className="muted small">of {figures.openingOutstanding}</span></td></tr></tfoot>
                </table>
              </TableWrap>
              {check.message && <p role="alert" className="error">{check.message}</p>}
              <ErrorNote message={error} />
              <div className="form-actions">
                <button type="button" onClick={() => void confirm()} disabled={busy || !check.ok}>{busy ? 'Consolidating…' : 'Confirm and consolidate'}</button>
                <Link className="btn secondary" to="/loans">Cancel</Link>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  )
}
