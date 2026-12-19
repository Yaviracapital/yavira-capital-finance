import { useState } from 'react'
import { getBusinessProfile } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { callCommand, newRequestId } from '../../lib/commandApi'
import { BRAND } from '../../config/brand'
import { BUSINESS } from '../../config/business'
import { ErrorNote, Field, Loading, PageHeader } from '../../components/ui'
import { BackupCard } from './BackupCard'
import { ErrorsCard } from './ErrorsCard'
import { RenumberCard } from './RenumberCard'
import { APP_ENV, isTestSystem } from '../../config/env'
import type { BusinessProfileRow } from '../../types/database.types'

/** DB_Admin only (route + server). Business details printed on receipts; the rest is read-only information. */
export function SettingsPage() {
  const { data, error, loading } = useAsyncData(() => getBusinessProfile().then((p) => ({ profile: p ?? null })), [])
  if (loading) return <Loading />
  if (error || !data) return <div className="card"><ErrorNote message={error ?? 'Could not load settings.'} /></div>
  return (
    <div>
      <PageHeader title="Settings" subtitle="Business details and how this system is set up." />
      <ProfileForm profile={data.profile} />
      <BackupCard />
      <ErrorsCard />
      <RenumberCard />
      <section className="card" aria-label="System information">
        <h2>System</h2>
        <dl className="kv">
          <dt>Application</dt><dd>{BRAND.appName}</dd>
          <dt>Environment</dt><dd>{isTestSystem ? `Test system (${APP_ENV}): practice data only` : 'Production'}</dd>
          <dt>Currency / locale</dt><dd>{BUSINESS.locale.currency} · {BUSINESS.locale.country} · {BUSINESS.locale.timeZone}</dd>
          <dt>Loan frequencies</dt><dd>{BUSINESS.offeredFrequencies.join(', ')}</dd>
          <dt>Payments in advance</dt><dd>{BUSINESS.allowAdvancePayments ? 'Allowed' : 'Not allowed'}</dd>
          <dt>Minimum cash reserve</dt><dd>Set on the Cash ledger page</dd>
        </dl>
        <p className="muted small">These rules are fixed in the system. Changing one is an owner decision recorded in the decision log, then a code change.</p>
      </section>
    </div>
  )
}

// The form keeps its own state after saving (no reload), so "Saved." stays visible and nothing flickers.
function ProfileForm({ profile }: { profile: BusinessProfileRow | null }) {
  const [v, setV] = useState({ displayName: profile?.display_name ?? BRAND.name, address: profile?.address ?? '', phone: profile?.phone ?? '', receiptFooter: profile?.receipt_footer ?? '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const set = (k: keyof typeof v, value: string) => { setV({ ...v, [k]: value }); setSaved(false) }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      await callCommand('updateBusinessProfile', { requestId: newRequestId(), ...v })
      setSaved(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="card form-card" onSubmit={save} aria-label="Business details">
      <h2>Business details</h2>
      <p className="muted small">Printed at the top of every receipt. Receipts always show the current details when opened or printed, including old ones.</p>
      <Field label="Business name" htmlFor="displayName"><input id="displayName" value={v.displayName} onChange={(e) => set('displayName', e.target.value)} required maxLength={80} /></Field>
      <Field label="Address" htmlFor="address"><input id="address" value={v.address} onChange={(e) => set('address', e.target.value)} maxLength={200} /></Field>
      <Field label="Phone" htmlFor="phone"><input id="phone" inputMode="tel" value={v.phone} onChange={(e) => set('phone', e.target.value)} maxLength={20} /></Field>
      <Field label="Receipt footer line" htmlFor="receiptFooter" hint="Optional, for example “Thank you. Please keep this receipt.”"><input id="receiptFooter" value={v.receiptFooter} onChange={(e) => set('receiptFooter', e.target.value)} maxLength={200} /></Field>
      <ErrorNote message={error} />
      {saved && <p role="status">Saved.</p>}
      <button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save details'}</button>
    </form>
  )
}
