// Credit assessment reports (DB_Admin only, decision B-14). The report is checked by the same validator the form uses
// (src/domain/assessment/model.ts). Kept: the analyst's findings plus figures worked out from the statements -- never the files.
import type { CustomerRow } from '../types/database.types'
import { AssessmentInputError, finalProblems, normaliseAssessment, type CreditAssessment, type CreditAssessmentRow } from '../domain/assessment/model'
import { CommandError, asObject, auditId, reqStr, requestId, requireRole, writeAudit, type Actor, type ServerContext } from './core'

export type { CreditAssessmentRow }

const COLLECTION = 'credit_assessments'

/** The audit keeps the headline fields; the statement figures and file findings stay on the report itself. */
const auditView = (r: Partial<CreditAssessmentRow> | null) =>
  r && { applicantName: r.applicantName, customerId: r.customerId, loanAmount: r.loanAmount, status: r.status, recommendation: r.recommendation, scores: r.scores, reportDate: r.reportDate, version: r.version, deleted_at: r.deleted_at }

function parse(raw: unknown): CreditAssessment {
  try {
    const a = normaliseAssessment(raw)
    if (a.status === 'final') {
      const problems = finalProblems(a)
      if (problems.length) throw new CommandError(`To mark the report final: ${problems.join(' ')}`)
    }
    return a
  } catch (e) {
    if (e instanceof AssessmentInputError) throw new CommandError(e.message)
    throw e
  }
}

/** Creates (no assessmentId) or updates a report. Create is idempotent on requestId; an update bumps the version. */
export async function saveCreditAssessment(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<CreditAssessmentRow> {
  requireRole(actor, ['DB_Admin'])
  const input = asObject(rawInput)
  const reqId = requestId(input)
  const report = parse(input.report)
  const existingId = typeof input.assessmentId === 'string' && input.assessmentId ? reqStr(input, 'assessmentId', 120) : null
  const id = existingId ?? `ca_${reqId}`
  return ctx.db.runTransaction(async (tx) => {
    const ref = ctx.db.collection(COLLECTION).doc(id)
    const [snap, customerSnap] = await Promise.all([tx.get(ref), report.customerId ? tx.get(ctx.db.collection('customers').doc(report.customerId)) : Promise.resolve(null)])
    const before = snap.exists ? ({ id, ...snap.data() } as CreditAssessmentRow) : null
    if (!existingId && before) return before // retry of the same create
    if (existingId && (!before || before.deleted_at)) throw new CommandError('Report not found.', 404)
    let customerName: string | null = null
    if (report.customerId) {
      const c = customerSnap?.data() as CustomerRow | undefined
      if (!c || c.deleted_at) throw new CommandError('The linked customer was not found.')
      customerName = c.name
    }
    const now = ctx.now().toISOString()
    const row: CreditAssessmentRow = before
      ? { ...before, ...report, customerName, version: before.version + 1, updated_by: actor.uid, updated_by_name: actor.fullName, updated_at: now }
      : { id, ...report, customerName, version: 1, created_by: actor.uid, created_by_name: actor.fullName, created_at: now, updated_by: actor.uid, updated_by_name: actor.fullName, updated_at: now, deleted_at: null, deleted_by: null }
    const { id: _omit, ...data } = row
    void _omit
    tx.set(ref, data)
    if (before) writeAudit(tx, ctx, auditId(ctx, `aud_upd_${id}_v${row.version}`), actor, 'update', COLLECTION, id, auditView(before), auditView(row))
    else writeAudit(tx, ctx, `aud_${id}`, actor, 'create', COLLECTION, id, null, auditView(row))
    return row
  })
}

/** Archives a report (never a hard delete). Idempotent. */
export async function archiveCreditAssessment(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<{ archived: true }> {
  requireRole(actor, ['DB_Admin'])
  const id = reqStr(asObject(rawInput), 'assessmentId', 120)
  return ctx.db.runTransaction(async (tx) => {
    const ref = ctx.db.collection(COLLECTION).doc(id)
    const snap = await tx.get(ref)
    const before = snap.exists ? ({ id, ...snap.data() } as CreditAssessmentRow) : null
    if (!before) throw new CommandError('Report not found.', 404)
    if (before.deleted_at) return { archived: true as const }
    const now = ctx.now().toISOString()
    tx.update(ref, { deleted_at: now, deleted_by: actor.uid, updated_at: now })
    writeAudit(tx, ctx, `aud_del_${id}`, actor, 'delete', COLLECTION, id, auditView(before), null)
    return { archived: true as const }
  })
}
