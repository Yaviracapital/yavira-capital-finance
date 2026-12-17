// Firebase web SDK bootstrap. The web config values are public identifiers (not secrets); access control
// is enforced server-side by firestore.rules.
//
// DIFFERENCE FROM THE IM ORIGINAL: there is NO silent "local mode". If the Firebase config is missing the app
// refuses to start and shows a clear "not configured" screen (App.tsx). IM would silently fall back to
// per-browser localStorage, which on a production deploy looks like a working but empty database.
import { initializeApp, type FirebaseApp } from 'firebase/app'
import { getAuth, connectAuthEmulator, type Auth } from 'firebase/auth'
import { getFirestore, connectFirestoreEmulator, type Firestore } from 'firebase/firestore'

const env = import.meta.env

const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY as string | undefined,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined,
  projectId: env.VITE_FIREBASE_PROJECT_ID as string | undefined,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET as string | undefined,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined,
  appId: env.VITE_FIREBASE_APP_ID as string | undefined,
}

/** Names of required settings that are missing (empty = configured). Shown on the not-configured screen. */
export const missingFirebaseConfig: string[] = (
  [
    ['VITE_FIREBASE_API_KEY', firebaseConfig.apiKey],
    ['VITE_FIREBASE_AUTH_DOMAIN', firebaseConfig.authDomain],
    ['VITE_FIREBASE_PROJECT_ID', firebaseConfig.projectId],
    ['VITE_FIREBASE_APP_ID', firebaseConfig.appId],
  ] as const
)
  .filter(([, value]) => !value)
  .map(([name]) => name)

export const isFirebaseConfigured = missingFirebaseConfig.length === 0

let app: FirebaseApp | undefined
let authInstance: Auth | undefined
let dbInstance: Firestore | undefined

function ensure() {
  if (!isFirebaseConfigured) throw new Error('Firebase is not configured. See README.md (Environment variables).')
  if (!app) {
    app = initializeApp(firebaseConfig)
    authInstance = getAuth(app)
    dbInstance = getFirestore(app)
    // Development against the local emulators only; never set in a deployed environment.
    if (env.VITE_USE_FIREBASE_EMULATOR === 'true') {
      connectAuthEmulator(authInstance, 'http://127.0.0.1:9099', { disableWarnings: true })
      connectFirestoreEmulator(dbInstance, '127.0.0.1', 8080)
    }
  }
}

export function getFirebaseApp(): FirebaseApp {
  ensure()
  return app as FirebaseApp
}

/** Public web-push key (Firebase console -> Project settings -> Cloud Messaging -> Web Push certificates). Not a secret. Empty until the owner creates it. */
export const webPushKey: string = (env.VITE_FIREBASE_VAPID_KEY as string | undefined) ?? ''

export function getFirebaseAuth(): Auth {
  ensure()
  return authInstance as Auth
}

export function getDb(): Firestore {
  ensure()
  return dbInstance as Firestore
}
