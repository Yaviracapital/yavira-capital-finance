#!/usr/bin/env node
// One-off: delete ALL business data and start the system empty again, keeping the user accounts so everyone can still sign in.
//
//   Dry run (changes nothing; lists every collection and how many records it holds):
//     node scripts/resetBusinessData.mjs --project yavira-capital
//   Do it (asks you to type the project id, then the word DELETE):
//     node scripts/resetBusinessData.mjs --project yavira-capital --execute
//   Keep the business details and reminder/calendar settings too:  add  --keep-settings
//
// Credentials: run it in Google Cloud Shell signed in as the project owner (no key needed), or set FIREBASE_SERVICE_ACCOUNT_KEY.
// BEFORE running it: everyone who connected Google Calendar should press "Disconnect" (and tick "remove events") on the Google Calendar page,
// because this deletes the connection records that let Yavira clean up their calendar.
import { createInterface } from 'node:readline/promises'
import { cert, initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { executeReset, planReset } from './lib/resetData.mjs'

const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : undefined }
const project = arg('project')
const execute = process.argv.includes('--execute')
const keepSettings = process.argv.includes('--keep-settings')
if (!project) { console.error('Usage: node scripts/resetBusinessData.mjs --project <project id> [--keep-settings] [--execute]'); process.exit(1) }

const raw = process.env.FIREBASE_SERVICE_ACCOUNT_KEY
if (raw) initializeApp({ credential: cert(JSON.parse(raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8'))), projectId: project })
else initializeApp({ projectId: project }) // Cloud Shell: your own Google sign-in
const db = getFirestore()

const plan = await planReset(db, { keepSettings })
console.log(`\nProject: ${project}\n\n  records  collection`)
for (const r of plan.rows) console.log(`  ${String(r.count).padStart(7)}  ${r.name.padEnd(24)} ${r.keep ? 'KEPT' : r.count ? 'will be deleted' : '(empty)'}`)
const total = plan.rows.filter((r) => !r.keep).reduce((s, r) => s + r.count, 0)
console.log(`\n${total} records will be permanently deleted. User accounts (profiles) are kept.`)
if (!execute) { console.log('\nDRY RUN: nothing was deleted. Add --execute to delete.\n'); process.exit(0) }
const rl = createInterface({ input: process.stdin, output: process.stdout })
const a1 = await rl.question(`\nThis cannot be undone. Type the project id (${project}) to continue: `)
if (a1.trim() !== project) { rl.close(); console.log('Not confirmed. Nothing was deleted.'); process.exit(0) }
const a2 = await rl.question('Type DELETE to delete everything listed above: ')
rl.close()
if (a2.trim() !== 'DELETE') { console.log('Not confirmed. Nothing was deleted.'); process.exit(0) }
const r = await executeReset(db, plan)
console.log(`\nDone. ${r.deleted} records deleted, ${r.profiles} user account(s) kept.\nSign in as usual; codes now start again at 1.\n`)
