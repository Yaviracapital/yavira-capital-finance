// Read matrix + "no client may write any business collection" against the REAL firestore.rules (decision E-5).
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { addDoc, collection, deleteDoc, doc, getDocs, setDoc, updateDoc } from 'firebase/firestore'
import { clearEmulators, closeClients, dbAs, outcome, seedDoc, seedUser } from '../test/emulator'
import type { UserRole } from '../types/database.types'

const ROLES = ['DB_Admin', 'Manager', 'Staff'] as const
const USER: Record<UserRole, string> = { DB_Admin: 'admin1', Manager: 'manager1', Staff: 'staff1' }
const S: UserRole[] = ['DB_Admin', 'Manager', 'Staff']
const M: UserRole[] = ['DB_Admin', 'Manager']

// Who may READ each collection.
const READ: Record<string, UserRole[]> = {
  customers: S, loans: S, loan_installments: S, collections: S, receipts: S, expense_categories: S, expenses: S, settings: S, reminder_tasks: S,
  capital_pools: M, capital_transactions: M, schedule_revisions: M, audit_logs: M,
  credit_assessments: ['DB_Admin'],
}

beforeEach(async () => {
  await clearEmulators()
  for (const r of ROLES) await seedUser({ username: USER[r], role: r })
  for (const name of Object.keys(READ)) await seedDoc(`${name}/seed1`, { marker: 'seed', amount: '1.00' })
})
afterEach(closeClients)

describe('read access by role', () => {
  for (const [name, allowed] of Object.entries(READ)) {
    it(`${name}: readable by ${allowed.join('/')} only`, async () => {
      expect(await outcome(getDocs(collection(await dbAs(), name)))).toBe('denied') // anonymous
      for (const role of ROLES) {
        const result = await outcome(getDocs(collection(await dbAs(USER[role]), name)))
        expect(result, `${role} on ${name}`).toBe(allowed.includes(role) ? 'allowed' : 'denied')
      }
    })
  }
})

describe('no client can write any business collection (even DB_Admin) -- writes are server commands', () => {
  for (const name of Object.keys(READ)) {
    it(`${name}: create, overwrite, update and delete are all denied for every role`, async () => {
      for (const role of ROLES) {
        const db = await dbAs(USER[role])
        expect(await outcome(addDoc(collection(db, name), { x: 1 })), `${role} add ${name}`).toBe('denied')
        expect(await outcome(setDoc(doc(db, name, 'seed1'), { x: 2 })), `${role} set ${name}`).toBe('denied')
        expect(await outcome(updateDoc(doc(db, name, 'seed1'), { amount: '999999.00' })), `${role} update ${name}`).toBe('denied')
        expect(await outcome(deleteDoc(doc(db, name, 'seed1'))), `${role} delete ${name}`).toBe('denied')
      }
    })
  }
})
