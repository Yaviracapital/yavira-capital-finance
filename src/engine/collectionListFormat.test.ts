import { describe, expect, it } from 'vitest'
import { buildDueRows, collectionListLine, formatShortAmount, fullMonthOf, orderForList, paddedOrdinal, type DueEntryInput, type DueRow } from './dueMessageEngine'
import { buildCollectionListMessage } from '../utils/whatsappShare'

// The 50 entries of the November sample the business supplied: [customer loan no., due day, repayment no., customer, amount shown].
const SAMPLE: [number, number, number, string, string, number][] = [
  [1, 4, 1, 'Elohim', '2L', 200000], [1, 6, 2, 'SreeAmman', '2L', 200000], [3, 6, 2, 'Infix', '2L', 200000], [7, 1, 3, 'Infix', '2.5L', 250000],
  [1, 9, 4, 'Studio 11', '1L', 100000], [1, 5, 4, 'Sana', '2.5L', 250000], [2, 2, 4, 'Sana', '2.5L', 250000], [1, 7, 4, 'Sam Steve', '2.25L', 225000],
  [1, 8, 5, 'Infix', '3.5L', 350000], [1, 7, 5, 'Fresh dairy', '1.5L', 150000], [5, 4, 5, 'Infix', '2.25L', 225000], [6, 3, 7, 'Infix', '2L', 200000],
  [1, 8, 7, 'Sam Steve', '2.25L', 225000], [1, 6, 8, 'Joy', '3,12,500', 312500], [4, 5, 8, 'Infix', '2.5L', 250000], [2, 8, 10, 'Infix', '3.5L', 350000],
  [1, 5, 11, 'Elohim', '2L', 200000], [1, 9, 11, 'Sam Steve', '2.25L', 225000], [3, 7, 12, 'Infix', '2L', 200000], [1, 8, 12, 'Fresh dairy', '1.5L', 150000],
  [1, 1, 12, 'Dharsha', '2.5L', 250000], [7, 2, 13, 'Infix', '2.5L', 250000], [1, 10, 14, 'Studio 11', '1L', 100000], [1, 7, 14, 'SreeAmman', '2L', 200000],
  [1, 10, 14, 'Sam Steve', '2.25L', 225000], [1, 9, 15, 'Infix', '3.5L', 350000], [5, 5, 15, 'Infix', '2.25L', 225000], [2, 2, 15, 'Elohim', '5L+20k', 520000],
  [6, 4, 17, 'Infix', '2L', 200000], [1, 6, 18, 'Sana', '2.5L', 250000], [4, 6, 18, 'Infix', '2.5L', 250000], [2, 3, 18, 'Sana', '2.5L', 250000],
  [1, 11, 18, 'Sam Steve', '2.25L', 225000], [1, 9, 19, 'Fresh dairy', '1.5L', 150000], [2, 9, 20, 'Infix', '3.5L', 350000], [1, 6, 21, 'Elohim', '2L', 200000],
  [1, 12, 21, 'Sam Steve', '2.25L', 225000], [3, 8, 22, 'Infix', '2L', 200000], [7, 3, 23, 'Infix', '2L', 200000], [1, 10, 25, 'Infix', '3.5L', 350000],
  [5, 6, 25, 'Infix', '2.25L', 225000], [1, 13, 25, 'Sam Steve', '2.25L', 225000], [1, 10, 26, 'Fresh dairy', '1.5L', 150000], [6, 5, 27, 'Infix', '2L', 200000],
  [1, 2, 27, 'Dharsha', '2.5L', 250000], [1, 7, 28, 'Joy', '3,12,500', 312500], [4, 7, 28, 'Infix', '2.5L', 250000], [1, 14, 28, 'Sam Steve', '2.25L', 225000],
  [2, 10, 30, 'Infix', '3.5L', 350000], [2, 3, 30, 'Elohim', '5L+20k', 520000],
]

function row(over: Partial<DueRow> & Pick<DueRow, 'loanOrdinal' | 'emiNumber' | 'customerShortName' | 'dueAmount' | 'dueDate'>): DueRow {
  return {
    id: Math.random().toString(36).slice(2), customerId: over.customerShortName, customerName: over.customerShortName, hasShortName: true, customerMobile: '', loanId: 'l', loanCode: 'LOAN-000001',
    emiCount: 52, bucket: 'upcoming', partial: false, ...over,
  }
}
const sampleRows = SAMPLE.map(([loan, day, emi, name, , amount]) =>
  row({ loanOrdinal: loan, emiNumber: emi, customerShortName: name, dueAmount: amount.toFixed(2), dueDate: `2026-11-${String(day).padStart(2, '0')}` }),
)

describe('amount shorthand', () => {
  it('reproduces every amount in the supplied sample', () => {
    for (const [, , , , shown, amount] of SAMPLE) expect(formatShortAmount(amount.toFixed(2))).toBe(shown)
  })
  it('other figures (whole thousands below a lakh as k, quarter lakhs as decimals, anything else in full)', () => {
    expect(['75000.00', '50000.00', '99999.00', '12345.00', '1250000.00', '2275000.00', '1000.00'].map(formatShortAmount)).toEqual(['75k', '50k', '99,999', '12,345', '12.5L', '22.75L', '1k'])
  })
})

describe('collection list line', () => {
  it('writes (loan no. / repayment no.) then the due date with its suffix', () => {
    expect([1, 2, 3, 4, 10, 11, 21, 22, 23, 30, 100].map(paddedOrdinal)).toEqual(['01st', '02nd', '03rd', '04th', '10th', '11th', '21st', '22nd', '23rd', '30th', '100th'])
    expect(collectionListLine(sampleRows[0], 0, false)).toBe('1.(01/01)04th - Elohim - 2L')
  })
  it('adds the short month after the date only when the period spans more than one month', () => {
    expect(collectionListLine(sampleRows[0], 0, true)).toBe('1.(01/01)04th Nov - Elohim - 2L')
  })
})

describe('the supplied November sample', () => {
  it('every one of the 50 sample entries is written in the new (loan/repayment)date nomenclature', () => {
    const text = buildCollectionListMessage(sampleRows, '2026-11-01', '2026-11-30', 'repayment')
    const written = text.split('\n').filter((l) => /^\d+\./.test(l)).map((l) => l.replace(/^\d+\./, ''))
    const expected = SAMPLE.map(([loan, day, emi, name, shown]) => `(${String(loan).padStart(2, '0')}/${String(emi).padStart(2, '0')})${paddedOrdinal(day)} - ${name} - ${shown}`)
    expect([...written].sort()).toEqual([...expected].sort())
    expect(written).toHaveLength(50)
  })

  it('titles a whole month by name, totals the amounts and numbers 1..50', () => {
    const text = buildCollectionListMessage(sampleRows, '2026-11-01', '2026-11-30')
    expect(text.split('\n')[0]).toBe('*Yavira Capital Finance – November 2026 Collection Due List*')
    expect(text.split('\n').filter((l) => /^\d+\./.test(l)).map((l) => Number(l.split('.')[0]))).toEqual(Array.from({ length: 50 }, (_, i) => i + 1))
    expect(text.endsWith('Total entries: 50\nTotal due amount: ₹1,21,90,000.00')).toBe(true)
  })

  it('default order is by repayment number; the date order switches it', () => {
    const byRepayment = orderForList(sampleRows, 'repayment').map((r) => r.emiNumber)
    expect(byRepayment).toEqual([...byRepayment].sort((a, b) => a - b))
    const byDate = orderForList(sampleRows, 'date').map((r) => r.dueDate)
    expect(byDate).toEqual([...byDate].sort())
  })

  it('a partial period gets a period title, an empty one says so', () => {
    expect(buildCollectionListMessage(sampleRows, '2026-11-01', '2026-11-15').split('\n')[0]).toContain('1st November 2026 to 15th November 2026 Collection Due List')
    expect(buildCollectionListMessage([], '2026-11-01', '2026-11-30')).toBe('No due entries for the selected period.')
    expect(fullMonthOf('2026-11-01', '2026-11-30')).toBe('2026-11')
    expect(fullMonthOf('2026-11-01', '2026-11-29')).toBeNull()
  })
})

describe('the supplied example line', () => {
  it('1.(01/01)04th - ELOHIM TRANSPORT - 2L: loan no. 01, repayment 01, due on the 4th; full name when there is no short name', () => {
    const entry = (shortName: string | null): DueEntryInput => ({
      installment: { id: 'i1', due_date: '2026-11-04', installment_number: 1, remaining_amount: '200000.00' },
      loan: { id: 'l1', loan_code: 'LOAN-000013', customer_id: 'c1', number_of_installments: 12 },
      customer: { id: 'c1', name: 'ELOHIM TRANSPORT', shortName, mobile: '9500742477' },
      bucket: 'upcoming',
      partial: false,
    })
    const ordinals = new Map([['l1', 1]])
    const [plain] = buildDueRows([entry(null)], ordinals)
    expect(collectionListLine(plain, 0, false)).toBe('1.(01/01)04th - ELOHIM TRANSPORT - 2L')
    const [short] = buildDueRows([entry('Elohim')], ordinals)
    expect(collectionListLine(short, 0, false)).toBe('1.(01/01)04th - Elohim - 2L')
  })
})
