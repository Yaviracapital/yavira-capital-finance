import { Fragment } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { NAV_ITEMS } from './navConfig'
import { Icon } from '../ui/Icon'

const SEGMENTS: Record<string, string> = {
  new: 'New',
  edit: 'Edit',
  'correct-schedule': 'Correct schedule',
  'cash-ledger': 'Cash ledger',
  calendar: 'Calendar',
  pending: 'Pending collections',
  'calendar-sync': 'Google Calendar',
  consolidate: 'Consolidate / top up',
  'audit-logs': 'Audit log',
  'collection-summary': 'Collection summary',
  payments: 'Payments received',
  dues: 'Dues and overdue',
  outstanding: 'Outstanding balances',
  ageing: 'Overdue ageing',
  efficiency: 'Collection efficiency',
  collectors: 'Collections by staff',
  forecast: 'Cash forecast',
  statement: 'Statement',
}
const looksLikeId = (s: string) => /^[0-9a-zA-Z_-]{18,}$/.test(s) || /^\d+$/.test(s)

export interface Crumb { label: string; to: string | null }

/** Trail derived from the URL (never a navigation source of truth). Only a first level that is a real nav item links anywhere. */
export function crumbsFor(pathname: string): Crumb[] {
  const segs = pathname.split('/').filter(Boolean)
  if (segs.length === 0) return [{ label: 'Dashboard', to: null }]
  return segs.map((seg, i) => {
    const nav = i === 0 ? NAV_ITEMS.find((n) => n.to === `/${seg}`) : undefined
    const label = nav?.label ?? (looksLikeId(seg) ? 'Details' : SEGMENTS[seg] ?? seg.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase()))
    return { label, to: nav && i < segs.length - 1 ? nav.to : null }
  })
}

export function Breadcrumbs() {
  const crumbs = crumbsFor(useLocation().pathname)
  return (
    <nav className="breadcrumbs" aria-label="Breadcrumb">
      {crumbs.length > 1 || crumbs[0].label !== 'Dashboard' ? <Link to="/">Home</Link> : null}
      {crumbs.map((c, i) => (
        <Fragment key={i}>
          {(i > 0 || crumbs[0].label !== 'Dashboard') && <Icon name="chevronRight" size={12} className="sep" />}
          {c.to ? <Link to={c.to}>{c.label}</Link> : <span aria-current={i === crumbs.length - 1 ? 'page' : undefined}>{c.label}</span>}
        </Fragment>
      ))}
    </nav>
  )
}
