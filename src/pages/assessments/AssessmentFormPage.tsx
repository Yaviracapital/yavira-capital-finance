import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { getCreditAssessment, listCustomers } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { callCommand, newRequestId } from '../../lib/commandApi'
import { loadPdfJs } from '../../lib/pdfjs'
import { todayInBusinessZone } from '../../domain/businessDate'
import { finaliseReports, isoToMs } from '../../domain/forensics/engine'
import { checkDocument } from '../../domain/forensics/readDocument'
import { analyseReports } from '../../domain/assessment/statementAnalysis'
import { suggestedObservations, suggestedRisks, toStoredDocument, toStoredStatement } from '../../domain/assessment/snapshot'
import {
  DOC_STATUS_LABEL, PROFILE_STATUS_LABEL, RECOMMENDATION_LABEL, RECOMMENDATIONS, SCORE_PARAMS, emptyAssessment, finalProblems, normaliseAssessment, scoreSummary,
  type CreditAssessment, type CreditAssessmentRow, type DocStatus, type ProfileStatus, type RiskLevel, type ScoreKey,
} from '../../domain/assessment/model'
import { Alert, BackLink, ErrorNote, Field, Loading, PageHeader, cleanMoneyInput } from '../../components/ui'
import { dateLabel, periodLabel, RiskTag } from './assessmentShared'

const LEVELS: RiskLevel[] = ['HIGH', 'MEDIUM', 'LOW']

/** One entry per line in a textarea. */
function LinesField({ id, label, hint, value, onChange, rows = 4 }: { id: string; label: string; hint?: string; value: string[]; onChange: (v: string[]) => void; rows?: number }) {
  const [text, setText] = useState(value.join('\n'))
  useEffect(() => { if (text.split('\n').map((s) => s.trim()).filter(Boolean).join('\n') !== value.join('\n')) setText(value.join('\n')) }, [value]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Field label={label} htmlFor={id} hint={hint ?? 'One per line'}>
      <textarea id={id} rows={rows} value={text} onChange={(e) => { setText(e.target.value); onChange(e.target.value.split('\n').map((s) => s.trim()).filter(Boolean)) }} />
    </Field>
  )
}

function Section({ n, title, note, children }: { n: string; title: string; note?: string; children: ReactNode }) {
  return (
    <section className="card ca-form-section">
      <h2><span className="ca-num">{n}</span> {title}</h2>
      {note && <p className="muted small">{note}</p>}
      {children}
    </section>
  )
}

/** Create or edit a credit assessment report (DB_Admin). Files are read on this device; only figures and findings are saved. */
export function AssessmentFormPage() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const today = todayInBusinessZone()
  const { data: customers } = useAsyncData(listCustomers, [])
  const { data: existing, error: loadError, loading } = useAsyncData(async () => (id ? (await getCreditAssessment(id)) ?? null : null), [id])
  const [a, setA] = useState<CreditAssessment | null>(null)
  const [files, setFiles] = useState<File[]>([])
  const [passwords, setPasswords] = useState('')
  const [checking, setChecking] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const requestId = useRef(newRequestId())

  useEffect(() => {
    if (loading || a) return
    if (id && existing) { const { ...copy } = existing as CreditAssessmentRow; setA(copy) }
    else if (!id) {
      const fresh = emptyAssessment(today)
      const cid = params.get('customer')
      setA(cid ? { ...fresh, customerId: cid } : fresh)
    }
  }, [loading, existing, id, a, params, today])

  // Pre-fill the applicant from a linked customer the first time it is chosen.
  useEffect(() => {
    if (!a || !a.customerId || a.applicantName || !customers) return
    const c = customers.find((x) => x.id === a.customerId)
    if (c) setA({ ...a, applicantName: c.name, address: a.address || [c.address, c.area, c.district].filter(Boolean).join(', ') })
  }, [a, customers])

  if (loading || (!a && !loadError && !(id && existing === null))) return <Loading />
  if (id && existing === null) return <><BackLink to="/credit-assessments">Credit assessments</BackLink><ErrorNote message="This report was not found." /></>
  if (!a) return <ErrorNote message={loadError} />

  const set = <K extends keyof CreditAssessment>(key: K, value: CreditAssessment[K]) => setA({ ...a, [key]: value })
  const score = scoreSummary(a.scores)

  async function runChecks() {
    if (!a) return
    setChecking(true); setError(null)
    try {
      const todayMs = isoToMs(today)
      const pw = passwords.split(/[\n,]/).map((s) => s.trim()).filter(Boolean)
      const reports = []
      for (const f of files) reports.push(await checkDocument({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }, { lib: loadPdfJs, passwords: pw, today: todayMs }))
      const finals = finaliseReports(reports, [a.applicantName, a.appliedAs, a.partners])
      const docs = [...a.documents.filter((d) => !finals.some((r) => r.filename === d.filename)), ...finals.map(toStoredDocument)]
      const stmts = [...a.statements.filter((s) => !finals.some((r) => r.filename === s.filename)), ...analyseReports(finals).map(toStoredStatement)].slice(0, 12)
      const checklist = a.checklist.map((c) => (/^Bank statements/i.test(c.label) && stmts.length && c.status === 'not_provided' ? { ...c, status: 'partial' as DocStatus, note: `${stmts.length} statement${stmts.length === 1 ? '' : 's'} read` } : c))
      setA({ ...a, documents: docs.slice(0, 60), statements: stmts, checklist })
      setFiles([])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The files could not be checked.')
    } finally { setChecking(false) }
  }

  function addSuggestions() {
    if (!a) return
    const risks = [...a.risks]
    for (const r of suggestedRisks(a.documents)) if (!risks.some((x) => x.factor === r.factor)) risks.push(r)
    const obs = suggestedObservations(a.statements)
    const merge = (cur: string[], add: string[]) => [...cur, ...add.filter((x) => !cur.includes(x))].slice(0, 30)
    setA({ ...a, risks: risks.slice(0, 40), positives: merge(a.positives, obs.positives), negatives: merge(a.negatives, obs.negatives) })
  }

  async function save(status: 'draft' | 'final') {
    if (!a) return
    setError(null)
    let report: CreditAssessment
    try {
      report = normaliseAssessment({ ...a, status })
      if (status === 'final') { const p = finalProblems(report); if (p.length) throw new Error(p.join(' ')) }
    } catch (e) { setError((e as Error).message); return }
    setSaving(true)
    try {
      const saved = await callCommand<CreditAssessmentRow>('saveCreditAssessment', { requestId: requestId.current, ...(id ? { assessmentId: id } : {}), report })
      navigate(`/credit-assessments/${saved.id}`)
    } catch (e) {
      setError((e as Error).message)
      requestId.current = newRequestId()
    } finally { setSaving(false) }
  }

  const updateRow = <K extends 'profile' | 'checklist' | 'risks' | 'liabilities'>(key: K, i: number, patch: Partial<CreditAssessment[K][number]>) =>
    set(key, a[key].map((r, j) => (j === i ? { ...r, ...patch } : r)) as CreditAssessment[K])
  const removeRow = <K extends 'profile' | 'checklist' | 'risks' | 'liabilities'>(key: K, i: number) => set(key, a[key].filter((_, j) => j !== i) as CreditAssessment[K])
  const setScore = (key: ScoreKey, patch: Partial<CreditAssessment['scores'][ScoreKey]>) => set('scores', { ...a.scores, [key]: { ...a.scores[key], ...patch } })

  return (
    <>
      <BackLink to={id ? `/credit-assessments/${id}` : '/credit-assessments'}>{id ? 'Back to the report' : 'Credit assessments'}</BackLink>
      <PageHeader title={id ? `Edit assessment: ${a.applicantName || 'untitled'}` : 'New credit assessment'} subtitle="The app fills in what it can work out from the statements; you write the findings and the decision." />
      <Alert tone="info">Files are read on this device and are not uploaded or stored. The report keeps only the figures and findings worked out from them.</Alert>

      <Section n="00" title="Applicant and loan">
        <div className="form-grid">
          <Field label="Linked customer (optional)" htmlFor="caCustomer" hint="Adds their repayment record with Yavira to the report">
            <select key={customers ? 'ready' : 'loading'} id="caCustomer" value={a.customerId ?? ''} onChange={(e) => set('customerId', e.target.value || null)}>
              <option value="">Not an existing customer</option>
              {(customers ?? []).map((c) => <option key={c.id} value={c.id}>{c.name} ({c.customer_code})</option>)}
            </select>
          </Field>
          <Field label="Applicant (legal name)" htmlFor="caName" required><input id="caName" value={a.applicantName} onChange={(e) => set('applicantName', e.target.value)} /></Field>
          <Field label="Applied as" htmlFor="caAppliedAs" hint="If different from the legal name"><input id="caAppliedAs" value={a.appliedAs} onChange={(e) => set('appliedAs', e.target.value)} /></Field>
          <Field label="Constitution" htmlFor="caConst" hint="Proprietorship, partnership, LLP, Pvt Ltd…"><input id="caConst" value={a.constitution} onChange={(e) => set('constitution', e.target.value)} /></Field>
          <Field label="Business" htmlFor="caBiz"><input id="caBiz" value={a.businessNature} onChange={(e) => set('businessNature', e.target.value)} /></Field>
          <Field label="Owners / partners / directors" htmlFor="caPartners"><input id="caPartners" value={a.partners} onChange={(e) => set('partners', e.target.value)} /></Field>
          <Field label="Address" htmlFor="caAddress"><input id="caAddress" value={a.address} onChange={(e) => set('address', e.target.value)} /></Field>
          <Field label="Loan requested (₹)" htmlFor="caAmount" hint="Leave empty if not stated"><input id="caAmount" inputMode="decimal" value={a.loanAmount ?? ''} onChange={(e) => set('loanAmount', cleanMoneyInput(e.target.value) || null)} /></Field>
          <Field label="Tenure" htmlFor="caTenure"><input id="caTenure" value={a.tenure} onChange={(e) => set('tenure', e.target.value)} /></Field>
          <Field label="Purpose" htmlFor="caPurpose"><input id="caPurpose" value={a.purpose} onChange={(e) => set('purpose', e.target.value)} /></Field>
          <Field label="Security offered" htmlFor="caSecurity"><input id="caSecurity" value={a.security} onChange={(e) => set('security', e.target.value)} /></Field>
          <Field label="Report date" htmlFor="caDate" required><input id="caDate" type="date" value={a.reportDate} onChange={(e) => set('reportDate', e.target.value)} /></Field>
        </div>
      </Section>

      <Section n="01" title="Documents and bank statements" note="Add the statements and KYC PDFs. Each file gets the document checks; statements are also read entry by entry for the monthly analysis.">
        <div className="form-grid">
          <Field label="Files" htmlFor="caFiles" hint="Bank PDF or CSV statements, CIBIL, ITR, GST, PAN, Aadhaar PDFs">
            <input id="caFiles" type="file" multiple accept=".pdf,.csv,.txt" onChange={(e) => { const picked = Array.from(e.target.files ?? []); setFiles((f) => [...f, ...picked]); e.target.value = '' }} />
          </Field>
          <Field label="PDF passwords (optional)" htmlFor="caPw" hint="Separate several with commas"><input id="caPw" type="password" autoComplete="off" value={passwords} onChange={(e) => setPasswords(e.target.value)} /></Field>
        </div>
        {files.length > 0 && <p className="small">{files.length} file{files.length === 1 ? '' : 's'} ready: {files.map((f) => f.name).join(', ')}</p>}
        <div className="actions">
          <button type="button" disabled={!files.length || checking} onClick={runChecks}>{checking ? 'Checking…' : 'Check and add files'}</button>
          {files.length > 0 && <button type="button" className="secondary" onClick={() => setFiles([])}>Clear</button>}
        </div>
        {a.documents.length > 0 && (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>File</th><th>Type</th><th>Result</th><th>Findings</th><th /></tr></thead>
              <tbody>
                {a.documents.map((d, i) => (
                  <tr key={d.filename}>
                    <td>{d.filename}{d.summary && <div className="muted small">{d.summary}</div>}</td>
                    <td>{d.kind}</td><td>{d.verdict}</td>
                    <td className="small">{d.findings.filter((f) => f.level !== 'low').map((f) => f.title).join('; ') || '—'}</td>
                    <td><button type="button" className="secondary" onClick={() => setA({ ...a, documents: a.documents.filter((_, j) => j !== i), statements: a.statements.filter((s) => s.filename !== d.filename) })}>Remove</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {a.statements.length > 0 && <p className="small">Statements read: {a.statements.map((s) => `${s.filename} (${periodLabel(s)}, ${s.entries} entries)`).join(' · ')}</p>}
        {(a.documents.length > 0 || a.statements.length > 0) && <button type="button" className="secondary" onClick={addSuggestions}>Add suggested risks and observations from these files</button>}
      </Section>

      <Section n="1B" title="Document checklist">
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Document</th><th>Status</th><th>Note</th><th /></tr></thead>
            <tbody>
              {a.checklist.map((c, i) => (
                <tr key={i}>
                  <td><input aria-label="Document" value={c.label} onChange={(e) => updateRow('checklist', i, { label: e.target.value })} /></td>
                  <td><select aria-label={`Status of ${c.label}`} value={c.status} onChange={(e) => updateRow('checklist', i, { status: e.target.value as DocStatus })}>{(Object.keys(DOC_STATUS_LABEL) as DocStatus[]).map((s) => <option key={s} value={s}>{DOC_STATUS_LABEL[s]}</option>)}</select></td>
                  <td><input aria-label="Note" value={c.note} onChange={(e) => updateRow('checklist', i, { note: e.target.value })} /></td>
                  <td><button type="button" className="secondary" onClick={() => removeRow('checklist', i)}>Remove</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button type="button" className="secondary" onClick={() => set('checklist', [...a.checklist, { label: '', status: 'not_provided', note: '' }])}>Add a document</button>
      </Section>

      <Section n="02" title="Customer profile" note="Only what the documents show. Mark anything without a source as Not verified.">
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Item</th><th>Finding</th><th>Status</th><th>Source</th><th /></tr></thead>
            <tbody>
              {a.profile.map((p, i) => (
                <tr key={i}>
                  <td><input aria-label="Item" value={p.item} onChange={(e) => updateRow('profile', i, { item: e.target.value })} /></td>
                  <td><textarea aria-label={`Finding for ${p.item}`} rows={2} value={p.finding} onChange={(e) => updateRow('profile', i, { finding: e.target.value })} /></td>
                  <td><select aria-label={`Status of ${p.item}`} value={p.status} onChange={(e) => updateRow('profile', i, { status: e.target.value as ProfileStatus })}>{(Object.keys(PROFILE_STATUS_LABEL) as ProfileStatus[]).map((s) => <option key={s} value={s}>{PROFILE_STATUS_LABEL[s]}</option>)}</select></td>
                  <td><input aria-label={`Source for ${p.item}`} value={p.source} onChange={(e) => updateRow('profile', i, { source: e.target.value })} /></td>
                  <td><button type="button" className="secondary" onClick={() => removeRow('profile', i)}>Remove</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button type="button" className="secondary" onClick={() => set('profile', [...a.profile, { item: '', finding: '', status: 'not_verified', source: '' }])}>Add a row</button>
        <Field label="Company background" htmlFor="caBackground"><textarea id="caBackground" rows={4} value={a.background} onChange={(e) => set('background', e.target.value)} /></Field>
      </Section>

      <Section n="03" title="Observations">
        <div className="form-grid cols-2">
          <LinesField id="caPos" label="Positive observations" value={a.positives} onChange={(v) => set('positives', v)} rows={6} />
          <LinesField id="caNeg" label="Negative observations and risks" value={a.negatives} onChange={(v) => set('negatives', v)} rows={6} />
        </div>
      </Section>

      <Section n="04" title="Major risk factors">
        {a.risks.map((r, i) => (
          <div className="ca-row" key={i}>
            <input aria-label="Risk factor" value={r.factor} onChange={(e) => updateRow('risks', i, { factor: e.target.value })} />
            <select aria-label="Risk level" value={r.level} onChange={(e) => updateRow('risks', i, { level: e.target.value as RiskLevel })}>{LEVELS.map((l) => <option key={l} value={l}>{l}</option>)}</select>
            <RiskTag level={r.level} />
            <button type="button" className="secondary" onClick={() => removeRow('risks', i)}>Remove</button>
          </div>
        ))}
        <button type="button" className="secondary" onClick={() => set('risks', [...a.risks, { factor: '', level: 'MEDIUM' }])}>Add a risk factor</button>
      </Section>

      <Section n="05" title="Existing loans and liabilities" note="Amounts as seen in the documents; write NOT VERIFIED where there is no sanction letter or statement.">
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Lender</th><th>Loan amount</th><th>Outstanding</th><th>EMI / instalment</th><th>Frequency</th><th>Evidence</th><th /></tr></thead>
            <tbody>
              {a.liabilities.map((l, i) => (
                <tr key={i}>
                  {(['lender', 'amount', 'outstanding', 'emi', 'frequency', 'evidence'] as const).map((k) => <td key={k}><input aria-label={k} value={l[k]} onChange={(e) => updateRow('liabilities', i, { [k]: e.target.value })} /></td>)}
                  <td><button type="button" className="secondary" onClick={() => removeRow('liabilities', i)}>Remove</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button type="button" className="secondary" onClick={() => set('liabilities', [...a.liabilities, { lender: '', amount: '', outstanding: '', emi: '', frequency: '', evidence: '' }])}>Add a liability</button>
      </Section>

      <Section n="06" title="Credit score (out of 100)" note="Score a heading only when the documents support it. Otherwise tick Not scorable; the indicative points show where the documents point and are never added up as a score.">
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Heading</th><th className="num">Max</th><th>Not scorable</th><th className="num">Points</th><th className="num">Indicative</th><th>Evidence and reason</th></tr></thead>
            <tbody>
              {SCORE_PARAMS.map((p) => {
                const s = a.scores[p.key]
                const notScorable = s.points == null
                const toNum = (v: string) => (v === '' ? null : Math.max(0, Math.min(p.max, Math.round(Number(v)))))
                return (
                  <tr key={p.key}>
                    <td>{p.label}</td><td className="num">{p.max}</td>
                    <td><input type="checkbox" aria-label={`${p.label} not scorable`} checked={notScorable} onChange={(e) => setScore(p.key, e.target.checked ? { points: null } : { points: s.indicative ?? 0, indicative: null })} /></td>
                    <td className="num"><input aria-label={`${p.label} points`} type="number" min={0} max={p.max} disabled={notScorable} value={s.points ?? ''} onChange={(e) => setScore(p.key, { points: toNum(e.target.value) ?? 0 })} style={{ width: '5rem' }} /></td>
                    <td className="num"><input aria-label={`${p.label} indicative points`} type="number" min={0} max={p.max} disabled={!notScorable} value={s.indicative ?? ''} onChange={(e) => setScore(p.key, { indicative: toNum(e.target.value) })} style={{ width: '5rem' }} /></td>
                    <td><textarea aria-label={`${p.label} basis`} rows={2} value={s.basis} onChange={(e) => setScore(p.key, { basis: e.target.value })} /></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p><strong>{score.scorable ? `Score: ${score.points} / 100` : `NOT SCORABLE: ${score.points} points supported out of the ${score.supportedMax} that could be assessed`}</strong></p>
      </Section>

      <Section n="07" title="Recommendation">
        <div className="form-grid">
          <Field label="Recommendation" htmlFor="caRec" hint="Needed to mark the report final">
            <select id="caRec" value={a.recommendation ?? ''} onChange={(e) => set('recommendation', (e.target.value || null) as CreditAssessment['recommendation'])}>
              <option value="">Not decided yet</option>
              {RECOMMENDATIONS.map((r) => <option key={r} value={r}>{RECOMMENDATION_LABEL[r]}</option>)}
            </select>
          </Field>
          <Field label="Prepared by" htmlFor="caPrep"><input id="caPrep" value={a.preparedBy} onChange={(e) => set('preparedBy', e.target.value)} /></Field>
          <Field label="Reviewed by" htmlFor="caRev"><input id="caRev" value={a.reviewedBy} onChange={(e) => set('reviewedBy', e.target.value)} /></Field>
        </div>
        <Field label="Summary (why)" htmlFor="caSummary" hint="The paragraph shown under the recommendation"><textarea id="caSummary" rows={4} value={a.summary} onChange={(e) => set('summary', e.target.value)} /></Field>
        <div className="form-grid cols-2">
          <LinesField id="caReasons" label="Top reasons" hint="Up to 8, one per line" value={a.reasons} onChange={(v) => set('reasons', v)} />
          <LinesField id="caDocsReq" label="Documents still required" value={a.documentsRequired} onChange={(v) => set('documentsRequired', v)} />
          <LinesField id="caQuestions" label="Questions for the customer" value={a.questions} onChange={(v) => set('questions', v)} />
          <LinesField id="caVerif" label="Verification before any sanction" value={a.verifications} onChange={(v) => set('verifications', v)} />
        </div>
      </Section>

      <ErrorNote message={error} />
      <div className="actions">
        <button type="button" disabled={saving || checking} onClick={() => save('draft')}>{saving ? 'Saving…' : 'Save draft'}</button>
        <button type="button" className="secondary" disabled={saving || checking} onClick={() => save('final')}>Save as final</button>
        <span className="muted small">Report date {dateLabel(a.reportDate)}</span>
      </div>
    </>
  )
}
