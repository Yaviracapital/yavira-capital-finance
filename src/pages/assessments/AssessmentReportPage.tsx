import { useState, type ReactNode } from 'react'
import Decimal from 'decimal.js'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { getCreditAssessment } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { callCommand } from '../../lib/commandApi'
import { todayInBusinessZone } from '../../domain/businessDate'
import { BRAND } from '../../config/brand'
import { RECOMMENDATION_LABEL, RECOMMENDATIONS, SCORE_PARAMS, scoreSummary, type CreditAssessmentRow, type StoredStatement } from '../../domain/assessment/model'
import { forensicStatus } from '../../domain/assessment/snapshot'
import { DECISION_LABEL } from '../../domain/creditCheck'
import { BackLink, ErrorNote, Loading, PageHeader, useDialogs } from '../../components/ui'
import { loadCustomerCredit } from '../credit/creditShared'
import { DocStatusText, ProfileStatusText, RiskTag, dateLabel, lakh, monthLabel, periodLabel, rupees } from './assessmentShared'

type View = 'full' | 'summary'

function H({ n, children, note }: { n: string; children: ReactNode; note?: string }) {
  return <div className="ca-h"><h2><span>{n}</span> {children}</h2>{note && <span className="ca-h-note">{note}</span>}</div>
}

function Band({ a, kicker, title }: { a: CreditAssessmentRow; kicker: string; title: string }) {
  const s = a.statements
  const period = s.length ? `${dateLabel(s.map((x) => x.from).sort()[0])} – ${dateLabel(s.map((x) => x.to).sort().slice(-1)[0])}` : 'No statements read'
  return (
    <header className="ca-band">
      <div className="ca-band-top">
        <img src={BRAND.logo.onDark} alt={BRAND.name} height={40} />
        <span className="ca-conf">{kicker}</span>
      </div>
      <h1>{title}</h1>
      <div className="ca-band-grid">
        <div><span className="ca-k">Applicant</span><strong>{a.applicantName}</strong><span>{[a.appliedAs && `Applied as "${a.appliedAs}"`, a.constitution, a.address].filter(Boolean).join(' · ') || '—'}</span></div>
        <div><span className="ca-k">Business</span><strong>{a.businessNature || 'Not stated'}</strong><span>{a.partners ? `Owners: ${a.partners}` : 'Owners not documented'}</span></div>
        <div><span className="ca-k">Loan requested</span><strong>{a.loanAmount ? rupees(a.loanAmount) : 'Not stated'}</strong><span>{[a.tenure, a.purpose, a.security].filter(Boolean).join(' · ') || 'No amount, tenure or purpose given'}</span></div>
        <div><span className="ca-k">Period analysed / report date</span><strong>{dateLabel(a.reportDate)}</strong><span>{period}{s.length ? ` · ${s.length} statement${s.length === 1 ? '' : 's'}` : ''}</span></div>
      </div>
    </header>
  )
}

function Verdict({ a }: { a: CreditAssessmentRow }) {
  const sc = scoreSummary(a.scores)
  const fs = forensicStatus(a.documents)
  return (
    <div className="ca-verdict">
      <div><span className="ca-k">Recommendation</span><strong>{a.recommendation ? RECOMMENDATION_LABEL[a.recommendation] : 'Not decided'}</strong></div>
      <div><span className="ca-k">Credit score</span><strong>{sc.scorable ? `${sc.points} / 100` : 'NOT SCORABLE'}</strong><span>{sc.scorable ? '' : `${sc.points} points supported out of ${sc.supportedMax}`}</span></div>
      <div><span className="ca-k">Forensic status</span><strong>{fs.label}</strong><span>{fs.detail}</span></div>
    </div>
  )
}

function MonthlyTable({ s }: { s: StoredStatement }) {
  return (
    <div className="table-wrap">
      <table className="table ca-table">
        <thead><tr><th>Month</th><th className="num">Entries</th><th className="num">Credits</th><th className="num">Debits</th><th className="num">Cash in</th><th className="num">EMI / finance out</th><th className="num">Returns</th><th className="num">Lowest balance</th><th className="num">Month-end</th></tr></thead>
        <tbody>
          {s.months.map((m) => (
            <tr key={m.month}><td>{monthLabel(m.month)}</td><td className="num">{m.entries}</td><td className="num">{lakh(m.credits)}</td><td className="num">{lakh(m.debits)}</td><td className="num">{lakh(m.cashIn)}</td><td className="num">{lakh(m.emiOut)}</td><td className="num">{m.bounces || '–'}</td><td className="num">{lakh(m.minBalance)}</td><td className="num">{lakh(m.closing)}</td></tr>
          ))}
          <tr className="ca-total"><td>Total</td><td className="num">{s.entries}</td><td className="num">{lakh(s.totals.credits)}</td><td className="num">{lakh(s.totals.debits)}</td><td className="num">{lakh(s.totals.cashIn)}</td><td className="num">{lakh(s.totals.emiOut)}</td><td className="num">{s.bounces.total || '–'}</td><td className="num">{lakh(s.minBalance)}</td><td /></tr>
        </tbody>
      </table>
    </div>
  )
}

function Numbered({ title, items, empty = 'None recorded.' }: { title: string; items: string[]; empty?: string }) {
  return <div><h3 className="ca-sub">{title}</h3>{items.length ? <ol>{items.map((x, i) => <li key={i}>{x}</li>)}</ol> : <p className="muted">{empty}</p>}</div>
}

function Signatures({ a }: { a: CreditAssessmentRow }) {
  return (
    <div className="ca-sign">
      <div><strong>Prepared by</strong><span>{a.preparedBy || 'Credit Analyst'}</span></div>
      <div><strong>Reviewed by</strong><span>{a.reviewedBy || 'Credit Manager'}</span></div>
      <div><strong>Decision</strong><span>Sanctioning Authority</span></div>
    </div>
  )
}

function YaviraRecord({ customerId }: { customerId: string }) {
  const today = todayInBusinessZone()
  const { data, loading } = useAsyncData(() => loadCustomerCredit(customerId, today), [customerId, today])
  if (loading) return <p className="muted">Loading the repayment record…</p>
  if (!data) return <p className="muted">The linked customer was not found.</p>
  return (
    <div className="table-wrap">
      <table className="table ca-table ca-rows">
        <tbody>
          <tr><th>History grade</th><td>{data.grade}{data.score != null ? ` (${data.score} / 100)` : ''} · {DECISION_LABEL[data.decision]}</td></tr>
          <tr><th>Loans with Yavira</th><td>{data.loans.total} ({data.loans.active} active, {data.loans.closed} closed, {data.loans.overdue} overdue)</td></tr>
          <tr><th>On time</th><td>{data.onTimePercent ? `${data.onTimePercent}%` : '—'}{data.oldestOverdueDays ? ` · oldest overdue ${data.oldestOverdueDays} days` : ''}</td></tr>
          <tr><th>Outstanding / overdue</th><td>{rupees(data.outstanding)} / {rupees(data.overdue)}</td></tr>
          {data.reasons.length > 0 && <tr><th>Why</th><td>{data.reasons.join(' ')}</td></tr>}
        </tbody>
      </table>
      <p className="small"><Link className="no-print" to={`/credit-check/${customerId}`}>Open the full credit check</Link></p>
    </div>
  )
}

function FullReport({ a }: { a: CreditAssessmentRow }) {
  const sc = scoreSummary(a.scores)
  const s = a.statements
  const credits = s.reduce((x, y) => x.plus(y.totals.credits), new Decimal(0)).toFixed(2)
  const bounces = s.reduce((x, y) => x + y.bounces.total, 0)
  const missing = a.checklist.filter((c) => c.status === 'not_provided')
  return (
    <article className="ca-report">
      <Band a={a} kicker="Confidential · Credit Committee" title="Credit Assessment" />
      <section className="ca-sec">
        <H n="00" note="Figures from the statements as printed, not bank-confirmed">Executive summary</H>
        <div className="ca-tiles">
          <div><span className="ca-k">Bank statements</span><strong>{s.length}</strong><span>{s.map((x) => periodLabel(x)).join('; ') || 'None read'}</span></div>
          <div><span className="ca-k">Gross credits</span><strong>{s.length ? `₹${lakh(credits)} L` : '–'}</strong><span>Not income: loans, own-account and pass-through flows included</span></div>
          <div><span className="ca-k">Cash deposits ÷ credits</span><strong>{s.length ? s.map((x) => `${x.cashSharePct}%`).join(' / ') : '–'}</strong><span>Per statement</span></div>
          <div><span className="ca-k">Returned payments</span><strong>{s.length ? bounces : '–'}</strong><span>{s.length ? s.map((x) => `${x.bounces.emi} EMI, ${x.bounces.cheque} cheque`).join('; ') : 'No statements read'}</span></div>
        </div>
        <Verdict a={a} />
        {a.summary && <p className="ca-why"><strong>Why: </strong>{a.summary}</p>}
      </section>

      <section className="ca-sec">
        <H n="01" note="Each file opened and checked on the analyst's device">Document inventory</H>
        {a.documents.length ? (
          <div className="table-wrap"><table className="table ca-table"><thead><tr><th>ID</th><th>File</th><th>Type</th><th className="num">Pages</th><th>Result</th><th>Notes</th></tr></thead>
            <tbody>{a.documents.map((d, i) => <tr key={i}><td>D{i + 1}</td><td>{d.filename}</td><td>{d.kind}</td><td className="num">{d.pages ?? '–'}</td><td>{d.verdict}</td><td>{d.summary ?? ''}</td></tr>)}</tbody></table></div>
        ) : <p className="muted">No files were checked for this report.</p>}
        <h3 className="ca-sub">1B · Document checklist</h3>
        <div className="table-wrap"><table className="table ca-table"><thead><tr><th>Document</th><th>Status</th><th>Note</th></tr></thead>
          <tbody>{a.checklist.map((c, i) => <tr key={i}><td>{c.label}</td><td><DocStatusText status={c.status} /></td><td>{c.note}</td></tr>)}</tbody></table></div>
      </section>

      <section className="ca-sec">
        <H n="02" note="Only what the documents show · NOT VERIFIED where no source exists">Customer profile</H>
        <div className="table-wrap"><table className="table ca-table"><thead><tr><th>Item</th><th>Finding</th><th>Source / status</th></tr></thead>
          <tbody>{a.profile.map((p, i) => <tr key={i}><td><strong>{p.item}</strong></td><td>{p.finding || '—'}</td><td><ProfileStatusText status={p.status} />{p.source ? `: ${p.source}` : ''}</td></tr>)}</tbody></table></div>
        {a.background && <><h3 className="ca-sub">Company background</h3><p className="ca-para">{a.background}</p></>}
      </section>

      <section className="ca-sec">
        <H n="03" note="Tests run on every file">Statement and document authenticity checks</H>
        {a.documents.length ? a.documents.map((d, i) => {
          const auth = d.findings.filter((f) => f.type === 'authenticity')
          return (
            <div key={i} className="ca-auth">
              <strong>D{i + 1} · {d.filename}</strong> <span className={`badge ${auth.some((f) => f.level === 'high') ? 'badge-bad' : auth.some((f) => f.level === 'medium') ? 'badge-warn' : 'badge-ok'}`}>{auth.some((f) => f.level !== 'low') ? 'FLAGGED' : 'PASS'}</span>
              {auth.length > 0 && <ul>{auth.map((f, j) => <li key={j}><span className="ca-lvl">{f.level === 'high' ? 'P1' : f.level === 'medium' ? 'P2' : 'Note'}</span> {f.title}</li>)}</ul>}
            </div>
          )
        }) : <p className="muted">No files were checked.</p>}
        <p className="small muted">Passing these tests does not make the content of the transactions genuine. A statement obtained directly from the bank or through the Account Aggregator is still advised.</p>
      </section>

      <section className="ca-sec">
        <H n="04" note="₹ lakh · from the statements · credits are not income">Bank statement analysis</H>
        {s.length ? s.map((x, i) => (
          <div key={i} className="ca-stmt">
            <h3 className="ca-sub">{x.filename} · {periodLabel(x)} · {x.entries} entries</h3>
            <MonthlyTable s={x} />
            <div className="ca-two">
              <div><h4>Largest payers (credits)</h4><ol>{x.topPayers.map((p, j) => <li key={j}>{p.name}: {rupees(p.amount)} ({p.count})</li>)}</ol><p className="small">Top 3 = {x.top3PayerSharePct}% of credits</p></div>
              <div><h4>Largest payees (debits)</h4><ol>{x.topPayees.map((p, j) => <li key={j}>{p.name}: {rupees(p.amount)} ({p.count})</li>)}</ol></div>
            </div>
            <p className="small">Average credits {rupees(x.avgMonthlyCredits)} a month · cash deposits {x.cashSharePct}% of credits · lowest balance {rupees(x.minBalance)} · average month-end balance {rupees(x.avgMonthEndBalance)} · returns {x.bounces.total} (bank charges for returns: {x.bounces.charges}){x.financeFlows.length ? ` · finance / chit flows: ${x.financeFlows.map((p) => `${p.name} ${rupees(p.amount)}`).join(', ')}` : ''}</p>
          </div>
        )) : <p className="muted">No statement could be read entry by entry.</p>}
      </section>

      {a.customerId && (
        <section className="ca-sec">
          <H n="05" note="From this app's own loan records">Repayment record with {BRAND.name}</H>
          <YaviraRecord customerId={a.customerId} />
        </section>
      )}

      <section className="ca-sec">
        <H n="06" note="None counts as disclosed until a bureau report and lender confirmations are seen">Existing loans and liabilities</H>
        {a.liabilities.length ? (
          <div className="table-wrap"><table className="table ca-table"><thead><tr><th>Lender</th><th>Loan amount</th><th>Outstanding</th><th>EMI / instalment</th><th>Frequency</th><th>Evidence</th></tr></thead>
            <tbody>{a.liabilities.map((l, i) => <tr key={i}><td><strong>{l.lender}</strong></td><td>{l.amount}</td><td>{l.outstanding}</td><td>{l.emi}</td><td>{l.frequency}</td><td>{l.evidence}</td></tr>)}</tbody></table></div>
        ) : <p className="muted">None recorded.</p>}
      </section>

      <section className="ca-sec">
        <H n="07">Observations and risk factors</H>
        <div className="ca-two">
          <div className="ca-pos"><h4>Positive observations</h4>{a.positives.length ? <ul>{a.positives.map((x, i) => <li key={i}>{x}</li>)}</ul> : <p className="muted">None recorded.</p>}</div>
          <div className="ca-neg"><h4>Negative observations and risks</h4>{a.negatives.length ? <ul>{a.negatives.map((x, i) => <li key={i}>{x}</li>)}</ul> : <p className="muted">None recorded.</p>}</div>
        </div>
        {a.risks.length > 0 && <div className="table-wrap"><table className="table ca-table"><thead><tr><th>Risk factor</th><th>Risk</th></tr></thead><tbody>{a.risks.map((r, i) => <tr key={i}><td>{r.factor}</td><td><RiskTag level={r.level} /></td></tr>)}</tbody></table></div>}
      </section>

      <section className="ca-sec">
        <H n="08" note="Points only where verified evidence supports them">Internal preliminary credit score</H>
        <div className="table-wrap"><table className="table ca-table"><thead><tr><th>Category</th><th className="num">Max</th><th className="num">Points</th><th>Evidence and reason</th><th className="num">Indicative only</th></tr></thead>
          <tbody>
            {SCORE_PARAMS.map((p) => { const x = a.scores[p.key]; return <tr key={p.key}><td>{p.label}</td><td className="num">{p.max}</td><td className="num">{x.points == null ? <span className="badge badge-muted">NOT SCORABLE</span> : x.points}</td><td>{x.basis}</td><td className="num">{x.points == null && x.indicative != null ? x.indicative : '–'}</td></tr> })}
            <tr className="ca-total"><td>Total</td><td className="num">100</td><td className="num">{sc.scorable ? sc.points : 'NOT SCORABLE'}</td><td>{sc.scorable ? '' : `${sc.points} points supported out of the ${sc.supportedMax} that the evidence allows`}</td><td className="num">{sc.indicativeMax ? `${sc.indicative} / ${sc.indicativeMax}` : '–'}</td></tr>
          </tbody></table></div>
        <p className="small muted">The indicative column shows where the documents point for headings that cannot be scored. It is not added up as a score.</p>
      </section>

      <section className="ca-sec ca-final">
        <H n="09">Final credit committee recommendation</H>
        <div className="ca-rec">
          <div className="ca-rec-box">
            <span className="ca-k">Recommendation</span>
            <strong>{a.recommendation ? RECOMMENDATION_LABEL[a.recommendation] : 'Not decided'}</strong>
            <ul className="ca-checks">{RECOMMENDATIONS.map((r, i) => <li key={r} className={a.recommendation === r ? 'on' : ''}>{i + 1} · {RECOMMENDATION_LABEL[r]}</li>)}</ul>
          </div>
          <div className="ca-rec-why">
            <span className="ca-k">Top reasons</span>
            {a.reasons.length ? <ul>{a.reasons.map((x, i) => <li key={i}>{x}</li>)}</ul> : <p>{a.summary || '—'}</p>}
            <p className="small">No fraud is alleged. Findings are indicators to verify with the borrower and the banks.</p>
          </div>
        </div>
        <div className="ca-two">
          <Numbered title="A · Documents still required" items={a.documentsRequired.length ? a.documentsRequired : missing.map((m) => m.label)} />
          <Numbered title="B · Questions for the customer" items={a.questions} />
          <Numbered title="C · Verification before any sanction" items={a.verifications} />
        </div>
        <Signatures a={a} />
      </section>
    </article>
  )
}

function ManagementSummary({ a }: { a: CreditAssessmentRow }) {
  const missing = a.checklist.filter((c) => c.status === 'not_provided' || c.status === 'partial')
  const sc = scoreSummary(a.scores)
  return (
    <article className="ca-report ca-summary">
      <Band a={a} kicker="Management summary · Confidential" title={`${a.applicantName} · Credit Assessment Summary`} />
      <div className="ca-rec">
        <div className="ca-rec-box">
          <span className="ca-k">Final recommendation</span>
          <strong>{a.recommendation ? RECOMMENDATION_LABEL[a.recommendation] : 'Not decided'}</strong>
          <span>Credit score: {sc.scorable ? `${sc.points} / 100` : 'NOT SCORABLE'} · Forensic status: {forensicStatus(a.documents).label}</span>
        </div>
        <div className="ca-rec-why"><p><strong>Why: </strong>{a.summary || (a.reasons.join(' ') || '—')}</p></div>
      </div>
      <section className="ca-sec">
        <H n="01" note={`${a.documents.length} files checked`}>Available bank statements</H>
        {a.statements.length ? (
          <div className="table-wrap"><table className="table ca-table"><thead><tr><th>Statement</th><th>Period</th><th>Status</th></tr></thead>
            <tbody>{a.statements.map((s, i) => { const d = a.documents.find((x) => x.filename === s.filename); return <tr key={i}><td><strong>{s.filename}</strong></td><td>{periodLabel(s)} · {s.entries} entries</td><td>{d ? d.verdict : '—'}{d && d.findings.filter((f) => f.type === 'authenticity' && f.level !== 'low').length ? `: ${d.findings.filter((f) => f.type === 'authenticity' && f.level !== 'low').map((f) => f.title).join('; ')}` : ''}</td></tr> })}</tbody></table></div>
        ) : <p className="muted">No statement was read.</p>}
      </section>
      {a.statements.length > 0 && (
        <section className="ca-sec">
          <H n="02" note="₹ lakh · from the statements · not income">Monthly credits, debt service and balances</H>
          {a.statements.map((s, i) => <div key={i}>{a.statements.length > 1 && <h3 className="ca-sub">{s.filename}</h3>}<MonthlyTable s={s} /></div>)}
        </section>
      )}
      <div className="ca-two">
        <div className="ca-box"><h4>Liabilities seen</h4>{a.liabilities.length ? <table className="ca-kv"><tbody>{a.liabilities.map((l, i) => <tr key={i}><td>{l.lender}</td><td>{[l.outstanding || l.amount, l.emi && `EMI ${l.emi}`].filter(Boolean).join(' · ')}</td></tr>)}</tbody></table> : <p className="muted">None recorded.</p>}</div>
        <div className="ca-box"><h4>Major risk factors</h4>{a.risks.length ? <table className="ca-kv"><tbody>{a.risks.slice(0, 8).map((r, i) => <tr key={i}><td>{r.factor}</td><td><RiskTag level={r.level} /></td></tr>)}</tbody></table> : <p className="muted">None recorded.</p>}</div>
        <div className="ca-box"><h4>Missing documents</h4><p>{missing.map((m) => m.label).join(' · ') || 'None'}</p></div>
        <div className="ca-box"><h4>Verification before any sanction</h4>{a.verifications.length ? <ol>{a.verifications.slice(0, 6).map((v, i) => <li key={i}>{v}</li>)}</ol> : <p className="muted">None recorded.</p>}</div>
      </div>
    </article>
  )
}

/** A saved credit assessment, as the full report or the one-page management summary. Print either to PDF. */
export function AssessmentReportPage() {
  const { id = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const view: View = params.get('view') === 'summary' ? 'summary' : 'full'
  const navigate = useNavigate()
  const dialogs = useDialogs()
  const [actionError, setActionError] = useState<string | null>(null)
  const { data: a, error, loading } = useAsyncData(() => getCreditAssessment(id), [id])
  if (loading) return <Loading />
  if (!a) return <><BackLink to="/credit-assessments">Credit assessments</BackLink><ErrorNote message={error ?? 'This report was not found.'} /></>

  async function archive() {
    if (!(await dialogs.confirm({ title: 'Archive this report?', message: 'It will no longer be listed. It is kept in the backup and the audit log.', confirmLabel: 'Archive', danger: true }))) return
    try { await callCommand('archiveCreditAssessment', { assessmentId: id }); navigate('/credit-assessments') } catch (e) { setActionError((e as Error).message) }
  }

  return (
    <>
      <div className="no-print">
        <BackLink to="/credit-assessments">Credit assessments</BackLink>
        <PageHeader title={a.applicantName} subtitle={`${a.status === 'final' ? 'Final' : 'Draft'} · version ${a.version} · updated ${dateLabel(a.updated_at.slice(0, 10))} by ${a.updated_by_name}`}
          actions={<>
            <Link className="btn secondary" to={`/credit-assessments/${id}/edit`}>Edit</Link>
            <button type="button" onClick={() => window.print()}>Print / save as PDF</button>
            <button type="button" className="secondary" onClick={archive}>Archive</button>
          </>} />
        <div className="segmented" role="tablist" aria-label="Report layout" style={{ marginBottom: '1.1rem' }}>
          <button type="button" role="tab" aria-selected={view === 'full'} className={view === 'full' ? 'active' : ''} onClick={() => setParams({})}>Credit assessment</button>
          <button type="button" role="tab" aria-selected={view === 'summary'} className={view === 'summary' ? 'active' : ''} onClick={() => setParams({ view: 'summary' })}>Management summary</button>
        </div>
        <ErrorNote message={actionError} />
      </div>
      {view === 'full' ? <FullReport a={a} /> : <ManagementSummary a={a} />}
      <footer className="ca-foot">{BRAND.name.toUpperCase()} | CONFIDENTIAL · {view === 'full' ? 'Credit Assessment' : 'Management Summary'} · {a.applicantName}</footer>
    </>
  )
}
