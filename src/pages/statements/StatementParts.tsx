import type { ReactNode } from 'react'
import { BRAND } from '../../config/brand'
import { Icon, Money } from '../../components/ui'
import { formatDateDMY, formatDateTimeDMY } from '../../utils/date'
import type { BusinessProfileRow } from '../../types/database.types'

/** Branded header shared by every printable statement: logo, the business details saved in Settings, and the statement date. */
export function StatementHeader({ title, asOf, profile }: { title: string; asOf: string; profile: BusinessProfileRow | undefined }) {
  return (
    <header className="statement-head">
      <div>
        <img src={BRAND.logo.onDark} alt={BRAND.appName} className="receipt-logo screen-only" /><img src={BRAND.logo.onLight} alt={BRAND.appName} className="receipt-logo print-only" />
        {profile && <p className="statement-business"><strong>{profile.display_name}</strong>{profile.address && <><br />{profile.address}</>}{profile.phone && <><br />Phone: {profile.phone}</>}</p>}
      </div>
      <div className="statement-title"><h1>{title}</h1><span>As of {formatDateDMY(asOf)}</span></div>
    </header>
  )
}

export function StatementFooter({ profile }: { profile: BusinessProfileRow | undefined }) {
  return <footer className="statement-foot muted small">{profile?.receipt_footer && <>{profile.receipt_footer}<br /></>}{profile?.display_name ?? BRAND.name} · Generated {formatDateTimeDMY(new Date().toISOString())}</footer>
}

export function SummaryStrip({ items }: { items: { label: string; value: string; tone?: 'ok' | 'bad' }[] }) {
  return (
    <div className="summary-strip">
      {items.map((i) => <div key={i.label}><span className="s-label">{i.label}</span><span className={`s-value${i.tone ? ` is-${i.tone}` : ''}`}><Money value={i.value} /></span></div>)}
    </div>
  )
}

export function StatementActions({ onPrint, onShare, blocked, canShare }: { onPrint: () => void; onShare: () => void; blocked: boolean; canShare: boolean }): ReactNode {
  return (
    <>
      <div className="actions no-print statement-actions">
        <button type="button" onClick={onPrint}><Icon name="download" size={15} />Print / Save as PDF</button>
        {canShare && <button type="button" className="secondary" onClick={onShare}><Icon name="send" size={15} />Send on WhatsApp</button>}
      </div>
      {blocked && <p role="alert" className="error no-print">Your browser blocked the WhatsApp window. Allow pop-ups for this site and try again.</p>}
    </>
  )
}
