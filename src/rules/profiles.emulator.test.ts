// Real firestore.rules, real emulator. Phase 1 contract: profiles are protected, everything else is closed.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { addDoc, collection, deleteDoc, doc, getDoc, getDocs, setDoc, updateDoc } from 'firebase/firestore'
import { clearEmulators, closeClients, dbAs, outcome, seedDoc, seedUser } from '../test/emulator'

let adminUid: string, managerUid: string, staffUid: string, disabledUid: string

beforeEach(async () => {
  await clearEmulators()
  adminUid = await seedUser({ username: 'admin1', role: 'DB_Admin' })
  managerUid = await seedUser({ username: 'manager1', role: 'Manager' })
  staffUid = await seedUser({ username: 'staff1', role: 'Staff' })
  disabledUid = await seedUser({ username: 'gone1', role: 'Staff', active: false })
})
afterEach(closeClients)

describe('profiles: reads', () => {
  it('an anonymous caller cannot read any profile', async () => {
    expect(await outcome(getDoc(doc(await dbAs(), 'profiles', staffUid)))).toBe('denied')
  })
  it('every active role can read its own profile and other profiles (Staff-or-above)', async () => {
    for (const [user, uid] of [['staff1', staffUid], ['manager1', managerUid], ['admin1', adminUid]] as const) {
      const db = await dbAs(user)
      expect(await outcome(getDoc(doc(db, 'profiles', uid)))).toBe('allowed')
      expect(await outcome(getDoc(doc(db, 'profiles', adminUid)))).toBe('allowed')
    }
  })
  it('a disabled user can still read ONLY its own profile (so login can tell it is disabled)', async () => {
    const db = await dbAs('gone1')
    expect(await outcome(getDoc(doc(db, 'profiles', disabledUid)))).toBe('allowed')
    expect(await outcome(getDoc(doc(db, 'profiles', staffUid)))).toBe('denied')
  })
})

describe('profiles: writes', () => {
  it('nobody can create a profile from a client, not even DB_Admin (server only)', async () => {
    const db = await dbAs('admin1')
    expect(await outcome(setDoc(doc(db, 'profiles', 'new-uid'), { role: 'DB_Admin', active: true, deleted_at: null }))).toBe('denied')
  })
  it('a user can update only self-service fields on their own profile', async () => {
    const db = await dbAs('staff1')
    expect(await outcome(updateDoc(doc(db, 'profiles', staffUid), { full_name: 'New Name', phone: '9999999999', must_change_password: false }))).toBe('allowed')
  })
  it('a user cannot escalate their own role, re-activate or un-archive themselves', async () => {
    const db = await dbAs('staff1')
    expect(await outcome(updateDoc(doc(db, 'profiles', staffUid), { role: 'DB_Admin' }))).toBe('denied')
    expect(await outcome(updateDoc(doc(db, 'profiles', staffUid), { active: false }))).toBe('denied')
    expect(await outcome(updateDoc(doc(db, 'profiles', staffUid), { deleted_at: null, deleted_by: 'x' }))).toBe('denied')
  })
  it('a user cannot edit someone else (Manager/Staff), but DB_Admin can', async () => {
    expect(await outcome(updateDoc(doc(await dbAs('staff1'), 'profiles', managerUid), { full_name: 'x' }))).toBe('denied')
    expect(await outcome(updateDoc(doc(await dbAs('manager1'), 'profiles', staffUid), { full_name: 'x' }))).toBe('denied')
    expect(await outcome(updateDoc(doc(await dbAs('admin1'), 'profiles', staffUid), { role: 'Manager' }))).toBe('allowed')
  })
  it('nobody can hard-delete a profile, even DB_Admin', async () => {
    expect(await outcome(deleteDoc(doc(await dbAs('admin1'), 'profiles', staffUid)))).toBe('denied')
  })
  it('a disabled user cannot update even their own profile', async () => {
    expect(await outcome(updateDoc(doc(await dbAs('gone1'), 'profiles', disabledUid), { full_name: 'x' }))).toBe('denied')
  })
})

describe('deny-by-default: every other collection is closed in Phase 1', () => {
  it('no role (including DB_Admin) can read or write customers, loans, collections, counters, ledger, settings, or a removed partners collection', async () => {
    await seedDoc('customers/c1', { name: 'seed' })
    for (const user of ['admin1', 'manager1', 'staff1']) {
      const db = await dbAs(user)
      for (const name of ['customers', 'loans', 'loan_installments', 'collections', 'receipts', 'expenses', 'capital_transactions', 'counters', 'settings', 'audit_logs', 'partners']) {
        expect(await outcome(getDocs(collection(db, name)))).toBe('denied')
        expect(await outcome(addDoc(collection(db, name), { x: 1 }))).toBe('denied')
      }
    }
  })
})
