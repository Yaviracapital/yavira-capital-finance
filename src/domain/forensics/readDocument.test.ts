// End to end through the real pdf.js (Node build): PDFs made with pdf-lib, then checked exactly as the browser checks an upload.
import { describe, expect, it } from 'vitest'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { checkDocument, type PdfJsLike } from './readDocument'
import { finaliseReports, isoToMs } from './engine'
import { cleanRows, dmy, doctoredCsv, toCsv } from './testStatements'

const TODAY = isoToMs('2026-12-20')
const lib = async () => (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfJsLike
const opts = { lib, passwords: [], today: TODAY }
const titles = (r: { findings: { title: string }[] }) => r.findings.map((f) => f.title)

/** A one-or-two-page statement PDF laid out in columns, like a bank download. */
async function statementPdf(o: { producer?: string; overtype?: boolean; mixedSizes?: boolean; editBalance?: boolean } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  doc.setTitle('Statement of account')
  if (o.producer) doc.setProducer(o.producer)
  const rows = cleanRows().slice(0, 30)
  if (o.editBalance) (rows[10].balance as number) += 9000
  const pageFor = (i: number) => (i < 15 ? 0 : 1)
  const pages = [doc.addPage([595, 842]), doc.addPage(o.mixedSizes ? [612, 792] : [595, 842])]
  const right = (p: (typeof pages)[number], s: string, xRight: number, y: number) => p.drawText(s, { x: xRight - font.widthOfTextAtSize(s, 8), y, size: 8, font })
  for (const p of pages) {
    p.drawText('STATEMENT OF ACCOUNT  RAMESH KUMAR  A/C 0012345', { x: 30, y: 800, size: 10, font })
    p.drawText('Date', { x: 30, y: 760, size: 8, font }); p.drawText('Narration', { x: 90, y: 760, size: 8, font })
    right(p, 'Debit', 380, 760); right(p, 'Credit', 460, 760); right(p, 'Balance', 560, 760)
  }
  rows.forEach((r, i) => {
    const p = pages[pageFor(i)], y = 740 - (i % 15) * 20
    p.drawText(dmy(r.date), { x: 30, y, size: 8, font }); p.drawText(r.narration.slice(0, 40), { x: 90, y, size: 8, font })
    if (r.debit) right(p, r.debit.toFixed(2), 380, y)
    if (r.credit) right(p, r.credit.toFixed(2), 460, y)
    right(p, (r.balance as number).toFixed(2), 560, y)
  })
  // typed over the last two printed balances on page 1 (the check compares each item with the next 40 drawn, as the Credit Desk does)
  if (o.overtype) for (const y of [480, 460]) right(pages[0], '99,999.00', 562, y)
  return doc.save({ useObjectStreams: false })
}
const file = (name: string, bytes: Uint8Array) => ({ name, bytes })

describe('checking uploaded files', () => {
  it('a clean bank PDF: statement read from the columns, no issue found', async () => {
    const r = await checkDocument(file('hdfc_statement.pdf', await statementPdf()), opts)
    expect(r.kind).toBe('bank_statement')
    expect(r.statementSummary).toBe('30 entries, 01 Apr 2026 to 03 Aug 2026')
    expect(r.findings).toEqual([])
    expect(r.verdict).toBe('No issue found')
  })

  it('an edited PDF: editing program, later revision, overtyped figures, a broken balance and mixed page sizes', async () => {
    const bytes = await statementPdf({ producer: 'iLovePDF', overtype: true, mixedSizes: true, editBalance: true })
    const resaved = new Uint8Array([...bytes, ...new TextEncoder().encode('\n% incremental update\n%%EOF\n')])
    const r = await checkDocument(file('statement.pdf', resaved), opts)
    expect(titles(r)).toEqual(expect.arrayContaining(['Made or edited with an editing program', 'File has 1 later revision saved on top', 'Pages are different sizes',
      'Text written on top of other text', 'Running balance does not add up on 4 entries'])) // 2 from the edited balance, 2 from the overtyped ones
    expect(r.verdict).toBe('Signs of alteration')
  })

  it('CSV statements are read; the doctored copy shows signs of alteration', async () => {
    const enc = (s: string) => new TextEncoder().encode(s)
    const clean = await checkDocument(file('stmt.csv', enc(toCsv(cleanRows()))), opts)
    expect(clean).toMatchObject({ kind: 'bank_statement', verdict: 'No issue found' })
    const bad = await checkDocument(file('stmt.csv', enc(doctoredCsv())), opts)
    expect(bad.verdict).toBe('Signs of alteration')
  })

  it('a non-statement PDF gets only the file checks, with the kind the person chose', async () => {
    const doc = await PDFDocument.create(); doc.addPage().drawText('INCOME TAX RETURN ACKNOWLEDGEMENT', { x: 50, y: 700 }); doc.setProducer('Microsoft Word')
    const r = await checkDocument(file('itr.pdf', await doc.save()), opts)
    expect(r.kind).toBe('itr')
    expect(titles(r)).toEqual(['Made or edited with an editing program'])
    expect(r.findings[0].level).toBe('high')
    const asOther = await checkDocument(file('itr.pdf', await doc.save()), { ...opts, kind: 'other' })
    expect(asOther.findings[0].level).toBe('medium')
  })

  it('files that cannot be checked say why, and never throw', async () => {
    expect(await checkDocument(file('stmt.xls', new Uint8Array([1, 2])), opts)).toMatchObject({ verdict: 'Not checked', note: expect.stringContaining('save it as CSV') })
    expect(await checkDocument(file('photo.jpg', new Uint8Array([1])), opts)).toMatchObject({ verdict: 'Not checked' })
    expect(await checkDocument(file('broken.pdf', new TextEncoder().encode('not a pdf')), opts)).toMatchObject({ verdict: 'Not checked', note: expect.stringContaining('could not be opened') })
    expect(await checkDocument(file('stmt.csv', new TextEncoder().encode('a,b\n1,2')), opts)).toMatchObject({ verdict: 'Not checked', note: expect.stringContaining('header row') })
  })

  it('finalising drops the working stats and keeps "Not checked"', async () => {
    const r = await checkDocument(file('stmt.csv', new TextEncoder().encode(toCsv(cleanRows()))), opts)
    expect(r.stats).toBeTruthy()
    const n = await checkDocument(file('x.jpg', new Uint8Array([1])), opts)
    const out = finaliseReports([r, n], ['Ramesh Kumar'])
    expect(out[0].stats).toBeUndefined()
    expect(out[1].verdict).toBe('Not checked')
  })
})
