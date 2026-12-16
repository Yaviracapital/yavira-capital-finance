import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { BRAND } from './config/brand'
import './index.css'

document.title = BRAND.appName
document.documentElement.style.setProperty('--brand-primary', BRAND.colors.primary)
document.documentElement.style.setProperty('--brand-accent', BRAND.colors.accent)

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
