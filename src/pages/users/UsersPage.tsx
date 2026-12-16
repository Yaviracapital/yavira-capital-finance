import { Link } from 'react-router-dom'
import { listUsers } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { useAuth } from '../../auth/AuthContext'
import { can } from '../../auth/roles'
import { ErrorNote, Loading, PageHeader, TableWrap } from '../../components/ui'
import { formatDateTimeDMY } from '../../utils/date'

export function UsersPage() {
  const { role, currentUser } = useAuth()
  const { data, error, loading } = useAsyncData(listUsers, [])
  const names = new Map((data ?? []).map((u) => [u.id, u.full_name]))
  return (
    <div>
      <PageHeader title="Users" subtitle="People who can sign in. Passwords are never visible to anyone." actions={can(role, 'users', 'create') && <Link className="btn" to="/users/new">Add user</Link>} />
      <ErrorNote message={error} />
      {loading ? <Loading /> : (
        <TableWrap><table className="table">
          <thead><tr><th>Name</th><th>Login ID</th><th>Role</th><th>Status</th><th>Last sign-in</th><th>Created by</th><th /></tr></thead>
          <tbody>
            {(data ?? []).map((u) => (
              <tr key={u.id}>
                <td>{u.full_name}{u.id === currentUser?.id && <span className="muted"> (you)</span>}</td><td>{u.username}</td><td>{u.role === 'DB_Admin' ? 'DB Admin' : u.role}</td>
                <td>{u.active ? <span className="badge badge-ok">active</span> : <span className="badge badge-bad">disabled</span>}{u.must_change_password && <span className="badge badge-warn">awaiting first sign-in</span>}</td>
                <td>{formatDateTimeDMY(u.last_login_at, 'never')}</td><td>{u.created_by ? names.get(u.created_by) ?? '—' : '—'}</td>
                <td>{can(role, 'users', 'update') && <Link to={`/users/${u.id}`}>Manage</Link>}</td>
              </tr>
            ))}
          </tbody>
        </table></TableWrap>
      )}
    </div>
  )
}
