import { BRAND } from '../config/brand'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'

/** Plain text of what a table cell shows on screen. Cells are React nodes (MoneyText, StatusBadge,
 *  links...), so the only way to get exactly what the user sees -- instead of a parallel, drifting
 *  per-page export mapping -- is to render the node and strip the markup. A cell that needs
 *  something not available outside the live app tree falls back to '' rather than breaking export. */
export function nodeToText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  try {
    const html = renderToStaticMarkup(createElement(MemoryRouter, null, node))
    const doc = new DOMParser().parseFromString(html, 'text/html')
    return (doc.body.textContent ?? '').replace(/\s+/g, ' ').trim()
  } catch {
    return ''
  }
}

const EMPTY_MARKERS = new Set(['', '—', '-'])

/** Comparable key for text-only columns: currency/number text sorts numerically, dd/mm/yyyy text
 *  chronologically, anything else as natural-order text (so "LOAN-000010" follows "LOAN-000009"). */
export function sortKeyFromText(text: string): string | number {
  const t = text.trim()
  const date = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t)
  if (date) return Number(date[3]) * 10000 + Number(date[2]) * 100 + Number(date[1])
  const numeric = t.replace(/[₹,\s]/g, '').replace(/%$/, '')
  if (numeric !== '' && /^-?\d+(\.\d+)?$/.test(numeric) && (/[₹,%]/.test(t) || /^-?\d{1,9}(\.\d+)?$/.test(t))) return Number(numeric)
  return t
}

export function compareKeys(a: string | number, b: string | number, direction: 'asc' | 'desc'): number {
  const aEmpty = typeof a === 'string' && EMPTY_MARKERS.has(a)
  const bEmpty = typeof b === 'string' && EMPTY_MARKERS.has(b)
  // Blank cells go last in both directions so they never crowd out real values.
  if (aEmpty || bEmpty) return aEmpty && bEmpty ? 0 : aEmpty ? 1 : -1
  const cmp =
    typeof a === 'number' && typeof b === 'number'
      ? a - b
      : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' })
  return direction === 'asc' ? cmp : -cmp
}

export type ExportCell = string | number

export interface ExportTable {
  title: string
  headers: string[]
  rows: ExportCell[][]
}

/** "₹1,27,50,000.00" -> 12750000 so Excel can sum/sort it; everything else (IDs, mobile numbers,
 *  dates) stays text exactly as shown. */
function toCell(text: string): ExportCell {
  if (/^-?₹\s?-?[\d,]+(\.\d+)?$/.test(text.trim())) {
    const n = Number(text.replace(/[₹,\s]/g, ''))
    if (Number.isFinite(n)) return n
  }
  return text
}

export function textToExportCell(text: string): ExportCell {
  return toCell(text)
}

export function safeFilename(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '')
  return cleaned || 'Export'
}

function stamp(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`
}

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// ---- minimal .xlsx writer (OOXML in a store-only zip; no dependency) -------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function zipStore(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder()
  const chunks: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  const u16 = (v: number) => [v & 0xff, (v >>> 8) & 0xff]
  const u32 = (v: number) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff]
  for (const f of files) {
    const name = enc.encode(f.name)
    const crc = crc32(f.data)
    const local = Uint8Array.from([
      ...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21),
      ...u32(crc), ...u32(f.data.length), ...u32(f.data.length), ...u16(name.length), ...u16(0),
    ])
    chunks.push(local, name, f.data)
    central.push(
      Uint8Array.from([
        ...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21),
        ...u32(crc), ...u32(f.data.length), ...u32(f.data.length), ...u16(name.length), ...u16(0), ...u16(0),
        ...u16(0), ...u16(0), ...u32(0), ...u32(offset),
      ]),
      name,
    )
    offset += local.length + name.length + f.data.length
  }
  const centralSize = central.reduce((s, c) => s + c.length, 0)
  const end = Uint8Array.from([
    ...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length),
    ...u32(centralSize), ...u32(offset), ...u16(0),
  ])
  const all = [...chunks, ...central, end]
  const out = new Uint8Array(all.reduce((s, c) => s + c.length, 0))
  let pos = 0
  for (const c of all) {
    out.set(c, pos)
    pos += c.length
  }
  return out
}

function xmlEscape(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function columnLetter(i: number): string {
  let s = ''
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}

export function buildXlsx(table: ExportTable): Uint8Array {
  const enc = new TextEncoder()
  const cell = (v: ExportCell, ref: string, style: number) =>
    typeof v === 'number'
      ? `<c r="${ref}" s="${style}"><v>${v}</v></c>`
      : `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(v)}</t></is></c>`
  const sheetRows = [table.headers, ...table.rows].map((row, r) => {
    const cells = row.map((v, c) => cell(v, `${columnLetter(c)}${r + 1}`, r === 0 ? 1 : typeof v === 'number' ? 2 : 0)).join('')
    return `<row r="${r + 1}">${cells}</row>`
  })
  const widths = table.headers.map((h, c) => {
    const longest = Math.max(h.length, ...table.rows.slice(0, 500).map((row) => String(row[c] ?? '').length))
    return `<col min="${c + 1}" max="${c + 1}" width="${Math.min(60, Math.max(10, longest + 3))}" customWidth="1"/>`
  })
  const sheet =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
    `<cols>${widths.join('')}</cols><sheetData>${sheetRows.join('')}</sheetData></worksheet>`
  const styles =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts>` +
    `<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>` +
    `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
    `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
    `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>` +
    `<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
  const sheetName = xmlEscape(table.title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Sheet1')
  const files = [
    {
      name: '[Content_Types].xml',
      text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    },
    {
      name: '_rels/.rels',
      text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: 'xl/workbook.xml',
      text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    },
    { name: 'xl/styles.xml', text: styles },
    { name: 'xl/worksheets/sheet1.xml', text: sheet },
  ]
  return zipStore(files.map((f) => ({ name: f.name, data: enc.encode(f.text) })))
}

export function downloadXlsx(table: ExportTable) {
  const bytes = buildXlsx(table)
  const blob = new Blob([bytes as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  saveBlob(blob, `${safeFilename(table.title)}_${stamp()}.xlsx`)
}

// ---- PDF: the browser's own "Save as PDF" from a print of just the table -------------------

function htmlEscape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** Same approach as PrintableLayout (native print dialog -> Save as PDF, no PDF library), but
 *  printed from a hidden iframe holding only the chosen rows so the whole result set is included,
 *  not just the visible page. */
export function printTableAsPdf(table: ExportTable) {
  const numeric = table.headers.map((_, c) => table.rows.length > 0 && table.rows.every((r) => typeof r[c] === 'number'))
  const body = table.rows
    .map(
      (row) =>
        `<tr>${row
          .map((v, c) => {
            const text = typeof v === 'number' ? v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : v
            return `<td${numeric[c] ? ' class="num"' : ''}>${htmlEscape(String(text))}</td>`
          })
          .join('')}</tr>`,
    )
    .join('')
  const html =
    `<!doctype html><html><head><meta charset="utf-8"><title>${htmlEscape(`${safeFilename(table.title)}_${stamp()}`)}</title><style>` +
    `@page{size:A4 landscape;margin:10mm}body{font:11px/1.35 Arial,Helvetica,sans-serif;color:${BRAND.colors.plum};margin:0}` +
    `h1{font-size:16px;margin:0 0 2px;padding-bottom:4px;border-bottom:2px solid ${BRAND.colors.terracotta}}p{margin:4px 0 8px;color:#795e72}` +
    `table{width:100%;border-collapse:collapse}th,td{border:1px solid #e7dbd4;padding:4px 6px;text-align:left;vertical-align:top}` +
    `th{background:${BRAND.colors.cream};font-size:10px;text-transform:uppercase;letter-spacing:.03em}td.num{text-align:right;white-space:nowrap}` +
    `thead{display:table-header-group}tr{page-break-inside:avoid}</style></head><body>` +
    `<h1>${htmlEscape(table.title)}</h1><p>${table.rows.length} record${table.rows.length === 1 ? '' : 's'} · ${htmlEscape(new Date().toLocaleDateString('en-GB'))}</p>` +
    `<table><thead><tr>${table.headers.map((h) => `<th>${htmlEscape(h)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></body></html>`

  printHtmlDocument(html)
}

/** Prints a complete HTML document from a hidden iframe (the browser's own "Save as PDF" path). The document's <title> becomes the
 *  default file name. Shared by every printable export so none of them needs a PDF library. */
export function printHtmlDocument(html: string) {
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden'
  document.body.appendChild(frame)
  const win = frame.contentWindow
  if (!win) {
    frame.remove()
    return
  }
  win.document.open()
  win.document.write(html)
  win.document.close()
  const cleanup = () => setTimeout(() => frame.remove(), 500)
  win.addEventListener('afterprint', cleanup)
  setTimeout(() => {
    win.focus()
    win.print()
    // Fallback for browsers that never fire afterprint on the iframe.
    setTimeout(() => frame.isConnected && frame.remove(), 60_000)
  }, 150)
}
