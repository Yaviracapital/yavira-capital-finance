#!/usr/bin/env node
// One-off: permanently remove dummy TEST customers (with their loans, installments, payments, receipts and reminder records) and reset the code counters.
//
//   Dry run (changes nothing, shows exactly what would go):
//     node scripts/purgeTestRecords.mjs --project yavira-capital --customers CUST-000002,CUST-000003
//   Do it (asks you to type the project id first):
//     node scripts/purgeTestRecords.mjs --project yavira-capital --customers CUST-000002,CUST-000003 --execute
//
// Credentials: run it in Google Cloud Shell signed in as the project owner (no key needed), or set FIREBASE_SERVICE_ACCOUNT_KEY.
// Afterwards press "Sync now" on the Google Calendar page so the matching Google Calendar events are removed.
import { createInterface } from 'node:readline/promises'
import { cert, initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { executePurge, planPurge } from './lib/purgeTest.mjs'

const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : undefined }
const project = arg('project')
const codes = (arg('customers') ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
const execute = process.argv.includes('--execute')
if (!project || !codes.length) { console.error('Usage: node scripts/purgeTestRecords.mjs --project <project id> --customers CUST-000002,CUST-000003 [--execute]'); process.exit(1) }

const raw = process.env.FIREBASE_SERVICE_ACCOUNT_KEY
if (raw) initializeApp({ credential: cert(JSON.parse(raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8'))), projectId: project })
else initializeApp({ projectId: project }) // Cloud Shell: your own Google sign-in
const db = getFirestore()

let plan
try { plan = await planPurge(db, codes) } catch (e) { console.error(`\n${e.message}`); process.exit(2) }
console.log(`\nProject: ${project}\n\nCustomers to remove:`)
plan.customers.forEach((c) => console.log(`  ${c.code}  ${c.name}`))
console.log('\nRecords that will be permanently deleted:')
Object.entries(plan.byLabel).forEach(([k, v]) => console.log(`  ${String(v).padStart(4)}  ${k}`))
console.log('\nCode counters (the next new code is the "next" value + 1):')
plan.counters.forEach((c) => console.log(`  ${c.name.padEnd(16)} now ${c.current}  ->  ${c.next < c.current ? c.next : `${c.current} (unchanged)`}`))
if (!execute) { console.log('\nDRY RUN: nothing was deleted. Add --execute to delete.\n'); process.exit(0) }
const rl = createInterface({ input: process.stdin, output: process.stdout })
const answer = await rl.question(`\nThis cannot be undone. Type the project id (${project}) to continue: `)
rl.close()
if (answer.trim() !== project) { console.log('Not confirmed. Nothing was deleted.'); process.exit(0) }
await executePurge(db, plan, 'purgeTestRecords script')
console.log('\nDone. Now open Yavira > Google Calendar > Sync now to remove the matching calendar events.\n')
