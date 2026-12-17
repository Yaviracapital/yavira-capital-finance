# Hourly pending-collection reminders

Every day, everyone who has turned notifications on gets a push notification on their phone for the collections that are still pending, **once an hour until they are collected**. A collection that is paid in full drops out of the next reminder straight away. Nothing depends on anyone having Yavira open.

## What people see

> **Yavira Capital – Pending Collection Reminder**
> You have 5 pending collections.
> Pending Amount: ₹25,000
> Tap to view pending collection tasks.

- Nothing identifying is on the lock screen: no customer name, no mobile number. With exactly one pending task the loan code and installment number are added (they identify nothing by themselves). Tapping the notification opens **Pending collections** (after sign-in), where the customers, amounts, due dates and the Collect button are.
- Each hourly reminder **replaces** the previous one on the phone (same notification tag), so the lock screen never fills up.
- Reminders go out at 08:00, 09:00 … 20:00 India time by default and **do not run overnight**; they resume at the first time next morning if anything is still pending.

## Who receives them

Everyone — Staff, Managers and Administrators — who has turned notifications on **on at least one device**, subject to:

- the owner's role switches (Notifications → Reminder settings → *Who receives reminders*), and
- each person's own switch (Notifications → *Send me the hourly pending-collection reminders*). Opting out keeps the devices registered.

Everyone receives the same reminder for **all** pending collections (the system has no per-staff customer assignment; if you later want "Staff only get their own customers", that needs a customer-assignment field and is a separate decision). A person can have several devices (phone, tablet, laptop); all of them are notified and the reminder is **one** message per person per time, however many devices.

## What counts as a collection task

One **installment** = one task, identified by its own id (shown as e.g. `LOAN-000012-03`). A task is open when the installment is **due today or earlier** and not fully paid, on a live loan of a customer who is still on file. Status: *Due today*, *Overdue*, *Partly paid* (it can be overdue and partly paid at once), *Completed* (gone from the list).

- **Partial payment** does not stop the reminders: the task stays, for the amount still owed.
- **Paid in full** (outstanding becomes zero) removes only that task. Other customers' tasks are untouched.
- Reversing a payment brings the task back.
- Penalties are never part of the pending amount (existing rule).
- **Stop reminders** (Manager / Administrator, reason required, audited) silences one task without touching the money, the installment or the schedule — for when it was settled outside the system or is being followed up another way. *Resume reminders* undoes it. The installment itself is only ever completed by recording a payment, exactly as before.

## Settings (Administrator: Notifications → Reminder settings)

Enable/disable, first reminder time (default 08:00), last reminder time (default 20:00), repeat interval (default 60 minutes), which roles receive reminders. Changes are audited. **Run the check now** runs the same job by hand (it still never repeats a time that was already sent). **Delivery history** shows every reminder time that was processed and every notification sent, per person, with devices reached and errors.

Timezone is fixed to **Asia/Kolkata** (decision G-1). India has no daylight saving; the time logic is wall-clock based so it would stay correct in a zone that has.

## How it works (technical)

1. **Cloud Scheduler** triggers the Cloud Function `collectionReminders` (`functions/src/index.ts`, region asia-south1) **every 15 minutes**. Polling more often than hourly is what lets a start time such as 08:30 or a 45-minute interval be honoured and lets a missed poll recover.
2. The function runs `runReminderSweep` (`src/server/reminders.ts`), the same code as the *Run the check now* button. It works out the current reminder **slot** (`2027-02-10_03`) from the settings. Outside the daily window it exits after one read.
3. The slot is **claimed** (`reminder_runs/{slot}`), so the other three polls in that hour do nothing. Each person's notification is **created before sending** (`notification_log/rem_{slot}_{user}`), so even two runs racing cannot send twice. A person whose delivery failed is retried by the later polls within the slot (up to 3 attempts); people already notified are skipped.
4. The open tasks are read **fresh from the installments immediately before sending**; whatever has been paid by then is not in the message.
5. One Firebase Cloud Messaging call per person carries all their devices. Devices FCM reports as gone (app removed, permission revoked) are **deleted**; temporary failures are kept and show their last error under *My devices*.
6. The **service worker** (`public/sw.js`) receives the push and shows the notification, which is why it works with the app closed.

Collections used (all server-only except where noted): `device_tokens`, `notification_prefs`, `notification_log`, `reminder_runs`, `reminder_tasks` (readable by signed-in staff for the Pending collections screen), `settings/reminders` (readable by signed-in staff).

## One-time setup (owner)

None of this has been done yet; until it is, no reminder can reach a phone.

1. **Web push key** (free, 1 minute): Firebase console → Project settings → **Cloud Messaging** → *Web Push certificates* → **Generate key pair**. Copy the *key pair* value.
2. **Add it to Vercel**: project → Settings → Environment Variables → `VITE_FIREBASE_VAPID_KEY` = that value (Production; it is a public key, not a secret) → redeploy. Also confirm `VITE_FIREBASE_MESSAGING_SENDER_ID` is set (it is one of the six standard variables).
3. **Upgrade the Firebase project to the Blaze plan** (pay-as-you-go; Cloud Functions and Cloud Scheduler require it). Set a **budget alert** (e.g. ₹500) at the same time. This workload (one small function run every 15 minutes, a few hundred reads each) is expected to cost nothing or pennies per month; Cloud Scheduler's first three jobs are free.
4. **Deploy** from a computer with the repository and Node installed:
   ```bash
   npx firebase login
   npm ci
   npm run deploy:functions
   ```
   This builds the function, deploys it, and publishes the updated security rules and the (status, due date) index. If the CLI asks to enable APIs (Cloud Build, Cloud Functions, Cloud Scheduler, Artifact Registry, Eventarc), answer yes.
5. Confirm in the Firebase console → Functions that `collectionReminders` exists, and in Cloud Scheduler that its job runs every 15 minutes.

## Checking it on a real phone (do this once)

Automated tests cover the logic (hourly repeats, stopping, partial payments, duplicates, next-day resume, roles, multiple devices, dead tokens) and the service worker showing a pushed message with the app closed. The last mile — Google's push service delivering to *your* phone — can only be proven on the device:

1. On the phone, open Yavira (Android: Chrome; **iPhone: first Share → Add to Home Screen, then open it from the Home Screen** — iOS only allows web push for installed apps, iOS 16.4 or later).
2. Notifications → **Turn on notifications on this device** → Allow.
3. Press **Send a test notification**. It should appear within seconds. This uses the real FCM path.
4. Close Yavira completely (swipe it away). As Administrator press **Run the check now** during the reminder window (or wait for the next reminder time): the reminder should appear on the lock screen with the app closed.
5. Collect one installment in full and wait for the next reminder: the count and amount should drop by that task only.

If the test fails: the error is shown on the page and in *Delivery history*; *Settings → Errors* lists browser-side errors.

## Limits to know

- Android Chrome and installed iPhone apps are supported; an iPhone Safari tab is not (Apple's rule). Some phones' battery savers delay notifications for apps they consider idle: exclude Chrome / Yavira from battery optimisation if reminders arrive late.
- A device that is switched off gets the reminder when it comes back online only if that is within an hour (messages older than that are dropped, because the next reminder replaces them anyway).
- The job reads each installment due up to today that is not paid. With the index deployed this is one indexed query per reminder time; without it the job still works (it falls back to a wider read) but reads more.
