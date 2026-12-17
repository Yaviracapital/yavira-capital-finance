// Cloud Function that runs the pending-collection reminders. Cloud Scheduler calls it every 15 minutes (Asia/Kolkata); the job itself decides
// whether this is a reminder slot (08:00, 09:00 ... by default) and sends each reminder exactly once. See docs/REMINDERS.md.
// Deployed with `npm run deploy:functions` (needs the Firebase Blaze plan, which Cloud Functions and Cloud Scheduler require).
import { onSchedule } from 'firebase-functions/v2/scheduler'
import { getApps, initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { getMessaging } from 'firebase-admin/messaging'
import { runReminderSweep } from '../../src/server/reminders'
import { createFcmSender } from '../../src/server/push'

export const collectionReminders = onSchedule(
  { schedule: 'every 15 minutes', timeZone: 'Asia/Kolkata', region: 'asia-south1', timeoutSeconds: 300, memory: '256MiB', retryCount: 0, maxInstances: 1 },
  async () => {
    const app = getApps()[0] ?? initializeApp() // runs as the project's own service account: no key file anywhere
    const summary = await runReminderSweep({ db: getFirestore(app), now: () => new Date(), push: createFcmSender(getMessaging(app)) }, 'schedule')
    console.log('collection reminders', JSON.stringify(summary))
    if (summary.status === 'failed') throw new Error(summary.error ?? 'The reminder run failed.')
  },
)
