// The one definition of how a collection can be paid and what each mode is called on screen. The Record Payment
// form, the collection filters, the collection tables, receipts and the monthly collection report all read this,
// so a mode added here appears everywhere together. Expenses and partner transactions keep their own shorter
// option lists (a cheque or RTGS is a way a customer repays, not a way the business records those).

import type { PaymentMode } from '../types/database.types'

/** Display order everywhere modes are listed (form, filters, report). */
export const COLLECTION_PAYMENT_MODES: readonly PaymentMode[] = ['cash', 'cheque', 'upi', 'online', 'bank_transfer', 'rtgs', 'other']

export const PAYMENT_MODE_LABEL: Record<PaymentMode, string> = {
  cash: 'Cash',
  cheque: 'Cheque',
  rtgs: 'RTGS',
  upi: 'UPI',
  online: 'Online',
  bank_transfer: 'Bank Transfer',
  other: 'Other',
}

/** "bank_transfer" -> "Bank Transfer". Falls back to the stored text for a value this build does not know. */
export function paymentModeLabel(mode: string | null | undefined): string {
  if (!mode) return '—'
  return PAYMENT_MODE_LABEL[mode as PaymentMode] ?? mode
}

export const COLLECTION_PAYMENT_MODE_OPTIONS: { value: PaymentMode; label: string }[] = COLLECTION_PAYMENT_MODES.map((value) => ({
  value,
  label: PAYMENT_MODE_LABEL[value],
}))
