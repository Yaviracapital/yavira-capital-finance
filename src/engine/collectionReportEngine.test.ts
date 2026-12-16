import { describe, expect, it } from 'vitest'
import { buildCollectionReport, formatDueDayOrdinal, type ReportEntry, type ReportPayment } from './collectionReportEngine'
import { summarizeInstallments } from './collectionCalendarEngine'

const TODAY = '2026-10-28'

let n = 0
function entry(customerId: string, name: string, due: string, amount: number, paid = 0): ReportEntry {
  const id = `i${++n}`
  const fmt = (v: number) => v.toFixed(2)
  return {
    customerId,
    customerName: name,
    installment: {
      id,
      due_date: due,
      installment_amount: fmt(amount),
      amount_paid: fmt(paid),
      remaining_amount: fmt(amount - paid),
      status: paid >= amount ? 'paid' : 'unpaid',
    },
  }
}
const pay = (e: ReportEntry, amount: number, mode: ReportPayment['payment_mode']): ReportPayment => ({
  installment_id: e.installment.id,
  payment_amount: amount.toFixed(2),
  payment_mode: mode,
})

// The reference report this view was built from (October: 44 entries, 37 collected): ₹1,08,20,000 scheduled,
// ₹92,75,000 collected, ₹15,45,000 across 7 entries still to follow up.
function referenceMonth() {
  const entries: ReportEntry[] = []
  const payments: ReportPayment[] = []
  const paidEntry = (customer: string, due: string, amount: number, mode: ReportPayment['payment_mode']) => {
    const e = entry(customer, customer, due, amount, amount)
    entries.push(e)
    payments.push(pay(e, amount, mode))
  }
  // 30 RTGS payments = ₹75,25,000 (29 x ₹2,50,000 + 1 x ₹2,75,000); 5 cheques = ₹9,50,000; 2 cash = ₹8,00,000 -- the reference report's modes.
  for (let i = 0; i < 30; i++) paidEntry(`bt-${i}`, '2026-10-10', i === 0 ? 275_000 : 250_000, 'rtgs')
  for (let i = 0; i < 5; i++) paidEntry(`chq-${i}`, '2026-10-12', 190_000, 'cheque')
  for (let i = 0; i < 2; i++) paidEntry(`cash-${i}`, '2026-10-15', 400_000, 'cash')
  // 7 unpaid: Studio 11 three times (4th, 14th, 24th), then four single customers.
  for (const d of ['2026-10-04', '2026-10-14', '2026-10-24']) entries.push(entry('studio', 'Studio 11', d, 100_000))
  entries.push(entry('dairy', 'Fresh Dairy', '2026-10-29', 150_000))
  entries.push(entry('infix', 'Infix', '2026-10-30', 350_000))
  entries.push(entry('elohim', 'Elohim', '2026-10-30', 520_000))
  entries.push(entry('sam', 'Sam Steve', '2026-10-31', 225_000))
  return { entries, payments }
}

describe('buildCollectionReport -- the reference October report', () => {
  const { entries, payments } = referenceMonth()
  const report = buildCollectionReport(entries, payments, TODAY)

  it('reproduces the headline figures', () => {
    expect(report.totals.count).toBe(44)
    expect(report.totals.scheduled).toBe('10820000.00')
    expect(report.totals.collected).toBe('9275000.00')
    expect(report.totals.counts.collected).toBe(37)
    expect(report.notCollected).toBe('1545000.00')
    expect(report.notCollectedCount).toBe(7)
    expect(report.collectionRatePercent).toBe('85.72')
  })

  it('splits collected money by payment mode, in the form order, and the modes add up to the collected total', () => {
    expect(report.modes.map((m) => [m.label, m.payments, m.amount])).toEqual([
      ['Cash', 2, '800000.00'],
      ['Cheque', 5, '950000.00'],
      ['RTGS', 30, '7525000.00'],
    ])
    expect(report.modesTotal).toEqual({ payments: 37, amount: '9275000.00' })
    expect(report.notItemised).toBe('0.00')
  })

  it('lists each customer once with every unpaid due date, ordered by earliest due date', () => {
    expect(report.followUp.map((f) => [f.customerName, f.dueDates.map(formatDueDayOrdinal).join(', '), f.entryCount, f.amount])).toEqual([
      ['Studio 11', '04th, 14th, 24th', 3, '300000.00'],
      ['Fresh Dairy', '29th', 1, '150000.00'],
      ['Elohim', '30th', 1, '520000.00'],
      ['Infix', '30th', 1, '350000.00'],
      ['Sam Steve', '31st', 1, '225000.00'],
    ])
    expect(report.followUp.reduce((t, f) => t + Number(f.amount), 0)).toBe(Number(report.notCollected))
  })

  it('its totals are exactly the calendar summary cards (same summarizeInstallments)', () => {
    expect(report.totals).toEqual(summarizeInstallments(entries.map((e) => e.installment), TODAY))
    expect(Number(report.totals.collected) + Number(report.notCollected)).toBe(Number(report.totals.scheduled))
  })
})

describe('buildCollectionReport -- edge cases', () => {
  it('an empty month is all zeros, with a 0.00 rate and no division by zero', () => {
    const r = buildCollectionReport([], [], TODAY)
    expect(r).toMatchObject({ notCollected: '0.00', notCollectedCount: 0, collectionRatePercent: '0.00', modes: [], followUp: [], notItemised: '0.00' })
    expect(r.modesTotal).toEqual({ payments: 0, amount: '0.00' })
  })

  it('a part-paid instalment is not collected, and only its remaining balance is followed up', () => {
    const e = entry('c1', 'Part Payer', '2026-10-05', 25_000, 10_000)
    const r = buildCollectionReport([e], [pay(e, 10_000, 'cash')], TODAY)
    expect(r.totals.counts.collected).toBe(0)
    expect(r.notCollectedCount).toBe(1)
    expect(r.followUp).toEqual([{ customerId: 'c1', customerName: 'Part Payer', dueDates: ['2026-10-05'], entryCount: 1, amount: '15000.00' }])
    expect(r.collectionRatePercent).toBe('40.00')
  })

  it('two payments on one instalment are two payments in the mode table but still one collected instalment', () => {
    const e = entry('c1', 'Split Payer', '2026-10-05', 25_000, 25_000)
    const r = buildCollectionReport([e], [pay(e, 10_000, 'cash'), pay(e, 15_000, 'upi')], TODAY)
    expect(r.totals.counts.collected).toBe(1)
    expect(r.modes.map((m) => [m.label, m.payments, m.amount])).toEqual([['Cash', 1, '10000.00'], ['UPI', 1, '15000.00']])
  })

  it('collected money with no payment record behind it is shown as its own line so the table still adds up', () => {
    const e = entry('c1', 'Legacy', '2026-10-05', 25_000, 25_000)
    const r = buildCollectionReport([e], [], TODAY)
    expect(r.modes).toEqual([])
    expect(r.notItemised).toBe('25000.00')
  })

  it("ignores payment records that belong to other months' instalments", () => {
    const e = entry('c1', 'This Month', '2026-10-05', 25_000, 25_000)
    const r = buildCollectionReport([e], [pay(e, 25_000, 'cash'), { installment_id: 'someone-elses', payment_amount: '999999.00', payment_mode: 'cash' }], TODAY)
    expect(r.modesTotal).toEqual({ payments: 1, amount: '25000.00' })
  })

  it('rounds the collection rate to 2 decimals, half up', () => {
    const a = entry('c1', 'A', '2026-10-05', 3, 1) // 33.333...%
    expect(buildCollectionReport([a], [], TODAY).collectionRatePercent).toBe('33.33')
    const b = entry('c2', 'B', '2026-10-05', 8, 5) // 62.5%
    expect(buildCollectionReport([b], [], TODAY).collectionRatePercent).toBe('62.50')
  })
})

describe('formatDueDayOrdinal', () => {
  it.each([
    ['2026-10-01', '01st'], ['2026-10-02', '02nd'], ['2026-10-03', '03rd'], ['2026-10-04', '04th'],
    ['2026-10-11', '11th'], ['2026-10-12', '12th'], ['2026-10-13', '13th'], ['2026-10-21', '21st'],
    ['2026-10-22', '22nd'], ['2026-10-23', '23rd'], ['2026-10-30', '30th'], ['2026-10-31', '31st'],
  ])('%s -> %s', (iso, expected) => {
    expect(formatDueDayOrdinal(iso)).toBe(expected)
  })
})
