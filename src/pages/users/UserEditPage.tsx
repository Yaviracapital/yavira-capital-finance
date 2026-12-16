import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { getUser } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { useAuth } from '../../auth/AuthContext'
import { callCommand } from '../../lib/commandApi'
import { BackLink, ErrorNote, Field, Loading, PageHeader, Alert, useDialogs } from '../../components/ui'
import { SetupCodeCard } from '../../components/SetupCodeCard'
import type { ProfileRow, UserRole } from '../../types/database.types'

export function UserEditPage() {
  const { id = '' } = useParams()
  const { data: user, loading, reload } = useAsyncData(() => getUser(id), [id])
  if (loading) return <Loading />
  if (!user) return <div className="card"><ErrorNote message="User not found." /><BackLink to="/users">Users</BackLink></div>
  return <UserEditor key={user.id + user.updated_at} user={user} onChanged={reload} />
}

function UserEditor({ user, onChanged }: { user: ProfileRow; onChanged: () => void }) {
  const navigate = useNavigate()
  const dialogs = useDialogs()
  const { currentUser } = useAuth()
  const isSelf = currentUser?.id === user.id
  const [v, setV] = useState({ fullName: user.full_name, phone: user.phone ?? '', role: user.role, active: user.active })
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [code, setCode] = useState<string | null>(null)

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setSaved(false)
    try {
      await callCommand('updateUser', { userId: user.id, ...v })
      setSaved(true)
      onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.')
    }
  }
  async function reset() {
    if (!(await dialogs.confirm({ title: `Reset ${user.full_name}'s password?`, message: 'Their current sessions end immediately and they must use the new one-time code.', confirmLabel: 'Reset password', danger: true }))) return
    setError(null)
    try {
      setCode((await callCommand<{ setupCode: string }>('resetUserPassword', { userId: user.id })).setupCode)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset the password.')
    }
  }
  async function remove() {
    if (!(await dialogs.confirm({ title: `Delete ${user.full_name}?`, message: 'They can no longer sign in, and their Login ID can never be reused. Their past work stays on record.', confirmLabel: 'Delete user', danger: true }))) return
    setError(null)
    try {
      await callCommand('deleteUser', { userId: user.id })
      navigate('/users')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete.')
    }
  }

  return (
    <div>
      <BackLink to="/users">Users</BackLink>
      {code && <SetupCodeCard name={user.full_name} loginId={user.username} role={user.role} setupCode={code} phone={user.phone} onDismiss={() => { setCode(null); onChanged() }} />}
      <PageHeader title={user.full_name} subtitle={`Login ID: ${user.username}`} actions={<span className={`badge badge-${user.active ? 'ok' : 'bad'}`}>{user.active ? 'active' : 'disabled'}</span>} />
      <form className="card form-card" onSubmit={save}>
        <div className="form-grid">
          <Field label="Full name" htmlFor="fullName" required><input id="fullName" value={v.fullName} onChange={(e) => setV({ ...v, fullName: e.target.value })} required maxLength={80} /></Field>
          <Field label="Mobile" htmlFor="phone"><input id="phone" inputMode="numeric" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} pattern="\d{10}|" /></Field>
          <Field label="Role" htmlFor="role" hint={isSelf ? 'You cannot change your own role.' : undefined}>
            <select id="role" value={v.role} disabled={isSelf} onChange={(e) => setV({ ...v, role: e.target.value as UserRole })}><option>Staff</option><option>Manager</option><option>DB_Admin</option></select>
          </Field>
          <Field label="Status" htmlFor="active" hint={isSelf ? 'You cannot disable yourself.' : 'A disabled user cannot sign in; their sessions end immediately.'}>
            <select id="active" value={v.active ? 'yes' : 'no'} disabled={isSelf} onChange={(e) => setV({ ...v, active: e.target.value === 'yes' })}><option value="yes">Active</option><option value="no">Disabled</option></select>
          </Field>
        </div>
        <ErrorNote message={error} />
        {saved && <Alert tone="ok">Saved.</Alert>}
        <div className="form-actions">
          <button type="submit">Save changes</button>
          {!isSelf && <button type="button" className="secondary" onClick={() => void reset()}>Reset password</button>}
          {!isSelf && <button type="button" className="secondary" onClick={() => void remove()}>Delete user</button>}
        </div>
      </form>
    </div>
  )
}
