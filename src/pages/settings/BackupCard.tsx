import { useState } from 'react'
import { downloadFullBackup, LAST_BACKUP_KEY } from '../../lib/backupClient'
import { Alert, ErrorNote, Icon } from '../../components/ui'
import { formatDateTimeDMY } from '../../utils/date'

/** DB_Admin only. One file with every record in the system. Keep it somewhere safe: it contains customer details. */
export function BackupCard() {
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [result, setResult] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [last, setLast] = useState(() => localStorage.getItem(LAST_BACKUP_KEY))
  const stale = !last || Date.now() - Date.parse(last) > 7 * 86_400_000

  async function run() {
    setBusy(true); setError(null); setResult(null)
    try {
      const out = await downloadFullBackup(setProgress)
      setResult(`Saved ${out.filename} with ${out.documents} records.`)
      setLast(localStorage.getItem(LAST_BACKUP_KEY))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The backup could not be completed.')
    } finally {
      setBusy(false); setProgress('')
    }
  }

  return (
    <section className="card form-card" aria-label="Data backup">
      <h2>Data backup</h2>
      <p className="muted">Downloads every customer, loan, payment, receipt, expense and ledger entry as one file. It is a safety copy you control, in addition to Google's own storage. Store it somewhere private: it contains customer details.</p>
      {stale && <Alert tone="warn">{last ? `The last backup downloaded on this device was ${formatDateTimeDMY(last)}.` : 'No backup has been downloaded on this device yet.'} Download one regularly, at least weekly.</Alert>}
      {!stale && last && <p className="muted small">Last backup downloaded on this device: {formatDateTimeDMY(last)}.</p>}
      <div className="form-actions">
        <button type="button" onClick={() => void run()} disabled={busy}><Icon name="download" size={15} />{busy ? 'Preparing…' : 'Download full backup'}</button>
        {busy && <span role="status" className="muted small">{progress}</span>}
      </div>
      {result && <Alert tone="ok">{result}</Alert>}
      <ErrorNote message={error} />
      <p className="muted small">Sign-in accounts (Firebase Authentication) are not in this file. To restore from a backup, follow docs/OPERATIONS.md.</p>
    </section>
  )
}
