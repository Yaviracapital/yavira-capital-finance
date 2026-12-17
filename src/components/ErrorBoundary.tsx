import { Component, type ErrorInfo, type ReactNode } from 'react'
import { BRAND } from '../config/brand'
import { reportClientError } from '../lib/errorReporting'

/** Catches a crash while drawing a screen so the person sees a calm message (not a blank page), and reports it for the administrator. */
export class ErrorBoundary extends Component<{ children: ReactNode; fullPage?: boolean }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error: Error, info: ErrorInfo) {
    reportClientError(Object.assign(error, { stack: `${error.stack ?? ''}\n${info.componentStack ?? ''}` }), 'render')
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className={this.props.fullPage ? 'brand-loader' : 'denied'} role="alert">
        <img src={BRAND.logo.symbol} alt="" width={56} height={56} />
        <h1>Something went wrong</h1>
        <p>This page hit a problem. Your data is safe: nothing was changed by the error. The administrator has been told.</p>
        <p style={{ display: 'flex', gap: '0.6rem', justifyContent: 'center', flexWrap: 'wrap' }}>
          <button type="button" onClick={() => window.location.reload()}>Reload the page</button>
          <a className="btn secondary" href="/">Back to the dashboard</a>
        </p>
      </div>
    )
  }
}
