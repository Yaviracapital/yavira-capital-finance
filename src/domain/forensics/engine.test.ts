import { describe, expect, it } from 'vitest'
import { finaliseReports, forensicPdf, forensicTx, fxBadDate, fxChecks, fxParty, fxRefDate, fxVerdict, isoToMs, parseCsv, rowsFromPdfLines, statementFromRows, fx, type DocumentReport, type PdfItem, type Tx } from './engine'
import { cleanRows, doctoredCsv, neftUtr, toCsv } from './testStatements'

const TODAY = isoToMs('2026-12-20')
const run = (csv: string) => { const { tx, badDates } = statementFromRows(parseCsv(csv)); return { tx, ...forensicTx(tx, badDates, TODAY) } }
const titles = (f: { title: string }[]) => f.map((x) => x.title)
const tx = (date: string, narration: string, debit: number, credit: number, balance: number | null = null, ref = ''): Tx =>
  ({ date: isoToMs(date), narration, debit: debit * 100, credit: credit * 100, balance: balance == null ? null : balance * 100, ref })

describe('helpers', () => {
  it('spots dates that do not exist, and accepts real ones', () => {
    expect([fxBadDate('31/06/2026'), fxBadDate('29-Feb-25'), fxBadDate('30/06/2026'), fxBadDate('29-Feb-24'), fxBadDate('hello')]).toEqual([true, true, false, false, false])
  })
  it('decodes NEFT, RTGS and IMPS references to their processing date', () => {
    expect(fxRefDate(`NEFT ${neftUtr('2026-02-14', 1)}`, isoToMs('2026-02-14'))?.[0]).toBe(isoToMs('2026-02-14'))
    expect(fxRefDate('RTGS HDFCR520260214123456', isoToMs('2026-03-01'))?.[0]).toBe(isoToMs('2026-02-14'))
    expect(fxRefDate('IMPS P2A 604512345678', isoToMs('2026-02-15'))?.[0]).toBe(isoToMs('2026-02-14'))
    expect(fxRefDate('IMPS-like 604512345678 without the word', isoToMs('2026-02-15'))).toBeNull()
  })
  it('reduces a narration to its counterparty', () => {
    expect(fxParty('NEFT CR SBIN0001234 RAMESH KUMAR TRADERS PVT LTD')).toBe('RAMESH KUMAR TRADERS')
  })
  it('maps levels to checks: high = P1, medium = P2, low = report only', () => {
    const r: DocumentReport = { filename: 'a.pdf', kind: 'bank_statement', verdict: 'Serious risk', findings: [fx('high', 'x'), fx('medium', 'y'), fx('low', 'z')] }
    expect(fxChecks([r])).toEqual([['P1', 'a.pdf: x'], ['P2', 'a.pdf: y']])
  })
  it('verdicts: alteration > serious risk > needs explanation > no issue', () => {
    expect(fxVerdict([fx('high', 'Running balance does not add up on 3 entries')])).toBe('Signs of alteration')
    expect(fxVerdict([fx('high', '2 EMI / NACH / ECS bounces')])).toBe('Serious risk')
    expect(fxVerdict([fx('medium', 'anything')])).toBe('Needs explanation')
    expect(fxVerdict([fx('low', 'anything')])).toBe('No issue found')
  })
})

describe('bank statement checks (spec section 5 cases)', () => {
  it('clean statement: "Serious risk" from the 2 real NACH bounces only, no alteration', () => {
    const r = run(toCsv(cleanRows({ bounces: true })))
    expect(titles(r.findings)).toEqual(['2 EMI / NACH / ECS bounces'])
    expect(r.findings[0]).toMatchObject({ level: 'high', type: 'risk' })
    expect(fxVerdict(r.findings)).toBe('Serious risk')
    expect(r.stats).toMatchObject({ balance_breaks: 0, duplicate_refs: 0, refs_off: 0, bounce_charges: 2 })
    expect(r.stats.refs_checked).toBe(6)
  })

  it('clean statement without bounces: no issue found', () => {
    expect(fxVerdict(run(toCsv(cleanRows())).findings)).toBe('No issue found')
  })

  it('doctored statement: signs of alteration, with every planted problem found', () => {
    const r = run(doctoredCsv())
    const t = titles(r.findings)
    expect(fxVerdict(r.findings)).toBe('Signs of alteration')
    expect(t).toContain('Running balance does not add up on 8 entries')
    expect(t).toContain('1 entry has a date that does not exist')
    expect(t).toContain('1 entry is dated in the future')
    expect(t).toContain('4 entries repeat a bank reference used earlier')
    expect(t.find((x) => x.startsWith('Round-tripping: ₹3,50,000'))).toBeTruthy()
    expect(r.stats.round_trip_pct).toBeGreaterThan(20)
    expect(r.findings.find((f) => f.title.startsWith('Running balance'))?.examples[0]).toMatch(/printed ₹.*should be ₹.*off by ₹7,500/)
  })

  it('a debit and credit sharing a reference for the same amount (a reversal) is not a repeat', () => {
    const r = forensicTx([tx('2026-05-01', 'NEFT DR X', 500, 0, 9500, 'UTR123456'), tx('2026-05-02', 'NEFT CR X', 0, 500, 10000, 'UTR123456'),
      tx('2026-05-03', 'A', 10, 0, 9990, 'UTR999999'), tx('2026-05-04', 'B', 20, 0, 9970, 'UTR999999'), tx('2026-05-05', 'C', 30, 0, 9940, 'UTR999999'), tx('2026-05-06', 'D', 40, 0, 9900, 'UTR999999')], [], TODAY)
    expect(r.stats.duplicate_refs).toBe(3)
    expect(titles(r.findings)).toEqual(['3 entries repeat a bank reference used earlier'])
  })

  it('references that point to other dates (5 checked, 3 off) are high', () => {
    const rows = [0, 1, 2, 3, 4].map((k) => tx(`2026-05-1${k}`, `NEFT CR ${neftUtr(k < 3 ? '2026-01-10' : `2026-05-1${k}`, k)} PAYER`, 0, 100))
    const r = forensicTx(rows, [], TODAY)
    expect(r.stats).toMatchObject({ refs_checked: 5, refs_off: 3 })
    expect(r.findings[0]).toMatchObject({ level: 'high', title: '3 of 5 NEFT / RTGS / IMPS references carry a different date' })
  })

  it('cash just under ₹50,000, chit funds and bounce charges with no bounce are each flagged', () => {
    const rows: Tx[] = [
      ...['2026-04-02', '2026-04-09', '2026-04-16'].map((d) => tx(d, 'BY CASH DEPOSIT CDM', 0, 49500)),
      ...['2026-04-10', '2026-05-10', '2026-06-10'].map((d) => tx(d, 'NEFT DR SRI LAKSHMI CHITS', 5000, 0)),
      tx('2026-06-20', 'ECS RETURN CHARGES', 295, 0),
    ]
    const t = titles(forensicTx(rows, [], TODAY).findings)
    expect(t).toEqual(['1 bounce / return charge without the bounced entry', '3 cash deposits just under ₹50,000', 'Regular payments to 1 chit fund / financier'])
  })

  it('credits jumping in the last month and a closing balance far above normal', () => {
    const rows: Tx[] = []
    let bal = 10000
    for (let m = 1; m <= 5; m++) { bal += 20000; rows.push(tx(`2026-0${m}-01`, 'SALARY', 0, 20000, bal)); bal -= 18000; rows.push(tx(`2026-0${m}-10`, 'SPEND', 18000, 0, bal)) }
    bal += 900000; rows.push(tx('2026-05-25', 'NEFT CR UNKNOWN PARTY', 0, 900000, bal))
    const t = titles(forensicTx(rows, [], TODAY).findings)
    expect(t).toEqual(['Credits jump in the last month before applying', 'Closing balance far above normal'])
  })

  it('own-account transfers are flagged once the borrower name is known', () => {
    const rows = [tx('2026-05-01', 'NEFT CR RAMESH KUMAR SBI', 0, 30000), tx('2026-05-02', 'NEFT CR CLIENT ONE', 0, 70000)]
    const base = forensicTx(rows, [], TODAY)
    const rep: DocumentReport = { filename: 's.csv', kind: 'bank_statement', verdict: fxVerdict(base.findings), findings: base.findings, stats: base.stats }
    const [out] = finaliseReports([rep], ['Ramesh Kumar'])
    expect(out.findings.map((f) => f.title)).toEqual(['Own-account transfers: 30% of credits'])
    expect(out.verdict).toBe('Needs explanation')
    expect(out.stats).toBeUndefined()
    expect(finaliseReports([rep], ['Suresh Babu'])[0].findings).toHaveLength(0)
  })

  it('reads amounts exactly (paise), including Dr/Cr suffixes and brackets', () => {
    const { tx: t } = statementFromRows([['Date', 'Narration', 'Debit', 'Credit', 'Balance'], ['01/04/2026', 'x', '1,234.56', '', '10,000.10 Cr'], ['02/04/2026', 'y', '', '0.10', '(5.00)']])
    expect(t.map((x) => [x.debit, x.credit, x.balance])).toEqual([[123456, 0, 1000010], [0, 10, -500]])
  })
})

describe('PDF statement reader', () => {
  const item = (s: string, x: number) => ({ s, x, w: s.length * 5 })
  const line = (...parts: [string, number][]) => ({ items: parts.map(([s, x]) => item(s, x)), text: parts.map(([s]) => s).join(' ') })
  it('matches amounts to the Debit / Credit / Balance columns by position', () => {
    const lines = [line(['Date', 10], ['Narration', 80], ['Debit', 300], ['Credit', 380], ['Balance', 460]),
      line(['01/04/2026', 10], ['SALARY', 80], ['50,000.00', 360], ['70,000.00', 440]),
      line(['03/04/2026', 10], ['RENT', 80], ['12,000.00', 280], ['58,000.00', 440]),
      line(['continued narration', 80])]
    const rows = rowsFromPdfLines(lines)
    expect(rows.slice(1)).toEqual([['01/04/2026', 'SALARY', 0, 50000, 70000], ['03/04/2026', 'RENT continued narration', 12000, 0, 58000]])
  })
})

describe('PDF file checks', () => {
  const words = (font: string, y: number, n: number): PdfItem[] => Array.from({ length: n }, (_, k) => ({ s: 'NARRATION', x: k * 60, y, w: 50, h: 8, font }))
  const raw = (s: string) => new TextEncoder().encode(s)
  it('editing program on an official document is high; on another document medium', () => {
    expect(forensicPdf({ Producer: 'iLovePDF' }, raw('%%EOF'), [], 'bank_statement', null)[0]).toMatchObject({ level: 'high', title: 'Made or edited with an editing program' })
    expect(forensicPdf({ Creator: 'Microsoft® Word 2019' }, raw('%%EOF'), [], 'other', null)[0].level).toBe('medium')
    expect(forensicPdf({ Producer: 'Microsoft: Print To PDF' }, raw('%%EOF'), [], 'cibil', null)[0]).toMatchObject({ level: 'low', title: 'Printed to PDF, not the original download' })
  })
  it('re-saved, extra revisions (allowing one for a signature) and mixed page sizes', () => {
    const f = forensicPdf({ CreationDate: "D:20260101100000+05'30'", ModDate: "D:20260110100000+05'30'" }, raw('%%EOF x %%EOF y %%EOF'), [], 'bank_statement', ['595×842', '612×792'])
    expect(titles(f)).toEqual(['Saved again after it was made', 'File has 2 later revisions saved on top', 'Pages are different sizes'])
    expect(f[0].detail).toContain('(9 days later)')
    expect(titles(forensicPdf({}, raw('%%EOF /ByteRange %%EOF'), [], 'bank_statement', null))).toEqual([])
  })
  it('text typed over other text, and figures in a font used nowhere else', () => {
    const items = [...words('F1', 700, 40),
      { s: '12,500.00', x: 400, y: 500, w: 45, h: 8, font: 'F1' }, { s: '15,000.00', x: 402, y: 500, w: 45, h: 8, font: 'F1' },
      { s: '3,100.00', x: 400, y: 480, w: 40, h: 8, font: 'F1' }, { s: '8,100.00', x: 401, y: 480, w: 40, h: 8, font: 'F1' },
      { s: '99', x: 100, y: 300, w: 10, h: 8, font: 'F9' }]
    const f = forensicPdf({}, raw('%%EOF'), [{ items }], 'bank_statement', null)
    expect(titles(f)).toEqual(['Text written on top of other text', 'Figures in a font used nowhere else on the page'])
    expect(f.every((x) => x.level === 'high' && x.type === 'authenticity')).toBe(true)
  })
})
