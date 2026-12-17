import { describe, expect, it } from 'vitest'
import { nextReminder, buildReminderText, clockToMinutes, currentSlot, DEFAULT_REMINDER_SETTINGS as D, formatRupees, isDeadTokenError, localClock, openCollectionTasks, reminderSettingsProblems, roleReceivesReminders, slotTimes, taskStatus, taskTotals } from './reminders'
import type { CustomerRow, LoanInstallmentRow, LoanRow } from '../types/database.types'

// IST is UTC+5:30 and has no daylight saving: 08:00 IST = 02:30Z
const ist = (date: string, hhmm: string) => new Date(new Date(`${date}T${hhmm}:00Z`).getTime() - 330 * 60_000)

describe('reminder settings', () => {
  it('defaults are 08:00-20:00 hourly and valid', () => {
    expect(reminderSettingsProblems(D)).toEqual([])
    expect(slotTimes(D)).toEqual(['08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00', '20:00'])
  })
  it('rejects bad times, end before start and silly intervals', () => {
    expect(reminderSettingsProblems({ ...D, startTime: '8am' }).length).toBe(1)
    expect(reminderSettingsProblems({ ...D, startTime: '21:00', endTime: '20:00' }).length).toBe(1)
    expect(reminderSettingsProblems({ ...D, intervalMinutes: 5 }).length).toBe(1)
    expect(reminderSettingsProblems({ ...D, intervalMinutes: 61.5 }).length).toBe(1)
    expect(clockToMinutes('24:00')).toBeNull()
  })
})

describe('which slot is it (Asia/Kolkata)', () => {
  it('nothing before the first reminder, first slot at 08:00, hourly after', () => {
    expect(currentSlot(D, ist('2027-02-10', '07:59'))).toBeNull()
    expect(currentSlot(D, ist('2027-02-10', '08:00'))).toMatchObject({ index: 0, key: '2027-02-10_00' })
    expect(currentSlot(D, ist('2027-02-10', '08:29'))?.index).toBe(0)
    expect(currentSlot(D, ist('2027-02-10', '08:31'))).toBeNull() // too late to still be "the 8 o'clock reminder"
    expect(currentSlot(D, ist('2027-02-10', '09:00'))?.index).toBe(1)
    expect(currentSlot(D, ist('2027-02-10', '20:00'))?.index).toBe(12)
  })
  it('nothing after the last reminder (no overnight reminders), and the next day starts again at slot 0', () => {
    expect(currentSlot(D, ist('2027-02-10', '20:14'))?.index).toBe(12) // the 8 PM reminder, picked up by a slightly late poll
    expect(currentSlot(D, ist('2027-02-10', '20:30'))).toBeNull()
    expect(currentSlot(D, ist('2027-02-10', '23:45'))).toBeNull()
    expect(currentSlot(D, ist('2027-02-11', '03:00'))).toBeNull()
    expect(currentSlot(D, ist('2027-02-11', '08:05'))).toMatchObject({ index: 0, key: '2027-02-11_00' })
  })
  it('uses the Indian day, not the UTC day: 23:50 UTC is already tomorrow in India', () => {
    expect(localClock(new Date('2027-02-10T23:50:00Z'))).toEqual({ date: '2027-02-11', minutes: 5 * 60 + 20 })
  })
  it('honours a configured start time and interval; a slot after the end is never sent', () => {
    const s = { ...D, startTime: '08:30', endTime: '12:00', intervalMinutes: 90 }
    expect(slotTimes(s)).toEqual(['08:30', '10:00', '11:30'])
    expect(currentSlot(s, ist('2027-02-10', '08:29'))).toBeNull()
    expect(currentSlot(s, ist('2027-02-10', '10:10'))?.index).toBe(1)
    expect(currentSlot(s, ist('2027-02-10', '11:00'))).toBeNull() // between slots
    expect(currentSlot(s, ist('2027-02-10', '13:10'))).toBeNull()
  })
  it('is correct across a daylight-saving change in a zone that has one (wall-clock based)', () => {
    // New York springs forward on 2027-03-14: 08:00 local is 12:00Z before the change (EDT is not yet in force: EST = UTC-5 => 13:00Z) and 12:00Z after (EDT = UTC-4).
    expect(currentSlot(D, new Date('2027-03-13T13:00:00Z'), 'America/New_York')).toMatchObject({ date: '2027-03-13', index: 0 })
    expect(currentSlot(D, new Date('2027-03-14T12:00:00Z'), 'America/New_York')).toMatchObject({ date: '2027-03-14', index: 0 })
    expect(currentSlot(D, new Date('2027-03-14T11:59:00Z'), 'America/New_York')).toBeNull()
  })
  it('an invalid configuration yields no slot rather than a wrong one', () => {
    expect(currentSlot({ ...D, intervalMinutes: 0 }, ist('2027-02-10', '09:00'))).toBeNull()
  })
})

describe('next reminder', () => {
  it('is the next slot today, else the first slot tomorrow, else nothing when off', () => {
    expect(nextReminder(D, ist('2027-02-10', '07:00'))).toEqual({ date: '2027-02-10', time: '08:00', today: true })
    expect(nextReminder(D, ist('2027-02-10', '08:10'))).toEqual({ date: '2027-02-10', time: '09:00', today: true })
    expect(nextReminder(D, ist('2027-02-10', '20:10'))).toEqual({ date: '2027-02-11', time: '08:00', today: false })
    expect(nextReminder(D, ist('2027-02-28', '21:00'))?.date).toBe('2027-03-01')
    expect(nextReminder({ ...D, enabled: false }, ist('2027-02-10', '07:00'))).toBeNull()
  })
})

const loan = (over: Partial<LoanRow> = {}): LoanRow => ({ id: 'L1', loan_code: 'LOAN-000001', customer_id: 'C1', status: 'active', deleted_at: null, ...over }) as LoanRow
const cust = (over: Partial<CustomerRow> = {}): CustomerRow => ({ id: 'C1', name: 'Ravi', mobile: '9876543210', deleted_at: null, ...over }) as CustomerRow
const inst = (over: Partial<LoanInstallmentRow>): LoanInstallmentRow => ({ id: 'L1_1', loan_id: 'L1', installment_number: 1, due_date: '2027-02-10', installment_amount: '1000.00', amount_paid: '0.00', remaining_amount: '1000.00', status: 'unpaid', ...over }) as LoanInstallmentRow
const TODAY = '2027-02-10'

describe('task status', () => {
  it('pending, partially paid, overdue, completed', () => {
    expect(taskStatus(inst({}), TODAY)).toBe('pending')
    expect(taskStatus(inst({ amount_paid: '400.00', remaining_amount: '600.00', status: 'partial' }), TODAY)).toBe('partially_paid')
    expect(taskStatus(inst({ due_date: '2027-02-01' }), TODAY)).toBe('overdue')
    expect(taskStatus(inst({ due_date: '2027-02-01', amount_paid: '400.00', remaining_amount: '600.00', status: 'partial' }), TODAY)).toBe('overdue')
    expect(taskStatus(inst({ amount_paid: '1000.00', remaining_amount: '0.00', status: 'paid' }), TODAY)).toBe('completed')
  })
})

describe('open collection tasks', () => {
  const all = [
    inst({ id: 'a', due_date: '2027-02-10' }),
    inst({ id: 'b', due_date: '2027-02-05', amount_paid: '300.00', remaining_amount: '700.00', status: 'partial' }),
    inst({ id: 'c', due_date: '2027-02-11' }), // not due yet
    inst({ id: 'd', due_date: '2027-02-01', amount_paid: '1000.00', remaining_amount: '0.00', status: 'paid' }), // completed
  ]
  it('includes due-today and overdue unpaid/partly paid; excludes future and completed; a partial payment stays a task for what is still owed', () => {
    const t = openCollectionTasks(all, [loan()], [cust()], TODAY)
    expect(t.map((x) => x.id)).toEqual(['b', 'a'])
    expect(t[0]).toMatchObject({ status: 'overdue', partlyPaid: true, pendingAmount: '700.00', daysOverdue: 5, code: 'LOAN-000001-01' })
    expect(taskTotals(t)).toMatchObject({ count: 2, amount: '1700.00', overdueCount: 1, overdueAmount: '700.00', partlyPaidCount: 1 })
  })
  it('one completed task never hides another', () => {
    const t = openCollectionTasks([inst({ id: 'x', amount_paid: '1000.00', remaining_amount: '0.00', status: 'paid' }), inst({ id: 'y', installment_number: 2 })], [loan()], [cust()], TODAY)
    expect(t.map((x) => x.id)).toEqual(['y'])
  })
  it('skips cancelled, consolidated and deleted loans, deleted customers, imported history and tasks marked handled', () => {
    expect(openCollectionTasks(all, [loan({ status: 'consolidated' })], [cust()], TODAY)).toEqual([])
    expect(openCollectionTasks(all, [loan({ status: 'cancelled' })], [cust()], TODAY)).toEqual([])
    expect(openCollectionTasks(all, [loan({ deleted_at: '2027-01-01' })], [cust()], TODAY)).toEqual([])
    expect(openCollectionTasks(all, [loan()], [cust({ deleted_at: '2027-01-01' })], TODAY)).toEqual([])
    expect(openCollectionTasks(all, [loan()], [cust()], TODAY, new Set(['a'])).map((x) => x.id)).toEqual(['b'])
  })
})

describe('wording', () => {
  it('formats rupees with Indian grouping and paise only when present', () => {
    expect(formatRupees('25000.00')).toBe('₹25,000')
    expect(formatRupees('1234567.50')).toBe('₹12,34,567.50')
    expect(formatRupees('999')).toBe('₹999')
    expect(formatRupees('0.00')).toBe('₹0')
  })
  it('the notification matches the agreed text and exposes no customer details', () => {
    const t = buildReminderText([{ pendingAmount: '5000.00', loanCode: 'L-1', installmentNumber: 1 }, { pendingAmount: '20000.00', loanCode: 'L-2', installmentNumber: 4 }])
    expect(t.title).toBe('Yavira Capital – Pending Collection Reminder')
    expect(t.body).toBe('You have 2 pending collections.\nPending Amount: ₹25,000\nTap to view pending collection tasks.')
    const one = buildReminderText([{ pendingAmount: '2000.00', loanCode: 'LOAN-000012', installmentNumber: 3 }])
    expect(one.body).toBe('You have 1 pending collection.\nLOAN-000012, installment 3\nPending Amount: ₹2,000\nTap to view pending collection tasks.')
  })
})

describe('roles and tokens', () => {
  it('role switches apply per role', () => {
    const s = { ...D, notifyStaff: false }
    expect(roleReceivesReminders(s, 'Manager')).toBe(true)
    expect(roleReceivesReminders(s, 'Staff')).toBe(false)
    expect(roleReceivesReminders({ ...D, notifyAdmin: false }, 'DB_Admin')).toBe(false)
  })
  it('knows which push errors mean the token is dead forever', () => {
    expect(isDeadTokenError('messaging/registration-token-not-registered')).toBe(true)
    expect(isDeadTokenError('messaging/internal-error')).toBe(false)
    expect(isDeadTokenError(undefined)).toBe(false)
  })
})
