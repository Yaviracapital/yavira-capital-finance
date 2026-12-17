import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import { installGlobalErrorHandlers } from './lib/errorReporting'
import { listenForInstallOffer } from './lib/installPrompt'
import { BRAND } from './config/brand'
import './index.css'

document.title = BRAND.appName
installGlobalErrorHandlers()
listenForInstallOffer()

// The service worker only runs in the built app (never in development), and only on a secure origin.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => undefined) })
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <ErrorBoundary fullPage><App /></ErrorBoundary>
  </StrictMode>,
)
