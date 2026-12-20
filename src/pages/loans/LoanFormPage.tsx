import { useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { listCustomers } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { callCommand, newRequestId } from '../../lib/commandApi'
import { BUSINESS } from '../../config/business'
import { buildLoanSchedule, type BuiltSchedule } from '../../domain/loanSchedule'
import { validateScheduleLines } from '../../engine/scheduleEngine'
import { sumMoney } from '../../engine/financialEngine'
import { todayInBusinessZone } from '../../domain/businessDate'
import { BackLink, cleanMoneyInput, ErrorNote, Field, Loading, Money, PageHeader, TableWrap } from '../../components/ui'
import { useAuth } from '../../auth/AuthContext'
import { can } from '../../auth/roles'
import { CreditSummary } from '../credit/creditShared'
import type { LoanRow, RepaymentFrequency } from '../../types/database.types'

const FREQUENCY_LABEL: Record<string, string> = { daily: 'Daily', weekly: 'Weekly', two_weeks: 'Every 2 weeks', monthly: 'Monthly', other: 'Other (custom days or fixed dates)' }

export function LoanFormPage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { role } = useAuth()
  const { data: customers, loading } = useAsyncData(listCustomers, [])
  const requestId = useRef(newRequestId()) // stays the same across retries of THIS loan
  const today = todayInBusinessZone()
  const [v, setV] = useState({ customerId: params.get('customer') ?? '', loanAmount: '', interestAmount: '0', installments: '12', frequency: 'monthly' as RepaymentFrequency, customDays: '', fixedDates: '', startDate: today, issueDate: today, contactPerson: '', contactNumber: '' })
  const [preview, setPreview] = useState<BuiltSchedule | null>(null)
  const [dates, setDates] = useState<string[]>([])
  const [amounts, setAmounts] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => { setV({ ...v, [k]: e.target.value }); setPreview(null) }

  function buildPreview(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (!v.customerId) return setError('Select a customer.')
    try {
      const built = buildLoanSchedule({
        loanAmount: v.loanAmount || '0', interestAmount: v.interestAmount || '0', numberOfInstallments: Number(v.installments),
        repaymentFrequency: v.frequency, startDate: v.startDate,
        customFrequencyDays: v.frequency === 'other' && v.customDays ? Number(v.customDays) : undefined,
        monthlyPaymentDates: v.frequency === 'other' && v.fixedDates ? v.fixedDates.split(',').map((d) => Number(d.trim())).filter(Boolean) : undefined,
      })
      setPreview(built)
      setDates(built.dueDates)
      setAmounts(built.installmentAmounts)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not build the schedule.')
    }
  }

  const check = useMemo(() => (preview ? validateScheduleLines(dates.map((d, i) => ({ installmentNumber: i + 1, dueDate: d, installmentAmount: amounts[i] ?? '', locked: false })), preview.totalRepayment) : null), [preview, dates, amounts])

  async function confirm() {
    if (!preview || !check?.ok) return
    setError(null)
    setBusy(true)
    try {
      const { loan } = await callCommand<{ loan: LoanRow }>('createLoan', {
        requestId: requestId.current, customerId: v.customerId, loanAmount: v.loanAmount, interestAmount: v.interestAmount || '0',
        numberOfInstallments: Number(v.installments), repaymentFrequency: v.frequency, startDate: dates[0], loanIssueDate: v.issueDate,
        customFrequencyDays: v.frequency === 'other' && v.customDays ? Number(v.customDays) : undefined,
        monthlyPaymentDates: v.frequency === 'other' && v.fixedDates ? v.fixedDates.split(',').map((d) => Number(d.trim())).filter(Boolean) : undefined,
        contactPerson: v.contactPerson, contactNumber: v.contactNumber,
        scheduleOverride: { dueDates: dates, installmentAmounts: amounts },
      })
      navigate(`/loans/${loan.id}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the loan.')
    } finally {
      setBusy(false)
    }
  }

  if (loading) return <Loading />
  return (
    <div>
      <BackLink to="/loans">Loans</BackLink>
      <PageHeader title="New loan" subtitle="Enter the terms, preview the schedule, adjust if needed, then confirm." />
      <form className="card" onSubmit={buildPreview}>
        <div className="form-section-title" style={{ marginTop: 0 }}>Loan terms</div>
        <div className="form-grid">
          <Field label="Customer" htmlFor="customerId" required>
            <select id="customerId" value={v.customerId} onChange={set('customerId')} required>
              <option value="">Select…</option>
              {(customers ?? []).map((c) => <option key={c.id} value={c.id}>{c.name} ({c.customer_code})</option>)}
            </select>
          </Field>
          <Field label="Loan amount (₹)" htmlFor="loanAmount" required><input id="loanAmount" inputMode="decimal" value={v.loanAmount} onChange={(e) => { setV({ ...v, loanAmount: cleanMoneyInput(e.target.value) }); setPreview(null) }} required /></Field>
          <Field label="Interest amount (₹)" htmlFor="interestAmount" required hint="A flat amount for the whole loan, not a rate"><input id="interestAmount" inputMode="decimal" value={v.interestAmount} onChange={(e) => { setV({ ...v, interestAmount: cleanMoneyInput(e.target.value) }); setPreview(null) }} required /></Field>
          <Field label="Number of installments" htmlFor="installments" required><input id="installments" type="number" min={1} max={BUSINESS.limits.maxInstallments} value={v.installments} onChange={set('installments')} required /></Field>
          <Field label="Repayment frequency" htmlFor="frequency" required>
            <select id="frequency" value={v.frequency} onChange={set('frequency')}>
              {BUSINESS.offeredFrequencies.map((f) => <option key={f} value={f}>{FREQUENCY_LABEL[f]}</option>)}
            </select>
          </Field>
          {v.frequency === 'other' && <>
            <Field label="Every N days" htmlFor="customDays"><input id="customDays" type="number" min={1} value={v.customDays} onChange={set('customDays')} /></Field>
            <Field label="Or fixed dates of the month" htmlFor="fixedDates" hint="e.g. 5, 20 (overrides days)"><input id="fixedDates" value={v.fixedDates} onChange={set('fixedDates')} /></Field>
          </>}
          <Field label="Loan issue date" htmlFor="issueDate" required hint="The day the money was given"><input id="issueDate" type="date" value={v.issueDate} onChange={set('issueDate')} required /></Field>
          <Field label="First installment due" htmlFor="startDate" required><input id="startDate" type="date" value={v.startDate} onChange={set('startDate')} required /></Field>
        </div>
        {v.customerId && can(role, 'creditCheck', 'view') && <CreditSummary customerId={v.customerId} />}
        <div className="form-section-title">Contact for this loan</div>
        <div className="form-grid">
          <Field label="Contact person" htmlFor="contactPerson"><input id="contactPerson" value={v.contactPerson} onChange={set('contactPerson')} /></Field>
          <Field label="Contact number" htmlFor="contactNumber"><input id="contactNumber" inputMode="numeric" value={v.contactNumber} onChange={set('contactNumber')} pattern="\d{10}|" /></Field>
        </div>
        <ErrorNote message={preview ? null : error} />
        <div className="form-actions"><button type="submit">Preview schedule</button><Link className="btn secondary" to="/loans">Cancel</Link></div>
      </form>

      {preview && check && (
        <div className="card">
          <h2>Schedule preview</h2>
          <p className="report-summary">Total repayment: <strong><Money value={preview.totalRepayment} /></strong> · Schedule total: <strong>{check.scheduleTotal ? <Money value={check.scheduleTotal} /> : '—'}</strong></p>
          <TableWrap>
          <table className="table">
            <thead><tr><th>#</th><th>Due date</th><th>Amount (₹)</th></tr></thead>
            <tbody>
              {dates.map((d, i) => (
                <tr key={i}>
                  <td>{i + 1}</td>
                  <td><input aria-label={`Due date ${i + 1}`} type="date" value={d} onChange={(e) => setDates(dates.map((x, j) => (j === i ? e.target.value : x)))} /></td>
                  <td><input aria-label={`Amount ${i + 1}`} inputMode="decimal" value={amounts[i]} onChange={(e) => setAmounts(amounts.map((x, j) => (j === i ? cleanMoneyInput(e.target.value) : x)))} /></td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><td colSpan={2}>Sum</td><td>{check.scheduleTotal ?? sumMoney(amounts.filter(Boolean))}</td></tr></tfoot>
          </table>
          </TableWrap>
          {check.issues.map((i, k) => <p key={k} role="alert" className="error">{i.message}</p>)}
          <ErrorNote message={error} />
          <div className="form-actions">
            <button type="button" onClick={() => void confirm()} disabled={busy || !check.ok}>{busy ? 'Creating…' : 'Confirm and create loan'}</button>
            <Link className="btn secondary" to="/loans">Cancel</Link>
          </div>
        </div>
      )}
    </div>
  )
}
