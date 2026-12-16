import { useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { getExpense, listExpenseCategories } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { callCommand, newRequestId } from '../../lib/commandApi'
import { todayInBusinessZone } from '../../domain/businessDate'
import { COLLECTION_PAYMENT_MODE_OPTIONS } from '../../engine/paymentModes'
import { BackLink, cleanMoneyInput, ErrorNote, Field, Loading, PageHeader } from '../../components/ui'
import type { ExpenseCategoryRow, ExpenseRow, PaymentMode } from '../../types/database.types'

export function ExpenseFormPage() {
  const { id } = useParams()
  const { data, loading } = useAsyncData(async () => ({ categories: await listExpenseCategories(), existing: id ? await getExpense(id) : undefined }), [id])
  if (loading || !data) return <Loading />
  return <ExpenseForm key={data.existing?.id ?? 'new'} categories={data.categories} existing={data.existing} editing={Boolean(id)} />
}

function ExpenseForm({ categories, existing, editing }: { categories: ExpenseCategoryRow[]; existing: ExpenseRow | undefined; editing: boolean }) {
  const navigate = useNavigate()
  const requestId = useRef(newRequestId())
  const usable = categories.filter((c) => c.active || c.id === existing?.category_id)
  const [v, setV] = useState({ expenseDate: existing?.expense_date ?? todayInBusinessZone(), categoryId: existing?.category_id ?? '', amount: existing?.amount ?? '', paymentMode: (existing?.payment_mode ?? 'cash') as PaymentMode, description: existing?.description ?? '' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (editing && !existing) return <div className="card"><ErrorNote message="Expense not found." /><BackLink to="/expenses">Expenses</BackLink></div>

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      if (editing && existing) await callCommand('updateExpense', { expenseId: existing.id, ...v })
      else await callCommand('createExpense', { requestId: requestId.current, ...v })
      navigate('/expenses')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the expense.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div>
    <BackLink to="/expenses">Expenses</BackLink>
    <PageHeader title={editing ? 'Edit expense' : 'Add expense'} subtitle="Saved expenses reduce Business Cash on their date." />
    <form className="card form-card" onSubmit={submit}>
      <div className="form-grid">
        <Field label="Date" htmlFor="expenseDate" required><input id="expenseDate" type="date" value={v.expenseDate} onChange={(e) => setV({ ...v, expenseDate: e.target.value })} required /></Field>
        <Field label="Category" htmlFor="categoryId" required>
          <select id="categoryId" value={v.categoryId} onChange={(e) => setV({ ...v, categoryId: e.target.value })} required>
            <option value="">Select…</option>
            {usable.map((c) => <option key={c.id} value={c.id}>{c.name}{c.active ? '' : ' (inactive)'}</option>)}
          </select>
        </Field>
        <Field label="Amount (₹)" htmlFor="amount" required><input id="amount" inputMode="decimal" value={v.amount} onChange={(e) => setV({ ...v, amount: cleanMoneyInput(e.target.value) })} required /></Field>
        <Field label="Paid by" htmlFor="paymentMode" required>
          <select id="paymentMode" value={v.paymentMode} onChange={(e) => setV({ ...v, paymentMode: e.target.value as PaymentMode })}>
            {COLLECTION_PAYMENT_MODE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </Field>
        <Field label="Description" htmlFor="description"><input id="description" value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} maxLength={300} /></Field>
      </div>
      <ErrorNote message={error} />
      <div className="form-actions">
        <button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save expense'}</button>
        <Link className="btn secondary" to="/expenses">Cancel</Link>
      </div>
    </form>
    </div>
  )
}
