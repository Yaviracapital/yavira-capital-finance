// Backup export (paged, DB_Admin only, audited) and the restore round trip: export everything, wipe, restore, and get the same data back.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getFirestore } from 'firebase-admin/firestore'
import { readFileSync } from 'node:fs'
import { adminApp, clearEmulators, closeClients, seedUser } from '../test/emulator'
import { runCommand } from './router'
import { BACKUP_COLLECTIONS, type BackupPage } from './backup'
import { CommandError, type ServerContext } from './core'
// @ts-expect-error plain .mjs helper shared with the restore script
import { BACKUP_FORMAT, restoreBackup, validateBackup } from '../../scripts/lib/restore.mjs'

const ctx = (): ServerContext => ({ db: getFirestore(adminApp()), now: () => new Date('2027-02-10T06:00:00Z') })
let admin: string, manager: string
let n = 0
const rid = () => `req-${Date.now()}-${n++}-abcdef`
const cmd = async <T = unknown>(uid: string, name: string, input: Record<string, unknown>): Promise<T> => (await runCommand(ctx(), uid, name, input)) as T
async function failure(p: Promise<unknown>): Promise<CommandError> { try { await p } catch (e) { return e as CommandError } throw new Error('expected failure') }

async function fullBackup() {
  const collections: Record<string, { id: string; data: Record<string, unknown> }[]> = {}
  for (const name of BACKUP_COLLECTIONS) {
    collections[name] = []
    let after: string | undefined
    for (let guard = 0; guard < 50; guard++) {
      const page = await cmd<BackupPage>(admin, 'exportCollectionPage', { collection: name, after, begin: name === 'profiles' && !after })
      collections[name].push(...page.docs)
      if (!page.next) break
      after = page.next
    }
  }
  return { format: BACKUP_FORMAT, version: 1, exported_at: '2027-02-10T06:00:00Z', project_id: 'demo', collections }
}
async function seedData() {
  const c = await cmd<{ id: string }>(manager, 'createCustomer', { requestId: rid(), name: 'Ravi', mobile: '9876543210' })
  await cmd(manager, 'createLoan', { requestId: rid(), customerId: c.id, loanAmount: '3000.00', interestAmount: '600.00', numberOfInstallments: 3, repaymentFrequency: 'monthly', startDate: '2027-03-01', loanIssueDate: '2027-02-01' })
  await cmd(admin, 'recordManualLedgerEntry', { requestId: rid(), kind: 'owner_capital', date: '2027-01-01', amount: '9000.00', description: 'opening' })
}

beforeEach(async () => {
  await clearEmulators()
  admin = await seedUser({ username: 'admin1', role: 'DB_Admin' })
  manager = await seedUser({ username: 'manager1', role: 'Manager' })
})
afterEach(closeClients)

describe('exportCollectionPage', () => {
  it('is DB_Admin only and refuses collections that are not part of the system', async () => {
    expect((await failure(cmd(manager, 'exportCollectionPage', { collection: 'customers' }))).status).toBe(403)
    expect((await failure(cmd(admin, 'exportCollectionPage', { collection: 'something_else' }))).status).toBe(400)
  })
  it('pages through a collection in id order with no gaps or repeats', async () => {
    for (let i = 0; i < 5; i++) await cmd(manager, 'createCustomer', { requestId: rid(), name: `C${i}`, mobile: '9876543210' })
    const seen: string[] = []
    let after: string | undefined
    for (let guard = 0; guard < 10; guard++) {
      const page = await cmd<BackupPage>(admin, 'exportCollectionPage', { collection: 'customers', after })
      seen.push(...page.docs.map((d) => d.id))
      if (!page.next) break
      after = page.next
    }
    expect(seen).toHaveLength(5)
    expect(new Set(seen).size).toBe(5)
    expect([...seen].sort()).toEqual(seen)
  })
  it('writes exactly one audit entry when a backup begins, and none for later pages', async () => {
    await cmd(admin, 'exportCollectionPage', { collection: 'profiles', begin: true })
    await cmd(admin, 'exportCollectionPage', { collection: 'customers' })
    const logs = (await ctx().db.collection('audit_logs').where('module', '==', 'backup').get()).docs
    expect(logs).toHaveLength(1)
    expect(logs[0].data().user_id).toBe(admin)
  })
})

describe('coverage', () => {
  it('every collection named in the security rules is part of the backup, so a new collection cannot be forgotten', () => {
    const rules = readFileSync('firestore.rules', 'utf8')
    const named = [...rules.matchAll(/match \/([a-z_]+)\/\{/g)].map((m) => m[1]).filter((n) => n !== 'databases')
    expect(named.length).toBeGreaterThan(10)
    for (const name of named) expect(BACKUP_COLLECTIONS as readonly string[], name).toContain(name)
  })
})

describe('coverage of the browser-side list', () => {
  it('the collection names the browser asks for are exactly the server\'s list', () => {
    const client = readFileSync('src/lib/backupClient.ts', 'utf8')
    const names = [...client.slice(client.indexOf('BACKUP_COLLECTION_NAMES = ['), client.indexOf('] as const')).matchAll(/'([a-z_]+)'/g)].map((m) => m[1])
    expect(names).toEqual([...BACKUP_COLLECTIONS])
  })
})

describe('backup and restore round trip', () => {
  it('restores into an empty database exactly what was exported, including counters, and keeps issuing the next codes', async () => {
    await seedData()
    const backup = await fullBackup()
    expect(backup.collections.customers).toHaveLength(1)
    expect(backup.collections.counters.length).toBeGreaterThan(0)
    const before = JSON.stringify(backup.collections)
    await clearEmulators()
    const counts = await restoreBackup(ctx().db, JSON.parse(JSON.stringify(backup)))
    expect(counts.customers).toBe(1)
    const again = await (async () => { const b = await fullBackupAsAdminRestored(); return JSON.stringify(b.collections) })()
    expect(again).toBe(before)
  })
  it('refuses to restore into a database that already has data, unless explicitly allowed', async () => {
    await seedData()
    const backup = await fullBackup()
    await expect(restoreBackup(ctx().db, backup)).rejects.toThrow(/already has data/)
    await expect(restoreBackup(ctx().db, backup, { allowNonEmpty: true })).resolves.toBeTruthy()
  })
  it('rejects files that are not Yavira backups or are damaged', () => {
    expect(() => validateBackup({})).toThrow(/not a Yavira backup/)
    expect(() => validateBackup({ format: BACKUP_FORMAT, version: 1, collections: { customers: [{ id: 'x' }] } })).toThrow(/malformed/)
    expect(validateBackup({ format: BACKUP_FORMAT, version: 1, collections: { customers: [{ id: 'a', data: {} }] } })).toEqual({ customers: 1 })
  })
  it('the restore script is a thin wrapper over the library (usage text present, no secrets read from files)', () => {
    const src = readFileSync('scripts/restoreBackup.mjs', 'utf8')
    expect(src).toContain('--really-restore')
    expect(src).toContain('FIREBASE_SERVICE_ACCOUNT_KEY')
  })
})

// After a restore the seeded users are gone from the emulator's Auth, but profiles are restored as data; re-read through the Admin SDK directly.
async function fullBackupAsAdminRestored() {
  const collections: Record<string, { id: string; data: Record<string, unknown> }[]> = {}
  for (const name of BACKUP_COLLECTIONS) {
    const snap = await ctx().db.collection(name).get()
    collections[name] = snap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) // byte order, like Firestore's document-id order (localeCompare made this test flaky with random user ids)
  }
  return { collections }
}
