import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import { installGlobalErrorHandlers } from './lib/errorReporting'
import { BRAND } from './config/brand'
import './index.css'

document.title = BRAND.appName
installGlobalErrorHandlers()

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <ErrorBoundary fullPage><App /></ErrorBoundary>
  </StrictMode>,
)
