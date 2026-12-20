import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { onAuthStateChanged } from 'firebase/auth'
import type { ProfileRow } from '../types/database.types'
import { getFirebaseAuth } from '../lib/firebaseClient'
import { fetchProfile, isUsableProfile, login as loginRequest, logout as logoutRequest } from '../services/authService'
import { setCommandActAs } from '../lib/commandApi'
import { BRAND } from '../config/brand'
import type { Role } from './roles'

interface AuthState {
  currentUser: ProfileRow | null
  /** The role the app acts as: the real role, or the lower role a DB_Admin is testing ("View as"). */
  role: Role | null
  /** The signed-in user's own role. */
  realRole: Role | null
  /** Set while a DB_Admin is viewing the app as Manager or Staff. */
  actingAs: Role | null
  /** DB_Admin only: view the app as a lower role (null = back to DB_Admin). Screens AND the server use that role. */
  setActingAs: (role: Role | null) => void
  loading: boolean
  login: (username: string, password: string) => Promise<boolean>
  logout: () => Promise<void>
  /** Re-reads the signed-in profile (e.g. after the password change clears must_change_password). */
  refresh: () => Promise<void>
}

const AuthContext = createContext<AuthState | null>(null)
const ACT_AS_KEY = `${BRAND.storagePrefix}:act-as`
/** Roles a DB_Admin may test as. Must match ACT_AS_ROLES in src/server/core.ts. */
export const ACT_AS_ROLES: readonly Role[] = ['Manager', 'Staff']

export function AuthProvider({ children }: { children: ReactNode }) {
  const [currentUser, setCurrentUser] = useState<ProfileRow | null>(null)
  const [loading, setLoading] = useState(true)
  // Kept for this browser tab only, so a reload keeps testing but a new tab or sign-in starts as yourself.
  const [actingAsState, setActingAsState] = useState<Role | null>(() => (sessionStorage.getItem(ACT_AS_KEY) as Role | null) || null)
  const realRole = currentUser?.role ?? null
  const actingAs = realRole === 'DB_Admin' && actingAsState && ACT_AS_ROLES.includes(actingAsState) ? actingAsState : null
  setCommandActAs(actingAs) // before any child effect can send a command

  const setActingAs = useCallback((r: Role | null) => {
    const next = r && ACT_AS_ROLES.includes(r) ? r : null
    if (next) sessionStorage.setItem(ACT_AS_KEY, next)
    else sessionStorage.removeItem(ACT_AS_KEY)
    setActingAsState(next)
  }, [])

  useEffect(() => {
    // Restores a persisted Firebase session on page load, re-checking the profile every time so a
    // disabled/archived account is signed out instead of silently continuing.
    return onAuthStateChanged(getFirebaseAuth(), async (user) => {
      if (!user) {
        setCurrentUser(null)
        setLoading(false)
        return
      }
      const profile = await fetchProfile(user.uid).catch(() => undefined)
      if (isUsableProfile(profile)) setCurrentUser(profile)
      else {
        await logoutRequest()
        setCurrentUser(null)
      }
      setLoading(false)
    })
  }, [])

  const login = useCallback(async (username: string, password: string) => {
    const profile = await loginRequest(username, password)
    if (profile) setCurrentUser(profile)
    return profile !== null
  }, [])

  const logout = useCallback(async () => {
    sessionStorage.removeItem(ACT_AS_KEY)
    setActingAsState(null)
    await logoutRequest()
    setCurrentUser(null)
  }, [])

  const refresh = useCallback(async () => {
    const uid = getFirebaseAuth().currentUser?.uid
    if (!uid) return
    const profile = await fetchProfile(uid)
    if (isUsableProfile(profile)) setCurrentUser(profile)
  }, [])

  const value = useMemo<AuthState>(
    () => ({ currentUser, role: actingAs ?? realRole, realRole, actingAs, setActingAs, loading, login, logout, refresh }),
    [currentUser, actingAs, realRole, setActingAs, loading, login, logout, refresh],
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>.')
  return ctx
}
