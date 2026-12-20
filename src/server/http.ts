// Framework-agnostic HTTP handling for POST /api/command. Kept separate from the Vercel adapter so it can be
// tested against the emulator without a web server.
import { CommandError, type ServerContext } from './core'
import { runCommand } from './router'

export interface CommandRequest {
  method?: string
  headers: Record<string, string | string[] | undefined>
  body: unknown
}
export interface CommandResponse {
  status: number
  json: unknown
}
export interface HttpDeps {
  ctx: ServerContext
  /** Verifies a Firebase ID token and returns its uid; throws if invalid or expired. */
  verifyToken: (idToken: string) => Promise<string>
  log?: (message: string, error: unknown) => void
}

export async function handleCommandRequest(req: CommandRequest, deps: HttpDeps): Promise<CommandResponse> {
  if (req.method !== 'POST') return { status: 405, json: { error: 'Method not allowed.' } }
  const header = req.headers.authorization
  const value = Array.isArray(header) ? header[0] : header
  if (!value || !value.startsWith('Bearer ')) return { status: 401, json: { error: 'Missing Authorization header.' } }
  let uid: string
  try {
    uid = await deps.verifyToken(value.slice('Bearer '.length))
  } catch (e) {
    deps.log?.('token verification failed', e)
    return { status: 401, json: { error: 'Invalid or expired session. Please sign in again.' } }
  }
  const body = req.body as { name?: unknown; input?: unknown } | null
  if (!body || typeof body !== 'object' || typeof body.name !== 'string') return { status: 400, json: { error: 'Invalid request body.' } }
  try {
    // "View as" (testing): a DB_Admin may run a command as Manager or Staff. applyActAs refuses everyone else.
    const actAsHeader = req.headers['x-act-as-role']
    const actAs = Array.isArray(actAsHeader) ? actAsHeader[0] : actAsHeader
    return { status: 200, json: { result: await runCommand(deps.ctx, uid, body.name, body.input ?? {}, actAs ?? null) } }
  } catch (e) {
    if (e instanceof CommandError) return { status: e.status, json: { error: e.message } }
    deps.log?.('command failed', e)
    // Never leak internals. Every command is idempotent, so retrying is safe.
    return { status: 500, json: { error: 'Something went wrong while saving. Nothing was lost; please try again.' } }
  }
}
