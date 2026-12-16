# SETUP_GUIDE.md — putting Yavira Capital Finance live

Everything in the app is built and tested against the Firebase **emulators**. This guide creates the real, independent Yavira cloud
setup. Most steps need **your** Google, Vercel and GitHub accounts, so they are yours to click; the commands at the end I can run with you and read the results.

> **Never paste a service-account key, a password or a setup code into a chat or a file in this repository.** The Firebase *web* config values
> (project id, API key, app id…) are public identifiers and are safe to share.

## Who does what

| Step | Who | Why |
|---|---|---|
| Create the Firebase project, Firestore, Authentication, service account | **You** (Google account) | No Google credentials exist in my session |
| Create the Vercel project and add environment variables | **You** (Vercel account) | The only Vercel team I can reach is another business's; Yavira must be independent (decision H-1) |
| Deploy rules, create the first admin, run the checker | You on your computer, **or** me if you give me a way in | Needs the service-account key, which must never be pasted into chat |
| Everything in the app, tests, CI, this guide | Done | |

## Status of the live project (updated 2026-12-16)

| Item | State |
|---|---|
| Firebase project | `yavira-capital` (ACTIVE) |
| Firestore | Native mode, **`asia-south1` (Mumbai)**, production mode |
| Authentication | Email/Password enabled; **open sign-up disabled** (`disabledUserSignup: true`, verified through the API); MFA off |
| Security rules | **Deployed and verified**: the live ruleset text is identical to `firestore.rules`; an anonymous visitor is refused on all 14 business collections (`npm run check:setup`) |
| Web app | Registered as `yavira-web` (app id `1:816455521738:web:ed8d782e436b0ecf0feb33`); config values are in the Firebase console |
| First DB_Admin | Created (Login ID `DB_Admin`, one-time password, must change at first sign-in). Verified: signs in, reads own profile, a direct database write is refused (403) |
| Billing (Blaze), budget alert, point-in-time recovery, backups | **Not done yet** (PITR is currently disabled; needs Blaze) |
| API-key restriction to Yavira domains | **Not done yet** (do it once the Vercel domain exists) |
| Setup service-account key | Was used once for the steps above. **Delete it** (Google Cloud → IAM → Service accounts → Keys) and create a fresh key only for Vercel |
| Vercel project | **Live:** <https://yavira-capital-finance.vercel.app> (Yavira's own Vercel account; Hobby plan: move to **Pro** for commercial use). Production only: six `VITE_FIREBASE_*` variables and `FIREBASE_SERVICE_ACCOUNT_KEY` (Sensitive) |
| Live checks done | Sign-in page renders in a real browser; wrong password gives the generic message; `/api/command`: GET 405, no token 401, bad token 401, real sign-in then unknown command 404 and empty `createCustomer` 400 (validation, writes nothing); security headers present; no private key in the public bundle |
| Firebase authorized domains | `yavira-capital-finance.vercel.app` added |

## 1. Firebase project (Google account)

1. <https://console.firebase.google.com> → **Add project** → name `Yavira Capital`. Note the **project id** it generates (e.g. `yavira-capital-1a2b3`). Turn **Google Analytics off** (not used).
2. **Build → Firestore Database → Create database** → **Production mode** → location **`asia-south1` (Mumbai)** (decision F-2). *The location can never be changed afterwards.*
3. **Build → Authentication → Get started → Sign-in method → Email/Password → Enable.** Enable nothing else. If *Settings → User actions* offers **"Enable create (sign-up)"**, switch it **off**: accounts are only created by the app's server (an outsider with the public API key could otherwise create empty accounts; they could read nothing, but orphan accounts are avoidable).
4. **Project settings (gear) → General → Your apps → Web (`</>`)** → register app `yavira-web` (no hosting). Copy the six config values: `apiKey, authDomain, projectId, storageBucket, messagingSenderId, appId`.
5. **Project settings → Service accounts → Generate new private key.** Save the JSON file in a password manager. It is a master key for the project: it goes **only** into Vercel (step 3) and your own shell.
6. **Billing:** upgrade to the **Blaze** plan (needed for backups; the free daily quota was exhausted once on the previous system) and add a **budget alert** (Google Cloud console → Billing → Budgets & alerts).
7. **Firestore → Disaster recovery:** turn on **point-in-time recovery** and a **daily scheduled backup** (7+ day retention).
8. **Google Cloud console → APIs & Services → Credentials → "Browser key (auto created by Firebase)" → Application restrictions → Websites**: add your Vercel domain(s), your custom domain, and `localhost` (development only). This stops other sites from using your key.

## 2. Deploy the security rules and create the first administrator (your computer, once)

```bash
git clone https://github.com/Yaviracapital/yavira-capital-finance && cd yavira-capital-finance
npm ci
npx firebase login                                   # opens a browser: sign in with the Google account that owns the project
npx firebase deploy --only firestore:rules,firestore:indexes --project <your-project-id>
```

Create the first DB_Admin (the service-account JSON goes in your shell only, never in a file in the repo):

```bash
export FIREBASE_SERVICE_ACCOUNT_KEY="$(cat /path/to/the-downloaded-key.json)"
node scripts/bootstrapAdmin.mjs --username <login-id> --name "<Your Full Name>"
```

It prints a one-time password **once**. Sign in with it; the app makes you choose your own password.

Check the project (read-only; it fails loudly if the rules are not deployed or no admin exists):

```bash
export VITE_FIREBASE_PROJECT_ID=<your-project-id> VITE_FIREBASE_API_KEY=<web api key>
npm run check:setup
```

All checks must pass. It tests that an **anonymous visitor is refused on every business collection** (the proof the rules are live), that Firestore and Authentication are reachable, and that an active DB_Admin exists.

## 3. Vercel (its own account or team)

Create the project **outside** any other business's Vercel team (sign up with a Yavira email, or create a new team).

1. Vercel → **Add New → Project → Import Git Repository.** If `Yaviracapital/yavira-capital-finance` is not listed, click **Adjust GitHub App Permissions** and install the Vercel GitHub app on the `Yaviracapital` organisation.
2. **Framework preset: Vite.** Build command `npm run build`, output directory `dist`, Node.js **22.x**. Production branch: `main`.
3. **Environment variables** (Settings → Environment Variables):

| Name | Value | Environments | Type |
|---|---|---|---|
| `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID` | from step 1.4 | **Production only** | Plain |
| `FIREBASE_SERVICE_ACCOUNT_KEY` | the whole JSON from step 1.5 (pasted straight into Vercel) | **Production only** | **Sensitive** |

   *Preview deployments get no Firebase settings on purpose:* they show the "not configured" screen instead of silently pointing at production data. When you want working previews, create a second Firebase project (decision H-2) and give Previews its values.
4. **Settings → Deployment Protection:** keep it on for Preview deployments.
5. **Deploy**, then (optional) **Settings → Domains → add your custom domain.** Add the domain also in Firebase → Authentication → Settings → **Authorized domains**, and in the API-key restriction (1.8).
6. The `/api/command` server function is bundled from `src/server/**` into the committed file `api/command.js`; CI fails if it is stale, so nothing extra is needed.

## 4. First-deploy checklist on the live site (manual, ~10 minutes)

1. Open the site: the **sign-in page** appears (not "Application is not configured").
2. Sign in as the bootstrap admin → choose a new password → sign in again.
3. **Users → Add user**: create a Staff user and a Manager (note the one-time codes). Sign in as each in a private window; confirm the forced password change.
4. As Manager: **Customers → Add customer**, **Loans → New loan** (preview, confirm), open the loan.
5. As Staff: **Record payment** → the receipt opens. Try an over-payment: it must be refused with a clear message. Staff must **not** see "Add customer".
6. As admin: **Reverse** the payment; **Cash ledger** → add owner capital; **Audit log** shows every step; **Reports → Loans → Download Excel** opens in Excel.
7. Run `npm run check:setup` again.

## 5. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| "Application is not configured" | One of the six `VITE_FIREBASE_*` variables is missing for that environment; add it and **redeploy** (they are baked in at build time) |
| Every save says "Something went wrong…" or `FIREBASE_SERVICE_ACCOUNT_KEY` | The key is missing, not valid JSON, or belongs to a different project than the web config. Re-paste it as Sensitive for Production and redeploy |
| "Missing or insufficient permissions" on a list | Rules not deployed, or the signed-in user's profile is disabled/archived. Run the checker |
| "Invalid or expired session" right after a password reset | Expected: the user must sign in again |
| Do not upgrade `firebase-admin` past `^13.x` | `14.x` broke every admin route on the previous deployment (ERR_REQUIRE_ESM) and is not caught by tests |

## 6. Review notes (verified)

* **Indexes:** every query in the app is equality-only, a single-field range, one `in`, or a range plus ordering on the same field. None needs a composite index, so the empty `firestore.indexes.json` is correct. (The emulator does not enforce indexes, so this was checked by reading every query.)
* **Region:** the server function is pinned to Mumbai (`bom1` in `vercel.json`), next to `asia-south1`.
* **Costs:** dashboards and reports read whole collections (customers, loans, open installments, ledger). Fine for hundreds to low thousands of loans; revisit with summaries/pagination if volumes grow (decision H-5 asked for volume estimates).
* **Untested until it exists:** login against a real Firebase project, and the deployed server function on Vercel. Section 4 is the test.
