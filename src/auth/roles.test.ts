import { describe, expect, it } from 'vitest'
import { can, type Module } from './roles'
import { BUSINESS } from '../config/business'
import type { UserRole } from '../types/database.types'

const MODULES: Module[] = ['customers', 'loans', 'installments', 'collections', 'receipts', 'expenses', 'reports', 'users', 'settings', 'auditLogs', 'capitalPools', 'capitalLedger', 'creditCheck', 'forensics', 'creditAssessment']

describe('role matrix (decisions E-1, E-2)', () => {
  it('has exactly the three decided roles', () => {
    expect([...BUSINESS.roles]).toEqual(['DB_Admin', 'Manager', 'Staff'])
  })

  it('E-2: Staff can view but never create/update/delete customers', () => {
    expect(can('Staff', 'customers', 'view')).toBe(true)
    for (const a of ['create', 'update', 'delete'] as const) expect(can('Staff', 'customers', a)).toBe(false)
  })

  it('Manager and DB_Admin can create and update customers', () => {
    for (const r of ['Manager', 'DB_Admin'] as UserRole[]) {
      expect(can(r, 'customers', 'create')).toBe(true)
      expect(can(r, 'customers', 'update')).toBe(true)
    }
  })

  it('only DB_Admin can delete anything', () => {
    for (const r of ['Manager', 'Staff'] as UserRole[]) for (const m of MODULES) expect(can(r, m, 'delete')).toBe(false)
    expect(MODULES.some((m) => can('DB_Admin', m, 'delete'))).toBe(true)
  })

  it('Staff records collections, receipts and expenses but cannot see capital, users, settings or the audit log', () => {
    for (const m of ['collections', 'receipts', 'expenses'] as Module[]) expect(can('Staff', m, 'create')).toBe(true)
    for (const m of ['capitalPools', 'capitalLedger', 'users', 'settings', 'auditLogs'] as Module[]) expect(can('Staff', m, 'view')).toBe(false)
  })

  it('Manager cannot change settings and can only view+create users', () => {
    expect(can('Manager', 'settings', 'view')).toBe(false)
    expect(can('Manager', 'users', 'update')).toBe(false)
    expect(can('Manager', 'users', 'create')).toBe(true)
  })

  it('only DB_Admin sees the credit-check analyser and the document checks', () => {
    for (const m of ['creditCheck', 'forensics', 'creditAssessment'] as Module[]) {
      expect(can('DB_Admin', m, 'view')).toBe(true)
      expect(can('Manager', m, 'view')).toBe(false)
      expect(can('Staff', m, 'view')).toBe(false)
    }
  })

  it('fails closed for a missing, legacy or unknown role (including the removed Partner role)', () => {
    expect(can(null, 'customers', 'view')).toBe(false)
    expect(can(undefined, 'customers', 'view')).toBe(false)
    expect(can('Partner' as UserRole, 'customers', 'view')).toBe(false)
    expect(can('admin' as UserRole, 'customers', 'view')).toBe(false)
  })
})
