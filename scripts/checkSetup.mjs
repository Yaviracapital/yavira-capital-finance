#!/usr/bin/env node
// READ-ONLY health check of a Yavira Firebase project. Run it after setting the project up (and after every rules deploy):
//
//   FIREBASE_SERVICE_ACCOUNT_KEY='<service account json or base64>' \
//   VITE_FIREBASE_PROJECT_ID=<project id> VITE_FIREBASE_API_KEY=<web api key> \
//     node scripts/checkSetup.mjs
//
// Against the local emulators (the same checks, used to test this script):
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 VITE_FIREBASE_PROJECT_ID=demo-yavira-capital node scripts/checkSetup.mjs
//
// It never writes anything. The most important check is that an ANONYMOUS visitor is refused on every business collection --
// that is what proves the security rules are really deployed (a project left in "test mode" would answer 200 and expose all data).
import { cert, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'

const projectId = process.env.VITE_FIREBASE_PROJECT_ID || process.env.GCLOUD_PROJECT
const apiKey = process.env.VITE_FIREBASE_API_KEY
const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST
const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n      -> ${detail}`}`)
}

console.log(`Checking project: ${projectId ?? '(not set)'}${emulatorHost ? '  [emulator]' : ''}\n`)
check('Project id is set', Boolean(projectId), 'Set VITE_FIREBASE_PROJECT_ID to the Yavira Firebase project id.')
if (!projectId) process.exit(1)
check('This is a real project id, not the "demo-" placeholder', emulatorHost ? true : !projectId.startsWith('demo-'), 'Use the real Yavira Firebase project id.')
check('Web API key is set (needed for the anonymous-access test)', Boolean(apiKey) || Boolean(emulatorHost), 'Set VITE_FIREBASE_API_KEY (Firebase console -> Project settings -> Your apps).')

// ---- 1. Anonymous access must be refused everywhere ------------------------------------------------------------
const COLLECTIONS = ['profiles', 'customers', 'loans', 'loan_installments', 'collections', 'receipts', 'expenses', 'expense_categories', 'capital_pools', 'capital_transactions', 'schedule_revisions', 'audit_logs', 'settings', 'counters']
const base = emulatorHost ? `http://${emulatorHost}/v1/projects/${projectId}/databases/(default)/documents` : `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`
const open = []
const unexpected = []
for (const name of COLLECTIONS) {
  const url = `${base}/${name}?pageSize=1${apiKey && !emulatorHost ? `&key=${encodeURIComponent(apiKey)}` : ''}`
  try {
    const res = await fetch(url)
    if (res.status === 403 || res.status === 401) continue // refused: what we want
    if (res.status === 200) open.push(name)
    else unexpected.push(`${name} -> HTTP ${res.status}`)
  } catch (e) {
    unexpected.push(`${name} -> ${e instanceof Error ? e.message : e}`)
  }
}
check('Security rules refuse an anonymous visitor on all business collections', open.length === 0 && unexpected.length === 0,
  open.length ? `OPEN TO ANYONE: ${open.join(', ')}. The rules are not deployed (or the project is in test mode). Run: firebase deploy --only firestore:rules --project ${projectId}` : unexpected.join('; '))

// ---- 2. Admin-side checks --------------------------------------------------------------------------------------
if (emulatorHost) initializeApp({ projectId })
else {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_KEY
  if (!raw) {
    check('Service account key is available to this script', false, 'Set FIREBASE_SERVICE_ACCOUNT_KEY (JSON or base64) in your shell only -- never in a file in the repo.')
    process.exit(1)
  }
  try {
    initializeApp({ credential: cert(JSON.parse(raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8'))) })
  } catch (e) {
    check('Service account key is valid', false, e instanceof Error ? e.message : String(e))
    process.exit(1)
  }
}
try {
  const db = getFirestore()
  const admins = await db.collection('profiles').where('role', '==', 'DB_Admin').where('active', '==', true).get()
  const live = admins.docs.filter((d) => !d.data().deleted_at)
  check('Firestore is reachable and has at least one active DB_Admin', live.length >= 1, 'Create the first administrator: node scripts/bootstrapAdmin.mjs --username <login> --name "<Full Name>"')
  const users = await getAuth().listUsers(1)
  check('Authentication is reachable and has at least one account', users.users.length >= 1)
  const stuck = live.filter((d) => d.data().must_change_password === true).length
  if (stuck) console.log(`NOTE  ${stuck} administrator(s) have not signed in yet to choose their own password.`)
} catch (e) {
  check('Firestore and Authentication are reachable with this service account', false, e instanceof Error ? e.message : String(e))
}

console.log('\nStill to confirm by hand in the Firebase console (this script cannot see them):')
console.log('  - Firestore location is your intended region (cannot be changed later)   - Authentication: Email/Password enabled, nothing else')
console.log('  - Web API key restricted to your site domains                          - Budget alert set; Point-in-time recovery / scheduled backups on')
const failed = results.filter((r) => !r).length
console.log(`\n${results.length - failed}/${results.length} checks passed`)
process.exit(failed ? 1 : 0)
