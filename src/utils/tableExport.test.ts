import { describe, expect, it } from 'vitest'
import { buildXlsx, compareKeys, sortKeyFromText, textToExportCell } from './tableExport'

describe('sortKeyFromText', () => {
  it('sorts currency text numerically, not alphabetically', () => {
    const keys = ['₹9,00,000.00', '₹1,27,50,000.00', '₹42.00'].map(sortKeyFromText)
    keys.sort((a, b) => compareKeys(a, b, 'asc'))
    expect(keys).toEqual([42, 900000, 12750000])
  })
  it('sorts dd/mm/yyyy chronologically', () => {
    const keys = ['01/08/2026', '15/07/2026', '01/07/2027'].map(sortKeyFromText)
    keys.sort((a, b) => compareKeys(a, b, 'asc'))
    expect(keys).toEqual([20260715, 20260801, 20270701])
  })
  it('keeps IDs as natural-order text and puts blanks last in both directions', () => {
    expect(compareKeys('LOAN-000010', 'LOAN-000009', 'asc')).toBeGreaterThan(0)
    expect(compareKeys('—', 'A', 'asc')).toBeGreaterThan(0)
    expect(compareKeys('—', 'A', 'desc')).toBeGreaterThan(0)
  })
})

describe('textToExportCell', () => {
  it('turns rupee text into numbers but leaves mobile numbers and IDs as text', () => {
    expect(textToExportCell('-₹42,25,000.00')).toBe(-4225000)
    expect(textToExportCell('9944505068')).toBe('9944505068')
    expect(textToExportCell('CUST-000001')).toBe('CUST-000001')
  })
})

describe('buildXlsx', () => {
  it('produces a zip (PK header) containing the worksheet', () => {
    const bytes = buildXlsx({ title: 'Customers', headers: ['ID', 'Amount'], rows: [['A & B', 12.5]] })
    expect(String.fromCharCode(bytes[0], bytes[1])).toBe('PK')
    expect(new TextDecoder().decode(bytes)).toContain('A &amp; B')
  })
})
