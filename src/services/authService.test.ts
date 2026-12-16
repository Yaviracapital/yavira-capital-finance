import { describe, expect, it } from 'vitest'
import { isUsableProfile, validateNewPassword } from './authService'
import type { ProfileRow } from '../types/database.types'

const base: ProfileRow = {
  id: 'u1', full_name: 'A', username: 'a', role: 'Staff', phone: null, active: true, last_login_at: null,
  created_at: '', updated_at: '', created_by: null, deleted_at: null, deleted_by: null, must_change_password: false,
}

describe('isUsableProfile', () => {
  it('accepts an active, non-archived profile with a known role', () => expect(isUsableProfile(base)).toBe(true))
  it('rejects missing, disabled, archived and unknown-role profiles', () => {
    expect(isUsableProfile(undefined)).toBe(false)
    expect(isUsableProfile({ ...base, active: false })).toBe(false)
    expect(isUsableProfile({ ...base, deleted_at: '2026-01-01T00:00:00Z' })).toBe(false)
    expect(isUsableProfile({ ...base, role: 'Partner' as ProfileRow['role'] })).toBe(false)
  })
})

describe('validateNewPassword', () => {
  it('requires the minimum length, matching confirmation and not digits only', () => {
    expect(validateNewPassword('short1', 'short1')).toMatch(/at least/)
    expect(validateNewPassword('longenough1', 'different1')).toMatch(/do not match/)
    expect(validateNewPassword('123456789', '123456789')).toMatch(/only digits/)
    expect(validateNewPassword('Str0ngPassw', 'Str0ngPassw')).toBeNull()
  })
})
