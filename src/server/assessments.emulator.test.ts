// Credit assessment reports against the real emulator: DB_Admin only, idempotent create, versioned update, archive, audit.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getFirestore } from 'firebase-admin/firestore'
import { adminApp, clearEmulators, closeClients, seedUser } from '../test/emulator'
import { runCommand } from './router'
import { CommandError, type ServerContext } from './core'
import { emptyAssessment } from '../domain/assessment/model'
import type { CreditAssessmentRow } from './assessments'
import type { CustomerRow } from '../types/database.types'

const clock = new Date('2026-12-20T06:00:00Z')
const ctx = (): ServerContext => ({ db: getFirestore(adminApp()), now: () => clock })
let admin: string, manager: string
let n = 0
const rid = () => `req-${Date.now()}-${n++}-abcdef`
const cmd = async <T = unknown>(uid: string, name: string, input: Record<string, unknown>, actAs?: string): Promise<T> => (await runCommand(ctx(), uid, name, input, actAs)) as T
async function failure(p: Promise<unknown>): Promise<CommandError> {
  try { await p } catch (e) { return e as CommandError }
  throw new Error('expected the command to fail')
}
const report = (over: Record<string, unknown> = {}) => ({ ...emptyAssessment('2026-12-20'), applicantName: 'Infix Global Healthcare LLP', ...over })

beforeEach(async () => {
  await clearEmulators()
  admin = await seedUser({ username: 'admin1', role: 'DB_Admin' })
  manager = await seedUser({ username: 'manager1', role: 'Manager' })
})
afterEach(closeClients)

describe('credit assessment reports', () => {
  it('DB_Admin creates (idempotently), updates and archives a report, with an audit entry for each', async () => {
    const customer = await cmd<CustomerRow>(admin, 'createCustomer', { requestId: rid(), name: 'Infix Global', mobile: '9876543210' })
    const requestId = rid()
    const created = await cmd<CreditAssessmentRow>(admin, 'saveCreditAssessment', { requestId, report: report({ customerId: customer.id, loanAmount: '2500000' }) })
    expect(created).toMatchObject({ version: 1, customerName: 'Infix Global', loanAmount: '2500000.00', status: 'draft', created_by: admin })
    const again = await cmd<CreditAssessmentRow>(admin, 'saveCreditAssessment', { requestId, report: report({ applicantName: 'changed on retry' }) })
    expect(again.applicantName).toBe('Infix Global Healthcare LLP')
    expect((await ctx().db.collection('credit_assessments').get()).size).toBe(1)

    const updated = await cmd<CreditAssessmentRow>(admin, 'saveCreditAssessment', {
      requestId: rid(), assessmentId: created.id,
      report: report({ customerId: customer.id, status: 'final', recommendation: 'not_recommended', summary: 'Limit fully used.', scores: { banking: { points: 3, basis: 'Credits every month' } } }),
    })
    expect(updated).toMatchObject({ version: 2, status: 'final', recommendation: 'not_recommended' })
    expect(updated.scores.banking.points).toBe(3)

    await cmd(admin, 'archiveCreditAssessment', { assessmentId: created.id })
    const stored = (await ctx().db.collection('credit_assessments').doc(created.id).get()).data()!
    expect(stored.deleted_at).toBe(clock.toISOString())
    const editArchived = await failure(cmd(admin, 'saveCreditAssessment', { requestId: rid(), assessmentId: created.id, report: report() }))
    expect(editArchived.status).toBe(404)

    const audit = (await ctx().db.collection('audit_logs').where('module', '==', 'credit_assessments').get()).docs.map((d) => d.get('action')).sort()
    expect(audit).toEqual(['create', 'delete', 'update'])
  })

  it('only DB_Admin may save -- also not a DB_Admin viewing the app as Manager', async () => {
    expect((await failure(cmd(manager, 'saveCreditAssessment', { requestId: rid(), report: report() }))).status).toBe(403)
    expect((await failure(cmd(admin, 'saveCreditAssessment', { requestId: rid(), report: report() }, 'Manager'))).status).toBe(403)
    expect((await failure(cmd(manager, 'archiveCreditAssessment', { assessmentId: 'ca_x' }))).status).toBe(403)
  })

  it('refuses an invalid report and a final report without a recommendation', async () => {
    const bad = await failure(cmd(admin, 'saveCreditAssessment', { requestId: rid(), report: report({ applicantName: '' }) }))
    expect(bad.message).toMatch(/applicant name/i)
    const notFinal = await failure(cmd(admin, 'saveCreditAssessment', { requestId: rid(), report: report({ status: 'final' }) }))
    expect(notFinal.message).toMatch(/recommendation/i)
    const noCustomer = await failure(cmd(admin, 'saveCreditAssessment', { requestId: rid(), report: report({ customerId: 'cust_missing' }) }))
    expect(noCustomer.message).toMatch(/customer was not found/i)
  })
})
