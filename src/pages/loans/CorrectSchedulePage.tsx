import { useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { getLoan, listInstallments } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { callCommand, newRequestId } from '../../lib/commandApi'
import { validateScheduleLines } from '../../engine/scheduleEngine'
import { isInstallmentLocked } from '../../engine/scheduleEngine'
import { sumMoney } from '../../engine/financialEngine'
import { BackLink, cleanMoneyInput, ErrorNote, Loading, Money, PageHeader, TableEmpty, TableWrap } from '../../components/ui'
import { formatDateDMY } from '../../utils/date'
import type { LoanInstallmentRow, LoanRow } from '../../types/database.types'

interface Row {
  key: string
  id: string | null
  date: string
  amount: string
}

export function CorrectSchedulePage() {
  const { id = '' } = useParams()
  const { data, loading } = useAsyncData(async () => {
    const loan = await getLoan(id)
    return loan ? { loan, installments: await listInstallments(id) } : undefined
  }, [id])
  if (loading) return <Loading />
  if (!data) return <div className="card"><ErrorNote message="Loan not found." /><BackLink to="/loans">Loans</BackLink></div>
  return <Editor loan={data.loan} installments={data.installments} />
}

function Editor({ loan, installments }: { loan: LoanRow; installments: LoanInstallmentRow[] }) {
  const navigate = useNavigate()
  const requestId = useRef(newRequestId()) // one id per attempt: a retry can never apply the change twice
  const locked = installments.filter(isInstallmentLocked)
  const [rows, setRows] = useState<Row[]>(() => installments.filter((i) => !isInstallmentLocked(i)).map((i) => ({ key: i.id, id: i.id, date: i.due_date, amount: i.installment_amount })))
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // The schedule as it would be: fixed rows + your rows, ordered by date and numbered, checked with the same engine the server uses.
  const preview = useMemo(() => {
    const all = [
      ...locked.map((i) => ({ date: i.due_date, amount: i.installment_amount, locked: true })),
      ...rows.map((r) => ({ date: r.date, amount: r.amount || '', locked: false })),
    ].sort((a, b) => a.date.localeCompare(b.date) || (a.locked ? -1 : 1) - (b.locked ? -1 : 1))
    const lines = all.map((l, i) => ({ installmentNumber: i + 1, dueDate: l.date, installmentAmount: l.amount, locked: l.locked }))
    return { all, check: validateScheduleLines(lines, loan.total_repayment) }
  }, [locked, rows, loan.total_repayment])

  const setRow = (key: string, patch: Partial<Row>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  const penalised = (rowId: string | null) => installments.find((i) => i.id === rowId && Number(i.penalty_amount ?? 0) > 0)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      await callCommand('correctLoanSchedule', {
        requestId: requestId.current, loanId: loan.id, baseVersion: loan.schedule_version ?? 1, reason,
        lines: rows.map((r) => ({ installmentId: r.id, dueDate: r.date, amount: r.amount })),
      })
      navigate(`/loans/${loan.id}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the change.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit}>
      <BackLink to={`/loans/${loan.id}`}>{loan.loan_code}</BackLink>
      <PageHeader title={`Correct schedule — ${loan.loan_code}`} subtitle="Change dates and amounts of installments that have no payment yet. The total must stay exactly the same." />

      <section className="card">
        <h2>Fixed — already paid or part-paid</h2>
        {locked.length === 0 ? <p className="muted">None yet: every installment can be changed.</p> : (
          <TableWrap><table className="table">
            <thead><tr><th>Due</th><th className="num">Amount</th><th className="num">Paid</th></tr></thead>
            <tbody>{locked.map((i) => <tr key={i.id}><td>{formatDateDMY(i.due_date)}</td><td className="num"><Money value={i.installment_amount} /></td><td className="num"><Money value={i.amount_paid} /></td></tr>)}</tbody>
          </table></TableWrap>
        )}
      </section>

      <section className="card">
        <h2>Installments you can change</h2>
        <TableWrap><table className="table">
          <thead><tr><th>Due date</th><th>Amount (₹)</th><th /></tr></thead>
          <tbody>
            {rows.map((r, idx) => (
              <tr key={r.key}>
                <td><input aria-label={`Due date ${idx + 1}`} type="date" value={r.date} onChange={(e) => setRow(r.key, { date: e.target.value })} required /></td>
                <td><input aria-label={`Amount ${idx + 1}`} inputMode="decimal" value={r.amount} onChange={(e) => setRow(r.key, { amount: cleanMoneyInput(e.target.value) })} required /></td>
                <td>
                  <button type="button" className="secondary btn-sm" disabled={Boolean(penalised(r.id))} title={penalised(r.id) ? 'Clear its penalty first' : undefined} onClick={() => setRows(rows.filter((x) => x.key !== r.key))}>Remove</button>
                </td>
              </tr>
            ))}
            {rows.length === 0 && <TableEmpty colSpan={3} icon="calendar" title="No installments left to schedule">Add one below.</TableEmpty>}
          </tbody>
        </table></TableWrap>
        <button type="button" className="secondary" onClick={() => setRows([...rows, { key: `new-${rows.length}-${Date.now()}`, id: null, date: '', amount: '' }])}>Add installment</button>
      </section>

      <section className="card" aria-label="Resulting schedule">
        <h2>Result</h2>
        <p className="report-summary">
          {preview.all.length} installments · schedule total <strong><Money value={sumMoney(preview.all.map((l) => l.amount).filter((a) => /^\d+(\.\d{1,2})?$/.test(a)))} /></strong> · required <strong><Money value={loan.total_repayment} /></strong>
          {preview.check.difference && Number(preview.check.difference) !== 0 && <span className="error"> · difference ₹{preview.check.difference}</span>}
        </p>
        {preview.check.issues.map((i, k) => <p key={k} role="alert" className="error">{i.message}</p>)}
        <label htmlFor="reason">Reason for the change<span className="req" aria-hidden="true">*</span></label>
        <input id="reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Customer asked to move the 2nd and 3rd installments" required minLength={3} maxLength={300} />
        <ErrorNote message={error} />
        <div className="form-actions" style={{ marginTop: '0.8rem' }}>
          <button type="submit" disabled={busy || !preview.check.ok || reason.trim().length < 3}>{busy ? 'Saving…' : 'Save corrected schedule'}</button>
          <Link className="btn secondary" to={`/loans/${loan.id}`}>Cancel</Link>
        </div>
        <p className="muted small">The old schedule is kept in the loan's history. No money moves.</p>
      </section>
    </form>
  )
}
