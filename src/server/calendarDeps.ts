// What the calendar code needs from its environment: the Google client, the keys for encrypting tokens and the public address of the app.
// Built from environment variables (Vercel project settings, and Firebase Functions secrets for the scheduled job). Absent = not set up yet.
import { createGoogleClient, GOOGLE_ENDPOINTS, type GoogleClient, type GoogleEndpoints } from './google'
import { deriveKeys, type CalendarKeys } from './calendarCrypto'

export const DEFAULT_APP_URL = 'https://yavira-capital-finance.vercel.app'
export interface CalendarDeps { google: GoogleClient; keys: CalendarKeys; appUrl: string }

export function calendarFromEnv(env: NodeJS.ProcessEnv = process.env): CalendarDeps | null {
  const clientId = env.GOOGLE_OAUTH_CLIENT_ID
  const clientSecret = env.GOOGLE_OAUTH_CLIENT_SECRET
  const master = env.CALENDAR_SECRET
  if (!clientId || !clientSecret || !master) return null
  const appUrl = (env.APP_URL || DEFAULT_APP_URL).replace(/\/$/, '')
  // GOOGLE_TEST_BASE points every Google call at a local fake server. It exists only for the automated tests; never set it in production.
  const base = env.GOOGLE_TEST_BASE
  const endpoints: GoogleEndpoints = base ? { auth: `${base}/auth`, token: `${base}/token`, revoke: `${base}/revoke`, api: `${base}/calendar/v3` } : GOOGLE_ENDPOINTS
  return { google: createGoogleClient({ clientId, clientSecret, redirectUri: env.GOOGLE_OAUTH_REDIRECT_URI || `${appUrl}/api/google/callback`, endpoints }), keys: deriveKeys(master), appUrl }
}
