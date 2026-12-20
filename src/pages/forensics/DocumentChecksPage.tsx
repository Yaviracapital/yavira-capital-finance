import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { listCustomers } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { todayInBusinessZone } from '../../domain/businessDate'
import { finaliseReports, fxChecks, isoToMs, KINDS, type DocKind, type DocumentReport, type Finding, type Verdict } from '../../domain/forensics/engine'
import { checkDocument } from '../../domain/forensics/readDocument'
import { loadPdfJs } from '../../lib/pdfjs'
import { Alert, ErrorNote, Field, PageHeader, StatCard } from '../../components/ui'
import { ReportTable, type ReportColumn } from '../../components/ReportTable'

const ACCEPT = '.pdf,.csv,.txt'
const MAX_FILE_MB = 25

const VERDICT_TONE: Record<Verdict, string> = {
  'Signs of alteration': 'badge-bad', 'Serious risk': 'badge-bad', 'Needs explanation': 'badge-warn', 'No issue found': 'badge-ok', 'Not checked': 'badge-muted',
}
const LEVEL_TAG = { high: ['P1', 'badge-bad'], medium: ['P2', 'badge-warn'], low: ['Note', 'badge-muted'] } as const

function VerdictBadge({ verdict }: { verdict: Verdict }) {
  return <span className={`badge ${VERDICT_TONE[verdict]}`}>{verdict}</span>
}

interface Picked { file: File; kind: DocKind | '' }
interface Row { key: string; filename: string; finding: Finding }

const findingColumns: ReportColumn<Row>[] = [
  { header: 'Document', render: (r) => r.filename, exportValue: (r) => r.filename },
  { header: 'Priority', render: (r) => <span className={`badge ${LEVEL_TAG[r.finding.level][1]}`}>{LEVEL_TAG[r.finding.level][0]}</span>, exportValue: (r) => LEVEL_TAG[r.finding.level][0] },
  { header: 'Type', render: (r) => (r.finding.type === 'authenticity' ? 'Authenticity' : 'Money-flow risk'), exportValue: (r) => (r.finding.type === 'authenticity' ? 'Authenticity' : 'Money-flow risk') },
  { header: 'Finding', render: (r) => r.finding.title, exportValue: (r) => r.finding.title },
  { header: 'Detail', render: (r) => r.finding.detail, exportValue: (r) => r.finding.detail },
  { header: 'Examples', render: (r) => r.finding.examples.join('; '), exportValue: (r) => r.finding.examples.join('; ') },
]

/**
 * Document forensic checks (DB_Admin only): PDF metadata/edit checks and bank-statement authenticity
 * and money-flow checks. Files are read in this browser only -- never uploaded or stored.
 */
export function DocumentChecksPage() {
  const [params] = useSearchParams()
  const { data: customers, error: customersError } = useAsyncData(listCustomers, [])
  const [customerId, setCustomerId] = useState(params.get('customer') ?? '')
  const [businessName, setBusinessName] = useState('')
  const [passwords, setPasswords] = useState('')
  const [picked, setPicked] = useState<Picked[]>([])
  const [running, setRunning] = useState(false)
  const [reports, setReports] = useState<DocumentReport[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const customer = customers?.find((c) => c.id === customerId)

  function addFiles(list: FileList | null) {
    if (!list) return
    const big = [...list].filter((f) => f.size > MAX_FILE_MB * 1024 * 1024)
    setError(big.length ? `Too large to check here (over ${MAX_FILE_MB} MB): ${big.map((f) => f.name).join(', ')}` : null)
    const ok = [...list].filter((f) => f.size <= MAX_FILE_MB * 1024 * 1024)
    setPicked((p) => [...p, ...ok.filter((f) => !p.some((x) => x.file.name === f.name && x.file.size === f.size)).map((file) => ({ file, kind: '' as const }))])
    setReports(null)
  }

  async function run() {
    setRunning(true); setError(null); setReports(null)
    try {
      const today = isoToMs(todayInBusinessZone())
      const pw = passwords.split(/[\n,]/).map((s) => s.trim()).filter(Boolean)
      const out: DocumentReport[] = []
      for (const p of picked) {
        const bytes = new Uint8Array(await p.file.arrayBuffer())
        out.push(await checkDocument({ name: p.file.name, bytes }, { lib: loadPdfJs, passwords: pw, today, kind: p.kind || null }))
      }
      setReports(finaliseReports(out, [customer?.name, businessName]))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The checks could not run.')
    } finally {
      setRunning(false)
    }
  }

  const checks = useMemo(() => (reports ? fxChecks(reports) : []), [reports])
  const rows = useMemo<Row[]>(() => (reports ?? []).flatMap((r, i) => r.findings.map((finding, j) => ({ key: `${i}-${j}`, filename: r.filename, finding }))), [reports])
  const counts = useMemo(() => {
    const c = { bad: 0, warn: 0, ok: 0, none: 0 }
    for (const r of reports ?? []) {
      if (r.verdict === 'Signs of alteration' || r.verdict === 'Serious risk') c.bad++
      else if (r.verdict === 'Needs explanation') c.warn++
      else if (r.verdict === 'No issue found') c.ok++
      else c.none++
    }
    return c
  }, [reports])

  return (
    <>
      <PageHeader title="Document checks" subtitle="Check bank statements and KYC PDFs for signs of editing and for risky money flows before you lend." />
      <Alert tone="info">
        Files are read on this device only. They are not uploaded or stored. Every finding is an indicator to verify with the borrower or the bank, not proof of fraud.
      </Alert>

      <section className="card">
        <div className="form-grid">
          <Field label="Borrower (optional)" htmlFor="fxCustomer" hint="Used to spot money moved between the borrower's own accounts">
            {/* Re-mount once the customers arrive so a borrower passed in ?customer= is shown as picked. */}
            <select key={customers ? 'ready' : 'loading'} id="fxCustomer" value={customerId} onChange={(e) => { setCustomerId(e.target.value); setReports(null) }}>
              <option value="">Not linked to a customer</option>
              {(customers ?? []).map((c) => <option key={c.id} value={c.id}>{c.name} ({c.customer_code})</option>)}
            </select>
          </Field>
          <Field label="Business name (optional)" htmlFor="fxBusiness">
            <input id="fxBusiness" value={businessName} onChange={(e) => { setBusinessName(e.target.value); setReports(null) }} />
          </Field>
          <Field label="PDF passwords (optional)" htmlFor="fxPasswords" hint="Separate several with commas. Used only to open the files.">
            <input id="fxPasswords" type="password" autoComplete="off" value={passwords} onChange={(e) => setPasswords(e.target.value)} />
          </Field>
          <Field label="Documents" htmlFor="fxFiles" hint="Bank PDF or CSV statements, CIBIL, ITR, GST, PAN, Aadhaar PDFs">
            <input id="fxFiles" type="file" multiple accept={ACCEPT} onChange={(e) => { addFiles(e.target.files); e.target.value = '' }} />
          </Field>
        </div>
        <ErrorNote message={customersError} />

        {picked.length > 0 && (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>File</th><th>Document type</th><th className="num">Size</th><th /></tr></thead>
              <tbody>
                {picked.map((p, i) => (
                  <tr key={`${p.file.name}-${p.file.size}`}>
                    <td>{p.file.name}</td>
                    <td>
                      <select aria-label={`Document type for ${p.file.name}`} value={p.kind} onChange={(e) => { const kind = e.target.value as DocKind | ''; setPicked((all) => all.map((x, j) => (j === i ? { ...x, kind } : x))); setReports(null) }}>
                        <option value="">Work it out</option>
                        {(Object.keys(KINDS) as DocKind[]).map((k) => <option key={k} value={k}>{KINDS[k]}</option>)}
                      </select>
                    </td>
                    <td className="num">{(p.file.size / 1024).toFixed(0)} KB</td>
                    <td><button type="button" className="secondary" onClick={() => { setPicked((all) => all.filter((_, j) => j !== i)); setReports(null) }}>Remove</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="actions">
          <button type="button" disabled={running || picked.length === 0} onClick={run}>{running ? 'Checking…' : `Run checks${picked.length ? ` on ${picked.length} file${picked.length === 1 ? '' : 's'}` : ''}`}</button>
          {picked.length > 0 && !running && <button type="button" className="secondary" onClick={() => { setPicked([]); setReports(null); setError(null) }}>Clear</button>}
        </div>
        <ErrorNote message={error} />
      </section>

      {reports && (
        <>
          <div className="stat-grid">
            <StatCard label="Signs of alteration / serious risk" value={counts.bad} icon="alert" valueTone={counts.bad ? 'bad' : undefined} />
            <StatCard label="Needs explanation" value={counts.warn} icon="info" />
            <StatCard label="No issue found" value={counts.ok} icon="check" valueTone={counts.ok ? 'ok' : undefined} />
            <StatCard label="Not checked" value={counts.none} icon="fileText" />
          </div>

          {checks.length > 0 && (
            <section className="card">
              <h2>What to check with the borrower</h2>
              <ul>
                {checks.map(([p, text], i) => <li key={i}><span className={`badge ${p === 'P1' ? 'badge-bad' : 'badge-warn'}`}>{p}</span> {text}</li>)}
              </ul>
            </section>
          )}

          {reports.map((r, i) => (
            <section className="card" key={i}>
              <h2>{r.filename} <VerdictBadge verdict={r.verdict} /></h2>
              <p className="muted">{KINDS[r.kind]}{r.statementSummary ? ` · ${r.statementSummary}` : ''}</p>
              {r.note && <Alert tone="warn">{r.note}</Alert>}
              {r.findings.length === 0 ? <p>No findings.</p> : (
                <ul className="finding-list">
                  {r.findings.map((f, j) => (
                    <li key={j}>
                      <span className={`badge ${LEVEL_TAG[f.level][1]}`}>{LEVEL_TAG[f.level][0]}</span>{' '}
                      <span className="badge badge-muted">{f.type === 'authenticity' ? 'Authenticity' : 'Money-flow risk'}</span>{' '}
                      <strong>{f.title}</strong>
                      <div>{f.detail}</div>
                      {f.examples.length > 0 && <ul className="muted">{f.examples.map((e, k) => <li key={k}>{e}</li>)}</ul>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}

          {/* On a phone the cards above already show every finding; keep only the download buttons there. */}
          <div className="fx-export">
            <ReportTable title="Document checks" columns={findingColumns} rows={rows} rowKey={(r) => r.key} emptyText="No findings in these documents." />
          </div>
        </>
      )}
    </>
  )
}
