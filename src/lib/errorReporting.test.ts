import { describe, expect, it } from 'vitest'
import { shouldSend } from './errorReporting'

describe('shouldSend', () => {
  it('sends a new error, skips the same one within a minute, and sends it again after', () => {
    const seen = new Map<string, number>()
    expect(shouldSend('a', 0, seen, 0)).toBe(true)
    seen.set('a', 0)
    expect(shouldSend('a', 30_000, seen, 1)).toBe(false)
    expect(shouldSend('a', 61_000, seen, 1)).toBe(true)
    expect(shouldSend('b', 30_000, seen, 1)).toBe(true)
  })
  it('stops after 10 reports in one page load, whatever the error', () => {
    expect(shouldSend('z', 0, new Map(), 10)).toBe(false)
  })
})
