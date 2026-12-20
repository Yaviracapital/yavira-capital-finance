import type { Module } from '../../auth/roles'
import type { IconName } from '../ui/Icon'

export interface NavItem {
  to: string
  label: string
  icon: IconName
  /** Module the item is gated on for view access; omitted = any signed-in role. */
  module?: Module
  /** Highlight only on this exact path (so /collections does not light up on /collections/calendar). */
  exact?: boolean
}
export interface NavGroup { label: string; items: NavItem[] }

export const NAV_GROUPS: NavGroup[] = [
  { label: 'Overview', items: [{ to: '/', label: 'Dashboard', icon: 'grid' }, { to: '/notifications', label: 'Notifications', icon: 'bell' }, { to: '/calendar-sync', label: 'Google Calendar', icon: 'calendar' }] },
  {
    label: 'Lending',
    items: [
      { to: '/customers', label: 'Customers', icon: 'users', module: 'customers' },
      { to: '/loans', label: 'Loans', icon: 'landmark', module: 'loans' },
      { to: '/collections', label: 'Collections', icon: 'wallet', module: 'collections', exact: true },
      { to: '/collections/pending', label: 'Pending collections', icon: 'alert', module: 'collections' },
      { to: '/collections/calendar', label: 'Collection calendar', icon: 'calendarClock', module: 'collections' },
      { to: '/receipts', label: 'Receipts', icon: 'receipt', module: 'receipts' },
      { to: '/credit-check', label: 'Credit check', icon: 'shield', module: 'creditCheck' },
      { to: '/document-checks', label: 'Document checks', icon: 'fileText', module: 'forensics' },
      { to: '/credit-assessments', label: 'Credit assessments', icon: 'barChart', module: 'creditAssessment' },
    ],
  },
  {
    label: 'Finance',
    items: [
      { to: '/expenses', label: 'Expenses', icon: 'banknote', module: 'expenses' },
      { to: '/cash-ledger', label: 'Cash ledger', icon: 'trendingUp', module: 'capitalLedger' },
      { to: '/reports', label: 'Reports', icon: 'barChart', module: 'reports' },
    ],
  },
  {
    label: 'Administration',
    items: [
      { to: '/users', label: 'Users', icon: 'userCog', module: 'users' },
      { to: '/audit-logs', label: 'Audit log', icon: 'history', module: 'auditLogs' },
      { to: '/import', label: 'Import data', icon: 'upload', module: 'settings' },
      { to: '/settings', label: 'Settings', icon: 'settings', module: 'settings' },
    ],
  },
]

export const NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((g) => g.items)

/** Items shown in the phone bottom bar; everything else is one tap away in the drawer. */
export const BOTTOM_NAV_PATHS = ['/', '/customers', '/loans', '/collections']
