import { BRAND } from '../config/brand'

export function NotConfiguredPage({ missing }: { missing: string[] }) {
  return (
    <main className="auth-page single">
      <div className="auth-main"><div className="card auth-card" role="alert">
        <img src={BRAND.logo.onLight} alt={BRAND.appName} className="auth-logo" />
        <h1>Application is not configured</h1>
        <p>This deployment is missing its Firebase settings, so it cannot start. It will not fall back to browser-only storage.</p>
        <p>Missing environment variables:</p>
        <ul>{missing.map((m) => <li key={m}><code>{m}</code></li>)}</ul>
        <p className="muted small">Set them in the hosting project (Vercel → Settings → Environment Variables) and redeploy.</p>
      </div></div>
    </main>
  )
}
