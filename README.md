# Yavira Capital Finance

Loan and collection management for Yavira Capital. Phase 1 (foundation) of a ground-up, **independent** system built from the audited
IM Enterprises Finance reference (see `docs/PORTING_NOTES.md`).

> **Branding** follows the official Yavira Capital Brand Kit: see `docs/BRAND.md` (palette, fonts, logos, where each is used).

## Status
**Phase 1 (foundation)** — done: scaffold, brand/business config, 3-role matrix, Firebase login + forced password change, first-admin bootstrap, CI, ported engines.

**Phase 2 (lending core) — in progress**
Done (tested): server command layer (customers, loans, collections, reversals, deletions, expenses, categories, manual cash entries, minimum reserve)
with audit log, ledger, receipt numbers and counters written in one transaction; read-only Firestore rules (browsers cannot write business data);
screens for customers, loans (schedule preview/edit/confirm), payments, receipts, collections-by-day, expenses, the cash ledger (Business Cash, low-cash
warning, Daily Ledger, owner-capital and other manual entries) and the dashboard; a real-browser smoke test (47 checks) of the main flow.
Proven by test: the Daily Ledger's closing balance always equals Business Cash after any mix of loans, payments, reversals, expense edits/deletes and manual entries.
User management is built (create with a one-time code, edit, disable, reset password, delete, last-admin protection).
The audit-log screen is built (filter by dates, area, person and text; plain-language entries; before/after details), and a test proves every state-changing command writes an audit entry.
Seven reports are built, each downloadable as Excel or PDF: collection summary (monthly, by payment mode, with the follow-up list), payments received, dues and overdue, loans, outstanding balances, customers and expenses. A loan's schedule can be printed from its page.
Still to build: schedule correction after a loan is active, penalties, WhatsApp share buttons for payments and due lists, Excel export of the cash ledger, settings page. Owner drawings and DB_Admin reversal of manual cash entries are built (D-8). Open: D-10 (may a drawing breach the minimum reserve? currently refused).

## Architecture in one paragraph
Browsers **read** Firestore directly (role-based rules) and **write only through** `POST /api/command` (`src/server/*`, bundled to `api/command.js`).
The server re-derives every amount with the ported engines, checks the caller's role from Firestore, and writes data + ledger + audit in one transaction.
Every command is idempotent on a client `requestId`. `api/command.js` is generated (`npm run build:api`) and committed; CI fails if it is stale.

## Commands
```bash
npm ci
npm run typecheck
npm test                 # pure tests (engines, utils, roles) — no Firebase/Java needed
npm run test:emulators   # security-rules tests against the Firebase emulators (needs Java)
npm run dev              # needs VITE_FIREBASE_* (see .env.example); otherwise shows a "not configured" screen
npm run build
npm run e2e:smoke        # real-browser test of the main flow against the emulators (needs Java + Chromium)
```

## Going live
Follow **`docs/SETUP_GUIDE.md`** (Firebase project, rules, first admin, Vercel, live checklist). `npm run check:setup` verifies the project read-only.

## Setting up a Yavira Firebase project (once) — short version
1. Create a **new** Firebase project (never reuse another business's); enable Firestore and Authentication → Email/Password.
2. Copy the web-app config into `.env.local` (see `.env.example`) and into Vercel project env vars.
3. Deploy rules: `firebase deploy --only firestore:rules,firestore:indexes --project <project-id>`.
4. Create the first admin (service-account JSON from the Firebase console, in your shell only):
   `FIREBASE_SERVICE_ACCOUNT_KEY='…' node scripts/bootstrapAdmin.mjs --username <login> --name "<Full Name>"`
   — it prints a one-time password once; you must change it at first login.

## Rules of this repo
Money is always a 2-decimal **string** handled with `decimal.js`; never use floating-point arithmetic on money. Never commit secrets (`.env*`, service-account keys).
Financial engines change only through a decision-log entry and a failing test first. No hard deletes — archive with `deleted_at`.
