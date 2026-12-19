// "Renumber codes": clean codes from 1 in creation order for live records, a separate series for deleted ones, counters right after the last live code.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getFirestore } from 'firebase-admin/firestore'
import { adminApp, clearEmulators, closeClients, seedUser } from '../test/emulator'
import { runCommand } from './router'
import { CommandError, type ServerContext } from './core'
import type { AuditLogRow, CustomerRow, LoanInstallmentRow, LoanRow } from '../types/database.types'
import type { RenumberPreview } from './renumber'

let t = 0
const ctx = (): ServerContext => ({ db: getFirestore(adminApp()), now: () => new Date(Date.UTC(2027, 1, 10, 6, 0, t++)) }) // every call is one second later: creation order is unambiguous
let admin: string, manager: string, staff: string
let n = 0
const rid = () => `req-${Date.now()}-${n++}-abcdef`
const cmd = async <T = unknown>(uid: string, name: string, input: Record<string, unknown> = {}): Promise<T> => (await runCommand(ctx(), uid, name, input)) as T
async function failure(p: Promise<unknown>): Promise<CommandError> { try { await p } catch (e) { return e as CommandError } throw new Error('expected failure') }
const docs = async (c: string) => (await ctx().db.collection(c).get()).docs.map((d) => ({ id: d.id, ...d.data() }) as Record<string, any>) // eslint-disable-line @typescript-eslint/no-explicit-any
const counter = async (name: string) => (await ctx().db.collection('counters').doc(name).get()).data()?.value

/** 5 customers (2nd and 4th deleted), 4 loans (2nd and 3rd deleted), 3 payments (2nd reversed): live codes end up with gaps. */
async function seed() {
  await cmd(admin, 'recordManualLedgerEntry', { requestId: rid(), kind: 'owner_capital', date: '2027-01-01', amount: '100000.00', description: 'opening' })
  const cs: CustomerRow[] = []
  for (let i = 1; i <= 5; i++) cs.push(await cmd<CustomerRow>(manager, 'createCustomer', { requestId: rid(), name: `Customer ${i}`, mobile: `98765000${i}0` }))
  const mk = (c: CustomerRow) => cmd<{ loan: LoanRow; installments: LoanInstallmentRow[] }>(manager, 'createLoan', { requestId: rid(), customerId: c.id, loanAmount: '1000.00', interestAmount: '0', numberOfInstallments: 2, repaymentFrequency: 'monthly', startDate: '2027-03-10', loanIssueDate: '2027-02-01' })
  const l1 = await mk(cs[0]); const l2 = await mk(cs[1]); const l3 = await mk(cs[2]); const l4 = await mk(cs[4])
  const pay = (l: { loan: LoanRow; installments: LoanInstallmentRow[] }, amt: string) => cmd<{ collection: { id: string } }>(staff, 'recordCollection', { requestId: rid(), loanId: l.loan.id, installmentId: l.installments[0].id, paymentAmount: amt, paymentDate: '2027-02-10', paymentMode: 'cash' })
  await pay(l1, '100.00'); const p2 = await pay(l3, '200.00'); await pay(l4, '300.00')
  await cmd(admin, 'reverseCollection', { collectionId: p2.collection.id }) // RCPT-000002 reversed
  await cmd(admin, 'deleteLoan', { loanId: l2.loan.id }) // LOAN-000002 deleted (never paid)
  await cmd(admin, 'deleteLoan', { loanId: l3.loan.id }) // LOAN-000003 deleted (its only payment was reversed)
  await cmd(admin, 'deleteCustomer', { customerId: cs[1].id }) // CUST-000002 deleted
  await cmd(admin, 'deleteCustomer', { customerId: cs[3].id }) // CUST-000004 deleted (never had a loan)
  return { cs, l1, l2, l3, l4 }
}
const codes = async (c: string, f: string, deleted: boolean) => (await docs(c)).filter((d) => !!d.deleted_at === deleted).sort((a, b) => String(a.created_at).localeCompare(b.created_at)).map((d) => d[f] as string)

beforeEach(async () => {
  await clearEmulators()
  admin = await seedUser({ username: 'admin1', role: 'DB_Admin' })
  manager = await seedUser({ username: 'manager1', role: 'Manager' })
  staff = await seedUser({ username: 'staff1', role: 'Staff' })
})
afterEach(closeClients)

describe('renumber codes', () => {
  it('the preview shows what would change, writes nothing, and is DB_Admin only', async () => {
    await seed()
    const before = JSON.stringify([await docs('customers'), await docs('loans'), await docs('collections')])
    const p = await cmd<RenumberPreview>(admin, 'previewRenumberCodes')
    expect(p.totals.customer).toEqual({ live: 3, deleted: 2, changed: 4 }) // 3 live + 2 deleted; only Customer 1 keeps its code
    expect(p.changes.find((c) => c.from === 'CUST-000003')).toMatchObject({ to: 'CUST-000002', label: 'Customer 3', kind: 'customer', deleted: false })
    expect(p.changes.find((c) => c.from === 'CUST-000002')).toMatchObject({ to: 'CUST-D000001', deleted: true })
    expect(p.counters).toEqual([{ name: 'customer_code', current: 5, next: 3 }, { name: 'loan_code', current: 4, next: 2 }, { name: 'receipt_number', current: 3, next: 2 }])
    expect(p.nothingToDo).toBe(false)
    expect(JSON.stringify([await docs('customers'), await docs('loans'), await docs('collections')])).toBe(before)
    for (const u of [manager, staff]) { expect((await failure(cmd(u, 'previewRenumberCodes'))).status).toBe(403); expect((await failure(cmd(u, 'renumberCodes', { confirm: 'RENUMBER', fingerprint: p.fingerprint }))).status).toBe(403) }
  })

  it('live records are numbered 1..N in creation order, deleted ones move to their own series, receipts mirror their payment', async () => {
    const s = await seed()
    const p = await cmd<RenumberPreview>(admin, 'previewRenumberCodes')
    const r = await cmd<{ changed: number }>(admin, 'renumberCodes', { confirm: 'RENUMBER', fingerprint: p.fingerprint })
    expect(r.changed).toBe(p.changeCount)
    expect(await codes('customers', 'customer_code', false)).toEqual(['CUST-000001', 'CUST-000002', 'CUST-000003'])
    expect(await codes('customers', 'customer_code', true)).toEqual(['CUST-D000001', 'CUST-D000002'])
    expect((await docs('customers')).find((c) => c.id === s.cs[2].id)?.customer_code).toBe('CUST-000002') // Customer 3 is now the second live customer
    expect(await codes('loans', 'loan_code', false)).toEqual(['LOAN-000001', 'LOAN-000002']) // loans 1 and 4 are live
    expect(await codes('loans', 'loan_code', true)).toEqual(['LOAN-D000001', 'LOAN-D000002'])
    expect(await codes('collections', 'receipt_number', false)).toEqual(['RCPT-000001', 'RCPT-000002'])
    expect(await codes('collections', 'receipt_number', true)).toEqual(['RCPT-D000001'])
    for (const col of await docs('collections')) expect((await ctx().db.collection('receipts').doc(`rcpt_${col.id}`).get()).data()?.receipt_number).toBe(col.receipt_number) // every receipt shows its payment's number
    expect([await counter('customer_code'), await counter('loan_code'), await counter('receipt_number')]).toEqual([3, 2, 2])
  })

  it('links between records are untouched, and the next new records continue straight after the last live code', async () => {
    const s = await seed()
    await cmd(admin, 'renumberCodes', { confirm: 'RENUMBER', fingerprint: (await cmd<RenumberPreview>(admin, 'previewRenumberCodes')).fingerprint })
    const loan4 = (await docs('loans')).find((l) => l.id === s.l4.loan.id)
    expect(loan4?.customer_id).toBe(s.cs[4].id)
    expect(loan4?.loan_code).toBe('LOAN-000002')
    expect((await docs('loan_installments')).filter((i) => i.loan_id === s.l4.loan.id)).toHaveLength(2)
    const c = await cmd<CustomerRow>(manager, 'createCustomer', { requestId: rid(), name: 'New Real', mobile: '9000011111' })
    expect(c.customer_code).toBe('CUST-000004')
    const l = await cmd<{ loan: LoanRow; installments: LoanInstallmentRow[] }>(manager, 'createLoan', { requestId: rid(), customerId: c.id, loanAmount: '500.00', interestAmount: '0', numberOfInstallments: 1, repaymentFrequency: 'monthly', startDate: '2027-04-10', loanIssueDate: '2027-02-01' })
    expect(l.loan.loan_code).toBe('LOAN-000003')
    const pay = await cmd<{ receipt: { receipt_number: string } }>(staff, 'recordCollection', { requestId: rid(), loanId: l.loan.id, installmentId: l.installments[0].id, paymentAmount: '50.00', paymentDate: '2027-02-10', paymentMode: 'cash' })
    expect(pay.receipt.receipt_number).toBe('RCPT-000003')
  })

  it('is audited, idempotent (a second run changes nothing) and reports "nothing to do" when already clean', async () => {
    await seed()
    await cmd(admin, 'renumberCodes', { confirm: 'RENUMBER', fingerprint: (await cmd<RenumberPreview>(admin, 'previewRenumberCodes')).fingerprint })
    const again = await cmd<RenumberPreview>(admin, 'previewRenumberCodes')
    expect(again.changeCount).toBe(0)
    expect(again.nothingToDo).toBe(true)
    const audit = (await docs('audit_logs')).filter((a) => a.record_id === 'renumber') as unknown as AuditLogRow[]
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ user_id: admin, module: 'settings', new_data: { counters: { customer_code: 3, loan_code: 2, receipt_number: 2 } } })
  })

  it('refuses without the typed word or with a stale preview, and changes nothing', async () => {
    await seed()
    const p = await cmd<RenumberPreview>(admin, 'previewRenumberCodes')
    const before = JSON.stringify(await docs('customers'))
    expect((await failure(cmd(admin, 'renumberCodes', { fingerprint: p.fingerprint }))).message).toMatch(/RENUMBER/)
    expect((await failure(cmd(admin, 'renumberCodes', { confirm: 'renumber', fingerprint: p.fingerprint }))).message).toMatch(/RENUMBER/)
    expect((await failure(cmd(admin, 'renumberCodes', { confirm: 'RENUMBER', fingerprint: 'nope' }))).status).toBe(409)
    await cmd(manager, 'createCustomer', { requestId: rid(), name: 'Late arrival', mobile: '9000022222' }) // data changed after the preview
    expect((await failure(cmd(admin, 'renumberCodes', { confirm: 'RENUMBER', fingerprint: p.fingerprint }))).status).toBe(409)
    expect(JSON.stringify((await docs('customers')).filter((c) => c.name !== 'Late arrival'))).toBe(before)
  })

  it('ordering is by creation time even when the old codes were out of order', async () => {
    await seed()
    const live = (await docs('customers')).filter((c) => !c.deleted_at).sort((a, b) => String(a.created_at).localeCompare(b.created_at))
    await ctx().db.collection('customers').doc(live[0].id).update({ customer_code: 'CUST-000009' }) // scramble
    await cmd(admin, 'renumberCodes', { confirm: 'RENUMBER', fingerprint: (await cmd<RenumberPreview>(admin, 'previewRenumberCodes')).fingerprint })
    expect((await docs('customers')).find((c) => c.id === live[0].id)?.customer_code).toBe('CUST-000001')
  })
})
