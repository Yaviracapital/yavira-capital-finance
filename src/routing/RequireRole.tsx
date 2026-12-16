import type { ReactNode } from 'react'
import { useAuth } from '../auth/AuthContext'
import { can, type Action, type Module } from '../auth/roles'

/** Route guard for UX only (firestore.rules is the real boundary). */
export function RequireRole({ module, action = 'view', children }: { module: Module; action?: Action; children: ReactNode }) {
  const { role } = useAuth()
  if (!can(role, module, action)) {
    return (
      <div className="card" role="alert">
        <h1>Not allowed</h1>
        <p>Your role does not have access to this page.</p>
      </div>
    )
  }
  return <>{children}</>
}
