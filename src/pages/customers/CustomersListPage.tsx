import { useState } from 'react'
import { Link } from 'react-router-dom'
import { listCustomers } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { useAuth } from '../../auth/AuthContext'
import { can } from '../../auth/roles'
import { ErrorNote, Loading, PageHeader, SearchField, TableEmpty, TableWrap } from '../../components/ui'

export function CustomersListPage() {
  const { role } = useAuth()
  const { data, error, loading } = useAsyncData(listCustomers, [])
  const [q, setQ] = useState('')
  const needle = q.trim().toLowerCase()
  const rows = (data ?? []).filter((c) => !needle || c.name.toLowerCase().includes(needle) || c.mobile.includes(needle) || c.customer_code.toLowerCase().includes(needle))
  const canCreate = can(role, 'customers', 'create')
  return (
    <div>
      <PageHeader title="Customers" subtitle="Everyone you lend to, searchable by name, mobile number or customer code." actions={canCreate && <Link className="btn" to="/customers/new">Add customer</Link>} />
      <div className="toolbar">
        <SearchField label="Search customers" placeholder="Search name, mobile or code" value={q} onChange={setQ} />
        {!loading && <span className="toolbar-count muted small">{rows.length} of {data?.length ?? 0}</span>}
      </div>
      <ErrorNote message={error} />
      {loading ? <Loading /> : (
        <TableWrap>
          <table className="table">
            <thead><tr><th>Code</th><th>Name</th><th>Mobile</th><th>Area</th></tr></thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}><td className="muted">{c.customer_code}</td><td><Link to={`/customers/${c.id}`}>{c.name}</Link></td><td>{c.mobile}</td><td>{c.area ?? '—'}</td></tr>
              ))}
              {rows.length === 0 && (data?.length ?? 0) === 0 && <TableEmpty colSpan={4} icon="users" title="No customers yet" action={canCreate ? <Link className="btn" to="/customers/new">Add the first customer</Link> : undefined}>Customers you add will appear here.</TableEmpty>}
              {rows.length === 0 && (data?.length ?? 0) > 0 && <TableEmpty colSpan={4} icon="search" title="No customers found">Try a different name, number or code.</TableEmpty>}
            </tbody>
          </table>
        </TableWrap>
      )}
    </div>
  )
}
