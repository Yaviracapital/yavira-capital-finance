// Sends errors that happen in this browser to the Yavira server (command `reportClientError`), where a DB_Admin can read them in
// Settings. Best effort and deliberately quiet: a failure to report never causes another error, and the same error is not sent twice
// in a minute or more than 10 times per page load. Only the message, a trimmed stack and the page path are sent: no form values.
import { callCommand } from './commandApi'
import { getFirebaseAuth } from './firebaseClient'

export type ErrorSource = 'render' | 'window' | 'promise'
const sent = new Map<string, number>()
let total = 0

export function shouldSend(key: string, nowMs: number, seen: Map<string, number> = sent, count = total): boolean {
  if (count >= 10) return false
  const last = seen.get(key)
  return last === undefined || nowMs - last > 60_000
}

export function reportClientError(error: unknown, source: ErrorSource): void {
  try {
    const err = error instanceof Error ? error : new Error(typeof error === 'string' ? error : 'Unknown error')
    const path = window.location.pathname
    const key = `${err.message}|${path}`
    if (!shouldSend(key, Date.now()) || !getFirebaseAuth().currentUser) return
    sent.set(key, Date.now())
    total++
    void callCommand('reportClientError', { message: err.message || 'Unknown error', stack: err.stack ?? '', path, source }).catch(() => undefined)
  } catch {
    // reporting must never throw
  }
}

export function installGlobalErrorHandlers(): void {
  window.addEventListener('error', (e) => reportClientError(e.error ?? e.message, 'window'))
  window.addEventListener('unhandledrejection', (e) => reportClientError(e.reason, 'promise'))
}
