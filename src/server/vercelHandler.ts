// Vercel adapter (bundled into api/command.js by scripts/buildApi.mjs -- see that file for why). Types are structural so this
// file needs no Vercel packages.
import { getAdmin } from './admin'
import { handleCommandRequest } from './http'
import { calendarFromEnv } from './calendarDeps'

interface Req { method?: string; headers: Record<string, string | string[] | undefined>; body?: unknown }
interface Res { status: (code: number) => Res; json: (body: unknown) => void; setHeader: (name: string, value: string) => void }

export default async function handler(req: Req, res: Res): Promise<void> {
  res.setHeader('Cache-Control', 'no-store')
  try {
    const { db, auth, push } = getAdmin()
    const out = await handleCommandRequest(
      { method: req.method, headers: req.headers, body: req.body },
      { ctx: { db, auth, push, calendar: calendarFromEnv(), now: () => new Date() }, // checkRevoked=true: a password reset, disable or delete ends the user's sessions immediately, not after the token's hour is up
      verifyToken: async (t) => (await auth.verifyIdToken(t, true)).uid, log: (m, e) => console.error(m, e) },
    )
    res.status(out.status).json(out.json)
  } catch (e) {
    console.error('command handler failed to start', e)
    res.status(500).json({ error: e instanceof Error ? e.message : 'Server error.' })
  }
}
