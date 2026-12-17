import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { listCustomers } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { callCommand } from '../../lib/commandApi'
import { todayInBusinessZone } from '../../domain/businessDate'
import { checkCustomerRow, CUSTOMER_COLUMNS, LOAN_COLUMNS, planLoanRow, readTable, templateCsv, writesForLoan, type ColumnSpec, type CustomerDirectory, type CustomerInput, type LoanImportPlan } from '../../domain/importer'
import { Alert, ErrorNote, Icon, Loading, Money, PageHeader, StatCard, TableWrap } from '../../components/ui'
import { formatDateDMY } from '../../utils/date'

type Kind = 'customers' | 'loans'
const CUSTOMER_CHUNK = 100
const LOAN_ROWS_PER_CALL = 40
const LOAN_WRITES_PER_CALL = 380

async function digest(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text)
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(hash)].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('')
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url; a.download = name
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

/** DB_Admin only. Bring existing customers and running loans in from a spreadsheet saved as CSV: every row is checked and shown BEFORE anything is saved. */
export function ImportPage() {
  const [kind, setKind] = useState<Kind>('customers')
  return (
    <div>
      <PageHeader title="Import data" subtitle="Bring your existing customers and running loans into Yavira from a spreadsheet. Nothing is saved until you have seen every row and confirmed." />
      <div className="segmented" role="tablist" aria-label="What to import" style={{ marginBottom: '1.1rem' }}>
        <button type="button" role="tab" aria-selected={kind === 'customers'} className={kind === 'customers' ? 'active' : ''} onClick={() => setKind('customers')}>1. Customers</button>
        <button type="button" role="tab" aria-selected={kind === 'loans'} className={kind === 'loans' ? 'active' : ''} onClick={() => setKind('loans')}>2. Running loans</button>
      </div>
      <Importer key={kind} kind={kind} />
    </div>
  )
}

function Importer({ kind }: { kind: Kind }) {
  const columns: ColumnSpec[] = kind === 'customers' ? CUSTOMER_COLUMNS : LOAN_COLUMNS
  const today = todayInBusinessZone()
  const [text, setText] = useState('')
  const [skipExisting, setSkipExisting] = useState(true)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const [requestId, setRequestId] = useState('')
  const { data: customers, loading, reload } = useAsyncData(listCustomers, [])

  useEffect(() => { let live = true; void digest(`${kind}|${skipExisting}|${text}`).then((h) => live && setRequestId(`imp-${h}`)); return () => { live = false } }, [kind, skipExisting, text])

  const table = useMemo(() => (text.trim() ? readTable(text, columns) : null), [text, columns])
  const live = useMemo(() => (customers ?? []).filter((c) => !c.deleted_at && c.active), [customers])

  const customerRows = useMemo(() => {
    if (kind !== 'customers' || !table) return []
    const existing = new Map(live.map((c) => [c.mobile, c.customer_code]))
    const seen = new Set<string>()
    return table.rows.map((r) => ({ r, res: checkCustomerRow(r.values, existing, seen, skipExisting) }))
  }, [kind, table, live, skipExisting])

  const loanRows = useMemo(() => {
    if (kind !== 'loans' || !table) return []
    const byCode = new Map(live.map((c) => [c.customer_code, c]))
    const byMobile = new Map<string, typeof live>()
    for (const c of live) byMobile.set(c.mobile, [...(byMobile.get(c.mobile) ?? []), c])
    const directory: CustomerDirectory = { byCode, byMobile }
    return table.rows.map((r) => ({ r, res: planLoanRow(r.values, directory, today) }))
  }, [kind, table, live, today])

  const rows = kind === 'customers' ? customerRows : loanRows
  const okCount = kind === 'customers' ? customerRows.filter((x) => x.res.status === 'ok').length : loanRows.filter((x) => x.res.ok).length
  const skipCount = customerRows.filter((x) => x.res.status === 'exists').length
  const errorCount = kind === 'customers' ? customerRows.filter((x) => x.res.status === 'error').length : loanRows.filter((x) => !x.res.ok).length
  const blocked = loading || !table || table.missingRequired.length > 0 || errorCount > 0 || okCount === 0

  async function run() {
    setBusy(true); setError(null); setResult(null)
    let created = 0, already = 0, skipped = 0
    try {
      if (kind === 'customers') {
        const todo = customerRows.map((x) => ({ index: x.r.line - 2, values: x.r.values })).filter((_, i) => customerRows[i].res.status !== 'exists')
        for (let i = 0; i < todo.length; i += CUSTOMER_CHUNK) {
          setProgress(`Saving customers ${i + 1}-${Math.min(i + CUSTOMER_CHUNK, todo.length)} of ${todo.length}…`)
          const out = await callCommand<{ created: number; skipped: number; alreadyImported: number }>('importCustomers', { requestId, skipExisting, rows: todo.slice(i, i + CUSTOMER_CHUNK) })
          created += out.created; already += out.alreadyImported; skipped += out.skipped
        }
      } else {
        const todo = loanRows.map((x) => ({ index: x.r.line - 2, values: x.r.values, writes: x.res.ok ? writesForLoan(x.res.plan) : 0 }))
        let group: typeof todo = []
        let writes = 0
        const groups: (typeof todo)[] = []
        for (const t of todo) {
          if (group.length && (group.length >= LOAN_ROWS_PER_CALL || writes + t.writes > LOAN_WRITES_PER_CALL)) { groups.push(group); group = []; writes = 0 }
          group.push(t); writes += t.writes
        }
        if (group.length) groups.push(group)
        for (const [gi, g] of groups.entries()) {
          setProgress(`Saving loans, part ${gi + 1} of ${groups.length}…`)
          const out = await callCommand<{ created: number; alreadyImported: number }>('importLoans', { requestId, rows: g.map((t) => ({ index: t.index, values: t.values })) })
          created += out.created; already += out.alreadyImported
        }
      }
      setResult(`Done: ${created} ${kind === 'customers' ? 'customer' : 'loan'}${created === 1 ? '' : 's'} created${skipped ? `, ${skipped} skipped (already on file)` : ''}${already ? `, ${already} already imported earlier` : ''}.`)
      setText('')
      reload()
    } catch (e) {
      setError(`${e instanceof Error ? e.message : 'The import stopped.'} Anything saved before this point is kept; fix the problem and press Import again with the same file and it will carry on without doubling anything.`)
    } finally {
      setBusy(false); setProgress('')
    }
  }

  const onFile = async (file: File | undefined) => { if (file) { setText(await file.text()); setResult(null); setError(null) } }

  return (
    <>
      <section className="card form-card">
        <h2>{kind === 'customers' ? 'Step 1: import customers' : 'Step 2: import running loans'}</h2>
        <ol className="steps">
          <li>Download the template and fill one row per {kind === 'customers' ? 'customer' : 'loan'}. In Excel use <strong>File → Save As → CSV</strong>.</li>
          <li>Choose the saved file below, or paste the rows straight from the spreadsheet.</li>
          <li>Check the preview. Only when every row is clean can you import.</li>
        </ol>
        {kind === 'loans' && (
          <Alert tone="warn">
            <strong>Customers first.</strong> Loans are matched to customers by customer code (CUST-000012) or mobile number, so import them in step 1 first.<br />
            <strong>Cash is not touched.</strong> Imported loans and the payments already made on them are opening history: no ledger entries are made. Before importing, record the cash you actually have today in <Link to="/cash-ledger">Cash ledger</Link> as an <em>Owner capital</em> entry.
            <br /><strong>Paid so far</strong> is spread over the oldest installments first. Dates are DD/MM/YYYY.
          </Alert>
        )}
        <div className="form-actions">
          <button type="button" className="secondary" onClick={() => download(`yavira-${kind}-template.csv`, templateCsv(columns))}><Icon name="download" size={15} />Download template</button>
          <label className="btn secondary" style={{ cursor: 'pointer', marginBottom: 0 }}><Icon name="upload" size={15} />Choose file<input type="file" accept=".csv,.tsv,.txt,text/csv" hidden onChange={(e) => void onFile(e.target.files?.[0])} /></label>
        </div>
        <label htmlFor="paste" style={{ marginTop: '0.9rem' }}>Or paste the rows here (include the header row)</label>
        <textarea id="paste" rows={5} value={text} onChange={(e) => { setText(e.target.value); setResult(null); setError(null) }} placeholder={`${columns.slice(0, 4).map((c) => c.label).join(',')}…`} spellCheck={false} />
        {kind === 'customers' && <label className="check-row"><input type="checkbox" checked={skipExisting} onChange={(e) => setSkipExisting(e.target.checked)} /> Skip customers whose mobile number is already on file (recommended)</label>}
      </section>

      {loading && <Loading what="Loading existing customers" />}
      {table && table.missingRequired.length > 0 && <Alert tone="error">The file is missing required column{table.missingRequired.length === 1 ? '' : 's'}: <strong>{table.missingRequired.join(', ')}</strong>. Use the template's header row.</Alert>}
      {table && table.ignoredHeaders.length > 0 && <Alert tone="info">These columns are not used and will be ignored: {table.ignoredHeaders.join(', ')}.</Alert>}

      {table && table.missingRequired.length === 0 && (
        <>
          <div className="stat-grid">
            <StatCard label="Rows in file" value={String(rows.length)} icon="list" />
            <StatCard label="Ready to import" value={String(okCount)} icon="checkCircle" tone="ok" valueTone="ok" />
            {kind === 'customers' && <StatCard label="Skipped (already on file)" value={String(skipCount)} icon="users" tone="marigold" />}
            <StatCard label="Need fixing" value={String(errorCount)} icon="alert" tone="bad" valueTone={errorCount ? 'bad' : undefined} />
          </div>
          <TableWrap>
            <table className="table" aria-label="Import preview">
              <thead>{kind === 'customers' ? <tr><th>Line</th><th>Result</th><th>Name</th><th>Mobile</th><th>Note</th></tr> : <tr><th>Line</th><th>Result</th><th>Customer</th><th className="num">Total repayment</th><th className="num">Paid so far</th><th className="num">Outstanding</th><th>Status</th><th>Next due</th></tr>}</thead>
              <tbody>
                {kind === 'customers' && customerRows.map(({ r, res }) => (
                  <tr key={r.line} className={res.status === 'error' ? 'row-late' : undefined}>
                    <td>{r.line}</td>
                    <td><span className={`badge badge-${res.status === 'ok' ? 'ok' : res.status === 'exists' ? 'warn' : 'bad'}`}>{res.status === 'ok' ? 'Ready' : res.status === 'exists' ? 'Skipped' : 'Error'}</span></td>
                    <td>{res.status === 'error' ? r.values.name || '—' : (res.customer as CustomerInput).name}</td>
                    <td>{res.status === 'error' ? r.values.mobile : (res.customer as CustomerInput).mobile}</td>
                    <td>{res.status === 'error' ? res.message : res.status === 'exists' ? `Already on file as ${res.existingCode}` : ''}</td>
                  </tr>
                ))}
                {kind === 'loans' && loanRows.map(({ r, res }) => {
                  const p: LoanImportPlan | null = res.ok ? res.plan : null
                  return (
                    <tr key={r.line} className={!res.ok ? 'row-late' : undefined}>
                      <td>{r.line}</td>
                      <td><span className={`badge badge-${res.ok ? 'ok' : 'bad'}`}>{res.ok ? 'Ready' : 'Error'}</span></td>
                      {p ? <><td>{p.customerName} <span className="muted small">({p.customerCode})</span></td><td className="num"><Money value={p.totalRepayment} /></td><td className="num"><Money value={p.paidTotal} /></td><td className="num"><Money value={p.outstanding} /></td><td><span className={`badge badge-${p.status === 'overdue' ? 'bad' : p.status === 'closed' ? 'ok' : 'info'}`}>{p.status}</span></td><td>{p.nextDue ? formatDateDMY(p.nextDue) : '—'}</td></> : <td colSpan={6}>{(res as { message: string }).message}</td>}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </TableWrap>
          <ErrorNote message={error} />
          {result && <Alert tone="ok">{result} <Link to={kind === 'customers' ? '/customers' : '/loans'}>View {kind === 'customers' ? 'customers' : 'loans'}</Link></Alert>}
          <div className="form-actions">
            <button type="button" disabled={blocked || busy} onClick={() => void run()}>{busy ? 'Importing…' : `Import ${okCount} ${kind === 'customers' ? 'customer' : 'loan'}${okCount === 1 ? '' : 's'}`}</button>
            {errorCount > 0 && <span className="muted small">Fix the {errorCount} row{errorCount === 1 ? '' : 's'} marked Error in your file and choose it again. Nothing is saved until every row is clean.</span>}
            {busy && <span role="status" className="muted small">{progress}</span>}
          </div>
        </>
      )}
      {!table && result && <Alert tone="ok">{result} <Link to={kind === 'customers' ? '/customers' : '/loans'}>View {kind === 'customers' ? 'customers' : 'loans'}</Link></Alert>}
      {!table && error && <ErrorNote message={error} />}
    </>
  )
}
