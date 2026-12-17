import { Link } from 'react-router-dom'
import type { ReactNode } from 'react'
import { formatINR } from '../../utils/currency'
import type { LoanStatus, InstallmentStatus } from '../../types/database.types'
import { Icon, type IconName } from './Icon'

export { Icon, type IconName } from './Icon'
export { DialogProvider, useDialogs } from './dialogs'
export { BrandLoader } from './BrandLoader'
export { BarChart, type Bar } from './BarChart'

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {subtitle && <p className="page-subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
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
  return <div role="status" className="loading"><span className="spinner" aria-hidden="true" />{what}…</div>
}

export function Alert({ tone = 'info', children }: { tone?: 'info' | 'ok' | 'warn' | 'error'; children: ReactNode }) {
  const icon: IconName = tone === 'ok' ? 'checkCircle' : tone === 'info' ? 'info' : 'alert'
  return <div className={`alert alert-${tone}`} role={tone === 'error' || tone === 'warn' ? 'alert' : undefined}><Icon name={icon} size={18} /><div>{children}</div></div>
}

export function EmptyState({ icon = 'list', title, children, action }: { icon?: IconName; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty-state">
      <span className="empty-icon"><Icon name={icon} size={24} /></span>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  )
}

export function Field({ label, htmlFor, children, hint, required }: { label: string; htmlFor: string; children: ReactNode; hint?: string; required?: boolean }) {
  return (
    <div className="field">
      <label htmlFor={htmlFor}>{label}{required && <span className="req" aria-hidden="true">*</span>}</label>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </div>
  )
}

/** A money <input> with a rupee prefix. Pass the usual input props. */
export function MoneyInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <div className="input-affix"><span aria-hidden="true">₹</span><input inputMode="decimal" {...props} /></div>
}

export function BackLink({ to, children }: { to: string; children: ReactNode }) {
  return <p className="back-link"><Link to={to}><Icon name="chevronLeft" size={14} />{children}</Link></p>
}

export type StatTone = 'plum' | 'marigold' | 'ok' | 'bad' | 'warn'
export function StatCard({ label, value, hint, icon, tone = 'plum', valueTone, to }: { label: string; value: ReactNode; hint?: ReactNode; icon?: IconName; tone?: StatTone; valueTone?: 'bad' | 'ok'; to?: string }) {
  const body = (
    <>
      <div className="stat-top">
        <span className="stat-label">{label}</span>
        {icon && <span className={`stat-icon tone-${tone}`}><Icon name={icon} size={17} /></span>}
      </div>
      <span className={`stat-value${valueTone ? ` is-${valueTone}` : ''}`}>{value}</span>
      {hint && <span className="stat-hint">{hint}</span>}
    </>
  )
  return to ? <Link to={to} className="stat-card">{body}</Link> : <div className="stat-card">{body}</div>
}

export function Panel({ eyebrow, title, link, note, children }: { eyebrow?: string; title: string; link?: { to: string; label: string }; note?: string; children: ReactNode }) {
  return (
    <section className="panel">
      <div className="panel-head">
        <div>{eyebrow && <span className="eyebrow">{eyebrow}</span>}<h2>{title}</h2></div>
        {link ? <Link className="panel-link" to={link.to}>{link.label}<Icon name="arrowRight" size={13} /></Link> : note ? <span className="panel-note">{note}</span> : null}
      </div>
      {children}
    </section>
  )
}

/** Keeps only digits and one decimal point, max 2 decimals: the shape the server accepts for money. */
export function cleanMoneyInput(raw: string): string {
  const cleaned = raw.replace(/[^\d.]/g, '')
  const [whole, ...rest] = cleaned.split('.')
  return rest.length ? `${whole}.${rest.join('').slice(0, 2)}` : whole
}

/** Scrolls sideways inside its own card on narrow screens, so a wide table never widens the page. */
export function TableWrap({ children }: { children: ReactNode }) {
  return <div className="table-wrap">{children}</div>
}

/** One row spanning the table: the "nothing here" message, optionally with an icon and an action. */
export function TableEmpty({ colSpan, icon = 'list', title, children, action }: { colSpan: number; icon?: IconName; title: string; children?: ReactNode; action?: ReactNode }) {
  return <tr className="table-empty"><td colSpan={colSpan}><EmptyState icon={icon} title={title} action={action}>{children}</EmptyState></td></tr>
}

export function SearchField({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <div className="field grow search-field">
      <label htmlFor="search" className="sr-only">{label}</label>
      <Icon name="search" size={16} />
      <input id="search" type="search" aria-label={label} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  )
}
