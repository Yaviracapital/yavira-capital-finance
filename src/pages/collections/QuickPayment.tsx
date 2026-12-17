import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { callCommand, newRequestId } from '../../lib/commandApi'
import { todayInBusinessZone } from '../../domain/businessDate'
import { COLLECTION_PAYMENT_MODE_OPTIONS, paymentModeLabel } from '../../engine/paymentModes'
import { Alert, cleanMoneyInput, ErrorNote, Field, Icon, Money } from '../../components/ui'
import { buildReceiptMessage, openWhatsAppShare, toWhatsAppPhone } from '../../utils/whatsappShare'
import type { CollectionRow, CustomerRow, LoanInstallmentRow, LoanRow, PaymentMode, ReceiptRow } from '../../types/database.types'

/** Record a payment without leaving the calendar: pre-filled with what is still owed on the installment, then a receipt to open or send. */
export function QuickPayment({ loan, installment, customer, onClose, onDone }: { loan: LoanRow; installment: LoanInstallmentRow; customer: CustomerRow | undefined; onClose: () => void; onDone: () => void }) {
  const requestId = useRef(newRequestId()) // identical on every retry of this form
  const [amount, setAmount] = useState(installment.remaining_amount)
  const [date, setDate] = useState(todayInBusinessZone())
  const [mode, setMode] = useState<PaymentMode>('cash')
  const [notes, setNotes] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState<{ collection: CollectionRow; receipt: ReceiptRow } | null>(null)
  const [blocked, setBlocked] = useState(false)
  const firstField = useRef<HTMLInputElement>(null)

  useEffect(() => { firstField.current?.focus() }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !saved) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, saved])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      setSaved(await callCommand<{ collection: CollectionRow; receipt: ReceiptRow }>('recordCollection', { requestId: requestId.current, loanId: loan.id, installmentId: installment.id, paymentAmount: amount, paymentDate: date, paymentMode: mode, notes }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record the payment.')
    } finally {
      setBusy(false)
    }
  }
  const share = () => saved && setBlocked(!openWhatsAppShare(buildReceiptMessage({ receiptNumber: saved.receipt.receipt_number, customerName: customer?.name ?? '', loanCode: loan.loan_code, paymentDate: saved.collection.payment_date, paymentAmount: saved.collection.payment_amount, paymentMode: paymentModeLabel(saved.collection.payment_mode), previousOutstanding: saved.receipt.previous_outstanding, currentOutstanding: saved.receipt.current_outstanding }), toWhatsAppPhone(customer?.mobile)))

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !saved) onClose() }}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="qp-title">
        {saved ? (
          <>
            <div className="modal-body">
              <div className="modal-icon" style={{ background: 'var(--ok-soft)', color: 'var(--ok)' }}><Icon name="checkCircle" size={20} /></div>
              <h2 id="qp-title">Payment recorded</h2>
              <p><strong><Money value={saved.collection.payment_amount} /></strong> from {customer?.name ?? 'the customer'} on {loan.loan_code}. Receipt <strong>{saved.receipt.receipt_number}</strong>. Balance on the loan is now <Money value={saved.receipt.current_outstanding} />.</p>
              {blocked && <Alert tone="error">Your browser blocked the WhatsApp window. Allow pop-ups for this site and try again.</Alert>}
            </div>
            <div className="modal-actions">
              <Link className="btn secondary" to={`/receipts/${saved.collection.id}`}>View receipt</Link>
              {customer?.mobile && <button type="button" className="secondary" onClick={share}><Icon name="send" size={14} />Send on WhatsApp</button>}
              <button type="button" onClick={onDone}>Done</button>
            </div>
          </>
        ) : (
          <form onSubmit={submit}>
            <div className="modal-body">
              <h2 id="qp-title">Collect payment</h2>
              <p className="muted">{customer?.name ?? 'Customer'} · {loan.loan_code} · installment {installment.installment_number} of {loan.number_of_installments}. Still owed: <strong><Money value={installment.remaining_amount} /></strong></p>
              <div className="form-grid cols-2" style={{ marginTop: '0.8rem' }}>
                <Field label="Amount (₹)" htmlFor="qpAmount" required><input id="qpAmount" ref={firstField} inputMode="decimal" value={amount} onChange={(e) => setAmount(cleanMoneyInput(e.target.value))} required /></Field>
                <Field label="Payment date" htmlFor="qpDate" required><input id="qpDate" type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></Field>
                <Field label="Mode" htmlFor="qpMode" required><select id="qpMode" value={mode} onChange={(e) => setMode(e.target.value as PaymentMode)}>{COLLECTION_PAYMENT_MODE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></Field>
                <Field label="Notes" htmlFor="qpNotes"><input id="qpNotes" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
              </div>
              <ErrorNote message={error} />
            </div>
            <div className="modal-actions">
              <button type="button" className="secondary" onClick={onClose}>Cancel</button>
              <button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save payment'}</button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
