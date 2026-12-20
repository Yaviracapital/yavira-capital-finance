// Calls a server command (POST /api/command) with the signed-in user's Firebase ID token. Every state change in the
// app goes through here -- browsers cannot write business collections directly (firestore.rules).
import { getFirebaseAuth } from './firebaseClient'

export class CommandFailure extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

/** "View as": the lower role a DB_Admin is testing as (set by AuthProvider). The server refuses it for anyone else. */
let actAsRole: string | null = null
export function setCommandActAs(role: string | null): void { actAsRole = role }

/** One id per form submission attempt. Keep it until the command succeeds so a retry can never save twice. */
export const newRequestId = (): string => crypto.randomUUID()

async function send(name: string, input: Record<string, unknown>, forceRefresh: boolean): Promise<Response> {
  const user = getFirebaseAuth().currentUser
  if (!user) throw new CommandFailure('You are signed out. Please sign in again.', 401)
  return fetch('/api/command', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${await user.getIdToken(forceRefresh)}`, ...(actAsRole ? { 'x-act-as-role': actAsRole } : {}) },
    body: JSON.stringify({ name, input }),
  })
}

export async function callCommand<T>(name: string, input: Record<string, unknown>): Promise<T> {
  let response: Response
  try {
    response = await send(name, input, false)
    // A token can be stale right after a password change or a long idle period: fetch a fresh one and retry ONCE.
    // Safe because every command is idempotent on its requestId.
    if (response.status === 401) response = await send(name, input, true)
  } catch (e) {
    if (e instanceof CommandFailure) throw e
    throw new CommandFailure('Could not reach the server. Check your connection; your entries are kept and it is safe to try again.', 0)
  }
  let data: { result?: T; error?: string } = {}
  try {
    data = await response.json()
  } catch {
    // non-JSON error page
  }
  if (!response.ok) throw new CommandFailure(data.error ?? `Request failed (${response.status}).`, response.status)
  return data.result as T
}
