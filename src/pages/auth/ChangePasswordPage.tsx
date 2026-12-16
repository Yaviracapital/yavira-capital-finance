import { useState } from 'react'
import { BRAND } from '../../config/brand'
import { BUSINESS } from '../../config/business'
import { useAuth } from '../../auth/AuthContext'
import { changeOwnPassword, validateNewPassword } from '../../services/authService'

export function ChangePasswordPage() {
  const { currentUser, logout } = useAuth()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    const problem = validateNewPassword(password, confirm)
    if (problem) return setError(problem)
    if (!currentUser) return
    setBusy(true)
    try {
      await changeOwnPassword(currentUser.id, password)
      // A password change ends the old session (Firebase revokes it), so sign in again with the new password: deterministic and secure.
      sessionStorage.setItem(`${BRAND.storagePrefix}:notice`, 'Password saved. Please sign in with your new password.')
      await logout()
    } catch (err) {
      const code = (err as { code?: string }).code
      setError(code === 'auth/requires-recent-login' ? 'For security, sign out and sign in again with your Setup Code, then retry.' : 'Could not change the password. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="auth-page">
      <form className="card auth-card" onSubmit={onSubmit}>
        <img src={BRAND.logoPath} alt={BRAND.appName} className="auth-logo" />
        <h1>Set your password</h1>
        <p className="muted">Your Setup Code is one-time. Choose your own password to continue.</p>
        <label htmlFor="np">New password (min {BUSINESS.minPasswordLength} characters)</label>
        <input id="np" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        <label htmlFor="cp">Confirm new password</label>
        <input id="cp" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
        {error && <p role="alert" className="error">{error}</p>}
        <button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save password'}</button>
        <button type="button" className="link" onClick={() => void logout()}>Sign out</button>
      </form>
    </main>
  )
}
