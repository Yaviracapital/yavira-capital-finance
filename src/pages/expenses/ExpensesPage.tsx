import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { listExpenseCategories, listExpenses } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { useAuth } from '../../auth/AuthContext'
import { can } from '../../auth/roles'
import { callCommand, newRequestId } from '../../lib/commandApi'
import { todayInBusinessZone } from '../../domain/businessDate'
import { sumMoney } from '../../engine/financialEngine'
import { paymentModeLabel } from '../../engine/paymentModes'
import { ErrorNote, Loading, Money, PageHeader, StatCard, TableEmpty, TableWrap, useDialogs } from '../../components/ui'
import { formatDateDMY } from '../../utils/date'

export function ExpensesPage() {
  const { role } = useAuth()
  const dialogs = useDialogs()
  const today = todayInBusinessZone()
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`)
  const [to, setTo] = useState(today)
  const { data, error, loading, reload } = useAsyncData(async () => ({ expenses: await listExpenses(from, to), categories: await listExpenseCategories() }), [from, to])
  const [actionError, setActionError] = useState<string | null>(null)
  const canManageCategories = can(role, 'expenses', 'update')
  const seeded = useRef(false)

  // First use: a Manager/DB_Admin opening this page seeds the starter categories (a no-op once any category exists).
  useEffect(() => {
    if (canManageCategories && data && data.categories.length === 0 && !seeded.current) {
      seeded.current = true
      callCommand('seedDefaultExpenseCategories', {}).then(reload).catch(() => undefined)
    }
  }, [canManageCategories, data, reload])

  const names = new Map((data?.categories ?? []).map((c) => [c.id, c.name]))
  const rows = data?.expenses ?? []

  async function remove(id: string) {
    if (!(await dialogs.confirm({ title: 'Delete this expense?', message: 'Its ledger posting will be reversed.', confirmLabel: 'Delete expense', danger: true }))) return
    try {
      await callCommand('deleteExpense', { expenseId: id })
      reload()
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Could not delete.')
    }
  }

  return (
    <div>
      <PageHeader title="Expenses" subtitle="Everything the business spends, by date and category." actions={can(role, 'expenses', 'create') && <Link className="btn" to="/expenses/new">Add expense</Link>} />
      <div className="toolbar">
        <div className="field"><label htmlFor="from">From</label><input id="from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div className="field"><label htmlFor="to">To</label><input id="to" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
      </div>
      <ErrorNote message={error ?? actionError} />
      {loading ? <Loading /> : (
        <>
          <div className="stat-grid"><StatCard label="Total in this period" value={<Money value={sumMoney(rows.map((e) => e.amount))} />} hint={`${rows.length} expense${rows.length === 1 ? '' : 's'}`} icon="banknote" tone="marigold" /></div>
          <TableWrap>
          <table className="table">
            <thead><tr><th>Date</th><th>Category</th><th>Description</th><th>Mode</th><th className="num">Amount</th><th /></tr></thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id}>
                  <td>{formatDateDMY(e.expense_date)}</td><td>{names.get(e.category_id) ?? '—'}</td><td>{e.description ?? '—'}</td><td>{paymentModeLabel(e.payment_mode)}</td><td className="num"><Money value={e.amount} /></td>
                  <td><div className="cell-actions">
                    {can(role, 'expenses', 'update') && <Link className="btn btn-sm secondary" to={`/expenses/${e.id}/edit`}>Edit</Link>}
                    {can(role, 'expenses', 'delete') && <button type="button" className="secondary btn-sm" onClick={() => void remove(e.id)}>Delete</button>}
                  </div></td>
                </tr>
              ))}
              {rows.length === 0 && <TableEmpty colSpan={6} icon="banknote" title="No expenses in this period">Change the dates above, or add an expense.</TableEmpty>}
            </tbody>
          </table>
          </TableWrap>
          {canManageCategories && <CategoryManager categories={data?.categories ?? []} onChanged={reload} />}
        </>
      )}
    </div>
  )
}

function CategoryManager({ categories, onChanged }: { categories: { id: string; name: string; active: boolean }[]; onChanged: () => void }) {
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const requestId = useRef(newRequestId())
  async function add(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    try {
      await callCommand('createExpenseCategory', { requestId: requestId.current, name })
      requestId.current = newRequestId()
      setName('')
      onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add the category.')
    }
  }
  async function toggle(id: string, active: boolean) {
    try {
      await callCommand('updateExpenseCategory', { categoryId: id, active })
      onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update the category.')
    }
  }
  return (
    <section className="card">
      <h2>Categories</h2>
      <ul className="chip-list">
        {categories.map((c) => (
          <li key={c.id}><span>{c.name}{!c.active && <span className="muted"> (inactive)</span>}</span> <button type="button" className="secondary btn-sm" onClick={() => void toggle(c.id, !c.active)}>{c.active ? 'Deactivate' : 'Activate'}</button></li>
        ))}
      </ul>
      <form onSubmit={add} className="actions">
        <input aria-label="New category name" placeholder="New category" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} />
        <button type="submit">Add category</button>
      </form>
      <ErrorNote message={error} />
    </section>
  )
}
