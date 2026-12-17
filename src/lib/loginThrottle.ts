// A courtesy brake on repeated failed sign-ins from this browser: after 5 failures in a row the form waits 30 s, doubling with every
// further failure (up to 15 minutes). It stops accidental hammering and makes guessing slower; the REAL protection is Firebase
// Authentication's own server-side throttling (`auth/too-many-requests`), which cannot be bypassed by clearing browser storage.
export interface ThrottleStore { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void }

const KEY = 'yavira-finance:login-throttle'
export const FREE_ATTEMPTS = 5
export const BASE_LOCK_SECONDS = 30
export const MAX_LOCK_SECONDS = 15 * 60

interface State { failures: number; lockedUntil: number }

function read(store: ThrottleStore): State {
  try {
    const v = JSON.parse(store.getItem(KEY) ?? '{}') as Partial<State>
    return { failures: Number(v.failures) || 0, lockedUntil: Number(v.lockedUntil) || 0 }
  } catch {
    return { failures: 0, lockedUntil: 0 }
  }
}

/** Seconds left before another attempt is allowed (0 = go ahead). */
export function secondsUntilAllowed(store: ThrottleStore, nowMs: number): number {
  return Math.max(0, Math.ceil((read(store).lockedUntil - nowMs) / 1000))
}

export function recordFailure(store: ThrottleStore, nowMs: number): number {
  const failures = read(store).failures + 1
  const over = failures - FREE_ATTEMPTS
  const lockSeconds = over >= 0 ? Math.min(MAX_LOCK_SECONDS, BASE_LOCK_SECONDS * 2 ** over) : 0
  store.setItem(KEY, JSON.stringify({ failures, lockedUntil: lockSeconds ? nowMs + lockSeconds * 1000 : 0 }))
  return lockSeconds
}

export function recordSuccess(store: ThrottleStore): void {
  store.removeItem(KEY)
}
