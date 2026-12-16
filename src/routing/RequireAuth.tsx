import type { ReactNode } from 'react'
import { useAuth } from '../auth/AuthContext'
import { LoginPage } from '../pages/auth/LoginPage'
import { ChangePasswordPage } from '../pages/auth/ChangePasswordPage'

/** Gates the whole app behind login. A profile flagged must_change_password (new account / admin reset) sees only
 *  the Change Password screen until it sets its own password. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { currentUser, loading } = useAuth()
  if (loading) return <p role="status" className="center-note">Loading…</p>
  if (!currentUser) return <LoginPage />
  if (currentUser.must_change_password) return <ChangePasswordPage />
  return <>{children}</>
}
