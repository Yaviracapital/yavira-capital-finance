import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { onAuthStateChanged } from 'firebase/auth'
import type { ProfileRow } from '../types/database.types'
import { getFirebaseAuth } from '../lib/firebaseClient'
import { fetchProfile, isUsableProfile, login as loginRequest, logout as logoutRequest } from '../services/authService'
import type { Role } from './roles'

interface AuthState {
  currentUser: ProfileRow | null
  role: Role | null
  loading: boolean
  login: (username: string, password: string) => Promise<boolean>
  logout: () => Promise<void>
  /** Re-reads the signed-in profile (e.g. after the password change clears must_change_password). */
  refresh: () => Promise<void>
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [currentUser, setCurrentUser] = useState<ProfileRow | null>(null)
  const [loading, setLoading] = useState(true)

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
    () => ({ currentUser, role: currentUser?.role ?? null, loading, login, logout, refresh }),
    [currentUser, loading, login, logout, refresh],
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>.')
  return ctx
}
