import type { Module } from '../../auth/roles'

export interface NavItem {
  to: string
  label: string
  /** Module the item is gated on for view access; omitted = any signed-in role. */
  module?: Module
}

// Phase 1 exposes only the dashboard. Phase 2 adds Customers, Loans, Collections, Receipts, Expenses, Capital,
// Reports, Users, Settings and Audit Logs here (each gated by its module in roles.ts).
export const NAV_ITEMS: NavItem[] = [{ to: '/', label: 'Dashboard' }]
