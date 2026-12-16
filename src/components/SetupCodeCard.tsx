import { useState } from 'react'
import { BRAND } from '../config/brand'
import { buildLoginDetailsMessage, buildWhatsAppShareUrl, toWhatsAppPhone } from '../utils/whatsappShare'

/** Shows a one-time setup code. It exists only in this component's memory: the server never stores it, so it cannot be shown again. */
export function SetupCodeCard({ name, loginId, role, setupCode, phone, onDismiss }: { name: string; loginId: string; role: string; setupCode: string; phone?: string | null; onDismiss: () => void }) {
  const [copied, setCopied] = useState(false)
  const message = buildLoginDetailsMessage({ name, loginId, role, setupCode, appLink: window.location.origin })
  async function copy() {
    try {
      await navigator.clipboard.writeText(message)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }
  return (
    <section className="card form-card" aria-label="One-time setup code">
      <h2>Give {name} these login details</h2>
      <div className="alert alert-warn" role="note"><div>This one-time code is shown <strong>only now</strong> and is not stored. {name} must choose their own password at first sign-in.</div></div>
      <dl className="kv">
        <dt>Application</dt><dd>{window.location.origin}</dd>
        <dt>Login ID</dt><dd>{loginId}</dd>
        <dt>Role</dt><dd>{role}</dd>
        <dt>Setup code</dt><dd><code className="setup-code">{setupCode}</code></dd>
      </dl>
      <div className="actions">
        <button type="button" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy details'}</button>
        <a className="btn secondary" href={buildWhatsAppShareUrl(message, toWhatsAppPhone(phone))} target="_blank" rel="noreferrer">Share on WhatsApp ({BRAND.shortName})</a>
        <button type="button" className="secondary" onClick={onDismiss}>Done</button>
      </div>
    </section>
  )
}
