// UI-level permission matrix (what to SHOW). It is NOT a security boundary: firestore.rules and the
// server functions are. Keep this file and firestore.rules in step; src/auth/roles.test.ts pins the
// decisions (e.g. E-2: Staff cannot create customers) so the two cannot drift silently the way
// the IM original did (its Staff matrix allowed customer writes that the rules denied).

import type { UserRole } from '../types/database.types'

export type Role = UserRole

export type Module =
  | 'customers'
  | 'loans'
  | 'installments'
  | 'collections'
  | 'receipts'
  | 'expenses'
  | 'reports'
  | 'users'
  | 'settings'
  | 'auditLogs'
  | 'capitalPools'
  | 'capitalLedger'
  /** Credit-check analyser (DB_Admin only, owner decision 2026-12-20). */
  | 'creditCheck'
  /** Document forensic checks (DB_Admin only, owner decision 2026-12-20). */
  | 'forensics'
  /** Credit assessment reports (DB_Admin only, decision B-14). */
  | 'creditAssessment'

export type Action = 'view' | 'create' | 'update' | 'delete'

const PERMISSIONS: Record<Role, Partial<Record<Module, Action[]>>> = {
  DB_Admin: {
    customers: ['view', 'create', 'update', 'delete'],
    loans: ['view', 'create', 'update', 'delete'],
    installments: ['view', 'update'],
    collections: ['view', 'create', 'update', 'delete'],
    receipts: ['view', 'create', 'delete'],
    expenses: ['view', 'create', 'update', 'delete'],
    reports: ['view'],
    users: ['view', 'create', 'update', 'delete'],
    settings: ['view', 'update'],
    auditLogs: ['view'],
    capitalPools: ['view', 'create', 'update'],
    capitalLedger: ['view', 'create'],
    creditCheck: ['view'],
    forensics: ['view'],
    creditAssessment: ['view', 'create', 'update', 'delete'],
  },
  Manager: {
    customers: ['view', 'create', 'update'],
    loans: ['view', 'create', 'update'],
    installments: ['view', 'update'],
    collections: ['view', 'create', 'update'],
    receipts: ['view', 'create'],
    expenses: ['view', 'create', 'update'],
    reports: ['view'],
    // A Manager may create Staff logins only (enforced server-side), never edit/disable/delete accounts.
    users: ['view', 'create'],
    auditLogs: ['view'],
    capitalPools: ['view', 'create', 'update'],
    capitalLedger: ['view', 'create'],
  },
  Staff: {
    // Decision E-2: Staff is VIEW-ONLY on customers (and on loans). Staff records collections/receipts/expenses.
    customers: ['view'],
    loans: ['view'],
    installments: ['view'],
    collections: ['view', 'create'],
    receipts: ['view', 'create'],
    expenses: ['view', 'create'],
    reports: ['view'],
  },
}

export function can(role: Role | null | undefined, module: Module, action: Action): boolean {
  if (!role) return false
  // A stored profile can carry an unexpected role value (old data, manual edit): fail closed, never throw.
  const modules = PERMISSIONS[role]
  if (!modules) return false
  const allowed = modules[module]
  return allowed ? allowed.includes(action) : false
}
