import { useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { getBusinessProfile, getCustomer, getLoan, listInstallments } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { todayInBusinessZone } from '../../domain/businessDate'
import { buildEmiSchedule, cadenceLabel, dueRuleText, type EmiSchedule } from '../../domain/emiSchedule'
import { BackLink, ErrorNote, Field, Loading, PageHeader, TableWrap } from '../../components/ui'
import { BRAND } from '../../config/brand'
import { formatINRWhole } from '../../utils/currency'
import type { CustomerRow, LoanInstallmentRow, LoanRow } from '../../types/database.types'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const day = (iso: string) => Number(iso.slice(8, 10))
const mon = (iso: string) => MONTHS[Number(iso.slice(5, 7)) - 1]
const yr = (iso: string) => iso.slice(0, 4)
const longDate = (iso: string) => `${day(iso)} ${mon(iso)} ${yr(iso)}`
const rs = (v: string) => formatINRWhole(v)
/** Row colours for runs of equal EMIs, in brand order. Only used when a schedule has at most this many runs. */
const BAND_TONES = ['plum', 'marigold', 'tulsi', 'terracotta'] as const

interface Details {
  copy: string
  borrower: string
  borrowerLine: string
  business: string
  businessLine: string
  loanRef: string
  scheduleDate: string
  terms: string
  showPaid: boolean
}

function defaultDetails(loan: LoanRow, customer: CustomerRow | undefined, schedule: EmiSchedule, today: string): Details {
  const rule = dueRuleText(schedule, loan.repayment_frequency, loan.custom_frequency_days)
  return {
    copy: 'Borrower copy',
    borrower: customer?.name ?? '',
    borrowerLine: [customer?.address, customer?.area, customer?.district].filter(Boolean).join(', '),
    business: '',
    businessLine: customer?.occupation ?? '',
    loanRef: loan.loan_code,
    scheduleDate: today,
    terms: [
      rule === 'Due on the dates listed' ? 'EMIs are due on the dates listed in this schedule.' : `EMIs are ${rule.replace(/^Due/, 'due')}, as listed in this schedule.`,
      'If an EMI is not paid within 3 days after its due date, separate interest will be charged on the overdue amount.',
    ].join('\n'),
    showPaid: false,
  }
}

/** A printable EMI repayment schedule for one loan, laid out as the Yavira borrower copy. Reads the loan's own instalments; saves nothing. */
export function EmiSchedulePage() {
  const { id = '' } = useParams()
  const today = todayInBusinessZone()
  const { data, error, loading } = useAsyncData(async () => {
    const loan = await getLoan(id)
    if (!loan) return undefined
    const [installments, customer, profile] = await Promise.all([listInstallments(id), getCustomer(loan.customer_id), getBusinessProfile()])
    return { loan, installments, customer, profile }
  }, [id])
  const schedule = useMemo(() => (data ? buildEmiSchedule(data.installments) : null), [data])

  if (loading) return <Loading />
  if (error || !data || !schedule) return <div className="card"><ErrorNote message={error ?? 'Loan not found.'} /><BackLink to="/loans">Loans</BackLink></div>
  return <EmiScheduleView key={data.loan.id} loan={data.loan} customer={data.customer} installments={data.installments} schedule={schedule} today={today} firmName={data.profile?.display_name || BRAND.name} />
}

function EmiScheduleView({ loan, customer, installments, schedule, today, firmName }: { loan: LoanRow; customer: CustomerRow | undefined; installments: LoanInstallmentRow[]; schedule: EmiSchedule; today: string; firmName: string }) {
  const [d, setD] = useState<Details>(() => defaultDetails(loan, customer, schedule, today))
  const set = <K extends keyof Details>(k: K, v: Details[K]) => setD((x) => ({ ...x, [k]: v }))
  const paidOn = new Map(installments.filter((i) => i.status === 'paid' && i.payment_date).map((i) => [i.installment_number, i.payment_date as string]))
  const { lines, bands, total, firstDue, lastDue, months } = schedule
  const coloured = bands.length > 1 && bands.length <= BAND_TONES.length
  const n = lines.length
  const period = firstDue && lastDue
    ? (yr(firstDue) === yr(lastDue) ? `${mon(firstDue)} – ${mon(lastDue)} ${yr(lastDue)}` : `${mon(firstDue)} ${yr(firstDue)} – ${mon(lastDue)} ${yr(lastDue)}`)
    : '—'
  const terms = d.terms.split('\n').map((t) => t.trim()).filter(Boolean)
  const signName = d.borrower.replace(/^(mr|mrs|ms|miss|dr|shri|smt)\.?\s+/i, '')
  const footerWho = [d.business, signName].filter(Boolean).join(' · ')

  return (
    <div>
      <div className="no-print"><BackLink to={`/loans/${loan.id}`}>{loan.loan_code}</BackLink></div>
      <div className="no-print">
        <PageHeader
          title="EMI schedule"
          subtitle="Check the details below, then print or save as PDF. Changes here are for this printout only and are not saved."
          actions={<button type="button" className="no-print" onClick={() => window.print()} disabled={n === 0}>Print / save PDF</button>}
        />
      </div>
      <section className="card no-print emi-edit" aria-label="Printout details">
        <div className="form-grid">
          <Field label="Copy" htmlFor="emiCopy">
            <select id="emiCopy" value={d.copy} onChange={(e) => set('copy', e.target.value)}>
              <option>Borrower copy</option><option>Office copy</option>
            </select>
          </Field>
          <Field label="Borrower name (add Mr. / Mrs. if you want)" htmlFor="emiBorrower"><input id="emiBorrower" value={d.borrower} onChange={(e) => set('borrower', e.target.value)} /></Field>
          <Field label="Borrower details (relation, address)" htmlFor="emiBorrowerLine"><input id="emiBorrowerLine" value={d.borrowerLine} onChange={(e) => set('borrowerLine', e.target.value)} /></Field>
          <Field label="Business name" htmlFor="emiBusiness"><input id="emiBusiness" value={d.business} onChange={(e) => set('business', e.target.value)} placeholder="Leave blank to leave it off" /></Field>
          <Field label="Business details (trade, place)" htmlFor="emiBusinessLine"><input id="emiBusinessLine" value={d.businessLine} onChange={(e) => set('businessLine', e.target.value)} /></Field>
          <Field label="Loan ref" htmlFor="emiRef"><input id="emiRef" value={d.loanRef} onChange={(e) => set('loanRef', e.target.value)} /></Field>
          <Field label="Schedule date" htmlFor="emiDate"><input id="emiDate" type="date" value={d.scheduleDate} onChange={(e) => set('scheduleDate', e.target.value)} /></Field>
        </div>
        <Field label="Terms (one per line)" htmlFor="emiTerms"><textarea id="emiTerms" rows={3} value={d.terms} onChange={(e) => set('terms', e.target.value)} /></Field>
        <label className="checkbox-row"><input type="checkbox" checked={d.showPaid} onChange={(e) => set('showPaid', e.target.checked)} /> Fill in “Paid on” for instalments already paid</label>
      </section>

      {n === 0 ? <div className="card"><ErrorNote message="This loan has no instalments to print." /></div> : (
        <article className="ca-report emi-report" aria-label={`EMI schedule for ${loan.loan_code}`}>
          <header className="ca-band">
            <div className="ca-band-top">
              <img src={BRAND.logo.onDark} alt={BRAND.name} height={40} />
              <span className="ca-conf">{d.copy}</span>
            </div>
            <span className="ca-k emi-eyebrow">Loan repayment · {cadenceLabel(schedule, loan.repayment_frequency)}</span>
            <h1>EMI Repayment Schedule</h1>
            <div className="ca-band-grid">
              <div><span className="ca-k">Borrower</span><strong>{d.borrower || '—'}</strong>{d.borrowerLine && <span>{d.borrowerLine}</span>}</div>
              {(d.business || d.businessLine)
                ? <div><span className="ca-k">Business</span><strong>{d.business || '—'}</strong>{d.businessLine && <span>{d.businessLine}</span>}</div>
                : <div><span className="ca-k">Loan amount</span><strong>{rs(loan.loan_amount)}</strong><span>Issued {longDate(loan.loan_issue_date)}</span></div>}
              <div><span className="ca-k">Repayment period</span><strong>{period}</strong><span>{months} month{months === 1 ? '' : 's'} · {n} instalment{n === 1 ? '' : 's'}</span></div>
              <div><span className="ca-k">Schedule date</span><strong>{d.scheduleDate ? longDate(d.scheduleDate) : '—'}</strong><span>Loan ref: {d.loanRef || '____________'}</span></div>
            </div>
          </header>

          <section className="ca-sec">
            <div className="ca-h"><h2><span>01</span>Summary</h2><span className="ca-h-note">All amounts in ₹</span></div>
            <div className="ca-tiles">
              <div><span className="ca-k">Total repayable</span><strong>{rs(total)}</strong><span>Sum of all {n} instalments</span></div>
              <div><span className="ca-k">Instalments</span><strong>{n}</strong><span>{dueRuleText(schedule, loan.repayment_frequency, loan.custom_frequency_days)}</span></div>
              <div>
                <span className="ca-k">EMI amount</span>
                {bands.length <= 2
                  ? <strong>{rs(bands[0].amount)}{bands[1] && <small className="emi-alt"> / {rs(bands[1].amount)}</small>}</strong>
                  : <strong>Varies</strong>}
                {bands.length > 1 && bands.slice(0, 4).map((b) => <span key={b.from} className="emi-band-line">EMI {b.from === b.to ? b.from : `${b.from}–${b.to}`}: {rs(b.amount)} ({rs(b.subtotal)})</span>)}
                {bands.length > 4 && <span className="emi-band-line">and {bands.length - 4} more</span>}
              </div>
              <div><span className="ca-k">First / last due</span><strong className="emi-ok">{firstDue && `${day(firstDue)} ${mon(firstDue)}`} → {lastDue && `${day(lastDue)} ${mon(lastDue)}`}</strong><span>{lastDue && yr(lastDue)} · last EMI closes the loan</span></div>
            </div>
          </section>

          <section className="ca-sec">
            <div className="ca-h">
              <h2><span>02</span>Instalment schedule</h2>
              {coloured && <span className="emi-legend">{bands.map((b, i) => <span key={b.from}><i className={`emi-sw emi-${BAND_TONES[i]}`} />{rs(b.amount)} EMIs</span>)}</span>}
            </div>
            <TableWrap>
              <table className="table ca-table emi-table">
                <thead><tr><th>No.</th><th>Due date</th><th>Day</th><th className="num">EMI</th><th className="num">Total paid</th><th>Paid on</th><th>Sign</th></tr></thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.number} className={coloured ? `emi-row emi-${BAND_TONES[l.band]}` : 'emi-row'}>
                      <td className="emi-no">{String(l.number).padStart(2, '0')}</td>
                      <td>{longDate(l.dueDate)}</td>
                      <td className="emi-day">{l.day}</td>
                      <td className="num"><strong>{rs(l.amount)}</strong></td>
                      <td className="num">{rs(l.runningTotal)}</td>
                      <td>{d.showPaid && paidOn.has(l.number) ? longDate(paidOn.get(l.number)!) : ''}</td>
                      <td />
                    </tr>
                  ))}
                  <tr className="ca-total"><td /><td colSpan={2}>Total · {n} instalments</td><td className="num">{rs(total)}</td><td className="num">{rs(total)}</td><td /><td /></tr>
                </tbody>
              </table>
            </TableWrap>
          </section>

          <section className="ca-sec">
            <div className="emi-foot-boxes">
              <div className="ca-box">
                <span className="ca-k emi-box-k">Terms</span>
                <ul>{terms.map((t, i) => <li key={i}>{t}</li>)}</ul>
              </div>
              <div className="ca-box">
                <span className="ca-k emi-box-k">Acknowledgement</span>
                <p>I have read and accept this repayment schedule.</p>
                <div className="emi-sign">
                  <div><strong>{signName || 'Borrower'}</strong><span>Borrower{d.business ? ` · ${d.business}` : ''}</span></div>
                  <div><strong>For {firmName}</strong><span>Authorised signatory</span></div>
                </div>
              </div>
            </div>
          </section>
          <footer className="emi-page-foot"><strong>{firmName.toUpperCase()}</strong><span>EMI Schedule{footerWho ? ` · ${footerWho}` : ''}</span><span>{loan.loan_code}</span></footer>
        </article>
      )}
    </div>
  )
}
