import { useState } from 'react'
import { Link } from 'react-router-dom'
import { listCustomers } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { useAuth } from '../../auth/AuthContext'
import { can } from '../../auth/roles'
import { ErrorNote, Loading, PageHeader } from '../../components/ui'

export function CustomersListPage() {
  const { role } = useAuth()
  const { data, error, loading } = useAsyncData(listCustomers, [])
  const [q, setQ] = useState('')
  const needle = q.trim().toLowerCase()
  const rows = (data ?? []).filter((c) => !needle || c.name.toLowerCase().includes(needle) || c.mobile.includes(needle) || c.customer_code.toLowerCase().includes(needle))
  return (
    <div>
      <PageHeader title="Customers" actions={can(role, 'customers', 'create') && <Link className="btn" to="/customers/new">Add customer</Link>} />
      <input aria-label="Search customers" placeholder="Search name, mobile or code" value={q} onChange={(e) => setQ(e.target.value)} />
      <ErrorNote message={error} />
      {loading ? <Loading /> : (
        <table className="table">
          <thead><tr><th>Code</th><th>Name</th><th>Mobile</th><th>Area</th></tr></thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id}><td>{c.customer_code}</td><td><Link to={`/customers/${c.id}`}>{c.name}</Link></td><td>{c.mobile}</td><td>{c.area ?? '—'}</td></tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={4} className="muted">No customers found.</td></tr>}
          </tbody>
        </table>
      )}
    </div>
  )
}
