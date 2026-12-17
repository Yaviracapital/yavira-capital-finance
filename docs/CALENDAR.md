# Google Calendar sync

Each person connects **their own** Google account. Yavira then keeps their **main Google Calendar** in step with the collection tasks: one event per task per person, moved when the task is rescheduled, updated when the amount changes, marked (or removed) when it is collected, removed when it is cancelled. Nothing is shared between people and no common Google account is used.

## What people see

- **Google Calendar** page (sidebar): connection status and Google account, **Connect / Reconnect / Disconnect**, *Sync now*, automatic-sync switch, default reminder (none, 10 min, 30 min, 1 h, 2 h, 1 day), last successful sync, and a sync history.
- Events are titled **Yavira Capital – Customer Collection Due** and start at 09:00 India time on the due date (30 minutes; the Administrator can change both). The description has: customer name, customer ID, loan reference, installment number, due amount (and what was already paid, if partly), due date, status (due / overdue by N days / partly paid / collected), whose calendar it is, the collection task id and a **link that opens that task** in Yavira.
- Events are **private** (anyone a calendar is shared with sees only "busy"), **invite nobody** (Google sends no e-mail) and show as free time. They never contain phone numbers.

## Who gets events

Decision (owner, 2026-12-17): **every person who connects** gets every task, in their main calendar. Yavira has no per-staff customer assignment, so there is no "assigned staff" or "reassignment" to sync. What is synced instead:

| Situation | Calendar |
|---|---|
| New installment due within the look-ahead (default 7 days) or overdue | event created |
| Due date changed (schedule correction) | same event moves |
| Amount changed / part paid | same event's details change |
| Paid in full | event marked "✔ Collected" and kept (or deleted: Administrator's choice) |
| Payment reversed | event reopened |
| Reminders stopped for the task | marked "✔ Settled" (or deleted, same choice) |
| Loan cancelled/consolidated/deleted, customer removed, task pushed beyond the window | event deleted |
| Person disabled | their events deleted |
| Person disconnects | events removed (their choice) and Yavira's access revoked at Google |

If you later want "Staff see only their own customers", that needs a customer-assignment field first (a separate decision); the sync already handles "this person no longer gets this task" by deleting the event.

## Security

- **Permission asked:** `calendar.events.owned` (create/change/delete events on calendars you own) plus `openid email` (to show which account is connected). It cannot read your other events' contents beyond what it created, other people's calendars, mail or files. Google's consent screen shows this list.
- **Tokens never reach a browser.** The sign-in is OAuth 2.0 authorization code with **PKCE** and a one-time, signed `state` (single use, 10 minutes). The refresh token is stored **encrypted (AES-256-GCM) and bound to that person's user id**: a token copied into another person's record cannot be decrypted. The browser only ever receives "connected / needs reconnect" and an e-mail address.
- One Google account can be linked to **one** Yavira person only.
- Each calendar is touched only with that person's own token; event ids are derived from (task, person), so one person's event can never be created in, or confused with, another's.
- Revoked or expired Google permission is detected (`invalid_grant`): the connection shows **Reconnect needed**, nothing is retried against Google until the person reconnects, and everyone else keeps syncing.

## How it works

A scheduled Cloud Function (`calendarSync`, every 15 minutes, asia-south1) and the *Sync now* button run the same **reconciler** (`src/server/calendarSync.ts`): it compares the tasks as they are right now with what Yavira has put in each calendar and makes only the difference. No hooks in the loan or payment code, so financial logic is untouched, and it is safe to run any number of times.

- **No duplicates:** Yavira supplies the Google event id (a hash of task + person). A crash between "created in Google" and "saved in Firestore" is repaired next run (Google answers "exists", Yavira updates it). The mapping is also kept in Firestore (`calendar_events`). If a person deletes an event by hand it is restored (or re-created under a new id) the next time that task changes.
- **Retries:** a Google outage or rate limit stops that person's run and the next run (15 min) continues; per-task failure counts are kept; at most 60 changes per person per run (a big backlog is worked off over a few runs).
- **Logs:** every run that did something or failed is in `calendar_sync_log` (shown in the page; the Administrator also sees who is connected and their last success).
- The hourly push reminders are separate and untouched.

## One-time setup (owner)

None of this has been done yet. Until it is, the page says "not set up" and nothing is created.

### 1. Google Cloud: OAuth client (project `yavira-capital`)
1. https://console.cloud.google.com → project **yavira-capital** → *APIs & Services* → *Library* → enable **Google Calendar API**.
2. *APIs & Services* → **OAuth consent screen** (Google Auth platform): User type **External**, app name *Yavira Capital*, support e-mail, add the scope `…/auth/calendar.events.owned` (plus `openid`, `email`), and add every person who will connect as a **test user** (up to 100).
3. *Credentials* → **Create credentials → OAuth client ID** → *Web application* → **Authorized redirect URI**: `https://yavira-capital-finance.vercel.app/api/google/callback` (exactly). Copy the **Client ID** and **Client secret**.
4. **Publishing status:** while it says *Testing*, Google expires every person's connection after **7 days** (they would have to reconnect weekly). Click **Publish app** (In production) once the people are connected or before: for a small private team no verification is required (unverified apps are limited to 100 users and show an "unverified app" warning on the consent screen: *Advanced → Go to Yavira Capital*). Connections made while in Testing must be redone after publishing.

### 2. A master secret (once)
Any 32 random bytes in base64, e.g. in Cloud Shell: `openssl rand -base64 32`. Keep it in your password manager; if it is lost or changed, everyone must reconnect.

### 3. Vercel (Settings → Environment Variables, **Sensitive**, Production)
`GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `CALENDAR_SECRET` (the same value everywhere). Then redeploy.

### 4. Firebase function (the scheduled sync) — same three values
```bash
git pull
npx firebase functions:secrets:set GOOGLE_OAUTH_CLIENT_ID --project yavira-capital
npx firebase functions:secrets:set GOOGLE_OAUTH_CLIENT_SECRET --project yavira-capital
npx firebase functions:secrets:set CALENDAR_SECRET --project yavira-capital
npm run deploy:functions
```
(Each `secrets:set` asks you to paste the value; it goes to Google Secret Manager, not to this repository.) The deploy also publishes the new database index for the history list.

## Checking it with real Google accounts (do this once)

Automated tests run the real OAuth and Calendar protocol against a faithful fake Google; they cannot prove that *Google's* servers accept our requests. Please check with two real people (e.g. the owner and one Staff):

1. Each opens **Google Calendar** in Yavira → **Connect Google Calendar** → sign in → tick the calendar permission → Allow. The page returns to Yavira and says "Connected. Calendar updated: N added".
2. Open calendar.google.com (or the Google Calendar app) as that person: events titled *Yavira Capital – Customer Collection Due* exist on the due dates, with the details above; the second person's calendar has its own copies and none of the first person's.
3. Record a payment in full for one task → within 15 minutes (or press *Sync now*) its event shows "✔ Collected".
4. Correct a loan's schedule date → the same event moves.
5. In the Google account's *Security → Third-party access*, remove Yavira → the next sync shows **Reconnect needed**; reconnect and confirm no duplicates.
6. **Disconnect** → events are removed from the calendar (if chosen).

If a step fails, the Administrator sees the reason in *Google Calendar → Who is connected* and each person in *Sync history*.
