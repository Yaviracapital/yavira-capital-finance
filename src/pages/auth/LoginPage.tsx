import { useEffect, useState } from 'react'
import { BRAND } from '../../config/brand'
import { useAuth } from '../../auth/AuthContext'
import { Icon } from '../../components/ui'

/** Left-hand brand panel shared by the sign-in and set-password screens (hidden on phones, where the card shows the logo instead). */
export function AuthAside() {
  return (
    <aside className="auth-aside" aria-hidden="true">
      <img className="brand-wordmark" src={BRAND.logo.onDark} alt="" />
      <div className="auth-pitch">
        <h2>Loans, made clear.</h2>
        <p>Every loan, payment and rupee is recorded once, checked, and traceable to the person who entered it.</p>
      </div>
      <ul className="auth-points">
        <li><Icon name="shield" size={16} />Role-based access with a full audit trail</li>
        <li><Icon name="receipt" size={16} />Numbered receipts and exact repayment schedules</li>
        <li><Icon name="trendingUp" size={16} />A cash ledger that always balances</li>
      </ul>
    </aside>
  )
}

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
      <AuthAside />
      <div className="auth-main">
        <form className="card auth-card" onSubmit={onSubmit}>
          <img src={BRAND.logo.onLight} alt={BRAND.appName} className="auth-logo" />
          <h1>Sign in</h1>
          <p className="auth-sub">Use the Login ID and password you were given.</p>
          {notice && <p role="status" className="notice">{notice}</p>}
          <div className="field">
            <label htmlFor="username">Login ID</label>
            <input id="username" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus />
          </div>
          <div className="field">
            <label htmlFor="password">Password</label>
            <input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </div>
          {error && <p role="alert" className="error">{error}</p>}
          <button type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        </form>
      </div>
    </main>
  )
}
