#!/usr/bin/env node
// One-time: creates the FIRST DB_Admin of a fresh Yavira Firebase project.
//
// Differences from the IM Enterprises original (decision E-7): NO hard-coded password. A strong random one-time
// password is generated, printed ONCE to this terminal, and the account is flagged must_change_password so the
// first login forces the owner to choose their own. Re-running refuses if a DB_Admin already exists.
//
//   Against a real project (service-account JSON in the environment, never in a file in this repo):
//     FIREBASE_SERVICE_ACCOUNT_KEY='<json or base64>' node scripts/bootstrapAdmin.mjs --username owner --name "Owner Name"
//   Against the local emulators:
//     FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 node scripts/bootstrapAdmin.mjs --username owner --name "Owner"
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { cert, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'

// The login-email domain lives in src/config/brand.ts (single source of truth); a unit test pins this extraction.
const brandSource = readFileSync(new URL('../src/config/brand.ts', import.meta.url), 'utf8')
const loginEmailDomain = /loginEmailDomain:\s*'([^']+)'/.exec(brandSource)?.[1]
if (!loginEmailDomain) throw new Error('Could not read loginEmailDomain from src/config/brand.ts')

const usernameToEmail = (u) => `${u.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '_')}@${loginEmailDomain}`

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`)
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}

const username = arg('username', '')
const fullName = arg('name', username)
if (!username) {
  console.error('Usage: node scripts/bootstrapAdmin.mjs --username <login id> [--name "Full Name"]')
  process.exit(1)
}

const usingEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST)
if (usingEmulator) {
  initializeApp({ projectId: process.env.VITE_FIREBASE_PROJECT_ID || 'demo-yavira-capital' })
} else {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_KEY
  if (!raw) {
    console.error('FIREBASE_SERVICE_ACCOUNT_KEY is not set (and no emulator host is set).')
    process.exit(1)
  }
  const json = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8')
  initializeApp({ credential: cert(JSON.parse(json)) })
}

const auth = getAuth()
const db = getFirestore()

const existingAdmins = await db.collection('profiles').where('role', '==', 'DB_Admin').where('deleted_at', '==', null).limit(1).get()
if (!existingAdmins.empty) {
  console.error('A DB_Admin already exists in this project. Refusing to create another from the bootstrap script.')
  process.exit(2)
}

// 18 random bytes -> 24 URL-safe characters (~144 bits). Shown once, never stored by this script.
const password = randomBytes(18).toString('base64url')
const email = usernameToEmail(username)
const user = await auth.createUser({ email, password, displayName: fullName })
const now = new Date().toISOString()
await db.collection('profiles').doc(user.uid).set({
  id: user.uid,
  username: username.trim(),
  full_name: fullName,
  role: 'DB_Admin',
  phone: null,
  active: true,
  last_login_at: null,
  created_at: now,
  updated_at: now,
  created_by: null,
  deleted_at: null,
  deleted_by: null,
  must_change_password: true,
})

console.log('\nDB_Admin created.')
console.log(`  Login ID : ${username.trim()}`)
console.log(`  One-time password (shown once, change it at first login): ${password}\n`)
