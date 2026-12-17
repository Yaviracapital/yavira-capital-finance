// GET /api/google/callback: where Google sends the person's browser back after they approved (or refused) the calendar permission.
// It carries no Yavira sign-in: who is connecting is read from the one-time `state` that was created for them when they pressed Connect.
// The code and tokens are never logged and never put in the redirect; the person lands back on the calendar page with only a short result word.
import { getAdmin } from './admin'
import { calendarFromEnv, DEFAULT_APP_URL } from './calendarDeps'
import { completeGoogleConnect } from './calendarConnect'

interface Req { method?: string; query?: Record<string, string | string[] | undefined>; url?: string }
interface Res { status: (code: number) => Res; setHeader: (name: string, value: string) => void; end: (body?: string) => void }

const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v)

export default async function handler(req: Req, res: Res): Promise<void> {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Referrer-Policy', 'no-referrer')
  const appUrl = (process.env.APP_URL || DEFAULT_APP_URL).replace(/\/$/, '')
  const back = (result: string) => { res.status(302); res.setHeader('Location', `${appUrl}/calendar-sync?google=${encodeURIComponent(result)}`); res.end() }
  if (req.method !== 'GET') { res.status(405); res.end('Method not allowed'); return }
  try {
    const q = req.query ?? Object.fromEntries(new URL(req.url ?? '/', 'http://x').searchParams)
    const { db } = getAdmin()
    const out = await completeGoogleConnect({ db, now: () => new Date(), calendar: calendarFromEnv() }, { code: one(q.code), state: one(q.state), error: one(q.error) })
    back(out.ok ? 'connected' : out.reason)
  } catch (e) {
    console.error('google callback failed', e instanceof Error ? e.message : 'unknown') // message only: never the request, which holds the one-time code
    back('google_error')
  }
}
