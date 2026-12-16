import { useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { getCustomer } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { callCommand, newRequestId } from '../../lib/commandApi'
import { BackLink, ErrorNote, Field, Loading, PageHeader } from '../../components/ui'
import type { CustomerRow } from '../../types/database.types'

const EMPTY = { name: '', mobile: '', shortName: '', altMobile: '', address: '', area: '', district: '', state: '', occupation: '', referenceName: '', referenceMobile: '', notes: '' }

export function CustomerFormPage() {
  const { id } = useParams()
  const editing = Boolean(id)
  const { data: existing, loading } = useAsyncData(() => (id ? getCustomer(id) : Promise.resolve(undefined)), [id])
  if (editing && loading) return <Loading />
  return <CustomerForm key={existing?.id ?? 'new'} existing={existing} editing={editing} />
}

function CustomerForm({ existing, editing }: { existing: CustomerRow | undefined; editing: boolean }) {
  const navigate = useNavigate()
  const requestId = useRef(newRequestId()) // one id per form: a retry after a timeout can never create a duplicate
  const [v, setV] = useState({
    ...EMPTY,
    ...(existing && { name: existing.name, mobile: existing.mobile, shortName: existing.short_name ?? '', altMobile: existing.alt_mobile ?? '', address: existing.address ?? '', area: existing.area ?? '', district: existing.district ?? '', state: existing.state ?? '', occupation: existing.occupation ?? '', referenceName: existing.reference_name ?? '', referenceMobile: existing.reference_mobile ?? '', notes: existing.notes ?? '' }),
  })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value })

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      const saved = editing && existing
        ? await callCommand<CustomerRow>('updateCustomer', { customerId: existing.id, ...v })
        : await callCommand<CustomerRow>('createCustomer', { requestId: requestId.current, ...v })
      navigate(`/customers/${saved.id}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
    <BackLink to="/customers">Customers</BackLink>
    <PageHeader title={editing ? 'Edit customer' : 'Add customer'} subtitle="Fields marked * are required." />
    <form className="card form-card" onSubmit={submit}>
      <div className="form-section-title" style={{ marginTop: 0 }}>Contact</div>
      <div className="form-grid">
        <Field label="Name" htmlFor="name" required><input id="name" value={v.name} onChange={set('name')} required maxLength={120} /></Field>
        <Field label="Mobile (10 digits)" htmlFor="mobile" required><input id="mobile" inputMode="numeric" value={v.mobile} onChange={set('mobile')} required pattern="\d{10}" /></Field>
        <Field label="Short name" htmlFor="shortName" hint="Used in compact WhatsApp lists"><input id="shortName" value={v.shortName} onChange={set('shortName')} maxLength={60} /></Field>
        <Field label="Alternate mobile" htmlFor="altMobile"><input id="altMobile" inputMode="numeric" value={v.altMobile} onChange={set('altMobile')} pattern="\d{10}|" /></Field>
      </div>
      <div className="form-section-title">Address and work</div>
      <div className="form-grid">
        <Field label="Address" htmlFor="address"><input id="address" value={v.address} onChange={set('address')} /></Field>
        <Field label="Area" htmlFor="area"><input id="area" value={v.area} onChange={set('area')} /></Field>
        <Field label="District" htmlFor="district"><input id="district" value={v.district} onChange={set('district')} /></Field>
        <Field label="State" htmlFor="state"><input id="state" value={v.state} onChange={set('state')} /></Field>
        <Field label="Occupation" htmlFor="occupation"><input id="occupation" value={v.occupation} onChange={set('occupation')} /></Field>
      </div>
      <div className="form-section-title">Reference</div>
      <div className="form-grid">
        <Field label="Reference name" htmlFor="referenceName"><input id="referenceName" value={v.referenceName} onChange={set('referenceName')} /></Field>
        <Field label="Reference mobile" htmlFor="referenceMobile"><input id="referenceMobile" inputMode="numeric" value={v.referenceMobile} onChange={set('referenceMobile')} pattern="\d{10}|" /></Field>
      </div>
      <Field label="Notes" htmlFor="notes"><textarea id="notes" value={v.notes} onChange={set('notes')} rows={3} /></Field>
      <ErrorNote message={error} />
      <div className="form-actions">
        <button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save customer'}</button>
        <button type="button" className="secondary" onClick={() => navigate(-1)}>Cancel</button>
      </div>
    </form>
    </div>
  )
}
