import { useState } from 'react'
import { Link } from 'react-router-dom'
import { listCustomers, listLoans } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { useAuth } from '../../auth/AuthContext'
import { can } from '../../auth/roles'
import { ErrorNote, Field, Loading, Money, PageHeader, StatusBadge, TableEmpty, TableWrap } from '../../components/ui'
import { formatDateDMY } from '../../utils/date'

export function LoansListPage() {
  const { role } = useAuth()
  const { data, error, loading } = useAsyncData(async () => {
    const [loans, customers] = await Promise.all([listLoans(), listCustomers()])
    return { loans, names: new Map(customers.map((c) => [c.id, c.name])) }
  }, [])
  const [status, setStatus] = useState('')
  const rows = (data?.loans ?? []).filter((l) => !status || l.status === status)
  const canCreate = can(role, 'loans', 'create')
  return (
    <div>
      <PageHeader title="Loans" subtitle="Every loan with its customer, amount and current status." actions={canCreate && <Link className="btn" to="/loans/new">New loan</Link>} />
      <div className="toolbar">
        <Field label="Status" htmlFor="status">
          <select id="status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option><option value="active">Active</option><option value="overdue">Overdue</option><option value="closed">Closed</option><option value="consolidated">Consolidated</option>
          </select>
        </Field>
        {!loading && <span className="toolbar-count muted small">{rows.length} of {data?.loans.length ?? 0}</span>}
      </div>
      <ErrorNote message={error} />
      {loading ? <Loading /> : (
        <TableWrap>
          <table className="table">
            <thead><tr><th>Loan</th><th>Customer</th><th>Issued</th><th className="num">Amount</th><th className="num">Total repayment</th><th>Status</th></tr></thead>
            <tbody>
              {rows.map((l) => (
                <tr key={l.id}><td><Link to={`/loans/${l.id}`}>{l.loan_code}</Link></td><td>{data?.names.get(l.customer_id) ?? '—'}</td><td>{formatDateDMY(l.loan_issue_date)}</td><td className="num"><Money value={l.loan_amount} /></td><td className="num"><Money value={l.total_repayment} /></td><td><StatusBadge status={l.status} /></td></tr>
              ))}
              {rows.length === 0 && (data?.loans.length ?? 0) === 0 && <TableEmpty colSpan={6} icon="landmark" title="No loans yet" action={canCreate ? <Link className="btn" to="/loans/new">Create the first loan</Link> : undefined}>Loans you create will appear here.</TableEmpty>}
              {rows.length === 0 && (data?.loans.length ?? 0) > 0 && <TableEmpty colSpan={6} icon="search" title="No loans with this status">Choose another status above.</TableEmpty>}
            </tbody>
          </table>
        </TableWrap>
      )}
    </div>
  )
}
