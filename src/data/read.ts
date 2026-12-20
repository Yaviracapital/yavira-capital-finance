// Read-only Firestore queries (allowed to browsers by role in firestore.rules). All filter archived records.
// Single-field filters only, so no composite indexes are needed; sorting is done in memory.
import { collection, doc, documentId, getDoc, getDocs, limit, orderBy, query, where } from 'firebase/firestore'
import { getDb } from '../lib/firebaseClient'
import { DEFAULT_REMINDER_SETTINGS, type ReminderSettings } from '../domain/reminders'
import type { CreditAssessmentRow } from '../domain/assessment/model'
import type { ReminderSettingsRow, ReminderTaskRow, BusinessProfileRow, ScheduleRevisionRow, AuditLogRow, ProfileRow, CapitalPoolRow, CapitalTransactionRow, CollectionRow, CustomerRow, ExpenseCategoryRow, ExpenseRow, LoanInstallmentRow, LoanRow, ReceiptRow } from '../types/database.types'

const live = <T extends { deleted_at?: string | null }>(rows: T[]) => rows.filter((r) => !r.deleted_at)
const withId = <T>(d: { id: string; data: () => unknown }) => ({ id: d.id, ...(d.data() as object) }) as T

export async function listCustomers(): Promise<CustomerRow[]> {
  const snap = await getDocs(query(collection(getDb(), 'customers'), where('deleted_at', '==', null)))
  return snap.docs.map((d) => withId<CustomerRow>(d)).sort((a, b) => a.name.localeCompare(b.name))
}

export async function getCustomer(id: string): Promise<CustomerRow | undefined> {
  const snap = await getDoc(doc(getDb(), 'customers', id))
  const row = snap.exists() ? withId<CustomerRow>(snap) : undefined
  return row && !row.deleted_at ? row : undefined
}

export async function listLoans(customerId?: string): Promise<LoanRow[]> {
  const base = collection(getDb(), 'loans')
  const snap = await getDocs(customerId ? query(base, where('customer_id', '==', customerId)) : query(base, where('deleted_at', '==', null)))
  return live(snap.docs.map((d) => withId<LoanRow>(d))).sort((a, b) => b.loan_code.localeCompare(a.loan_code))
}

export async function getLoan(id: string): Promise<LoanRow | undefined> {
  const snap = await getDoc(doc(getDb(), 'loans', id))
  const row = snap.exists() ? withId<LoanRow>(snap) : undefined
  return row && !row.deleted_at ? row : undefined
}

export async function listInstallments(loanId: string): Promise<LoanInstallmentRow[]> {
  const snap = await getDocs(query(collection(getDb(), 'loan_installments'), where('loan_id', '==', loanId)))
  return snap.docs.map((d) => withId<LoanInstallmentRow>(d)).sort((a, b) => a.installment_number - b.installment_number)
}

/** Installments that still owe money (unpaid/partial) across all loans: what dashboards and due lists need. */
export async function listOpenInstallments(): Promise<LoanInstallmentRow[]> {
  const snap = await getDocs(query(collection(getDb(), 'loan_installments'), where('status', 'in', ['unpaid', 'partial'])))
  return snap.docs.map((d) => withId<LoanInstallmentRow>(d))
}

export async function listCollectionsForLoan(loanId: string): Promise<CollectionRow[]> {
  const snap = await getDocs(query(collection(getDb(), 'collections'), where('loan_id', '==', loanId)))
  return live(snap.docs.map((d) => withId<CollectionRow>(d))).sort((a, b) => b.created_at.localeCompare(a.created_at))
}

export async function listCollectionsOn(date: string): Promise<CollectionRow[]> {
  const snap = await getDocs(query(collection(getDb(), 'collections'), where('payment_date', '==', date)))
  return live(snap.docs.map((d) => withId<CollectionRow>(d)))
}

export async function listRecentCollections(fromDate: string): Promise<CollectionRow[]> {
  const snap = await getDocs(query(collection(getDb(), 'collections'), where('payment_date', '>=', fromDate)))
  return live(snap.docs.map((d) => withId<CollectionRow>(d))).sort((a, b) => b.created_at.localeCompare(a.created_at))
}

export async function getCollection(id: string): Promise<CollectionRow | undefined> {
  const snap = await getDoc(doc(getDb(), 'collections', id))
  return snap.exists() ? withId<CollectionRow>(snap) : undefined
}

export async function getReceiptFor(collectionId: string): Promise<ReceiptRow | undefined> {
  const snap = await getDoc(doc(getDb(), 'receipts', `rcpt_${collectionId}`))
  return snap.exists() ? withId<ReceiptRow>(snap) : undefined
}

export async function listExpenseCategories(): Promise<ExpenseCategoryRow[]> {
  const snap = await getDocs(collection(getDb(), 'expense_categories'))
  return snap.docs.map((d) => withId<ExpenseCategoryRow>(d)).sort((a, b) => a.name.localeCompare(b.name))
}

export async function listExpenses(from: string, to: string): Promise<ExpenseRow[]> {
  const snap = await getDocs(query(collection(getDb(), 'expenses'), where('expense_date', '>=', from), where('expense_date', '<=', to)))
  return live(snap.docs.map((d) => withId<ExpenseRow>(d))).sort((a, b) => b.expense_date.localeCompare(a.expense_date) || b.created_at.localeCompare(a.created_at))
}

export async function getExpense(id: string): Promise<ExpenseRow | undefined> {
  const snap = await getDoc(doc(getDb(), 'expenses', id))
  const row = snap.exists() ? withId<ExpenseRow>(snap) : undefined
  return row && !row.deleted_at ? row : undefined
}

/** The single default pool (undefined until the first loan, expense or ledger entry creates it). Manager+ only (rules). */
export async function getDefaultPool(): Promise<CapitalPoolRow | undefined> {
  const snap = await getDocs(query(collection(getDb(), 'capital_pools'), where('is_default', '==', true)))
  return snap.empty ? undefined : withId<CapitalPoolRow>(snap.docs[0])
}

/** The pool's whole ledger: Business Cash and every opening balance depend on the full history. Manager+ only (rules). */
export async function listLedger(poolId: string): Promise<CapitalTransactionRow[]> {
  const snap = await getDocs(query(collection(getDb(), 'capital_transactions'), where('capital_pool_id', '==', poolId)))
  return snap.docs.map((d) => withId<CapitalTransactionRow>(d))
}

/** Collections (including reversed ones, which still exist) paid within a date range. */
export async function listCollectionsBetween(from: string, to: string): Promise<CollectionRow[]> {
  const snap = await getDocs(query(collection(getDb(), 'collections'), where('payment_date', '>=', from), where('payment_date', '<=', to)))
  return snap.docs.map((d) => withId<CollectionRow>(d))
}

/** Every installment of every loan (credit-check analyser: punctuality needs paid ones too). One read per installment document. */
export async function listAllInstallments(): Promise<LoanInstallmentRow[]> {
  const snap = await getDocs(collection(getDb(), 'loan_installments'))
  return snap.docs.map((d) => withId<LoanInstallmentRow>(d))
}

export async function listInstallmentsForLoans(loanIds: string[]): Promise<LoanInstallmentRow[]> {
  const out: LoanInstallmentRow[] = []
  for (let i = 0; i < loanIds.length; i += 30) {
    const snap = await getDocs(query(collection(getDb(), 'loan_installments'), where('loan_id', 'in', loanIds.slice(i, i + 30))))
    out.push(...snap.docs.map((d) => withId<LoanInstallmentRow>(d)))
  }
  return out
}

export async function listUsers(): Promise<ProfileRow[]> {
  const snap = await getDocs(collection(getDb(), 'profiles'))
  return live(snap.docs.map((d) => withId<ProfileRow>(d))).sort((a, b) => a.full_name.localeCompare(b.full_name))
}

export async function getUser(id: string): Promise<ProfileRow | undefined> {
  const snap = await getDoc(doc(getDb(), 'profiles', id))
  const row = snap.exists() ? withId<ProfileRow>(snap) : undefined
  return row && !row.deleted_at ? row : undefined
}

/** Audit entries created in [fromIso, toIso), newest first, at most `max` (the caller shows a notice when the cap is hit). Manager+ only (rules). */
export async function listAuditLogs(fromIso: string, toIso: string, max = 500): Promise<AuditLogRow[]> {
  const snap = await getDocs(query(collection(getDb(), 'audit_logs'), where('created_at', '>=', fromIso), where('created_at', '<', toIso), orderBy('created_at', 'desc'), limit(max)))
  return snap.docs.map((d) => withId<AuditLogRow>(d))
}

/** Installments (any status) due within a date range, across all loans. */
export async function listInstallmentsDueBetween(from: string, to: string): Promise<LoanInstallmentRow[]> {
  const snap = await getDocs(query(collection(getDb(), 'loan_installments'), where('due_date', '>=', from), where('due_date', '<=', to)))
  return snap.docs.map((d) => withId<LoanInstallmentRow>(d))
}

/** Live payments applied to any of these installments (queried in chunks of 30, Firestore's `in` limit). */
export async function listCollectionsForInstallments(installmentIds: string[]): Promise<CollectionRow[]> {
  const out: CollectionRow[] = []
  for (let i = 0; i < installmentIds.length; i += 30) {
    const snap = await getDocs(query(collection(getDb(), 'collections'), where('installment_id', 'in', installmentIds.slice(i, i + 30))))
    out.push(...snap.docs.map((d) => withId<CollectionRow>(d)))
  }
  return live(out)
}

/** A loan's schedule revisions (activation + every correction), newest first. Manager+ only (rules). */
export async function listRevisions(loanId: string): Promise<ScheduleRevisionRow[]> {
  const snap = await getDocs(query(collection(getDb(), 'schedule_revisions'), where('loan_id', '==', loanId)))
  return snap.docs.map((d) => withId<ScheduleRevisionRow>(d)).sort((a, b) => b.version - a.version)
}

/** The receipt details, or undefined until the owner has saved them. */
export async function getBusinessProfile(): Promise<BusinessProfileRow | undefined> {
  const snap = await getDoc(doc(getDb(), 'settings', 'business'))
  return snap.exists() ? withId<BusinessProfileRow>(snap) : undefined
}

/** The owner's reminder schedule (defaults until it has been saved). */
export async function getReminderSettings(): Promise<ReminderSettings> {
  const snap = await getDoc(doc(getDb(), 'settings', 'reminders'))
  if (!snap.exists()) return DEFAULT_REMINDER_SETTINGS
  const r = snap.data() as Partial<ReminderSettingsRow>
  const d = DEFAULT_REMINDER_SETTINGS
  return { enabled: r.enabled ?? d.enabled, startTime: r.start_time ?? d.startTime, endTime: r.end_time ?? d.endTime, intervalMinutes: r.interval_minutes ?? d.intervalMinutes, notifyManager: r.notify_manager ?? d.notifyManager, notifyStaff: r.notify_staff ?? d.notifyStaff, notifyAdmin: r.notify_admin ?? d.notifyAdmin }
}

/** Reminder tracking (how many reminders, last one, handled flag) for the given installments; installments never reminded have no record. */
export async function listReminderTasks(installmentIds: string[]): Promise<Map<string, ReminderTaskRow>> {
  const out = new Map<string, ReminderTaskRow>()
  for (let i = 0; i < installmentIds.length; i += 30) {
    const snap = await getDocs(query(collection(getDb(), 'reminder_tasks'), where(documentId(), 'in', installmentIds.slice(i, i + 30))))
    snap.docs.forEach((d) => out.set(d.id, d.data() as ReminderTaskRow))
  }
  return out
}

/** Credit assessment reports (DB_Admin only), newest first. */
export async function listCreditAssessments(): Promise<CreditAssessmentRow[]> {
  const snap = await getDocs(query(collection(getDb(), 'credit_assessments'), where('deleted_at', '==', null)))
  return snap.docs.map((d) => withId<CreditAssessmentRow>(d)).sort((a, b) => b.updated_at.localeCompare(a.updated_at))
}

export async function getCreditAssessment(id: string): Promise<CreditAssessmentRow | undefined> {
  const snap = await getDoc(doc(getDb(), 'credit_assessments', id))
  const row = snap.exists() ? withId<CreditAssessmentRow>(snap) : undefined
  return row && !row.deleted_at ? row : undefined
}
