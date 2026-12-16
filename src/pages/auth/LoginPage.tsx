import { useEffect, useState } from 'react'
import { BRAND } from '../../config/brand'
import { useAuth } from '../../auth/AuthContext'

export function LoginPage() {
  const { login } = useAuth()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const noticeKey = `${BRAND.storagePrefix}:notice`
  // Read without removing (React may run an initializer twice in development), clear after the first paint.
  const [notice] = useState(() => sessionStorage.getItem(noticeKey))
  useEffect(() => sessionStorage.removeItem(noticeKey), [noticeKey])

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      // One generic message for every failure: never reveal whether the user exists.
      if (!(await login(username, password))) setError('Incorrect Login ID or password, or the account is disabled.')
    } catch {
      setError('Could not sign in. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="auth-page">
      <form className="card auth-card" onSubmit={onSubmit}>
        <img src={BRAND.logoPath} alt={BRAND.appName} className="auth-logo" />
        <h1>Sign in</h1>
        {notice && <p role="status" className="notice">{notice}</p>}
        <label htmlFor="username">Login ID</label>
        <input id="username" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus />
        <label htmlFor="password">Password</label>
        <input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        {error && <p role="alert" className="error">{error}</p>}
        <button type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        {BRAND.placeholder && <p className="muted small">Placeholder branding — final name and logo pending.</p>}
      </form>
    </main>
  )
}
