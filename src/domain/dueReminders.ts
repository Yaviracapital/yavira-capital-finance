// One WhatsApp reminder per customer, listing every unpaid installment of theirs in the given set, in the original app's wording.
// Shared by the Dues report and the Collection Calendar so both send exactly the same message.
import { classifyInstallment } from '../engine/collectionCalendarEngine'
import { buildDueRows as buildReminderRows, customerLoanOrdinals } from '../engine/dueMessageEngine'
import { buildCustomerDueMessage, buildWhatsAppShareUrl, toWhatsAppPhone } from '../utils/whatsappShare'
import type { LoanRow } from '../types/database.types'
import type { DueRow } from './reportRows'

export function makeReminderUrlBuilder(rows: DueRow[], loans: LoanRow[], today: string): (customerId: string) => string {
  const reminderRows = buildReminderRows(
    rows.map((r) => ({
      installment: { id: r.installmentId, due_date: r.dueDate, installment_number: r.installmentNumber, remaining_amount: r.remaining },
      loan: { id: r.loanId, loan_code: r.loanCode, customer_id: r.customerId, number_of_installments: r.installmentCount },
      customer: { id: r.customerId, name: r.customerName, mobile: r.customerMobile },
      bucket: classifyInstallment({ due_date: r.dueDate, status: r.partlyPaid ? 'partial' : 'unpaid', amount_paid: r.partlyPaid ? '1' : '0' }, today).bucket,
      partial: r.partlyPaid,
    })),
    customerLoanOrdinals(loans),
  )
  return (customerId) => {
    const mine = reminderRows.filter((r) => r.customerId === customerId)
    const dates = mine.map((r) => r.dueDate).sort()
    const first = rows.find((r) => r.customerId === customerId)
    return buildWhatsAppShareUrl(buildCustomerDueMessage(first?.customerName ?? '', mine, dates[0], today, dates[dates.length - 1]), toWhatsAppPhone(first?.customerMobile))
  }
}
