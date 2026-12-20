// Reads one uploaded file and runs the forensic checks on it (the Credit Desk's readFile + addForensic, without Claude transcription).
// pdf.js is passed in, so the same code runs in the browser (src/lib/pdfjs.ts) and in Node tests (pdfjs-dist legacy build).
// Files are read in memory only; nothing here stores or uploads them.
import { classify, forensicPdf, forensicTx, fx, fxVerdict, fmtD, parseCsv, rowsFromPdfLines, statementFromRows, type DocKind, type DocumentReport, type Finding, type PdfInfo, type PdfItem, type PdfLine } from './engine'

/** The slice of the pdf.js API used here (pdfjs-dist 4.x). */
export interface PdfJsLike {
  getDocument(src: { data: Uint8Array; password?: string; isEvalSupported?: boolean; useSystemFonts?: boolean; disableFontFace?: boolean }): { promise: Promise<PdfDoc> }
}
interface PdfDoc {
  numPages: number
  getMetadata(): Promise<{ info?: unknown }>
  getPage(n: number): Promise<{ getViewport(o: { scale: number }): { width: number; height: number }; getTextContent(): Promise<{ items: unknown[] }> }>
  destroy?(): Promise<void>
}
interface RawTextItem { str?: string; transform?: number[]; width?: number; height?: number; fontName?: string }

/** Pages read, as the Credit Desk does. */
export const MAX_PAGES = 40

export interface ReadPdf { info: PdfInfo; pages: { items: PdfItem[] }[]; sizes: string[]; lines: PdfLine[]; text: string; numPages: number }

export async function readPdf(lib: PdfJsLike, bytes: Uint8Array, passwords: string[] = []): Promise<ReadPdf> {
  let pdf: PdfDoc | null = null
  for (const pw of [undefined, ...passwords]) {
    try { pdf = await lib.getDocument({ data: bytes.slice(), password: pw, isEvalSupported: false, useSystemFonts: true, disableFontFace: true }).promise; break }
    catch (e) {
      if ((e as { name?: string })?.name !== 'PasswordException') throw new Error('This PDF could not be opened: ' + ((e as Error)?.message || String(e)))
    }
  }
  if (!pdf) throw new Error(passwords.length ? 'The PDF password did not work. Check it and try again.' : 'This PDF has a password. Type it in the password box and check again.')
  let info: PdfInfo = {}
  try { info = ((await pdf.getMetadata())?.info as PdfInfo) || {} } catch { /* metadata is optional */ }
  const pages: { items: PdfItem[] }[] = [], sizes: string[] = [], lines: PdfLine[] = []
  for (let p = 1; p <= Math.min(pdf.numPages, MAX_PAGES); p++) {
    const page = await pdf.getPage(p), v = page.getViewport({ scale: 1 })
    sizes.push(`${Math.round(v.width)}×${Math.round(v.height)}`)
    const tc = await page.getTextContent()
    const items: PdfItem[] = (tc.items as RawTextItem[]).filter((t) => t.str && t.str.trim()).map((t) => {
      const tr = t.transform || [1, 0, 0, 1, 0, 0]
      return { s: t.str as string, x: tr[4], y: tr[5], w: t.width || 0, h: Math.abs(t.height || tr[3]) || 8, font: t.fontName || '' }
    })
    pages.push({ items })
    // lines for the statement reader (pdfLines): group by baseline, left to right
    const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x)
    const rows: { y: number; items: PdfItem[] }[] = []
    for (const it of sorted) { const r = rows.find((r) => Math.abs(r.y - it.y) < 2.5); if (r) r.items.push(it); else rows.push({ y: it.y, items: [it] }) }
    rows.sort((a, b) => b.y - a.y)
    for (const r of rows) {
      r.items.sort((a, b) => a.x - b.x)
      let t = '', end: number | null = null
      for (const it of r.items) { if (end != null) t += it.x - end > 1 ? ' ' : ''; t += it.s; end = it.x + it.w }
      lines.push({ items: r.items.map((i) => ({ s: i.s, x: i.x, w: i.w })), text: t.replace(/\s+/g, ' ').trim() })
    }
  }
  const numPages = pdf.numPages
  await pdf.destroy?.()
  return { info, pages, sizes, lines, text: lines.map((l) => l.text).join('\n'), numPages }
}

export interface UploadedFile { name: string; bytes: Uint8Array }
export interface ReadOptions { lib: () => Promise<PdfJsLike>; passwords: string[]; today: number; kind?: DocKind | null }

const statementSummary = (n: number, from: number, to: number) => `${n} entr${n === 1 ? 'y' : 'ies'}, ${fmtD(from)} to ${fmtD(to)}`

/** Check one file. Never throws: a file that cannot be checked comes back as "Not checked" with the reason. */
export async function checkDocument(file: UploadedFile, opts: ReadOptions): Promise<DocumentReport> {
  const low = file.name.toLowerCase()
  const report = (kind: DocKind, findings: Finding[], extra: Partial<DocumentReport> = {}): DocumentReport => ({ filename: file.name, kind, findings, verdict: fxVerdict(findings), ...extra })
  const notChecked = (kind: DocKind, why: string): DocumentReport => ({ filename: file.name, kind, findings: [fx('low', 'Forensic checks could not run', why.slice(0, 160))], verdict: 'Not checked', note: why })
  try {
    if (/\.(csv|txt)$/.test(low)) {
      const kind = opts.kind ?? 'bank_statement'
      const { tx, badDates } = statementFromRows(parseCsv(new TextDecoder('utf-8').decode(file.bytes)))
      const { findings, stats } = forensicTx(tx, badDates, opts.today)
      return report(kind, findings, { stats, transactions: tx, statementSummary: statementSummary(tx.length, tx[0].date, tx[tx.length - 1].date) })
    }
    if (/\.(xlsx|xls|xlsm)$/.test(low)) return notChecked(opts.kind ?? 'bank_statement', 'Excel files are not read here yet. Open the statement in Excel and save it as CSV, or upload the bank\'s PDF.')
    if (!low.endsWith('.pdf')) return notChecked(opts.kind ?? 'other', 'This file type cannot be checked. Use the PDF or CSV the bank or portal gave.')

    const pdf = await readPdf(await opts.lib(), file.bytes, opts.passwords)
    const hasText = pdf.text.trim().length > 80
    let kind = opts.kind ?? classify(file.name, pdf.text)
    if (!opts.kind && !hasText && /statement|stmt|passbook/.test(low)) kind = 'bank_statement'
    const findings = forensicPdf(pdf.info, file.bytes, pdf.pages, kind, pdf.sizes)
    const extra: Partial<DocumentReport> = { pages: pdf.numPages }
    if (kind === 'bank_statement') {
      if (!hasText) extra.note = 'This statement is a scan (no text layer), so its entries could not be read. Only the file checks ran. Ask for the bank\'s own PDF or CSV download.'
      else {
        try {
          const { tx, badDates } = statementFromRows(rowsFromPdfLines(pdf.lines))
          const st = forensicTx(tx, badDates, opts.today)
          findings.push(...st.findings)
          extra.stats = st.stats
          extra.transactions = tx
          extra.statementSummary = statementSummary(tx.length, tx[0].date, tx[tx.length - 1].date)
        } catch (e) { extra.note = `${(e as Error).message} Only the file checks ran.` }
      }
      if (pdf.numPages > MAX_PAGES) extra.note = `${extra.note ? extra.note + ' ' : ''}Only the first ${MAX_PAGES} of ${pdf.numPages} pages were checked.`
    } else if (!hasText) extra.note = 'This PDF is a scan (no text layer). Only the file checks ran.'
    return report(kind, findings, extra)
  } catch (e) {
    return notChecked(opts.kind ?? 'other', (e as Error)?.message || String(e))
  }
}
