// Which loans and installments count towards what is currently owed and due.
// A loan that was rolled into a consolidation ('consolidated') is history: its balance now lives on the new loan, so counting both would
// double the book. The new loan's leading history rows (paid earlier, on the rolled loans) are likewise not collections of this period.
import type { LoanInstallmentRow, LoanRow } from '../types/database.types'

export const isLiveLoan = (loan: Pick<LoanRow, 'deleted_at' | 'status'>): boolean => !loan.deleted_at && loan.status !== 'consolidated' && loan.status !== 'cancelled'

export const isTransferredHistory = (installment: Pick<LoanInstallmentRow, 'consolidation_transfer_paid_amount'>): boolean => Number(installment.consolidation_transfer_paid_amount ?? 0) > 0
