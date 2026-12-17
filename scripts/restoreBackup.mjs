#!/usr/bin/env node
// Restores a Yavira backup file into a Firestore database. Read docs/OPERATIONS.md first: restoring is a supervised procedure.
//
//   Practise on the emulator (safe):
//     FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node scripts/restoreBackup.mjs yavira-backup-2027-01-31.json
//   Real project (empty target; the service-account key stays in the environment, never in a file here):
//     FIREBASE_SERVICE_ACCOUNT_KEY='<json or base64>' node scripts/restoreBackup.mjs backup.json --really-restore
//
// Flags: --allow-non-empty (overwrite matching documents in a database that already has data), --dry-run (check the file only).
// This restores Firestore data only. Sign-in accounts live in Firebase Authentication and are not part of the file.
import { readFileSync } from 'node:fs'
import { cert, initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { restoreBackup, validateBackup } from './lib/restore.mjs'

const file = process.argv[2]
if (!file || file.startsWith('--')) {
  console.error('Usage: node scripts/restoreBackup.mjs <backup.json> [--dry-run] [--allow-non-empty] [--really-restore]')
  process.exit(1)
}
const flag = (name) => process.argv.includes(`--${name}`)
const backup = JSON.parse(readFileSync(file, 'utf8'))
const counts = validateBackup(backup)
console.log(`Backup of "${backup.project_id ?? 'unknown project'}" taken ${backup.exported_at ?? 'at an unknown time'}:`)
for (const [name, n] of Object.entries(counts)) console.log(`  ${name}: ${n} documents`)
if (flag('dry-run')) process.exit(0)

const usingEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST)
if (usingEmulator) {
  initializeApp({ projectId: process.env.VITE_FIREBASE_PROJECT_ID || 'demo-yavira-capital' })
} else {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_KEY
  if (!raw) { console.error('FIREBASE_SERVICE_ACCOUNT_KEY is not set (and no emulator host is set).'); process.exit(1) }
  if (!flag('really-restore')) { console.error('This would write to a REAL project. Add --really-restore if that is what you intend.'); process.exit(1) }
  initializeApp({ credential: cert(JSON.parse(raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8'))) })
}
await restoreBackup(getFirestore(), backup, { allowNonEmpty: flag('allow-non-empty') })
console.log('Restore finished.')
