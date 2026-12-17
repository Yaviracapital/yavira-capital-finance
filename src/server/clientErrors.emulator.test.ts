import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getFirestore } from 'firebase-admin/firestore'
import { adminApp, clearEmulators, closeClients, seedUser } from '../test/emulator'
import { runCommand } from './router'
import { CommandError, type ServerContext } from './core'
import type { ClientErrorView } from './clientErrors'

let nowMs = Date.parse('2027-02-10T06:00:00Z')
const ctx = (): ServerContext => ({ db: getFirestore(adminApp()), now: () => new Date(nowMs) })
let admin: string, manager: string, staff: string
const cmd = async <T = unknown>(uid: string, name: string, input: Record<string, unknown> = {}): Promise<T> => (await runCommand(ctx(), uid, name, input)) as T
async function failure(p: Promise<unknown>): Promise<CommandError> { try { await p } catch (e) { return e as CommandError } throw new Error('expected failure') }

beforeEach(async () => {
  nowMs = Date.parse('2027-02-10T06:00:00Z')
  await clearEmulators()
  admin = await seedUser({ username: 'admin1', role: 'DB_Admin' })
  manager = await seedUser({ username: 'manager1', role: 'Manager' })
  staff = await seedUser({ username: 'staff1', role: 'Staff' })
})
afterEach(closeClients)

describe('client error reporting', () => {
  it('any signed-in role can report; the record carries the message, a trimmed stack and a path without its query string', async () => {
    await cmd(staff, 'reportClientError', { message: 'x is not a function', stack: 'a'.repeat(5000), path: '/loans/abc?token=secret#frag', source: 'render' })
    const { errors } = await cmd<{ errors: ClientErrorView[] }>(admin, 'listClientErrors')
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatchObject({ message: 'x is not a function', path: '/loans/abc', source: 'render', count: 1, user_name: 'staff1', role: 'Staff' })
    expect(errors[0].stack.length).toBe(2000)
  })

  it('repeats within the hour only bump a counter; a new hour or another user is a new record', async () => {
    const report = (uid: string) => cmd(uid, 'reportClientError', { message: 'boom', path: '/customers', source: 'window' })
    await report(staff); await report(staff); await report(staff)
    await report(manager)
    nowMs += 3_700_000
    await report(staff)
    const { errors } = await cmd<{ errors: ClientErrorView[] }>(admin, 'listClientErrors')
    expect(errors).toHaveLength(3)
    expect(errors.map((e) => e.count).sort()).toEqual([1, 1, 3])
    expect(errors[0].last_seen >= errors[2].last_seen).toBe(true)
  })

  it('needs a message, ignores an unknown source value, and only a DB_Admin can read the list', async () => {
    expect((await failure(cmd(staff, 'reportClientError', { path: '/' }))).status).toBe(400)
    await cmd(staff, 'reportClientError', { message: 'm', source: 'hack' })
    expect((await cmd<{ errors: ClientErrorView[] }>(admin, 'listClientErrors')).errors[0].source).toBe('window')
    for (const uid of [manager, staff]) expect((await failure(cmd(uid, 'listClientErrors'))).status).toBe(403)
  })
})
