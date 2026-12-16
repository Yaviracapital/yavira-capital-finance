import type { Module } from '../../auth/roles'

export interface NavItem {
  to: string
  label: string
  /** Module the item is gated on for view access; omitted = any signed-in role. */
  module?: Module
}

// Reports and settings arrive in the next Phase 2 slices.
export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Dashboard' },
  { to: '/customers', label: 'Customers', module: 'customers' },
  { to: '/loans', label: 'Loans', module: 'loans' },
  { to: '/collections', label: 'Collections', module: 'collections' },
  { to: '/expenses', label: 'Expenses', module: 'expenses' },
  { to: '/cash-ledger', label: 'Cash ledger', module: 'capitalLedger' },
  { to: '/users', label: 'Users', module: 'users' },
  { to: '/audit-logs', label: 'Audit log', module: 'auditLogs' },
]
