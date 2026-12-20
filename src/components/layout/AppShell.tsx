import { Suspense, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { BRAND } from '../../config/brand'
import { isTestSystem } from '../../config/env'
import { ACT_AS_ROLES, useAuth } from '../../auth/AuthContext'
import { can } from '../../auth/roles'
import { Icon } from '../ui/Icon'
import { Loading } from '../ui'
import { ErrorBoundary } from '../ErrorBoundary'
import { refreshPushRegistration } from '../../lib/pushClient'
import { canInstall, promptInstall, subscribeInstall } from '../../lib/installPrompt'
import { Breadcrumbs, crumbsFor } from './Breadcrumbs'
import { BOTTOM_NAV_PATHS, NAV_GROUPS } from './navConfig'

const COLLAPSE_KEY = `${BRAND.storagePrefix}:sidebar-collapsed`
const ROLE_LABEL: Record<string, string> = { DB_Admin: 'DB Admin', Manager: 'Manager', Staff: 'Staff' }
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || '?'

export function AppShell() {
  const { currentUser, role, realRole, actingAs, setActingAs, logout } = useAuth()
  const { pathname } = useLocation()
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSE_KEY) === '1')
  const [navOpen, setNavOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const installable = useSyncExternalStore(subscribeInstall, canInstall)

  useEffect(() => { setNavOpen(false); setMenuOpen(false) }, [pathname])
  useEffect(() => { void refreshPushRegistration() }, []) // keeps this device's notification token current; never prompts
  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [menuOpen])

  const toggleCollapsed = () => setCollapsed((c) => { localStorage.setItem(COLLAPSE_KEY, c ? '0' : '1'); return !c })
  const groups = NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => !i.module || can(role, i.module, 'view')) })).filter((g) => g.items.length > 0)
  const bottom = groups.flatMap((g) => g.items).filter((i) => BOTTOM_NAV_PATHS.includes(i.to))
  const crumbs = crumbsFor(pathname)
  const name = currentUser?.full_name ?? ''

  return (
    <div className={`app${isTestSystem ? ' has-test-ribbon' : ''}${collapsed ? ' is-collapsed' : ''}${navOpen ? ' nav-open' : ''}`}>
      <aside className="sidebar no-print" aria-label="Sidebar">
        <div className="sidebar-brand">
          <Link to="/" aria-label={`${BRAND.appName} home`}>
            <img className="brand-wordmark" src={BRAND.logo.onDark} alt={BRAND.appName} />
            <img className="brand-mark" src={BRAND.logo.symbol} alt={BRAND.appName} />
          </Link>
          <button type="button" className="sidebar-collapse" onClick={toggleCollapsed} aria-label="Collapse sidebar" title="Collapse sidebar"><Icon name="chevronsLeft" size={15} /></button>
        </div>
        <nav className="sidebar-nav" aria-label="Main">
          {groups.map((g) => (
            <div className="nav-group" key={g.label}>
              <div className="nav-group-label">{g.label}</div>
              {g.items.map((i) => (
                <NavLink key={i.to} to={i.to} end={i.to === '/' || i.exact} title={i.label} className={({ isActive }) => `sidebar-link${isActive ? ' active' : ''}`}>
                  <Icon name={i.icon} size={18} /><span className="nav-label">{i.label}</span>
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-foot">
          {collapsed && <button type="button" className="sidebar-collapse" style={{ display: 'inline-grid', margin: '0 auto 0.6rem' }} onClick={toggleCollapsed} aria-label="Expand sidebar" title="Expand sidebar"><Icon name="chevronRight" size={15} /></button>}
        </div>
      </aside>
      {isTestSystem && <div className="test-ribbon no-print" role="note">TEST SYSTEM: practice data only. Nothing here is real.</div>}
      <div className="drawer-backdrop" onClick={() => setNavOpen(false)} />

      <div className="main">
        <header className="topbar no-print">
          <button type="button" className="icon-btn menu-btn" onClick={() => setNavOpen(true)} aria-label="Open navigation"><Icon name="menu" size={18} /></button>
          <Breadcrumbs />
          <img className="topbar-mark" src={BRAND.logo.symbol} alt="" width={30} height={30} /><span className="topbar-title">{crumbs[crumbs.length - 1].label}</span>
          <span className="spacer" />
          <div className="account" ref={menuRef}>
            <button type="button" className="account-btn" onClick={() => setMenuOpen((o) => !o)} aria-haspopup="menu" aria-expanded={menuOpen} aria-label="Account menu">
              <span className="avatar">{initials(name)}</span>
              <span className="account-who"><span className="account-name">{name}</span><span className="account-role">{ROLE_LABEL[role ?? ''] ?? role}</span></span>
              <Icon name="chevronDown" size={15} />
            </button>
            {menuOpen && (
              <div className="account-menu" role="menu">
                <div className="account-menu-head"><span className="avatar">{initials(name)}</span><div><strong>{name}</strong><span>{currentUser?.username} · {ROLE_LABEL[role ?? ''] ?? role}</span></div></div>
                {realRole === 'DB_Admin' && (
                  <div className="menu-group" role="group" aria-label="View the app as">
                    <span className="menu-group-label">View the app as (testing)</span>
                    {(['DB_Admin', ...ACT_AS_ROLES] as const).map((r) => (
                      <button key={r} type="button" role="menuitemradio" aria-checked={(actingAs ?? 'DB_Admin') === r} className={`menu-item${(actingAs ?? 'DB_Admin') === r ? ' active' : ''}`} onClick={() => { setActingAs(r === 'DB_Admin' ? null : r); setMenuOpen(false) }}>
                        <Icon name={(actingAs ?? 'DB_Admin') === r ? 'checkCircle' : 'userCog'} size={16} />{r === 'DB_Admin' ? 'DB Admin (yourself)' : ROLE_LABEL[r]}
                      </button>
                    ))}
                  </div>
                )}
                {installable && <button type="button" role="menuitem" className="menu-item" onClick={() => void promptInstall()}><Icon name="download" size={16} />Install app</button>}
                <button type="button" role="menuitem" className="menu-item" onClick={() => void logout()}><Icon name="logout" size={16} />Sign out</button>
              </div>
            )}
          </div>
        </header>
        {actingAs && (
          <div className="act-as-banner no-print" role="status">
            <Icon name="userCog" size={16} />
            <span>You are viewing the app as <strong>{ROLE_LABEL[actingAs]}</strong>. Screens and actions follow that role's permissions.</span>
            <button type="button" className="secondary" onClick={() => setActingAs(null)}>Back to DB Admin</button>
          </div>
        )}
        <main className="page"><ErrorBoundary key={pathname}><Suspense fallback={<Loading />}><Outlet /></Suspense></ErrorBoundary></main>
        <footer className="app-footer no-print">{BRAND.appName}</footer>
      </div>

      <nav className="bottom-nav no-print" aria-label="Quick navigation">
        {bottom.map((i) => (
          <NavLink key={i.to} to={i.to} end={i.to === '/'} className={({ isActive }) => (isActive ? 'active' : undefined)}><Icon name={i.icon} size={20} /><span>{i.label}</span></NavLink>
        ))}
        <button type="button" onClick={() => setNavOpen(true)}><Icon name="menu" size={20} /><span>Menu</span></button>
      </nav>
    </div>
  )
}
