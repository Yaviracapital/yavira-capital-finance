// Go-live import (DB_Admin only): customers, and RUNNING loans with the amount already paid. The file is read in the browser, but every
// row is re-checked here with the same domain code, against the stored customers, so the server never trusts the preview.
//
// A running loan is created exactly like a new one (same schedule, same principal/interest split) with two differences that matter:
//   * NO cash-ledger entry is written for the disbursement or for the earlier payments: they happened before this system, so the
//     business's cash at go-live is set once by an "Owner capital" entry equal to the cash actually on hand;
//   * the paid-so-far amount is spread over the oldest installments and marked as transferred history (no receipts, not new cash).
// Each call is its own all-or-nothing transaction (<= 450 writes); ids are derived from the request id and the row number, so
// re-sending a file after a failure skips what was already imported and never doubles anything.
import type { CustomerRow, LoanInstallmentRow, LoanRow, ScheduleRevisionRow } from '../types/database.types'
import { BUSINESS } from '../config/business'
import { splitInstallmentPrincipalInterest } from '../engine/capitalEngine'
import { checkCustomerRow, planLoanRow, writesForLoan, type CustomerDirectory, type CustomerInput, type LoanImportPlan } from '../domain/importer'
import { todayInBusinessZone } from '../domain/businessDate'
import { loadOrPlanPool } from './pool'
import { CommandError, asObject, formatCode, requestId, requireRole, reserveCounterRange, writeAudit, type Actor, type ServerContext } from './core'

const MAX_WRITES = 450
const MAX_CUSTOMER_ROWS = 150
const MAX_LOAN_ROWS = 60

interface InRow { index: number; values: Record<string, string> }

function parseRows(input: Record<string, unknown>, max: number): InRow[] {
  if (!Array.isArray(input.rows) || input.rows.length === 0) throw new CommandError('Provide at least one row.')
  if (input.rows.length > max) throw new CommandError(`At most ${max} rows per call.`)
  const seen = new Set<number>()
  return input.rows.map((r) => {
    const o = asObject(r)
    const index = Number(o.index)
    if (!Number.isInteger(index) || index < 0 || index > 100000 || seen.has(index)) throw new CommandError('Every row needs a unique whole-number index.')
    seen.add(index)
    const raw = asObject(o.values)
    const values: Record<string, string> = {}
    for (const [k, v] of Object.entries(raw)) values[k] = typeof v === 'string' ? v.slice(0, 1200) : ''
    return { index, values }
  })
}

const inChunks = <T,>(list: T[], n = 30): T[][] => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n))

export async function importCustomers(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<{ created: number; skipped: number; alreadyImported: number; codes: string[] }> {
  requireRole(actor, ['DB_Admin'])
  const input = asObject(rawInput)
  const reqId = requestId(input)
  const rows = parseRows(input, MAX_CUSTOMER_ROWS)
  const skipExisting = input.skipExisting !== false

  // Customers already on file, by mobile (live ones only).
  const mobiles = [...new Set(rows.map((r) => (r.values.mobile ?? '').replace(/\D/g, '').slice(-10)).filter((m) => m.length === 10))]
  const existingByMobile = new Map<string, string>()
  for (const chunk of inChunks(mobiles)) {
    for (const d of (await ctx.db.collection('customers').where('mobile', 'in', chunk).get()).docs) {
      const c = d.data() as Omit<CustomerRow, 'id'>
      if (!c.deleted_at && !existingByMobile.has(c.mobile)) existingByMobile.set(c.mobile, c.customer_code)
    }
  }

  return ctx.db.runTransaction(async (tx) => {
    const refs = rows.map((r) => ctx.db.collection('customers').doc(`cust_imp_${reqId}_${r.index}`))
    const snaps = await Promise.all(refs.map((ref) => tx.get(ref)))
    const seen = new Set<string>()
    const todo: { ref: FirebaseFirestore.DocumentReference; customer: CustomerInput }[] = []
    let skipped = 0
    let alreadyImported = 0
    const problems: string[] = []
    rows.forEach((r, i) => {
      if (snaps[i].exists) { alreadyImported++; return }
      const res = checkCustomerRow(r.values, existingByMobile, seen, skipExisting)
      if (res.status === 'error') problems.push(`Row ${r.index + 2}: ${res.message}`)
      else if (res.status === 'exists') skipped++
      else todo.push({ ref: refs[i], customer: res.customer })
    })
    if (problems.length) throw new CommandError(`${problems.length} row${problems.length === 1 ? '' : 's'} cannot be imported, nothing was saved. ${problems.slice(0, 3).join(' ')}`, 409)
    if (todo.length === 0) return { created: 0, skipped, alreadyImported, codes: [] }

    const counter = await reserveCounterRange(tx, ctx.db, 'customer_code', todo.length)
    const now = ctx.now().toISOString()
    const codes: string[] = []
    todo.forEach(({ ref, customer }, i) => {
      const code = formatCode(BUSINESS.codePrefixes.customer, counter.first + i)
      codes.push(code)
      const row: Omit<CustomerRow, 'id'> = {
        customer_code: code, name: customer.name, mobile: customer.mobile, short_name: customer.shortName, alt_mobile: customer.altMobile, address: customer.address, area: customer.area,
        district: customer.district, state: customer.state, country: BUSINESS.locale.country, occupation: customer.occupation, reference_name: customer.referenceName, reference_mobile: customer.referenceMobile,
        notes: customer.notes, active: true, created_by: actor.uid, created_at: now, updated_at: now, deleted_at: null, deleted_by: null,
      }
      tx.set(ref, row)
    })
    counter.commit()
    writeAudit(tx, ctx, `aud_import_c_${reqId}_${rows[0].index}`, actor, 'create', 'imports', null, null, { kind: 'customers', created: todo.length, codes })
    return { created: todo.length, skipped, alreadyImported, codes }
  })
}

export async function importLoans(ctx: ServerContext, actor: Actor, rawInput: unknown): Promise<{ created: number; alreadyImported: number; codes: string[] }> {
  requireRole(actor, ['DB_Admin'])
  const input = asObject(rawInput)
  const reqId = requestId(input)
  const rows = parseRows(input, MAX_LOAN_ROWS)
  const today = todayInBusinessZone(ctx.now())

  // The customers the rows point at, by code or by mobile (live and active only).
  const refs = [...new Set(rows.map((r) => (r.values.customer ?? '').trim()).filter(Boolean))]
  const codes = refs.filter((x) => /^[A-Za-z]+-\d+$/.test(x)).map((x) => x.toUpperCase())
  const mobiles = refs.map((x) => x.replace(/[\s()-]/g, '').replace(/^\+?91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '')).filter((x) => /^\d{10}$/.test(x))
  const byCode = new Map<string, { id: string; customer_code: string; name: string }>()
  const byMobile = new Map<string, { id: string; customer_code: string; name: string }[]>()
  const addCustomer = (d: FirebaseFirestore.QueryDocumentSnapshot) => {
    const c = d.data() as Omit<CustomerRow, 'id'>
    if (c.deleted_at || !c.active) return
    const light = { id: d.id, customer_code: c.customer_code, name: c.name }
    byCode.set(c.customer_code, light)
    if (!(byMobile.get(c.mobile) ?? []).some((x) => x.id === d.id)) byMobile.set(c.mobile, [...(byMobile.get(c.mobile) ?? []), light])
  }
  for (const chunk of inChunks(codes)) (await ctx.db.collection('customers').where('customer_code', 'in', chunk).get()).docs.forEach(addCustomer)
  for (const chunk of inChunks([...new Set(mobiles)])) (await ctx.db.collection('customers').where('mobile', 'in', chunk).get()).docs.forEach(addCustomer)
  const directory: CustomerDirectory = { byCode, byMobile }

  const plans = rows.map((r) => ({ r, res: planLoanRow(r.values, directory, today) }))
  const problems = plans.filter((p) => !p.res.ok).map((p) => `Row ${p.r.index + 2}: ${(p.res as { message: string }).message}`)
  if (problems.length) throw new CommandError(`${problems.length} row${problems.length === 1 ? '' : 's'} cannot be imported, nothing was saved. ${problems.slice(0, 3).join(' ')}`, 409)

  return ctx.db.runTransaction(async (tx) => {
    const loanRefs = rows.map((r) => ctx.db.collection('loans').doc(`loan_imp_${reqId}_${r.index}`))
    const existing = await Promise.all(loanRefs.map((ref) => tx.get(ref)))
    const fresh = plans.map((p, i) => ({ p, ref: loanRefs[i], exists: existing[i].exists })).filter((x) => !x.exists)
    const alreadyImported = rows.length - fresh.length
    if (fresh.length === 0) return { created: 0, alreadyImported, codes: [] }
    const writes = fresh.reduce((a, x) => a + writesForLoan((x.p.res as { plan: { dueDates: string[] } }).plan), 0) + 4
    if (writes > MAX_WRITES) throw new CommandError(`These loans need ${writes} database writes at once (limit ${MAX_WRITES}). Send fewer loans per call.`, 400)

    const { pool, commit: commitPool } = await loadOrPlanPool(tx, ctx, actor, null)
    const counter = await reserveCounterRange(tx, ctx.db, 'loan_code', fresh.length)
    const now = ctx.now().toISOString()
    commitPool()
    counter.commit()
    const made: string[] = []
    fresh.forEach(({ p, ref }, k) => {
      const plan = (p.res as { plan: LoanImportPlan }).plan
      const loanId = ref.id
      const code = formatCode(BUSINESS.codePrefixes.loan, counter.first + k)
      made.push(code)
      const loan: Omit<LoanRow, 'id'> = {
        loan_code: code, customer_id: plan.customerId, loan_amount: plan.loanAmount, interest_amount: plan.interestAmount, total_repayment: plan.totalRepayment,
        number_of_installments: plan.dueDates.length, repayment_frequency: plan.frequency, custom_frequency_days: plan.customFrequencyDays, monthly_payment_dates: null,
        start_date: plan.dueDates[0], end_date: plan.dueDates[plan.dueDates.length - 1], loan_issue_date: plan.issueDate, status: plan.status,
        contact_person: plan.contactPerson, contact_number: plan.contactNumber, capital_pool_id: pool.id, schedule_version: 1, imported_opening: true,
        created_by: actor.uid, created_at: now, updated_at: now, deleted_at: null, deleted_by: null,
      }
      tx.set(ref, loan)
      const splits = splitInstallmentPrincipalInterest(plan.amounts, plan.interestAmount)
      const insts: LoanInstallmentRow[] = plan.dueDates.map((due, i) => {
        const paid = plan.paid[i]
        const left = (Number(plan.amounts[i]) * 100 - Number(paid) * 100) / 100
        const status: LoanInstallmentRow['status'] = Number(paid) === 0 ? 'unpaid' : left === 0 ? 'paid' : 'partial'
        return {
          id: `${loanId}_i${i + 1}`, loan_id: loanId, installment_number: i + 1, due_date: due, installment_amount: plan.amounts[i], amount_paid: paid, remaining_amount: left.toFixed(2),
          status, payment_date: null, remarks: Number(paid) > 0 ? 'Paid before this system (opening position)' : null, penalty_amount: '0.00',
          principal_component: splits[i].principalComponent, interest_component: splits[i].interestComponent,
          ...(Number(paid) > 0 ? { consolidation_transfer_paid_amount: paid } : {}), created_at: now, updated_at: now,
        }
      })
      for (const inst of insts) {
        const doc: Partial<LoanInstallmentRow> = { ...inst }
        delete doc.id
        tx.set(ctx.db.collection('loan_installments').doc(inst.id), doc)
      }
      const revision: Omit<ScheduleRevisionRow, 'id'> = {
        loan_id: loanId, version: 1, action: 'activated', reason: 'Imported opening position', before: null,
        after: insts.map((i) => ({ installment_number: i.installment_number, due_date: i.due_date, installment_amount: i.installment_amount, principal_component: i.principal_component, interest_component: i.interest_component, amount_paid: i.amount_paid })),
        draft_id: '', actor_id: actor.uid, created_at: now,
      }
      tx.set(ctx.db.collection('schedule_revisions').doc(`${loanId}_v1`), revision)
    })
    writeAudit(tx, ctx, `aud_import_l_${reqId}_${rows[0].index}`, actor, 'create', 'imports', null, null, { kind: 'loans', created: fresh.length, codes: made })
    return { created: fresh.length, alreadyImported, codes: made }
  })
}
