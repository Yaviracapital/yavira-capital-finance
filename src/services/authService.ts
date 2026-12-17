import { signInWithEmailAndPassword, signOut, updatePassword } from 'firebase/auth'
import { doc, getDoc, updateDoc } from 'firebase/firestore'
import type { ProfileRow } from '../types/database.types'
import { getDb, getFirebaseAuth } from '../lib/firebaseClient'
import { usernameToEmail } from '../lib/usernameEmail'
import { BUSINESS } from '../config/business'

const nowISO = () => new Date().toISOString()

/** Firebase Authentication itself is refusing further attempts for a while (its own brute-force protection). */
export class LoginBlockedError extends Error {
  constructor() { super('Too many sign-in attempts.') }
}

/** A profile is usable only if it exists, is active and is not archived (same rule firestore.rules applies). */
export function isUsableProfile(profile: ProfileRow | undefined | null): profile is ProfileRow {
  return !!profile && profile.active === true && !profile.deleted_at && (BUSINESS.roles as readonly string[]).includes(profile.role)
}

export async function fetchProfile(uid: string): Promise<ProfileRow | undefined> {
  const snap = await getDoc(doc(getDb(), 'profiles', uid))
  return snap.exists() ? ({ id: snap.id, ...snap.data() } as ProfileRow) : undefined
}

/**
 * Logs in. Returns the profile, or null on ANY failure (unknown user, wrong password, disabled/archived
 * account, unknown role) so the caller shows one generic message and never reveals which part was wrong.
 */
export async function login(username: string, password: string): Promise<ProfileRow | null> {
  const auth = getFirebaseAuth()
  let uid: string
  try {
    uid = (await signInWithEmailAndPassword(auth, usernameToEmail(username), password)).user.uid
  } catch (e) {
    if ((e as { code?: string }).code === 'auth/too-many-requests') throw new LoginBlockedError()
    return null
  }
  const profile = await fetchProfile(uid).catch(() => undefined)
  if (!isUsableProfile(profile)) {
    await signOut(auth)
    return null
  }
  const at = nowISO()
  await updateDoc(doc(getDb(), 'profiles', uid), { last_login_at: at, updated_at: at }).catch(() => undefined)
  return { ...profile, last_login_at: at }
}

export function validateNewPassword(password: string, confirm: string): string | null {
  if (password.length < BUSINESS.minPasswordLength) return `Password must be at least ${BUSINESS.minPasswordLength} characters.`
  if (password !== confirm) return 'The two passwords do not match.'
  if (/^\d+$/.test(password)) return 'Password cannot be only digits (your Setup Code was digits only).'
  return null
}

/** Self-service: the signed-in user replaces their one-time Setup Code with their own password. */
export async function changeOwnPassword(uid: string, newPassword: string): Promise<void> {
  const auth = getFirebaseAuth()
  if (!auth.currentUser) throw new Error('Not signed in.')
  await updatePassword(auth.currentUser, newPassword)
  await updateDoc(doc(getDb(), 'profiles', uid), { must_change_password: false, updated_at: nowISO() })
}

export async function logout(): Promise<void> {
  await signOut(getFirebaseAuth())
}
