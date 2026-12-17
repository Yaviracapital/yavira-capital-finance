import { describe, expect, it } from 'vitest'
import { calendarSettingsProblems, DEFAULT_CALENDAR_SETTINGS as D, buildEventBody, EVENT_TITLE, isValidReminder, taskLink } from './calendarEvents'
import { eventHash, eventIdFor } from '../server/calendarIds'
import type { CollectionTask } from './reminders'
import { challengeFor, decryptToken, deriveKeys, encryptToken, signState, verifyState } from '../server/calendarCrypto'

const task: CollectionTask = { id: 'loan_x_i2', code: 'LOAN-000007-02', loanId: 'loan_x', loanCode: 'LOAN-000007', customerId: 'c1', customerCode: 'CUST-000003', customerName: 'Ravi Kumar', customerMobile: '9876543210', installmentNumber: 2, dueDate: '2027-02-10', installmentAmount: '2000.00', pendingAmount: '1500.00', paidAmount: '500.00', status: 'pending', partlyPaid: true, daysOverdue: 0 }
const input = { task, phase: 'open' as const, settings: D, appUrl: 'https://app.example/', ownerName: 'Asha', reminderMinutes: 30 as number | null, userId: 'u1' }

describe('calendar settings', () => {
  it('defaults are valid; bad values are described', () => {
    expect(calendarSettingsProblems(D)).toEqual([])
    expect(calendarSettingsProblems({ ...D, eventTime: '9am' })).toHaveLength(1)
    expect(calendarSettingsProblems({ ...D, lookaheadDays: -1 })).toHaveLength(1)
    expect(calendarSettingsProblems({ ...D, lookaheadDays: 61 })).toHaveLength(1)
    expect(calendarSettingsProblems({ ...D, eventMinutes: 5 })).toHaveLength(1)
    expect(calendarSettingsProblems({ ...D, eventTime: '23:40', eventMinutes: 30 })).toHaveLength(1)
    expect(calendarSettingsProblems({ ...D, completedPolicy: 'archive' as never })).toHaveLength(1)
  })
  it('only the listed reminder choices are accepted', () => {
    expect([null, 10, 30, 60, 120, 1440].every(isValidReminder)).toBe(true)
    expect([7, 0, -5, '30', undefined].some(isValidReminder)).toBe(false)
  })
})

describe('event identity', () => {
  it('is stable, valid for Google (a-v and 0-9, 5-1024 chars), different per task and per person', () => {
    const a = eventIdFor('t1', 'u1')
    expect(a).toBe(eventIdFor('t1', 'u1'))
    expect(a).toMatch(/^[a-v0-9]{5,1024}$/)
    expect(a).not.toBe(eventIdFor('t1', 'u2'))
    expect(a).not.toBe(eventIdFor('t2', 'u1'))
    expect(eventIdFor('t1', 'u1', 1)).not.toBe(a)
    expect(eventIdFor('t1', 'u1', 1)).toMatch(/^[a-v0-9]+$/)
  })
})

describe('event content', () => {
  it('has the agreed title, details, link and India-time start/end', () => {
    const e = buildEventBody(input)
    expect(e.summary).toBe(EVENT_TITLE)
    expect(e.summary).toBe('Yavira Capital – Customer Collection Due')
    expect(e.start).toEqual({ dateTime: '2027-02-10T09:00:00', timeZone: 'Asia/Kolkata' })
    expect(e.end).toEqual({ dateTime: '2027-02-10T09:30:00', timeZone: 'Asia/Kolkata' })
    for (const line of ['Customer: Ravi Kumar', 'Customer ID: CUST-000003', 'Loan reference: LOAN-000007', 'Installment number: 2', 'Due amount: ₹1,500 (installment ₹2,000, already paid ₹500)', 'Due date: 10 Feb 2027', 'Calendar of: Asha', 'Collection task ID: loan_x_i2 (LOAN-000007-02)', 'https://app.example/collections/pending?task=loan_x_i2']) expect(e.description, line).toContain(line)
    expect(e.reminders).toEqual({ useDefault: false, overrides: [{ method: 'popup', minutes: 30 }] })
    expect(buildEventBody({ ...input, reminderMinutes: null }).reminders.overrides).toEqual([])
  })
  it('never includes the customer\'s phone number, and invites nobody', () => {
    const e = buildEventBody(input) as Record<string, unknown>
    expect(JSON.stringify(e)).not.toContain('9876543210')
    expect(e.attendees).toBeUndefined()
    expect(e.visibility).toBe('private')
  })
  it('shows overdue, collected and settled states', () => {
    expect(buildEventBody({ ...input, task: { ...task, status: 'overdue', daysOverdue: 3 } }).description).toContain('OVERDUE by 3 days, partly paid')
    expect(buildEventBody({ ...input, task: { ...task, status: 'overdue', daysOverdue: 3 } }).colorId).toBe('11')
    const done = buildEventBody({ ...input, phase: 'collected' })
    expect(done.summary).toBe('✔ Collected – Yavira Capital – Customer Collection Due')
    expect(done.description).toContain('Due amount: ₹2,000')
    expect(buildEventBody({ ...input, phase: 'settled' }).summary).toMatch(/^✔ Settled/)
  })
  it('the hash changes with anything visible and with nothing else', () => {
    const h = eventHash(buildEventBody(input))
    expect(eventHash(buildEventBody(input))).toBe(h)
    expect(eventHash(buildEventBody({ ...input, task: { ...task, pendingAmount: '1000.00' } }))).not.toBe(h)
    expect(eventHash(buildEventBody({ ...input, task: { ...task, dueDate: '2027-02-11' } }))).not.toBe(h)
    expect(eventHash(buildEventBody({ ...input, reminderMinutes: 60 }))).not.toBe(h)
    expect(eventHash(buildEventBody({ ...input, settings: { ...D, eventTime: '10:00' } }))).not.toBe(h)
  })
  it('builds the deep link without a double slash', () => {
    expect(taskLink('https://a.b/', 'x y')).toBe('https://a.b/collections/pending?task=x%20y')
  })
})

describe('token crypto', () => {
  const keys = deriveKeys(Buffer.alloc(32, 7).toString('base64'))
  it('round-trips, is randomised, and is bound to the user', () => {
    const a = encryptToken(keys, 'u1', 'refresh-token-123')
    expect(a).not.toContain('refresh-token-123')
    expect(encryptToken(keys, 'u1', 'refresh-token-123')).not.toBe(a)
    expect(decryptToken(keys, 'u1', a)).toBe('refresh-token-123')
    expect(() => decryptToken(keys, 'u2', a)).toThrow()
    expect(() => decryptToken(deriveKeys(Buffer.alloc(32, 9).toString('base64')), 'u1', a)).toThrow()
    expect(() => decryptToken(keys, 'u1', a.slice(0, -3) + 'abc')).toThrow()
  })
  it('refuses a master secret that is too short', () => { expect(() => deriveKeys(Buffer.alloc(8).toString('base64'))).toThrow(/32/) })
  it('signs the OAuth state so it cannot be forged', () => {
    const s = signState(keys, 'nonce-1')
    expect(verifyState(keys, s)).toBe('nonce-1')
    expect(verifyState(keys, 'nonce-2.' + s.split('.')[1])).toBeNull()
    expect(verifyState(keys, 'nonce-1.AAAA')).toBeNull()
    expect(verifyState(deriveKeys(Buffer.alloc(32, 1).toString('base64')), s)).toBeNull()
    expect(verifyState(keys, 'nodot')).toBeNull()
  })
  it('PKCE challenge is the S256 of the verifier', () => {
    expect(challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM') // RFC 7636 appendix B
  })
})
