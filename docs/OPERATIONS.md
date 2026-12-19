# OPERATIONS.md: running Yavira Capital Finance safely

Who does what: **you** (the owner) own the Google, Vercel and GitHub accounts and the passwords; the code only does what is described here.

## 1. Weekly routine (10 minutes)
1. Settings -> **Download full backup**. Save the file somewhere private (it contains customer details), not only on the same computer.
2. Settings -> **Recent errors**: aim for an empty list. Anything listed names the person, page and time; send it to the developer.
3. Cash ledger and Dashboard: check Business Cash and overdue look as you expect.
4. Users: disable anyone who has left.

## 2. Backups: two layers
| Layer | What it covers | How |
|---|---|---|
| **Downloaded backup** (in the app) | Every record (customers, loans, installments, payments, receipts, expenses, ledger, audit log, settings, counters). Not sign-in accounts. | Settings -> Download full backup. Works on any plan. |
| **Google's own protection** | The whole database, with point-in-time recovery for 7 days and scheduled daily backups | Needs the **Blaze** plan. Firebase console -> Firestore -> Disaster recovery: turn on **Point-in-time recovery** and a **daily backup schedule** (keep 7-14 days). Set a **budget alert** in Google Cloud -> Billing. |

Sign-in accounts live in Firebase Authentication. After any serious change, export them with the Firebase CLI:
`firebase auth:export accounts.json --project <project id>` (keep the file private).

## 3. Restoring
**Practise first, on your computer, with a real backup file (this proves the file is good):**
```bash
npm run emulators        # in one terminal
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node scripts/restoreBackup.mjs yavira-backup-YYYY-MM-DD.json
node scripts/restoreBackup.mjs yavira-backup-YYYY-MM-DD.json --dry-run   # just checks the file
```
**Real restore (only into an EMPTY project, with a developer present):** create a fresh Firebase project, deploy the security rules, then
`FIREBASE_SERVICE_ACCOUNT_KEY='...' node scripts/restoreBackup.mjs backup.json --really-restore`. Then re-import accounts
(`firebase auth:import accounts.json`) or create the first admin again with `scripts/bootstrapAdmin.mjs`. Point the Vercel environment
variables at the new project and redeploy.
For "I deleted or changed something by mistake" prefer Google's **point-in-time recovery** (section 2) over a file restore.
Never restore over a live database that has newer data unless you accept losing that data.

## 4. Practice (test) system: a second Firebase project
Use it to try risky changes, train staff, and rehearse restores without touching real data.
1. Firebase console -> add project `yavira-capital-test` (no billing needed). Firestore (same region), Authentication -> Email/Password on, sign-up disabled.
2. Register a web app; deploy rules: `firebase deploy --only firestore:rules --project yavira-capital-test`.
3. Create its first admin: `FIREBASE_SERVICE_ACCOUNT_KEY='<test project key>' node scripts/bootstrapAdmin.mjs --username owner --name "Owner"`.
4. Vercel: create a second project from the same repository (Settings -> Git: production branch `main`, or a `staging` branch), with the TEST project's six `VITE_FIREBASE_*` values, its own `FIREBASE_SERVICE_ACCOUNT_KEY`, and **`VITE_APP_ENV=staging`**.
   Every screen then shows an amber "TEST SYSTEM: practice data only" bar and Settings says "Test system".
5. Never reuse the production service-account key or API key there, and never copy real customer data into it.

## 5. Keys and access
* **Service-account key** (server): Vercel -> Settings -> Environment Variables, Sensitive, Production only. Rotate yearly or whenever someone who had access leaves: Google Cloud -> IAM -> Service accounts -> Keys -> create new, update Vercel, redeploy, delete the old key.
* **Web API key** is public by design; restrict it to your site domain (Google Cloud -> APIs & Services -> Credentials).
* **Sign-in protection**: Firebase Authentication throttles repeated wrong passwords itself; the sign-in page also pauses after 5 wrong attempts and tells the person to wait.
* Staff who leave: Users -> set to Disabled (their sessions end immediately), do not delete (their history stays attributable).

## 6. When something goes wrong
| Situation | First steps |
|---|---|
| Site shows "Something went wrong" on one screen | The error is reported automatically (Settings -> Recent errors). Reload; send the entry to the developer. Data is not changed by a screen error. |
| Site is down / blank | Vercel -> Deployments: if the latest failed, **Promote** the previous good deployment (instant rollback). |
| A wrong entry was made | Use the app's own reversals (reverse payment, reverse ledger entry, undo consolidation, correct schedule); they keep the history. |
| Many records look wrong | Do not edit by hand. Take a backup now, then use point-in-time recovery to a time before the problem (or ask the developer to restore a backup into a practice system first to compare). |
| Suspected unauthorised access | Disable the account in Users, reset passwords of Managers/Admins, rotate the service-account key (section 5), review Audit log by person and date. |

## 7. Installing the app on a phone
* **Android (Chrome):** open the site, sign in, tap the account menu (top right) -> **Install app**, or Chrome menu -> *Install app*.
* **iPhone (Safari):** open the site, tap Share -> **Add to Home Screen**.
The app opens full screen with the Yavira icon, and shortcuts for the Collection calendar and Receipts. It always shows live figures: with no
connection it shows a short "You are offline" page instead of old numbers. Updates arrive on their own the next time the app opens.
To check the offline behaviour after a change: `npm run build && npm run check:pwa`.

## 8. Moving existing data in

See [IMPORT.md](IMPORT.md): customers and running loans from a CSV, with a preview of every row before anything is saved.

## 9. Collection reminders

See [REMINDERS.md](REMINDERS.md): hourly push reminders for pending collections, their settings, the one-time setup (web push key, Blaze plan, `npm run deploy:functions`) and the on-phone check.

## 10. Google Calendar sync

See [CALENDAR.md](CALENDAR.md): each person's own Google Calendar kept in step with the collection tasks, the one-time Google/Vercel/Firebase setup and the on-account check.

## 11. Removing dummy test data (before go-live)

Test customers added for checking (named "TEST ... (delete me)") can be removed completely, including their loans, installments, payments, receipts and reminder records, and the code counters put back so the next real customer, loan and receipt get the next free number (a counter never goes below the highest real code). In Google Cloud Shell, signed in as the project owner:

```bash
git pull && npm ci
node scripts/purgeTestRecords.mjs --project yavira-capital --customers CUST-000002,CUST-000003
```

That is a **dry run**: it lists exactly what would be deleted and what the counters become, and changes nothing. Add `--execute` (it then asks you to type the project id) to do it. Only customers whose name contains TEST can be named. Afterwards press **Sync now** on the Google Calendar page so the matching Google Calendar events are removed.

## 12. Starting empty again (keeps the user accounts)

To delete **all** business data (customers, loans, payments, receipts, expenses, cash ledger, audit log, reminder and calendar records, settings) and restart every code at 1, keeping the user accounts so everyone can still sign in. In Google Cloud Shell, signed in as the project owner:

```bash
git pull && npm ci
node scripts/resetBusinessData.mjs --project yavira-capital
```

That is a **dry run**: it lists every collection and its record count and changes nothing. Add `--execute` (it asks you to type the project id and then `DELETE`) to do it; add `--keep-settings` to keep the business details and the reminder/calendar settings. **Before** running it, everyone who connected Google Calendar should press *Disconnect* (tick "remove events") on the Google Calendar page; afterwards everyone turns phone notifications on again. This cannot be undone: download a full backup first (Settings) unless everything in the system is test data.

## 13. Renumber codes (one-time cleanup)

*Settings → Renumber codes* (Administrator only), modelled on the IM Enterprises tool: gives every customer, loan and receipt a clean code in the order it was created (CUST-000001…, LOAN-000001…, RCPT-000001…) and sets the counters right after the last one, so test data leaves no gaps. Preview first (it lists every code that would change), then confirm by typing `RENUMBER`.

- Deleted records move to their own series (`CUST-D000001`, `LOAN-D000001`, `RCPT-D000001`) so the next real code is simply the last live code + 1. (IM left deleted records with their old numbers and put the counter above them, which kept a gap at the end.)
- Receipt numbers belong to the payment; each receipt follows its payment.
- Record ids never change, so every link between records stays intact. Google Calendar events show the new codes after the next sync.
- **Not reversible.** Codes already shared with customers or written on paper will change. Use it once, before real use begins, and while nobody is entering data. If it is interrupted, preview again and apply again: it always ends in the same numbering.
