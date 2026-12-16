// Helpers for tests that run against the REAL Firebase emulators (npm run test:emulators). Seeding goes through
// the Admin SDK (bypasses rules, like the server functions); acting-as goes through the client SDK, which IS
// subject to firestore.rules -- exactly what a browser would experience.
import { deleteApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app'
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from 'firebase/auth'
import { connectFirestoreEmulator, getFirestore, type Firestore } from 'firebase/firestore'
import { initializeApp as initAdmin, getApps as getAdminApps } from 'firebase-admin/app'
import { getAuth as getAdminAuth } from 'firebase-admin/auth'
import { getFirestore as getAdminFirestore } from 'firebase-admin/firestore'
import { usernameToEmail } from '../lib/usernameEmail'
import type { ProfileRow, UserRole } from '../types/database.types'

export const PROJECT_ID = 'demo-yavira-capital'

if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  throw new Error('Emulator tests must run through `npm run test:emulators` (it starts the Firebase emulators).')
}
const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST

export function adminApp() {
  return getAdminApps()[0] ?? initAdmin({ projectId: PROJECT_ID })
}

export async function clearEmulators(): Promise<void> {
  await fetch(`http://${FIRESTORE_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' })
  await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${PROJECT_ID}/accounts`, { method: 'DELETE' })
}

export const TEST_PASSWORD = 'Test-Password-123'

export interface SeedOptions extends Partial<ProfileRow> {
  username: string
  role: UserRole
}

/** Creates an Auth user + profile document directly (Admin SDK). Returns the uid. */
export async function seedUser(options: SeedOptions): Promise<string> {
  const { username, role, ...rest } = options
  const user = await getAdminAuth(adminApp()).createUser({ email: usernameToEmail(username), password: TEST_PASSWORD, displayName: username })
  const now = new Date().toISOString()
  const profile: ProfileRow = {
    id: user.uid, username, full_name: username, role, phone: null, active: true, last_login_at: null,
    created_at: now, updated_at: now, created_by: null, deleted_at: null, deleted_by: null, must_change_password: false,
    ...rest,
  }
  await getAdminFirestore(adminApp()).collection('profiles').doc(user.uid).set(profile)
  return user.uid
}

export async function seedDoc(path: string, data: Record<string, unknown>): Promise<void> {
  await getAdminFirestore(adminApp()).doc(path).set(data)
}

const clientApps: FirebaseApp[] = []
let counter = 0

/** A Firestore handle signed in as `username` (client SDK, rules enforced). Omit username for an anonymous caller. */
export async function dbAs(username?: string): Promise<Firestore> {
  const app = initializeApp({ apiKey: 'test', projectId: PROJECT_ID, authDomain: `${PROJECT_ID}.firebaseapp.com` }, `client-${counter++}-${getApps().length}`)
  clientApps.push(app)
  const auth = getAuth(app)
  connectAuthEmulator(auth, `http://${AUTH_HOST}`, { disableWarnings: true })
  const db = getFirestore(app)
  const [host, port] = FIRESTORE_HOST.split(':')
  connectFirestoreEmulator(db, host, Number(port))
  if (username) await signInWithEmailAndPassword(auth, usernameToEmail(username), TEST_PASSWORD)
  return db
}

export async function closeClients(): Promise<void> {
  await Promise.all(clientApps.splice(0).map((app) => deleteApp(app)))
}

export async function outcome(promise: Promise<unknown>): Promise<'allowed' | 'denied'> {
  try {
    await promise
    return 'allowed'
  } catch (e) {
    if ((e as { code?: string }).code === 'permission-denied') return 'denied'
    throw e
  }
}

/** A real Firebase ID token (from the Auth emulator) for `username`, exactly what a browser would send to the API. */
export async function idTokenFor(username: string): Promise<string> {
  const app = initializeApp({ apiKey: 'test', projectId: PROJECT_ID, authDomain: `${PROJECT_ID}.firebaseapp.com` }, `token-${counter++}-${getApps().length}`)
  clientApps.push(app)
  const auth = getAuth(app)
  connectAuthEmulator(auth, `http://${AUTH_HOST}`, { disableWarnings: true })
  const cred = await signInWithEmailAndPassword(auth, usernameToEmail(username), TEST_PASSWORD)
  return cred.user.getIdToken()
}

/** Signs in with an arbitrary password (client SDK, Auth emulator). Resolves to the uid or rejects with the Firebase error. */
export async function signInWith(username: string, password: string): Promise<string> {
  const app = initializeApp({ apiKey: 'test', projectId: PROJECT_ID, authDomain: `${PROJECT_ID}.firebaseapp.com` }, `signin-${counter++}-${getApps().length}`)
  clientApps.push(app)
  const auth = getAuth(app)
  connectAuthEmulator(auth, `http://${AUTH_HOST}`, { disableWarnings: true })
  return (await signInWithEmailAndPassword(auth, usernameToEmail(username), password)).user.uid
}

export function adminAuthForTests() {
  return getAdminAuth(adminApp())
}
