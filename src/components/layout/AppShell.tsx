import { NavLink, Outlet } from 'react-router-dom'
import { BRAND } from '../../config/brand'
import { useAuth } from '../../auth/AuthContext'
import { can } from '../../auth/roles'
import { NAV_ITEMS } from './navConfig'

export function AppShell() {
  const { currentUser, role, logout } = useAuth()
  const items = NAV_ITEMS.filter((i) => !i.module || can(role, i.module, 'view'))
  return (
    <div className="shell">
      {BRAND.placeholder && <div className="banner" role="note">PLACEHOLDER BRAND — final name, logo and colours pending (decision A-1)</div>}
      <header className="topbar">
        <img src={BRAND.logoPath} alt={BRAND.appName} className="topbar-logo" />
        <nav aria-label="Main">
          {items.map((i) => (
            <NavLink key={i.to} to={i.to} end className={({ isActive }) => (isActive ? 'active' : undefined)}>{i.label}</NavLink>
          ))}
        </nav>
        <span className="spacer" />
        <span className="muted small">{currentUser?.full_name} · {role}</span>
        <button type="button" className="link" onClick={() => void logout()}>Sign out</button>
      </header>
      <main className="content"><Outlet /></main>
    </div>
  )
}
