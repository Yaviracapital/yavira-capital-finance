import { describe, expect, it } from 'vitest'
import { generateFallbackReportFilename, generateReportFilename, sanitizeFilenamePart, sanitizeLoanId } from './reportFilename'

describe('sanitizeFilenamePart', () => {
  it('matches every example from the spec exactly', () => {
    expect(sanitizeFilenamePart('Ravi Kumar')).toBe('RaviKumar')
    expect(sanitizeFilenamePart('Ravi Kumar.')).toBe('RaviKumar')
    expect(sanitizeFilenamePart('Ravi/Kumar')).toBe('RaviKumar')
    expect(sanitizeFilenamePart('Ravi & Kumar')).toBe('RaviKumar')
    expect(sanitizeFilenamePart('Suresh & Sons')).toBe('SureshSons')
  })

  it('strips every disallowed filesystem character', () => {
    expect(sanitizeFilenamePart('a/b\\c:d*e?f"g<h>i|j')).toBe('abcdefghij')
  })

  it('falls back when nothing alphanumeric survives', () => {
    expect(sanitizeFilenamePart('...')).toBe('Unknown')
    expect(sanitizeFilenamePart('')).toBe('Unknown')
    expect(sanitizeFilenamePart(null)).toBe('Unknown')
  })
})

describe('sanitizeLoanId', () => {
  it('keeps the hyphen in a loan code', () => {
    expect(sanitizeLoanId('LN-000123')).toBe('LN-000123')
    expect(sanitizeLoanId('LOAN-000045')).toBe('LOAN-000045')
  })
})

describe('generateReportFilename', () => {
  it('matches the spec examples exactly', () => {
    expect(generateReportFilename('LN-000123', 'Ravi Kumar', 'Loan Report', 'pdf')).toBe('LN-000123_RaviKumar_LoanReport.pdf')
    expect(generateReportFilename('LN-000456', 'Suresh & Sons', 'Repayment Schedule', 'pdf')).toBe('LN-000456_SureshSons_RepaymentSchedule.pdf')
    expect(generateReportFilename('LN-000123', 'Ravi Kumar', 'Repayment Report', 'pdf')).toBe('LN-000123_RaviKumar_RepaymentReport.pdf')
    expect(generateReportFilename('LN-000123', 'Ravi Kumar', 'Loan Statement', 'pdf')).toBe('LN-000123_RaviKumar_LoanStatement.pdf')
    expect(generateReportFilename('LN-000123', 'Ravi Kumar', 'Loan Ledger', 'pdf')).toBe('LN-000123_RaviKumar_LoanLedger.pdf')
  })
})

describe('generateFallbackReportFilename', () => {
  it('appends _Report when the name does not already end with it', () => {
    expect(generateFallbackReportFilename('Capital Ledger', 'pdf')).toBe('CapitalLedger_Report.pdf')
    expect(generateFallbackReportFilename('Partner Investment Statement', 'pdf')).toBe('PartnerInvestmentStatement_Report.pdf')
  })

  it('does not double "Report" when the name already ends with it', () => {
    expect(generateFallbackReportFilename('Loan Report', 'pdf')).toBe('LoanReport.pdf')
    expect(generateFallbackReportFilename('Collection Report', 'pdf')).toBe('CollectionReport.pdf')
  })
})
