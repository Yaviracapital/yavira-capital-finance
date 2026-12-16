import { useMemo, useRef, useState } from 'react'
import { getDefaultPool, listCollectionsBetween, listInstallmentsForLoans, listLedger } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { useAuth } from '../../auth/AuthContext'
import { can } from '../../auth/roles'
import { callCommand, newRequestId } from '../../lib/commandApi'
import { todayInBusinessZone } from '../../domain/businessDate'
import { buildCollectionSplits } from '../../domain/collectionSplits'
import { computeBusinessCash, computeDailyCapitalLedger, computeLiquidity, hideNettedDeletedPayments } from '../../engine/capitalEngine'
import { moneyCell, ReportTable, type ReportColumn } from '../../components/ReportTable'
import type { DailyCapitalLedgerRow } from '../../engine/capitalEngine'
import { cleanMoneyInput, ErrorNote, Field, Loading, Money, PageHeader } from '../../components/ui'
import type { CapitalTransactionRow } from '../../types/database.types'
import { formatDateDMY } from '../../utils/date'

const money = (pick: (r: DailyCapitalLedgerRow) => string, header: string): ReportColumn<DailyCapitalLedgerRow> => ({ header, align: 'right', render: (r) => <Money value={pick(r)} />, exportValue: (r) => moneyCell(pick(r)) })
const ledgerColumns: ReportColumn<DailyCapitalLedgerRow>[] = [
  { header: 'Date', render: (r) => formatDateDMY(r.date), exportValue: (r) => formatDateDMY(r.date) },
  money((r) => r.opening, 'Opening'), money((r) => r.additionalCapital, 'Owner capital'), money((r) => r.ownerDrawing, 'Owner drawings'), money((r) => r.loanDisbursement, 'Loans given'),
  money((r) => r.principalCollected, 'Principal received'), money((r) => r.interestCollected, 'Interest received'), money((r) => r.businessExpense, 'Expenses'),
  money((r) => r.otherIncome, 'Other income'), money((r) => r.otherExpense, 'Other expense'),
  { header: 'Closing', align: 'right', render: (r) => <strong><Money value={r.closing} /></strong>, exportValue: (r) => moneyCell(r.closing) },
]

const KINDS = [
  { value: 'owner_capital', label: 'Owner capital put in' },
  { value: 'owner_drawing', label: 'Owner drawing (money taken out)' },
  { value: 'other_income', label: 'Other income (not a loan payment)' },
  { value: 'other_expense', label: 'Other expense (not in Expenses)' },
]

/** Business Cash, the low-cash warning, the Daily Master Capital table (opening → closing per day) and manual ledger entries. Manager+ only. */
export function CashLedgerPage() {
  const { role } = useAuth()
  const today = todayInBusinessZone()
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`)
  const [to, setTo] = useState(today)
  const { data, error, loading, reload } = useAsyncData(async () => {
    const pool = await getDefaultPool()
    if (!pool) return { pool: undefined, ledger: [], splits: new Map(), deletedIds: new Set<string>() }
    const ledger = await listLedger(pool.id)
    const collections = await listCollectionsBetween(from, to)
    const installments = await listInstallmentsForLoans([...new Set(collections.map((c) => c.loan_id))])
    return { pool, ledger, splits: buildCollectionSplits(ledger, collections, installments), deletedIds: new Set(collections.filter((c) => c.deleted_at).map((c) => c.id)) }
  }, [from, to])

  const view = useMemo(() => {
    if (!data?.pool) return null
    const shown = hideNettedDeletedPayments(data.ledger, data.deletedIds)
    const cash = computeBusinessCash(data.ledger, data.pool.id)
    return { cash, liquidity: computeLiquidity(cash, data.pool.minimum_reserve), rows: computeDailyCapitalLedger(shown, data.pool.id, data.splits, from, to) }
  }, [data, from, to])

  return (
    <div>
      <PageHeader title="Cash ledger" subtitle="Cash in and out of the business, day by day. Each day opens with the previous day's closing balance." />
      <ErrorNote message={error} />
      {loading ? <Loading /> : !data?.pool || !view ? (
        <div className="card"><p>No cash has been recorded yet. The ledger starts with the first loan, expense or entry below.</p><ManualEntry canWrite={can(role, 'capitalLedger', 'create')} onSaved={reload} /></div>
      ) : (
        <>
          {view.liquidity.isWarning && <p role="alert" className="error"><strong>Low cash:</strong> Business Cash is below the minimum reserve of <Money value={data.pool.minimum_reserve} />.</p>}
          <div className="stat-grid">
            <div className="card"><span className="muted small">Business Cash</span><br /><strong><Money value={view.cash} /></strong></div>
            <div className="card"><span className="muted small">Minimum reserve</span><br /><Money value={data.pool.minimum_reserve} /></div>
            <div className="card"><span className="muted small">Available for new lending</span><br /><strong><Money value={view.liquidity.availableForLending} /></strong></div>
          </div>
          {can(role, 'capitalPools', 'update') && <ReserveForm current={data.pool.minimum_reserve} onSaved={reload} />}
          <ManualEntry canWrite={can(role, 'capitalLedger', 'create')} onSaved={reload} />
          <ManualEntriesList ledger={data.ledger} canReverse={can(role, 'capitalLedger', 'create') && role === 'DB_Admin'} onChanged={reload} />
          <h2>Daily ledger</h2>
          <div className="form-grid">
            <div className="field"><label htmlFor="from">From</label><input id="from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
            <div className="field"><label htmlFor="to">To</label><input id="to" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
          </div>
          <ReportTable title={`Cash ledger ${from} to ${to}`} columns={ledgerColumns} rows={view.rows} rowKey={(r) => r.date} emptyText="No cash movements in this period." />
        </>
      )}
    </div>
  )
}

function ReserveForm({ current, onSaved }: { current: string; onSaved: () => void }) {
  const [value, setValue] = useState(current)
  const [error, setError] = useState<string | null>(null)
  async function save(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    try {
      await callCommand('setMinimumReserve', { minimumReserve: value || '0' })
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.')
    }
  }
  return (
    <form className="card actions" onSubmit={save}>
      <label htmlFor="reserve">Minimum cash reserve (₹)</label>
      <input id="reserve" inputMode="decimal" value={value} onChange={(e) => setValue(cleanMoneyInput(e.target.value))} />
      <button type="submit">Save reserve</button>
      <ErrorNote message={error} />
    </form>
  )
}

function ManualEntry({ canWrite, onSaved }: { canWrite: boolean; onSaved: () => void }) {
  const requestId = useRef(newRequestId())
  const [v, setV] = useState({ kind: 'owner_capital', date: todayInBusinessZone(), amount: '', description: '' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (!canWrite) return null
  async function save(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      await callCommand('recordManualLedgerEntry', { requestId: requestId.current, ...v })
      requestId.current = newRequestId()
      setV({ ...v, amount: '', description: '' })
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the entry.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="card" onSubmit={save} aria-label="Add ledger entry">
      <h2>Add a cash entry</h2>
      <p className="muted small">Entries cannot be edited or removed once saved — check the amount and description first.</p>
      <div className="form-grid">
        <Field label="Type" htmlFor="kind"><select id="kind" value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value })}>{KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}</select></Field>
        <Field label="Date" htmlFor="entryDate"><input id="entryDate" type="date" value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} required /></Field>
        <Field label="Amount (₹)" htmlFor="entryAmount"><input id="entryAmount" inputMode="decimal" value={v.amount} onChange={(e) => setV({ ...v, amount: cleanMoneyInput(e.target.value) })} required /></Field>
        <Field label="What is this for?" htmlFor="entryDescription"><input id="entryDescription" value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} required minLength={3} maxLength={300} /></Field>
      </div>
      <ErrorNote message={error} />
      <button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save entry'}</button>
    </form>
  )
}

const MANUAL_LABEL: Record<string, string> = { additional_capital: 'Owner capital', owner_drawing: 'Owner drawing', other_income: 'Other income', other_expense: 'Other expense' }

function ManualEntriesList({ ledger, canReverse, onChanged }: { ledger: CapitalTransactionRow[]; canReverse: boolean; onChanged: () => void }) {
  const [error, setError] = useState<string | null>(null)
  const manual = ledger.filter((t) => t.reference_type === 'manual' && MANUAL_LABEL[t.type]).sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at))
  const reversed = new Set(ledger.filter((t) => t.reference_type === 'manual' && t.type.endsWith('_reversal')).map((t) => t.reference_id))
  async function reverse(entry: CapitalTransactionRow) {
    const reason = window.prompt(`Reverse this ${MANUAL_LABEL[entry.type].toLowerCase()} of ${entry.amount}? Enter the reason (kept in the audit log):`)
    if (!reason) return
    setError(null)
    try {
      await callCommand('reverseManualLedgerEntry', { entryId: entry.id, reason })
      onChanged()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not reverse the entry.')
    }
  }
  if (manual.length === 0) return null
  return (
    <section>
      <h2>Manual entries</h2>
      <ErrorNote message={error} />
      <table className="table">
        <thead><tr><th>Date</th><th>Type</th><th>Amount</th><th>Description</th><th /></tr></thead>
        <tbody>
          {manual.map((t) => (
            <tr key={t.id} className={reversed.has(t.id) ? 'muted' : undefined}>
              <td>{formatDateDMY(t.date)}</td><td>{MANUAL_LABEL[t.type]}</td><td><Money value={t.amount} /></td><td>{t.description}</td>
              <td>{reversed.has(t.id) ? <span className="badge">reversed</span> : canReverse && <button type="button" className="secondary" onClick={() => void reverse(t)}>Reverse</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
