import type { Module } from '../../auth/roles'

export interface NavItem {
  to: string
  label: string
  /** Module the item is gated on for view access; omitted = any signed-in role. */
  module?: Module
}

export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Dashboard' },
  { to: '/customers', label: 'Customers', module: 'customers' },
  { to: '/loans', label: 'Loans', module: 'loans' },
  { to: '/collections', label: 'Collections', module: 'collections' },
  { to: '/expenses', label: 'Expenses', module: 'expenses' },
  { to: '/cash-ledger', label: 'Cash ledger', module: 'capitalLedger' },
  { to: '/reports', label: 'Reports', module: 'reports' },
  { to: '/users', label: 'Users', module: 'users' },
  { to: '/audit-logs', label: 'Audit log', module: 'auditLogs' },
  { to: '/settings', label: 'Settings', module: 'settings' },
]
