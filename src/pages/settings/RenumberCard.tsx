import { useState } from 'react'
import { callCommand } from '../../lib/commandApi'
import { Alert, ErrorNote, useDialogs } from '../../components/ui'
import type { RenumberPreview } from '../../server/renumber'

const KIND_LABEL = { customer: 'Customers', loan: 'Loans', receipt: 'Receipts' } as const

/** DB_Admin only (the Settings page is). One-time cleanup: renumber every customer, loan and receipt code from 1 in the order they were created. */
export function RenumberCard() {
  const dialogs = useDialogs()
  const [preview, setPreview] = useState<RenumberPreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  async function load() {
    setBusy(true); setError(null); setDone(null)
    try { setPreview(await callCommand<RenumberPreview>('previewRenumberCodes', {})) } catch (e) { setError(e instanceof Error ? e.message : 'Could not load the preview.') } finally { setBusy(false) }
  }
  async function apply() {
    if (!preview) return
    const typed = await dialogs.prompt({ title: 'Renumber all codes?', message: 'Any code already shared with a customer or written on paper will change. This cannot be undone. Nobody should be adding customers, loans or payments while this runs.', label: 'Type RENUMBER to confirm', confirmLabel: 'Renumber codes', required: true })
    if (typed === null) return
    if (typed.trim() !== 'RENUMBER') { setError('The word did not match, so nothing was changed.'); return }
    setBusy(true); setError(null)
    try {
      const r = await callCommand<{ changed: number }>('renumberCodes', { confirm: 'RENUMBER', fingerprint: preview.fingerprint })
      setDone(`Done: ${r.changed} code${r.changed === 1 ? '' : 's'} changed. The next new customer, loan and receipt continue straight after the last one.`)
      setPreview(null)
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not renumber.') } finally { setBusy(false) }
  }

  return (
    <section className="card" aria-label="Renumber codes">
      <h2>Renumber codes (one-time cleanup)</h2>
      <p className="muted">Gives every customer, loan and receipt a clean code in the order it was created: CUST-000001, LOAN-000001, RCPT-000001 and so on, with no gaps left by test data. Deleted records move to their own series (for example CUST-D000001), and the counters are set so the next new code simply follows the last one. Nothing is changed until you have previewed it and confirmed.</p>
      <Alert tone="warn">This changes codes that may already be on receipts, messages or paper. It cannot be undone. Use it once, before real use begins.</Alert>
      <ErrorNote message={error} />
      {done && <Alert tone="ok">{done}</Alert>}
      <div className="form-actions"><button type="button" className="secondary" disabled={busy} onClick={() => void load()}>{preview ? 'Refresh preview' : 'Preview the changes'}</button></div>
      {preview && (
        <>
          <table className="table" aria-label="Renumber summary">
            <thead><tr><th>Codes</th><th className="num">Live records</th><th className="num">Deleted records</th><th className="num">Will change</th><th className="num">Counter now → after</th></tr></thead>
            <tbody>{(['customer', 'loan', 'receipt'] as const).map((k, i) => (
              <tr key={k}><td>{KIND_LABEL[k]}</td><td className="num">{preview.totals[k].live}</td><td className="num">{preview.totals[k].deleted}</td><td className="num">{preview.totals[k].changed}</td><td className="num">{preview.counters[i].current} → {preview.counters[i].next}</td></tr>
            ))}</tbody>
          </table>
          {preview.nothingToDo ? <Alert tone="ok">Everything is already numbered cleanly. Nothing to change.</Alert> : (
            <>
              <h3>What will change{preview.changeCount > preview.shown ? ` (first ${preview.shown} of ${preview.changeCount})` : ''}</h3>
              <div className="table-wrap" style={{ maxHeight: 320, overflow: 'auto' }}>
                <table className="table" aria-label="Codes that will change">
                  <thead><tr><th>Kind</th><th>Name</th><th>Now</th><th>Becomes</th></tr></thead>
                  <tbody>{preview.changes.map((c) => <tr key={`${c.kind}-${c.id}`}><td>{KIND_LABEL[c.kind]}{c.deleted ? ' (deleted)' : ''}</td><td>{c.label}</td><td>{c.from}</td><td><strong>{c.to}</strong></td></tr>)}</tbody>
                </table>
              </div>
              <div className="form-actions"><button type="button" disabled={busy} onClick={() => void apply()}>Renumber codes…</button></div>
            </>
          )}
        </>
      )}
    </section>
  )
}
