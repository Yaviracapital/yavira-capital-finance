// Firebase Admin SDK bootstrap for server code. Initialised lazily INSIDE a request (never at import time) so a
// configuration problem surfaces as a readable JSON error instead of an opaque platform crash page.
//
// DEPENDENCY PIN: keep `firebase-admin` at ^13.x. 14.x pulls an ESM-only `jose` that breaks `require` on Vercel's Node
// runtime (it crashed every admin route in the IM Enterprises deployment, ERR_REQUIRE_ESM, and its test-suite did not catch it).
import { cert, getApps, initializeApp, type App } from 'firebase-admin/app'
import { getAuth, type Auth } from 'firebase-admin/auth'
import { getFirestore, type Firestore } from 'firebase-admin/firestore'
import { getMessaging } from 'firebase-admin/messaging'
import { createFcmSender, type PushSender } from './push'

function loadApp(): App {
  const existing = getApps()[0]
  if (existing) return existing
  if (process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST) {
    return initializeApp({ projectId: process.env.VITE_FIREBASE_PROJECT_ID || 'demo-yavira-capital' })
  }
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_KEY
  if (!raw) throw new Error('Server is missing FIREBASE_SERVICE_ACCOUNT_KEY (set it in the hosting project environment variables).')
  let serviceAccount: Record<string, unknown>
  try {
    serviceAccount = JSON.parse(raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8'))
  } catch {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_KEY is not valid JSON (or base64-encoded JSON).')
  }
  return initializeApp({ credential: cert(serviceAccount) })
}

export function getAdmin(): { db: Firestore; auth: Auth; push: PushSender } {
  const app = loadApp()
  return { db: getFirestore(app), auth: getAuth(app), push: createFcmSender(getMessaging(app)) }
}
