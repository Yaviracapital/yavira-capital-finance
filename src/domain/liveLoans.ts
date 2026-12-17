// Which loans and installments count towards what is currently owed and due.
// A loan that was rolled into a consolidation ('consolidated') is history: its balance now lives on the new loan, so counting both would
// double the book. Installments paid IN FULL before this system tracked them (a consolidation's history rows, or an imported running
// loan's earlier payments) are likewise not collections of this period. A part-paid one still has money due, so it is NOT excluded.
import type { LoanInstallmentRow, LoanRow } from '../types/database.types'

export const isLiveLoan = (loan: Pick<LoanRow, 'deleted_at' | 'status'>): boolean => !loan.deleted_at && loan.status !== 'consolidated' && loan.status !== 'cancelled'

export const isTransferredHistory = (installment: Pick<LoanInstallmentRow, 'consolidation_transfer_paid_amount' | 'status'>): boolean => Number(installment.consolidation_transfer_paid_amount ?? 0) > 0 && installment.status === 'paid'
