import { useState } from 'react'
import { Link } from 'react-router-dom'
import { listCustomers, listLoans } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { useAuth } from '../../auth/AuthContext'
import { can } from '../../auth/roles'
import { ErrorNote, Loading, Money, PageHeader, StatusBadge } from '../../components/ui'
import { formatDateDMY } from '../../utils/date'

export function LoansListPage() {
  const { role } = useAuth()
  const { data, error, loading } = useAsyncData(async () => {
    const [loans, customers] = await Promise.all([listLoans(), listCustomers()])
    return { loans, names: new Map(customers.map((c) => [c.id, c.name])) }
  }, [])
  const [status, setStatus] = useState('')
  const rows = (data?.loans ?? []).filter((l) => !status || l.status === status)
  return (
    <div>
      <PageHeader title="Loans" actions={can(role, 'loans', 'create') && <Link className="btn" to="/loans/new">New loan</Link>} />
      <label htmlFor="status">Status </label>
      <select id="status" value={status} onChange={(e) => setStatus(e.target.value)}>
        <option value="">All</option><option value="active">Active</option><option value="overdue">Overdue</option><option value="closed">Closed</option>
      </select>
      <ErrorNote message={error} />
      {loading ? <Loading /> : (
        <table className="table">
          <thead><tr><th>Loan</th><th>Customer</th><th>Issued</th><th>Amount</th><th>Total repayment</th><th>Status</th></tr></thead>
          <tbody>
            {rows.map((l) => (
              <tr key={l.id}><td><Link to={`/loans/${l.id}`}>{l.loan_code}</Link></td><td>{data?.names.get(l.customer_id) ?? '—'}</td><td>{formatDateDMY(l.loan_issue_date)}</td><td><Money value={l.loan_amount} /></td><td><Money value={l.total_repayment} /></td><td><StatusBadge status={l.status} /></td></tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={6} className="muted">No loans found.</td></tr>}
          </tbody>
        </table>
      )}
    </div>
  )
}
