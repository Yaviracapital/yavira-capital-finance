import { describe, expect, it } from 'vitest'
import { BASE_LOCK_SECONDS, FREE_ATTEMPTS, MAX_LOCK_SECONDS, recordFailure, recordSuccess, secondsUntilAllowed, type ThrottleStore } from './loginThrottle'

const memory = (): ThrottleStore => { const m = new Map<string, string>(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) } }

describe('login throttle', () => {
  it('allows the first five failures without any wait', () => {
    const s = memory()
    for (let i = 0; i < FREE_ATTEMPTS - 1; i++) expect(recordFailure(s, 0)).toBe(0)
    expect(secondsUntilAllowed(s, 0)).toBe(0)
  })
  it('locks for 30 s on the fifth failure, then doubles, and counts the wait down', () => {
    const s = memory()
    for (let i = 0; i < FREE_ATTEMPTS - 1; i++) recordFailure(s, 0)
    expect(recordFailure(s, 1000)).toBe(BASE_LOCK_SECONDS)
    expect(secondsUntilAllowed(s, 1000)).toBe(30)
    expect(secondsUntilAllowed(s, 11_000)).toBe(20)
    expect(secondsUntilAllowed(s, 31_000)).toBe(0)
    expect(recordFailure(s, 31_000)).toBe(60)
    expect(recordFailure(s, 100_000)).toBe(120)
  })
  it('never waits longer than 15 minutes', () => {
    const s = memory()
    let last = 0
    for (let i = 0; i < 30; i++) last = recordFailure(s, 0)
    expect(last).toBe(MAX_LOCK_SECONDS)
  })
  it('a successful sign-in clears everything; corrupt storage is treated as clean', () => {
    const s = memory()
    for (let i = 0; i < 8; i++) recordFailure(s, 0)
    recordSuccess(s)
    expect(secondsUntilAllowed(s, 0)).toBe(0)
    expect(recordFailure(s, 0)).toBe(0)
    s.setItem('yavira-finance:login-throttle', '{not json')
    expect(secondsUntilAllowed(s, 0)).toBe(0)
  })
})
