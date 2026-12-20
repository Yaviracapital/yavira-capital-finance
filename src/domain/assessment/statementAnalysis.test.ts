import { describe, expect, it } from 'vitest'
import { parseCsv, statementFromRows } from '../forensics/engine'
import { cleanRows, toCsv } from '../forensics/testStatements'
import { analyseStatement, paiseToMoney } from './statementAnalysis'

const read = (csv: string) => statementFromRows(parseCsv(csv)).tx

describe('analyseStatement', () => {
  it('works out the monthly table, bounces, balances and main payer of an ordinary account', () => {
    const a = analyseStatement('sbi.csv', read(toCsv(cleanRows({ bounces: true }))))!
    expect(a.entries).toBe(46) // 7 entries a month for 6 months, plus 2 returned EMIs and their 2 charges
    expect(a.months.map((m) => m.month)).toEqual(['2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09'])
    // 6 salaries of ₹52,000 plus two returned EMIs of ₹8,400 credited back.
    expect(a.totals.credits).toBe(32_880_000)
    expect(a.months[2]).toMatchObject({ month: '2026-06', credits: 6_040_000, bounces: 1, emiOut: 840_000 })
    expect(a.bounces).toEqual({ total: 2, emi: 2, cheque: 0, charges: 2 })
    expect(a.avgMonthlyCredits).toBe(5_480_000)
    expect(a.cashSharePct).toBe(0)
    expect(a.topPayers[0].name).toMatch(/ACME TOOLS/)
    expect(a.top3PayerSharePct).toBeGreaterThan(90)
    expect(a.minBalance).not.toBeNull()
    expect(a.months.every((m) => m.closing != null)).toBe(true)
  })

  it('counts cash deposits and money to finance companies', () => {
    const rows = cleanRows()
    let bal = rows[rows.length - 1].balance as number
    const extra = [
      { d: '30/09/2026', n: 'BY CASH DEPOSIT BRANCH', dr: 0, cr: 20000 },
      { d: '30/09/2026', n: 'NEFT DR SRI LAKSHMI CHIT FUNDS', dr: 10000, cr: 0 },
    ].map((e, i) => { bal += e.cr - e.dr; return { date: e.d, narration: e.n, ref: `X${i}0000001`, debit: e.dr ? e.dr.toFixed(2) : '', credit: e.cr ? e.cr.toFixed(2) : '', balance: bal.toFixed(2) } })
    const a = analyseStatement('x.csv', read(toCsv(rows, extra)))!
    expect(a.totals.cashIn).toBe(2_000_000)
    expect(a.cashSharePct).toBeCloseTo(6.0, 0)
    expect(a.financeFlows.map((f) => f.amount)).toEqual([1_000_000])
  })

  it('returns null for an empty statement', () => {
    expect(analyseStatement('none.csv', [])).toBeNull()
  })
})

describe('paiseToMoney', () => {
  it('is exact for any whole number of paise', () => {
    expect(paiseToMoney(123456)).toBe('1234.56')
    expect(paiseToMoney(5)).toBe('0.05')
    expect(paiseToMoney(-750000)).toBe('-7500.00')
    expect(paiseToMoney(0)).toBe('0.00')
  })
})
