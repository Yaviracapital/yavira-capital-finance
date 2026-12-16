import { Link } from 'react-router-dom'
import { useRef, useState } from 'react'
import { useAuth } from '../../auth/AuthContext'
import { callCommand, newRequestId } from '../../lib/commandApi'
import { BackLink, ErrorNote, Field, PageHeader } from '../../components/ui'
import { SetupCodeCard } from '../../components/SetupCodeCard'
import type { ProfileRow, UserRole } from '../../types/database.types'

export function UserCreatePage() {
  const { role } = useAuth()
  const roles: UserRole[] = role === 'DB_Admin' ? ['Staff', 'Manager', 'DB_Admin'] : ['Staff'] // a Manager may create Staff only (also enforced by the server)
  const requestId = useRef(newRequestId())
  const [v, setV] = useState({ fullName: '', username: '', role: 'Staff' as UserRole, phone: '' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [created, setCreated] = useState<{ profile: ProfileRow; setupCode: string } | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      const out = await callCommand<{ profile: ProfileRow; setupCode: string | null }>('createUser', { requestId: requestId.current, ...v })
      if (!out.setupCode) setError('This user was already created by an earlier attempt, and the one-time code cannot be shown again. Open Users → Manage → Reset password to issue a new one.')
      else setCreated({ profile: out.profile, setupCode: out.setupCode })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the user.')
    } finally {
      setBusy(false)
    }
  }

  if (created) {
    return (
      <div>
        <BackLink to="/users">Users</BackLink>
        <SetupCodeCard name={created.profile.full_name} loginId={created.profile.username} role={created.profile.role} setupCode={created.setupCode} phone={created.profile.phone} onDismiss={() => { setCreated(null); requestId.current = newRequestId(); setV({ fullName: '', username: '', role: 'Staff', phone: '' }) }} />
      </div>
    )
  }
  return (
    <div>
    <BackLink to="/users">Users</BackLink>
    <PageHeader title="Add user" subtitle="A one-time setup code is generated; the person chooses their own password at first sign-in." />
    <form className="card form-card" onSubmit={submit}>
      <div className="form-grid">
        <Field label="Full name" htmlFor="fullName" required><input id="fullName" value={v.fullName} onChange={(e) => setV({ ...v, fullName: e.target.value })} required maxLength={80} /></Field>
        <Field label="Login ID" htmlFor="username" required hint="3–30 letters, digits, dot, dash or underscore. Cannot be changed later."><input id="username" value={v.username} onChange={(e) => setV({ ...v, username: e.target.value })} required pattern="[A-Za-z0-9._\-]{3,30}" autoCapitalize="off" /></Field>
        <Field label="Role" htmlFor="role" required><select id="role" value={v.role} onChange={(e) => setV({ ...v, role: e.target.value as UserRole })}>{roles.map((r) => <option key={r} value={r}>{r}</option>)}</select></Field>
        <Field label="Mobile (for WhatsApp sharing)" htmlFor="phone"><input id="phone" inputMode="numeric" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} pattern="\d{10}|" /></Field>
      </div>
      <ErrorNote message={error} />
      <div className="form-actions">
        <button type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create user'}</button>
        <Link className="btn secondary" to="/users">Cancel</Link>
      </div>
    </form>
    </div>
  )
}
