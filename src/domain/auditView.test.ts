import { describe, expect, it } from 'vitest'
import { describeAudit, diffAudit } from './auditView'

describe('diffAudit', () => {
  it('lists only changed business fields and ignores bookkeeping timestamps', () => {
    expect(diffAudit({ name: 'A', mobile: '1', updated_at: 't1' }, { name: 'B', mobile: '1', updated_at: 't2' })).toEqual([{ field: 'name', before: 'A', after: 'B' }])
  })
  it('a create shows what was set; a delete shows what was removed', () => {
    expect(diffAudit(null, { amount: '5.00', created_at: 'x' })).toEqual([{ field: 'amount', before: '—', after: '5.00' }])
    expect(diffAudit({ amount: '5.00' }, null)).toEqual([{ field: 'amount', before: '5.00', after: '—' }])
  })
  it('renders null and objects readably', () => {
    expect(diffAudit({ phone: null }, { phone: '9876543210' })).toEqual([{ field: 'phone', before: '—', after: '9876543210' }])
    expect(diffAudit({ x: [1] }, { x: [1, 2] })).toEqual([{ field: 'x', before: '[1]', after: '[1,2]' }])
  })
})

describe('describeAudit', () => {
  const e = (module: string, action: string, old_data: Record<string, unknown> | null, new_data: Record<string, unknown> | null, record_id: string | null = 'rec1') => describeAudit({ module, action, old_data, new_data, record_id } as never)

  it('describes loans, payments and reversals in plain language with links', () => {
    expect(e('loans', 'loan_creation', null, { loan_code: 'LOAN-000001', loan_amount: '30000.00' })).toEqual({ title: 'Created loan LOAN-000001 for ₹30,000.00', link: '/loans/rec1' })
    expect(e('collections', 'collection', null, { receipt_number: 'RCPT-000002', payment_amount: '4000.00' }).title).toBe('Recorded payment RCPT-000002 of ₹4,000.00')
    expect(e('collections', 'delete', { receipt_number: 'RCPT-000002', payment_amount: '4000.00' }, null)).toEqual({ title: 'Reversed payment RCPT-000002 of ₹4,000.00', link: '/receipts/rec1' })
    expect(e('loans', 'delete', { loan_code: 'LOAN-000001', loan_amount: '30000.00' }, null).link).toBeNull() // a deleted record has no page to open
  })
  it('describes customers, expenses, categories, pool and users', () => {
    expect(e('customers', 'create', null, { name: 'Ravi', customer_code: 'CUST-000001' }).title).toBe('Created customer Ravi (CUST-000001)')
    expect(e('expenses', 'update', { amount: '1.00' }, { amount: '2.00', description: 'rent' }).title).toBe('Updated expense of ₹2.00 — rent')
    expect(e('expense_categories', 'create', null, { seeded: ['Office Rent'] }, null).title).toBe('Added the starter expense categories')
    expect(e('loans', 'loan_creation', null, { loan_code: 'LOAN-000009', rolled_loan_codes: ['LOAN-000001', 'LOAN-000002'], new_money: '10000.00' }).title).toBe('Consolidated LOAN-000001, LOAN-000002 into loan LOAN-000009 with new money of ₹10,000.00')
    expect(e('loans', 'update', { loan_code: 'LOAN-000009' }, { consolidation_undone: true, reason: 'mistake' }).title).toBe('Undid the consolidation that created loan LOAN-000009 — mistake')
    expect(e('settings', 'settings_change', { display_name: 'A' }, { display_name: 'B' }).title).toBe('Changed the business details printed on receipts')
    expect(e('capital_pools', 'settings_change', { minimum_reserve: '0.00' }, { minimum_reserve: '50000.00' }).title).toBe('Changed the minimum cash reserve to ₹50,000.00')
    expect(e('profiles', 'create', null, { full_name: 'Sam', username: 'sam1' }).title).toBe('Created user Sam (sam1)')
    expect(e('profiles', 'update', { must_change_password: false }, { must_change_password: true, password_reset: true }).title).toBe("Reset a user's password")
  })
  it('describes a schedule correction with its reason', () => {
    expect(e('loans', 'schedule_corrected', { schedule_version: 1 }, { schedule_version: 2, reason: 'customer asked' })).toEqual({ title: 'Corrected the repayment schedule (now version 2) — customer asked', link: '/loans/rec1' })
  })
  it('describes a penalty change and links to the loan', () => {
    expect(e('loan_installments', 'update', { penalty_amount: '0.00' }, { penalty_amount: '250.00', loan_id: 'L9', installment_number: 3 })).toEqual({ title: 'Set the penalty on installment 3 to ₹250.00', link: '/loans/L9' })
  })
  it('describes manual cash entries and their reversals', () => {
    expect(e('capital_transactions', 'create', null, { type: 'owner_drawing', amount: '10000.00', description: 'travel' }).title).toBe('Recorded an owner drawing of ₹10,000.00 — travel')
    expect(e('capital_transactions', 'update', { type: 'owner_drawing', amount: '10000.00' }, { type: 'owner_drawing_reversal', amount: '10000.00', description: 'Reversal: typo' }).title).toBe('Reversed an owner drawing of ₹10,000.00 — Reversal: typo')
  })
  it('never throws on unknown modules or empty data', () => {
    expect(e('something_new', 'create', null, null).title).toBe('Created something_new')
    expect(() => e('loans', 'update', null, null)).not.toThrow()
  })
})
