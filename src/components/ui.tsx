import { Link } from 'react-router-dom'
import type { ReactNode } from 'react'
import { formatINR } from '../utils/currency'
import type { LoanStatus, InstallmentStatus } from '../types/database.types'

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
      </div>
      <div className="actions">{actions}</div>
    </div>
  )
}

export function Money({ value }: { value: string | number }) {
  return <span className="money">{formatINR(value)}</span>
}

const BADGE: Record<string, string> = { active: 'info', overdue: 'bad', closed: 'ok', paid: 'ok', partial: 'warn', unpaid: 'muted', cancelled: 'muted', consolidated: 'muted' }
export function StatusBadge({ status }: { status: LoanStatus | InstallmentStatus }) {
  return <span className={`badge badge-${BADGE[status] ?? 'muted'}`}>{status}</span>
}

export function ErrorNote({ message }: { message: string | null | undefined }) {
  return message ? <p role="alert" className="error">{message}</p> : null
}

export function Loading({ what = 'Loading' }: { what?: string }) {
  return <p role="status" className="muted">{what}…</p>
}

export function Field({ label, htmlFor, children, hint }: { label: string; htmlFor: string; children: ReactNode; hint?: string }) {
  return (
    <div className="field">
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {hint && <span className="muted small">{hint}</span>}
    </div>
  )
}

export function BackLink({ to, children }: { to: string; children: ReactNode }) {
  return <p><Link to={to}>← {children}</Link></p>
}

/** Keeps only digits and one decimal point, max 2 decimals: the shape the server accepts for money. */
export function cleanMoneyInput(raw: string): string {
  const cleaned = raw.replace(/[^\d.]/g, '')
  const [whole, ...rest] = cleaned.split('.')
  return rest.length ? `${whole}.${rest.join('').slice(0, 2)}` : whole
}
