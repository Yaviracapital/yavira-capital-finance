# Yavira Capital Finance

Loan and collection management for Yavira Capital. Phase 1 (foundation) of a ground-up, **independent** system built from the audited
IM Enterprises Finance reference (see `docs/PORTING_NOTES.md`).

> **Branding is a placeholder** (decision A-1 open). Replace values in `src/config/brand.ts` and `public/logo.svg`.

## Status (Phase 1)
Done: project scaffold, brand/business config, 3-role permission matrix, Firebase login + forced password change, deny-by-default rules,
first-admin bootstrap, CI, ported financial engines with their tests.
Not yet: customers, loans, collections, receipts, expenses, capital ledger, reports, user management (Phase 2).

## Commands
```bash
npm ci
npm run typecheck
npm test                 # pure tests (engines, utils, roles) — no Firebase/Java needed
npm run test:emulators   # security-rules tests against the Firebase emulators (needs Java)
npm run dev              # needs VITE_FIREBASE_* (see .env.example); otherwise shows a "not configured" screen
npm run build
```

## Setting up a Yavira Firebase project (once)
1. Create a **new** Firebase project (never reuse another business's); enable Firestore and Authentication → Email/Password.
2. Copy the web-app config into `.env.local` (see `.env.example`) and into Vercel project env vars.
3. Deploy rules: `firebase deploy --only firestore:rules,firestore:indexes --project <project-id>`.
4. Create the first admin (service-account JSON from the Firebase console, in your shell only):
   `FIREBASE_SERVICE_ACCOUNT_KEY='…' node scripts/bootstrapAdmin.mjs --username <login> --name "<Full Name>"`
   — it prints a one-time password once; you must change it at first login.

## Rules of this repo
Money is always a 2-decimal **string** handled with `decimal.js`; never use floating-point arithmetic on money. Never commit secrets (`.env*`, service-account keys).
Financial engines change only through a decision-log entry and a failing test first. No hard deletes — archive with `deleted_at`.
