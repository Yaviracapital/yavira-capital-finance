import { Link, useNavigate, useParams } from 'react-router-dom'
import { getCustomer, listLoans } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { useAuth } from '../../auth/AuthContext'
import { can } from '../../auth/roles'
import { callCommand } from '../../lib/commandApi'
import { BackLink, ErrorNote, Loading, Money, PageHeader, StatusBadge, TableEmpty, TableWrap, useDialogs } from '../../components/ui'
import { formatDateDMY } from '../../utils/date'
import { useState } from 'react'
import { CreditSummary } from '../credit/creditShared'

export function CustomerDetailPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const { role } = useAuth()
  const dialogs = useDialogs()
  const { data, error, loading } = useAsyncData(async () => ({ customer: await getCustomer(id), loans: await listLoans(id) }), [id])
  const [actionError, setActionError] = useState<string | null>(null)
  if (loading) return <Loading />
  if (error || !data?.customer) return <div className="card"><ErrorNote message={error ?? 'Customer not found.'} /><BackLink to="/customers">Customers</BackLink></div>
  const { customer: c, loans } = data
  const liveLoans = loans.filter((l) => !l.deleted_at)

  async function remove() {
    if (!(await dialogs.confirm({ title: `Delete ${c.name}?`, message: 'This cannot be undone from the app.', confirmLabel: 'Delete customer', danger: true }))) return
    try {
      await callCommand('deleteCustomer', { customerId: c.id })
      navigate('/customers')
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Could not delete.')
    }
  }

  return (
    <div>
      <BackLink to="/customers">Customers</BackLink>
      <PageHeader
        title={c.name}
        subtitle={`${c.customer_code} · ${c.mobile}`}
        actions={<>
          {can(role, 'loans', 'create') && <Link className="btn" to={`/loans/new?customer=${c.id}`}>New loan</Link>}
          <Link className="btn secondary" to={`/customers/${c.id}/statement`}>Statement</Link>
          {can(role, 'creditCheck', 'view') && <Link className="btn secondary" to={`/credit-check/${c.id}`}>Credit check</Link>}
          {can(role, 'forensics', 'view') && <Link className="btn secondary" to={`/document-checks?customer=${c.id}`}>Document checks</Link>}
          {can(role, 'creditAssessment', 'create') && <Link className="btn secondary" to={`/credit-assessments/new?customer=${c.id}`}>Credit assessment</Link>}
          {can(role, 'loans', 'delete') && liveLoans.some((l) => l.status === 'active' || l.status === 'overdue') && <Link className="btn secondary" to={`/loans/consolidate?customer=${c.id}`}>Consolidate / top up</Link>}
          {can(role, 'customers', 'update') && <Link className="btn secondary" to={`/customers/${c.id}/edit`}>Edit</Link>}
          {can(role, 'customers', 'delete') && <button type="button" className="secondary" onClick={() => void remove()}>Delete</button>}
        </>}
      />
      <ErrorNote message={actionError} />
      {can(role, 'creditCheck', 'view') && <CreditSummary customerId={c.id} />}
      <div className="card">
        <dl className="kv">
          <dt>Address</dt><dd>{[c.address, c.area, c.district, c.state].filter(Boolean).join(', ') || '—'}</dd>
          <dt>Occupation</dt><dd>{c.occupation ?? '—'}</dd>
          <dt>Reference</dt><dd>{c.reference_name ? `${c.reference_name} ${c.reference_mobile ?? ''}` : '—'}</dd>
          <dt>Notes</dt><dd>{c.notes ?? '—'}</dd>
        </dl>
      </div>
      <section className="section">
      <h2>Loans</h2>
      <TableWrap>
      <table className="table">
        <thead><tr><th>Loan</th><th>Issued</th><th className="num">Amount</th><th className="num">Total repayment</th><th>Status</th></tr></thead>
        <tbody>
          {liveLoans.map((l) => (
            <tr key={l.id}><td><Link to={`/loans/${l.id}`}>{l.loan_code}</Link></td><td>{formatDateDMY(l.loan_issue_date)}</td><td className="num"><Money value={l.loan_amount} /></td><td className="num"><Money value={l.total_repayment} /></td><td><StatusBadge status={l.status} /></td></tr>
          ))}
          {liveLoans.length === 0 && <TableEmpty colSpan={5} icon="landmark" title="No loans yet">Loans for this customer will be listed here.</TableEmpty>}
        </tbody>
      </table>
      </TableWrap>
      </section>
    </div>
  )
}
