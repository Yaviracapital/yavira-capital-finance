// The deployed artifact: api/command.js (the esbuild bundle) driven exactly like Vercel drives it, with real ID tokens
// from the Auth emulator. Also unit-checks the error mapping of the framework-agnostic handler.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync } from 'node:fs'
import { clearEmulators, closeClients, idTokenFor, seedUser } from '../test/emulator'
import { handleCommandRequest } from './http'

interface Captured { status: number; body: unknown; headers: Record<string, string> }
async function callBundle(method: string, headers: Record<string, string>, body: unknown): Promise<Captured> {
  if (!existsSync('api/command.js')) throw new Error('api/command.js is missing: run `npm run build:api` first.')
  const mod = (await import('../../api/command.js' as string)) as { default: (req: unknown, res: unknown) => Promise<void> }
  const out: Captured = { status: 0, body: null, headers: {} }
  const res = {
    status(code: number) { out.status = code; return res },
    json(b: unknown) { out.body = b },
    setHeader(k: string, v: string) { out.headers[k] = v },
  }
  await mod.default({ method, headers, body }, res)
  return out
}
const customer = { requestId: 'http-req-0001-abcdef', name: 'Via Http', mobile: '9876543210' }

beforeEach(async () => {
  await clearEmulators()
  await seedUser({ username: 'manager1', role: 'Manager' })
  await seedUser({ username: 'staff1', role: 'Staff' })
})
afterEach(closeClients)

describe('POST /api/command (the bundled function)', () => {
  it('rejects non-POST, missing and invalid tokens, and malformed bodies', async () => {
    expect((await callBundle('GET', {}, {})).status).toBe(405)
    expect((await callBundle('POST', {}, { name: 'createCustomer', input: customer })).status).toBe(401)
    expect((await callBundle('POST', { authorization: 'Bearer not-a-real-token' }, { name: 'createCustomer', input: customer })).status).toBe(401)
    const token = await idTokenFor('manager1')
    expect((await callBundle('POST', { authorization: `Bearer ${token}` }, { nope: true })).status).toBe(400)
  })
  it('runs a command for an authenticated Manager and sets no-store caching', async () => {
    const token = await idTokenFor('manager1')
    const out = await callBundle('POST', { authorization: `Bearer ${token}` }, { name: 'createCustomer', input: customer })
    expect(out.status).toBe(200)
    expect((out.body as { result: { customer_code: string } }).result.customer_code).toBe('CUST-000001')
    expect(out.headers['Cache-Control']).toBe('no-store')
  })
  it('maps role failures and unknown commands to 403 / 404 with readable messages', async () => {
    const staffToken = await idTokenFor('staff1')
    const denied = await callBundle('POST', { authorization: `Bearer ${staffToken}` }, { name: 'createCustomer', input: { ...customer, requestId: 'http-req-0002-abcdef' } })
    expect(denied.status).toBe(403)
    expect((denied.body as { error: string }).error).toMatch(/role does not permit/)
    const unknown = await callBundle('POST', { authorization: `Bearer ${staffToken}` }, { name: 'rm -rf', input: {} })
    expect(unknown.status).toBe(404)
  })
})

describe('error mapping', () => {
  it('hides internal errors behind a generic, retry-safe message and logs the detail', async () => {
    const logged: unknown[] = []
    const brokenDb = new Proxy({}, { get() { throw new Error('secret internal detail: db password=hunter2') } })
    const out = await handleCommandRequest(
      { method: 'POST', headers: { authorization: 'Bearer t' }, body: { name: 'createCustomer', input: {} } },
      { ctx: { db: brokenDb as never, now: () => new Date() }, verifyToken: async () => 'uid1', log: (_m, e) => logged.push(e) },
    )
    expect(out.status).toBe(500)
    expect(JSON.stringify(out.json)).not.toMatch(/hunter2|secret/)
    expect(JSON.stringify(out.json)).toMatch(/try again/)
    expect(logged).toHaveLength(1)
  })
})
