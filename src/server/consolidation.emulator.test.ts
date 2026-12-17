// Loan consolidation and top-up against the real Firestore emulator: the figures, the single transaction, the cash ledger, the
// guards on the rolled loans, undo, and every refusal (which must change nothing).
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getFirestore } from 'firebase-admin/firestore'
import { adminApp, clearEmulators, closeClients, seedUser } from '../test/emulator'
import { runCommand } from './router'
import { CommandError, type ServerContext } from './core'
import { calculateOutstanding, sumMoney } from '../engine/financialEngine'
import { computeBusinessCash } from '../engine/capitalEngine'
import type { AuditLogRow, CapitalTransactionRow, ConsolidationRow, CustomerRow, LoanInstallmentRow, LoanRow } from '../types/database.types'

const clock = new Date('2027-02-10T06:00:00Z')
const ctx = (): ServerContext => ({ db: getFirestore(adminApp()), now: () => clock })
let admin: string, manager: string, staff: string
let n = 0
const rid = () => `req-${Date.now()}-${n++}-abcdef`
const cmd = async <T = unknown>(uid: string, name: string, input: Record<string, unknown>): Promise<T> => (await runCommand(ctx(), uid, name, input)) as T
async function failure(p: Promise<unknown>): Promise<CommandError> {
  try { await p } catch (e) { return e as CommandError }
  throw new Error('expected the command to fail')
}
async function all<T>(name: string, where?: [string, string]): Promise<(T & { id: string })[]> {
  let q: FirebaseFirestore.Query = ctx().db.collection(name)
  if (where) q = q.where(where[0], '==', where[1])
  return (await q.get()).docs.map((d) => ({ id: d.id, ...d.data() }) as T & { id: string })
}
const loanOf = async (id: string) => (await all<LoanRow>('loans')).find((l) => l.id === id) as LoanRow
const insts = async (loanId: string) => (await all<LoanInstallmentRow>('loan_installments', ['loan_id', loanId])).sort((a, b) => a.installment_number - b.installment_number)
const ledger = () => all<CapitalTransactionRow>('capital_transactions')
const cash = async () => { const l = await ledger(); return computeBusinessCash(l, l[0].capital_pool_id) }
const snapshot = async () => JSON.stringify({ loans: (await all<LoanRow>('loans')).sort((a, b) => a.id.localeCompare(b.id)), led: (await ledger()).length, cons: (await all('loan_consolidations')).length })

async function newCustomer(name = 'Ravi') {
  return cmd<CustomerRow>(manager, 'createCustomer', { requestId: rid(), name, mobile: '9876543210' })
}
async function newLoan(customerId: string, amount: string, interest: string, count: number, start = '2027-02-01') {
  return cmd<{ loan: LoanRow; installments: LoanInstallmentRow[] }>(manager, 'createLoan', { requestId: rid(), customerId, loanAmount: amount, interestAmount: interest, numberOfInstallments: count, repaymentFrequency: 'monthly', startDate: start, loanIssueDate: '2027-01-15' })
}
const pay = (loanId: string, installmentId: string, amount: string, date: string) => cmd(staff, 'recordCollection', { requestId: rid(), loanId, installmentId, paymentAmount: amount, paymentDate: date, paymentMode: 'cash' })

type Setup = { c: CustomerRow; a: { loan: LoanRow; installments: LoanInstallmentRow[] }; b: { loan: LoanRow; installments: LoanInstallmentRow[] } }
/** A: 36,000 over 3 (12,000 each) with 12,000 paid on 1 Feb and 3,000 on 5 Feb.  B: 12,000 over 2 (6,000 each) with 6,000 paid on 1 Feb.  Paid in total: 21,000. */
async function setup(): Promise<Setup> {
  await cmd(admin, 'recordManualLedgerEntry', { requestId: rid(), kind: 'owner_capital', date: '2027-01-01', amount: '200000.00', description: 'opening capital' })
  const c = await newCustomer()
  const a = await newLoan(c.id, '30000.00', '6000.00', 3)
  const b = await newLoan(c.id, '10000.00', '2000.00', 2)
  await pay(a.loan.id, a.installments[0].id, '12000.00', '2027-02-01')
  await pay(b.loan.id, b.installments[0].id, '6000.00', '2027-02-01')
  await pay(a.loan.id, a.installments[1].id, '3000.00', '2027-02-05')
  return { c, a, b }
}
const forward = (...pairs: [string, string][]) => ({ dueDates: pairs.map((p) => p[0]), installmentAmounts: pairs.map((p) => p[1]) })
const consolidate = (uid: string, s: Setup, over: Record<string, unknown> = {}) =>
  cmd<{ loan: LoanRow; installments: LoanInstallmentRow[]; alreadyDone: boolean }>(uid, 'consolidateLoans', {
    requestId: rid(), customerId: s.c.id, sourceLoanIds: [s.a.loan.id, s.b.loan.id], newMoney: '10000.00', newInterest: '1000.00', loanIssueDate: '2027-02-10', repaymentFrequency: 'monthly',
    forward: forward(['2027-03-10', '19000.00'], ['2027-04-10', '19000.00']), ...over,
  })

beforeEach(async () => {
  await clearEmulators()
  admin = await seedUser({ username: 'admin1', role: 'DB_Admin' })
  manager = await seedUser({ username: 'manager1', role: 'Manager' })
  staff = await seedUser({ username: 'staff1', role: 'Staff' })
})
afterEach(closeClients)

describe('consolidateLoans: the figures and the records', () => {
  it('rolls two loans plus new money into one new loan: history rows, forward rows, exact totals', async () => {
    const s = await setup()
    const out = await consolidate(admin, s)
    const { loan, installments } = out
    // carried 36,000 + 12,000 = 48,000; new component 10,000 + 1,000; new loan 59,000 = 58,000 principal + 1,000 interest
    expect([loan.total_repayment, loan.loan_amount, loan.interest_amount]).toEqual(['59000.00', '58000.00', '1000.00'])
    expect(loan.consolidated_from?.sort()).toEqual([s.a.loan.id, s.b.loan.id].sort())
    expect(installments.map((i) => [i.due_date, i.installment_amount, i.status])).toEqual([
      ['2027-02-01', '18000.00', 'paid'], ['2027-02-05', '3000.00', 'paid'], ['2027-03-10', '19000.00', 'unpaid'], ['2027-04-10', '19000.00', 'unpaid'],
    ])
    expect(installments[0].consolidation_transfer_paid_amount).toBe('18000.00')
    expect(installments[2].consolidation_transfer_paid_amount).toBeUndefined()
    expect(sumMoney(installments.map((i) => i.installment_amount))).toBe('59000.00')
    // outstanding on day one = 59,000 - 21,000 already paid = 38,000
    expect(calculateOutstanding(loan.total_repayment, sumMoney(installments.map((i) => i.amount_paid)))).toBe('38000.00')
    expect(loan.number_of_installments).toBe(4)
    expect(loan.start_date).toBe('2027-02-01')
    expect(loan.end_date).toBe('2027-04-10')
    expect(loan.status).toBe('active')
    // stored principal/interest splits add up to the loan's
    expect(sumMoney(installments.map((i) => i.interest_component))).toBe('1000.00')
    expect(sumMoney(installments.map((i) => i.principal_component))).toBe('58000.00')
  })

  it('moves ONLY the new money as cash; carried balances and the interest on the new part move none', async () => {
    const s = await setup()
    const before = await cash()
    const led = (await ledger()).length
    const { loan } = await consolidate(admin, s)
    const rows = (await ledger()).filter((r) => r.reference_id === loan.id)
    expect(rows).toHaveLength(1)
    expect([rows[0].type, rows[0].amount]).toEqual(['loan_disbursement', '10000.00'])
    expect((await ledger()).length).toBe(led + 1)
    expect(Number(before) - Number(await cash())).toBe(10000)
  })

  it('marks the rolled loans consolidated, keeps their schedules and payments untouched, and stores a record and an audit entry', async () => {
    const s = await setup()
    const aBefore = await insts(s.a.loan.id)
    const { loan } = await consolidate(admin, s)
    for (const src of [s.a.loan.id, s.b.loan.id]) {
      const l = await loanOf(src)
      expect([l.status, l.consolidated_into]).toEqual(['consolidated', loan.id])
    }
    expect((await insts(s.a.loan.id)).map((i) => [i.amount_paid, i.status])).toEqual(aBefore.map((i) => [i.amount_paid, i.status]))
    expect(await all('collections')).toHaveLength(3)
    const [rec] = await all<ConsolidationRow>('loan_consolidations')
    expect([rec.carried_forward, rec.history_paid, rec.pending_balance, rec.new_money, rec.new_interest, rec.opening_outstanding]).toEqual(['48000.00', '21000.00', '27000.00', '10000.00', '1000.00', '38000.00'])
    expect(rec.previous_statuses[s.a.loan.id]).toBe('active')
    const audit = (await all<AuditLogRow>('audit_logs')).find((a) => a.record_id === loan.id)
    expect(audit?.user_id).toBe(admin)
    expect((audit?.new_data as { rolled_loan_codes: string[] }).rolled_loan_codes).toHaveLength(2)
  })

  it('works as a pure top-up of one loan (one loan + new money, no interest)', async () => {
    const s = await setup()
    const out = await consolidate(admin, s, { sourceLoanIds: [s.b.loan.id], newMoney: '5000.00', newInterest: '0', forward: forward(['2027-03-10', '11000.00']) })
    // B carried 12,000, paid 6,000: pending 6,000 + 5,000 new = 11,000 still to repay
    expect(out.loan.total_repayment).toBe('17000.00')
    expect((await loanOf(s.a.loan.id)).status).toBe('active')
    expect((await loanOf(s.b.loan.id)).status).toBe('consolidated')
  })

  it('a pure consolidation (no new money) writes no ledger entry at all', async () => {
    const s = await setup()
    const led = (await ledger()).length
    await consolidate(admin, s, { newMoney: '0', newInterest: '0', forward: forward(['2027-03-10', '27000.00']) })
    expect((await ledger()).length).toBe(led)
  })

  it('is idempotent: a retry returns the first result and writes nothing, and uses no extra loan code', async () => {
    const s = await setup()
    const requestId = rid()
    const first = await consolidate(admin, s, { requestId })
    const snap = await snapshot()
    const again = await consolidate(admin, s, { requestId })
    expect(again.alreadyDone).toBe(true)
    expect(again.loan.id).toBe(first.loan.id)
    expect(await snapshot()).toBe(snap)
  })

  it('the new loan then takes payments on its forward rows like any loan', async () => {
    const s = await setup()
    const { loan, installments } = await consolidate(admin, s)
    await pay(loan.id, installments[2].id, '19000.00', '2027-03-10')
    expect(calculateOutstanding(loan.total_repayment, sumMoney((await insts(loan.id)).map((i) => i.amount_paid)))).toBe('19000.00')
  })

  it('can be rolled again: history inherited from the first consolidation carries into the second', async () => {
    const s = await setup()
    const first = await consolidate(admin, s)
    await pay(first.loan.id, first.installments[2].id, '5000.00', '2027-03-01')
    const c3 = await newLoan(s.c.id, '2000.00', '0.00', 1, '2027-06-01')
    const second = await cmd<{ loan: LoanRow; installments: LoanInstallmentRow[] }>(admin, 'consolidateLoans', {
      requestId: rid(), customerId: s.c.id, sourceLoanIds: [first.loan.id, c3.loan.id], newMoney: '0', newInterest: '0', loanIssueDate: '2027-03-02', repaymentFrequency: 'monthly',
      // carried 59,000 + 2,000 = 61,000; paid 21,000 (inherited) + 5,000 = 26,000; 35,000 left
      forward: forward(['2027-04-15', '35000.00']),
    })
    expect(second.installments.slice(0, 3).map((i) => [i.due_date, i.installment_amount])).toEqual([['2027-02-01', '18000.00'], ['2027-02-05', '3000.00'], ['2027-03-01', '5000.00']])
    expect(second.loan.total_repayment).toBe('61000.00')
    expect((await loanOf(first.loan.id)).status).toBe('consolidated')
  })
})

describe('consolidateLoans: refusals change nothing', () => {
  it('only a DB_Admin may consolidate', async () => {
    const s = await setup()
    const snap = await snapshot()
    for (const uid of [manager, staff]) expect((await failure(consolidate(uid, s))).status).toBe(403)
    expect(await snapshot()).toBe(snap)
  })

  it('refuses a forward schedule that does not add up to exactly what is still owed, or starts before the last payment', async () => {
    const s = await setup()
    const snap = await snapshot()
    expect((await failure(consolidate(admin, s, { forward: forward(['2027-03-10', '19000.00'], ['2027-04-10', '18999.99']) }))).status).toBe(409)
    expect((await failure(consolidate(admin, s, { forward: forward(['2027-02-05', '19000.00'], ['2027-04-10', '19000.00']) }))).message).toMatch(/after the last payment/)
    expect(await snapshot()).toBe(snap)
  })

  it('refuses another customer\'s loan, a loan already rolled, and a loan with nothing owing', async () => {
    const s = await setup()
    const other = await newCustomer('Anu')
    const o = await newLoan(other.id, '1000.00', '0.00', 1)
    expect((await failure(consolidate(admin, s, { sourceLoanIds: [s.a.loan.id, o.loan.id] }))).message).toMatch(/different customer/)
    const done = await newLoan(s.c.id, '1000.00', '0.00', 1, '2027-03-01')
    await pay(done.loan.id, done.installments[0].id, '1000.00', '2027-02-09')
    expect((await failure(consolidate(admin, s, { sourceLoanIds: [s.a.loan.id, done.loan.id] }))).message).toMatch(/fully paid/)
    await consolidate(admin, s)
    expect((await failure(consolidate(admin, s))).message).toMatch(/already rolled/)
  })

  it('refuses a loan whose payments disagree with its schedule, and says nothing was changed', async () => {
    const s = await setup()
    const first = (await insts(s.a.loan.id))[2]
    await ctx().db.collection('loan_installments').doc(first.id).update({ amount_paid: '500.00', remaining_amount: '11500.00', status: 'partial' })
    const snap = await snapshot()
    const err = await failure(consolidate(admin, s))
    expect(err.status).toBe(409)
    expect(err.message).toMatch(/do not match/)
    expect(await snapshot()).toBe(snap)
  })

  it('refuses one loan with no new money, interest without new money, and an unknown loan', async () => {
    const s = await setup()
    expect((await failure(consolidate(admin, s, { sourceLoanIds: [s.a.loan.id], newMoney: '0', newInterest: '0', forward: forward(['2027-03-10', '21000.00']) }))).message).toMatch(/at least two loans/)
    expect((await failure(consolidate(admin, s, { newMoney: '0', newInterest: '500.00', forward: forward(['2027-03-10', '27500.00']) }))).message).toMatch(/only be charged on new money/)
    expect((await failure(consolidate(admin, s, { sourceLoanIds: [s.a.loan.id, 'loan_nope'] }))).status).toBe(404)
  })
})

describe('guards on rolled and consolidated loans', () => {
  it('payments cannot be recorded on, reversed on, or the loan deleted for a rolled loan; the new loan cannot be deleted either', async () => {
    const s = await setup()
    const { loan } = await consolidate(admin, s)
    const aInst = await insts(s.a.loan.id)
    expect((await failure(pay(s.a.loan.id, aInst[2].id, '100.00', '2027-02-10'))).status).toBe(409)
    const col = (await all<{ id: string; loan_id: string }>('collections')).find((c) => c.loan_id === s.a.loan.id) as { id: string }
    expect((await failure(cmd(admin, 'reverseCollection', { collectionId: col.id }))).status).toBe(409)
    expect((await failure(cmd(admin, 'deleteLoan', { loanId: s.b.loan.id }))).status).toBe(409)
    expect((await failure(cmd(admin, 'deleteLoan', { loanId: loan.id }))).message).toMatch(/Undo consolidation/)
  })
})

describe('reverseConsolidation (undo)', () => {
  it('restores the rolled loans, archives the new loan and returns the new money to cash', async () => {
    const s = await setup()
    const before = await cash()
    const { loan } = await consolidate(admin, s)
    expect(Number(await cash())).toBe(Number(before) - 10000)
    await cmd(admin, 'reverseConsolidation', { loanId: loan.id, reason: 'entered by mistake' })
    expect(Number(await cash())).toBe(Number(before))
    expect((await loanOf(loan.id)).deleted_at).not.toBeNull()
    for (const id of [s.a.loan.id, s.b.loan.id]) {
      const l = await loanOf(id)
      expect([l.status, l.consolidated_into]).toEqual(['active', null])
    }
    const [rec] = await all<ConsolidationRow>('loan_consolidations')
    expect(rec.reversed_by).toBe(admin)
    expect(rec.reversal_reason).toBe('entered by mistake')
    // the rolled loans work again
    const aInst = await insts(s.a.loan.id)
    await pay(s.a.loan.id, aInst[2].id, '100.00', '2027-02-10')
  })

  it('is idempotent, needs a reason, and is DB_Admin only', async () => {
    const s = await setup()
    const { loan } = await consolidate(admin, s)
    expect((await failure(cmd(manager, 'reverseConsolidation', { loanId: loan.id, reason: 'oops' }))).status).toBe(403)
    expect((await failure(cmd(admin, 'reverseConsolidation', { loanId: loan.id, reason: '' }))).status).toBe(400)
    await cmd(admin, 'reverseConsolidation', { loanId: loan.id, reason: 'oops' })
    const again = await cmd<{ alreadyReversed: boolean }>(admin, 'reverseConsolidation', { loanId: loan.id, reason: 'oops' })
    expect(again.alreadyReversed).toBe(true)
    expect(await all('capital_transactions').then((r) => (r as CapitalTransactionRow[]).filter((x) => x.type === 'loan_disbursement_reversal'))).toHaveLength(1)
  })

  it('cannot be undone once a payment has been recorded on the new loan, and changes nothing when refused', async () => {
    const s = await setup()
    const { loan, installments } = await consolidate(admin, s)
    await pay(loan.id, installments[2].id, '1000.00', '2027-03-10')
    const snap = await snapshot()
    expect((await failure(cmd(admin, 'reverseConsolidation', { loanId: loan.id, reason: 'too late' }))).status).toBe(409)
    expect(await snapshot()).toBe(snap)
  })

  it('refuses a loan that was not created by a consolidation', async () => {
    const s = await setup()
    expect((await failure(cmd(admin, 'reverseConsolidation', { loanId: s.a.loan.id, reason: 'not a consolidation' }))).status).toBe(409)
  })
})
