import { BRAND } from '../../config/brand'
import { useAuth } from '../../auth/AuthContext'

export function DashboardPage() {
  const { currentUser } = useAuth()
  return (
    <div className="card">
      <h1>Welcome, {currentUser?.full_name}</h1>
      <p>Signed in as <strong>{currentUser?.role}</strong>.</p>
      <p className="muted">
        {BRAND.appName} — Phase 1 foundation. Customers, loans, collections and reports arrive in Phase 2.
      </p>
    </div>
  )
}
