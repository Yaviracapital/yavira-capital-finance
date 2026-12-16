// Read-only Firestore queries (allowed to browsers by role in firestore.rules). All filter archived records.
// Single-field filters only, so no composite indexes are needed; sorting is done in memory.
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore'
import { getDb } from '../lib/firebaseClient'
import type { CollectionRow, CustomerRow, LoanInstallmentRow, LoanRow, ReceiptRow } from '../types/database.types'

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
