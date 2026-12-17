import { useParams } from 'react-router-dom'
import { getBusinessProfile, getCollection, getCustomer, getLoan, getReceiptFor } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { BRAND } from '../../config/brand'
import { BackLink, ErrorNote, Loading, Money } from '../../components/ui'
import { paymentModeLabel } from '../../engine/paymentModes'
import { formatDateDMY, formatDateTimeDMY } from '../../utils/date'
import { buildReceiptMessage, openWhatsAppShare, toWhatsAppPhone } from '../../utils/whatsappShare'
import { useState } from 'react'

/** Printable receipt (the browser's Print / Save as PDF). The numbers are the receipt's own stored snapshot, never recomputed. */
export function ReceiptPage() {
  const { collectionId = '' } = useParams()
  const [blocked, setBlocked] = useState(false)
  const { data, error, loading } = useAsyncData(async () => {
    const [collection, receipt] = await Promise.all([getCollection(collectionId), getReceiptFor(collectionId)])
    if (!collection || !receipt) return undefined
    const [loan, customer, profile] = await Promise.all([getLoan(collection.loan_id), getCustomer(collection.customer_id), getBusinessProfile()])
    return { collection, receipt, loan, customer, profile }
  }, [collectionId])
  if (loading) return <Loading />
  if (error || !data) return <div className="card"><ErrorNote message={error ?? 'Receipt not found.'} /><BackLink to="/loans">Loans</BackLink></div>
  const { collection, receipt, loan, customer, profile } = data
  return (
    <div>
      <p className="no-print"><BackLink to={`/loans/${collection.loan_id}`}>Loan</BackLink><button type="button" onClick={() => window.print()}>Print / Save as PDF</button>{' '}
        <button type="button" className="secondary" onClick={() => setBlocked(!openWhatsAppShare(buildReceiptMessage({ receiptNumber: receipt.receipt_number, customerName: customer?.name ?? '', loanCode: loan?.loan_code ?? '', paymentDate: collection.payment_date, paymentAmount: collection.payment_amount, paymentMode: paymentModeLabel(collection.payment_mode), previousOutstanding: receipt.previous_outstanding, currentOutstanding: receipt.current_outstanding }), toWhatsAppPhone(customer?.mobile)))}>Send on WhatsApp</button></p>
      {blocked && <p role="alert" className="error no-print">Your browser blocked the WhatsApp window. Allow pop-ups for this site and try again.</p>}
      <article className="card receipt" aria-label={`Receipt ${receipt.receipt_number}`}>
        <header><img src={BRAND.logo.onDark} alt={BRAND.appName} className="receipt-logo screen-only" /><img src={BRAND.logo.onLight} alt={BRAND.appName} className="receipt-logo print-only" /><h1>Payment Receipt</h1></header>
        {profile && <p className="receipt-business"><strong>{profile.display_name}</strong>{profile.address && <><br />{profile.address}</>}{profile.phone && <><br />Phone: {profile.phone}</>}</p>}
        {collection.deleted_at && <p role="alert" className="error"><strong>REVERSED</strong> — this payment was reversed on {formatDateTimeDMY(collection.deleted_at)}.</p>}
        <dl className="kv">
          <dt>Receipt no.</dt><dd>{receipt.receipt_number}</dd>
          <dt>Date</dt><dd>{formatDateDMY(collection.payment_date)}</dd>
          <dt>Customer</dt><dd>{customer?.name ?? '—'} ({customer?.customer_code ?? '—'})</dd>
          <dt>Loan</dt><dd>{loan?.loan_code ?? '—'}</dd>
          <dt>Amount received</dt><dd><strong><Money value={collection.payment_amount} /></strong></dd>
          <dt>Mode</dt><dd>{paymentModeLabel(collection.payment_mode)}</dd>
          <dt>Outstanding before</dt><dd><Money value={receipt.previous_outstanding} /></dd>
          <dt>Outstanding after</dt><dd><Money value={receipt.current_outstanding} /></dd>
          {collection.notes && (<><dt>Notes</dt><dd>{collection.notes}</dd></>)}
        </dl>
        <footer className="muted small">{profile?.receipt_footer && <>{profile.receipt_footer}<br /></>}{profile?.display_name ?? BRAND.name} · Generated {formatDateTimeDMY(receipt.generated_at)}</footer>
      </article>
    </div>
  )
}
