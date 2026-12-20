// The audit log is only trustworthy if EVERY state-changing command writes to it. This test runs each command once and checks that it
// left an audit entry, attributed to the acting user, in the right area -- and fails if a command is added without being listed here.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getFirestore } from 'firebase-admin/firestore'
import { adminApp, adminAuthForTests, clearEmulators, closeClients, seedUser } from '../test/emulator'
import { COMMANDS, runCommand } from './router'
import type { ServerContext } from './core'
import { emptyAssessment } from '../domain/assessment/model'
import type { AuditLogRow } from '../types/database.types'

const clock = new Date('2027-02-10T06:00:00Z')
const ctx = (): ServerContext => ({ db: getFirestore(adminApp()), auth: adminAuthForTests(), now: () => clock, push: { send: async (m) => m.tokens.map((token) => ({ token, ok: true })) } })
let n = 0
const rid = () => `req-${Date.now()}-${n++}-abcdef`
let admin: string

async function auditEntries(): Promise<AuditLogRow[]> {
  return (await ctx().db.collection('audit_logs').get()).docs.map((d) => ({ id: d.id, ...d.data() }) as AuditLogRow)
}

beforeEach(async () => {
  await clearEmulators()
  admin = await seedUser({ username: 'admin1', role: 'DB_Admin' })
})
afterEach(closeClients)

describe('every state-changing command writes an audit entry', () => {
  it('covers the whole command table, each entry naming the actor and the area', async () => {
    const covered: Record<string, string> = {} // command -> audit module it must write to
    const run = async <T>(name: string, module: string, input: Record<string, unknown>): Promise<T> => {
      const before = new Set((await auditEntries()).map((e) => e.id))
      const out = (await runCommand(ctx(), admin, name, input)) as T
      const added = (await auditEntries()).filter((e) => !before.has(e.id))
      expect(added.length, `${name} wrote no audit entry`).toBeGreaterThan(0)
      expect(added.every((e) => e.user_id === admin), `${name}: entry not attributed to the actor`).toBe(true)
      expect(added.some((e) => e.module === module), `${name}: no entry in "${module}" (got ${added.map((e) => e.module).join(',')})`).toBe(true)
      covered[name] = module
      return out
    }

    const cat = await run<{ id: string }>('createExpenseCategory', 'expense_categories', { requestId: rid(), name: 'Rent' })
    await run('updateExpenseCategory', 'expense_categories', { categoryId: cat.id, name: 'Office Rent' })
    await ctx().db.collection('expense_categories').doc(cat.id).delete() // so the seed command has an empty list to seed
    await run('seedDefaultExpenseCategories', 'expense_categories', {})

    const customer = await run<{ id: string }>('createCustomer', 'customers', { requestId: rid(), name: 'Ravi', mobile: '9876543210' })
    await run('updateCustomer', 'customers', { customerId: customer.id, name: 'Ravi K', mobile: '9876543210' })
    const { loan, installments } = await run<{ loan: { id: string }; installments: { id: string }[] }>('createLoan', 'loans', { requestId: rid(), customerId: customer.id, loanAmount: '30000.00', interestAmount: '6000.00', numberOfInstallments: 3, repaymentFrequency: 'monthly', startDate: '2027-02-28', loanIssueDate: '2027-02-01' })
    const paid = await run<{ collection: { id: string } }>('recordCollection', 'collections', { requestId: rid(), loanId: loan.id, installmentId: installments[0].id, paymentAmount: '1000.00', paymentMode: 'cash' })
    await run('reverseCollection', 'collections', { collectionId: paid.collection.id })
    await run('setInstallmentPenalty', 'loan_installments', { installmentId: installments[1].id, penaltyAmount: '250' })
    await run('setInstallmentPenalty', 'loan_installments', { installmentId: installments[1].id, penaltyAmount: '0' })
    await run('correctLoanSchedule', 'loans', { requestId: rid(), loanId: loan.id, baseVersion: 1, reason: 'customer asked', lines: [{ installmentId: installments[0].id, dueDate: '2027-03-05', amount: '10000.00' }, { installmentId: installments[1].id, dueDate: '2027-04-05', amount: '10000.00' }, { installmentId: installments[2].id, dueDate: '2027-05-05', amount: '16000.00' }] })
    // go-live import: a customer, then a running loan for them
    await run('importCustomers', 'imports', { requestId: rid(), rows: [{ index: 0, values: { name: 'Imported One', mobile: '9000000011' } }] })
    await run('importLoans', 'imports', { requestId: rid(), rows: [{ index: 0, values: { customer: '9000000011', loanAmount: '1000', interestAmount: '0', installments: '2', frequency: 'monthly', firstDueDate: '05/04/2027', issueDate: '05/03/2027', paidSoFar: '0' } }] })
    // consolidation: roll two fresh loans of a second customer into one, then undo it (both must leave audit entries)
    const c2 = await run<{ id: string }>('createCustomer', 'customers', { requestId: rid(), name: 'Anu', mobile: '9876543211' })
    const r1 = await runCommand(ctx(), admin, 'createLoan', { requestId: rid(), customerId: c2.id, loanAmount: '1000.00', interestAmount: '0', numberOfInstallments: 1, repaymentFrequency: 'monthly', startDate: '2027-03-31', loanIssueDate: '2027-02-01' }) as { loan: { id: string } }
    const r2 = await runCommand(ctx(), admin, 'createLoan', { requestId: rid(), customerId: c2.id, loanAmount: '2000.00', interestAmount: '0', numberOfInstallments: 1, repaymentFrequency: 'monthly', startDate: '2027-03-31', loanIssueDate: '2027-02-01' }) as { loan: { id: string } }
    const merged = await run<{ loan: { id: string } }>('consolidateLoans', 'loans', { requestId: rid(), customerId: c2.id, sourceLoanIds: [r1.loan.id, r2.loan.id], newMoney: '0', newInterest: '0', loanIssueDate: '2027-02-10', repaymentFrequency: 'monthly', forward: { dueDates: ['2027-04-30'], installmentAmounts: ['3000.00'] } })
    await run('reverseConsolidation', 'loans', { loanId: merged.loan.id, reason: 'test undo' })
    await run('deleteLoan', 'loans', { loanId: loan.id })
    await run('deleteCustomer', 'customers', { customerId: customer.id })

    const category = (await ctx().db.collection('expense_categories').limit(1).get()).docs[0].id
    const expense = await run<{ id: string }>('createExpense', 'expenses', { requestId: rid(), expenseDate: '2027-02-05', categoryId: category, amount: '500.00', paymentMode: 'cash' })
    await run('updateExpense', 'expenses', { expenseId: expense.id, expenseDate: '2027-02-05', categoryId: category, amount: '600.00', paymentMode: 'cash' })
    await run('deleteExpense', 'expenses', { expenseId: expense.id })

    const entry = await run<{ id: string }>('recordManualLedgerEntry', 'capital_transactions', { requestId: rid(), kind: 'owner_capital', date: '2027-02-01', amount: '1000.00', description: 'opening capital' })
    await run('reverseManualLedgerEntry', 'capital_transactions', { entryId: entry.id, reason: 'entered twice' })
    await run('setMinimumReserve', 'capital_pools', { minimumReserve: '100.00' })
    await run('updateBusinessProfile', 'settings', { requestId: rid(), displayName: 'Yavira Capital', address: '12 Market Road', phone: '9876543210', receiptFooter: '' })

    const created = await run<{ profile: { id: string } }>('createUser', 'profiles', { requestId: rid(), username: 'helper1', fullName: 'Helper', role: 'Staff' })
    await run('updateUser', 'profiles', { userId: created.profile.id, fullName: 'Helper Two', role: 'Staff', active: true })
    await run('resetUserPassword', 'profiles', { userId: created.profile.id })
    await run('deleteUser', 'profiles', { userId: created.profile.id })

    // reminders: settings change, a manual reminder run, and stopping / resuming reminders for one collection task
    await run('updateReminderSettings', 'settings', { enabled: true, startTime: '08:30', endTime: '19:00', intervalMinutes: 30, notifyManager: true, notifyStaff: true, notifyAdmin: false })
    const dueInst = (await ctx().db.collection('loan_installments').limit(1).get()).docs[0].id
    await run('markTaskHandled', 'reminder_tasks', { installmentId: dueInst, reason: 'settled outside the system' })
    await run('reopenTask', 'reminder_tasks', { installmentId: dueInst, reason: 'it was not settled' })
    await run('runReminderCheckNow', 'notifications', {})
    const assessment = await run<{ id: string }>('saveCreditAssessment', 'credit_assessments', { requestId: rid(), report: { ...emptyAssessment('2027-02-10'), applicantName: 'Ravi' } })
    await run('archiveCreditAssessment', 'credit_assessments', { assessmentId: assessment.id })
    await run('renumberCodes', 'settings', { confirm: 'RENUMBER', fingerprint: (await runCommand(ctx(), admin, 'previewRenumberCodes', {}) as { fingerprint: string }).fingerprint })
    await run('updateCalendarSettings', 'settings', { enabled: true, lookaheadDays: 14, completedPolicy: 'delete', eventTime: '09:30', eventMinutes: 30 })
    // Guard: a new command added to the router MUST be added above, or this fails.
    // Read-only / telemetry commands change no business record, so they are the only ones allowed to leave no audit entry (backups audit once, when they begin).
    const NO_AUDIT = ['reportClientError', 'listClientErrors', 'listNotificationHistory', 'myNotificationState', // read-only
      'registerDevice', 'removeDevice', 'setMyReminderPreference', 'sendTestNotification',
      'calendarOverview', 'myCalendarState', 'previewRenumberCodes', // read-only
      'startGoogleConnect', 'disconnectGoogleCalendar', 'setCalendarPreferences', 'syncMyCalendarNow'] // a person's own Google link: recorded in calendar_sync_log, never holds customer data in the audit trail // personal device/preference housekeeping, recorded on the device / notification_log records themselves
    await run('exportCollectionPage', 'backup', { collection: 'profiles', begin: true })
    expect([...Object.keys(covered), ...NO_AUDIT].sort()).toEqual(Object.keys(COMMANDS).sort())
  })
})
