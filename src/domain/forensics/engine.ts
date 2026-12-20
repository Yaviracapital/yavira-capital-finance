// Document forensic checks: a port of the Yavira Credit Desk engine (engine.js: forensicTx, forensicPdf, fxOwnAccounts, fxVerdict, fxChecks
// and their helpers). Rules, thresholds and wording are kept the same; see docs/FORENSICS.md. Keep this file, the Credit Desk engine.js and
// forensic.py in step when a rule changes.
//
// Differences from the Credit Desk, all deliberate:
// - Amounts are whole PAISE (integers), so the arithmetic is exact (this repo never does floating-point maths on money). Thresholds are the same rupee values.
// - "Dated in the future" is measured against the business day in IST (passed in as `today`), not the device clock.
// - Dates are UTC-midnight timestamps (numbers), not Date objects.
// Every finding is an indicator to verify, NOT proof of fraud.

export type FindingLevel = 'high' | 'medium' | 'low'
export type FindingType = 'authenticity' | 'risk'
export interface Finding { level: FindingLevel; title: string; detail: string; examples: string[]; type: FindingType }
export type Verdict = 'Signs of alteration' | 'Serious risk' | 'Needs explanation' | 'No issue found' | 'Not checked'

/** One statement entry. Amounts in paise; date = UTC midnight (ms). */
export interface Tx { date: number; narration: string; debit: number; credit: number; balance: number | null; ref: string }

export interface Party { name: string; in: number; out: number; n: number }
export interface TxStats {
  entries?: number; balance_breaks?: number; duplicate_refs?: number; refs_checked?: number; refs_off?: number
  round_trip_amount?: number; round_trip_pct?: number; parties?: Party[]; total_credits?: number
  emi_bounces?: number; cheque_bounces?: number; bounce_charges?: number
}

export const KINDS = {
  bank_statement: 'Bank statement', cibil: 'CIBIL / credit report', itr: 'ITR', gst: 'GST return', pan: 'PAN', aadhaar: 'Aadhaar',
  income_proof: 'Payslip / pension order', business_proof: 'Udyam / registration', other: 'Other',
} as const
export type DocKind = keyof typeof KINDS
const OFFICIAL: DocKind[] = ['bank_statement', 'cibil', 'itr', 'gst', 'pan', 'aadhaar']

const DAY = 864e5

// ---------- money and dates ----------
/** Whole rupees, Indian grouping (12,34,567). */
export function inr(rupees: number): string {
  const neg = rupees < 0
  let s = String(Math.round(Math.abs(rupees || 0)))
  if (s.length > 3) {
    let h = s.slice(0, -3)
    const t = s.slice(-3), p: string[] = []
    while (h.length > 2) { p.unshift(h.slice(-2)); h = h.slice(0, -2) }
    if (h) p.unshift(h)
    s = p.join(',') + ',' + t
  }
  return (neg ? '-' : '') + s
}
/** Paise as "₹12,345" (whole rupees, as the Credit Desk prints). */
export const fxRs = (paise: number): string => '₹' + inr(paise / 100)

export const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const MON_LABEL = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function mkDate(y: number, m: number, d: number): number | null {
  if (y < 100) y += 2000
  if (m < 0 || m > 11 || d < 1 || d > 31 || y < 1990 || y > 2100) return null
  const t = Date.UTC(y, m, d)
  return new Date(t).getUTCMonth() === m ? t : null
}

export function parseDate(v: unknown): number | null {
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const o = new Date(Date.UTC(1899, 11, 30) + v * DAY)
    return mkDate(o.getUTCFullYear(), o.getUTCMonth(), o.getUTCDate())
  }
  const s = String(v ?? '').trim()
  if (!s) return null
  let m: RegExpMatchArray | null
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return mkDate(+m[1], +m[2] - 1, +m[3])
  if ((m = s.match(/^(\d{1,2})[/\-. ](\d{1,2})[/\-. ](\d{2,4})\b/))) return mkDate(+m[3], +m[2] - 1, +m[1])
  if ((m = s.match(/^(\d{1,2})[/\-. ]?([A-Za-z]{3})[A-Za-z]*[/\-., ]+(\d{2,4})\b/))) {
    const mo = MON.indexOf(m[2].toLowerCase())
    return mo < 0 ? null : mkDate(+m[3], mo, +m[1])
  }
  return null
}

export const fmtD = (t: number): string => { const d = new Date(t); return `${String(d.getUTCDate()).padStart(2, '0')} ${MON_LABEL[d.getUTCMonth()]} ${d.getUTCFullYear()}` }
const ym = (t: number) => { const d = new Date(t); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}` }
/** "YYYY-MM-DD" -> UTC midnight ms. */
export const isoToMs = (iso: string): number => Date.parse(`${iso}T00:00:00Z`)

/** A statement cell as RUPEES (float): "1,234.50 Dr" -> -1234.5. Only for reading cells; convert with toPaise before any arithmetic. */
export function numRupees(v: unknown): number {
  if (v == null) return 0
  if (typeof v === 'number') return v
  let s = String(v).trim().replace(/[,₹]/g, '').replace(/INR/g, '').trim()
  const neg = /dr$/i.test(s) || /^\(.*\)$/.test(s)
  s = s.replace(/\s*(cr|dr)$/i, '').replace(/[()]/g, '').trim()
  if (!s || s === '-' || s === '--') return 0
  const x = parseFloat(s)
  if (isNaN(x) || !/^-?[\d.]+$/.test(s)) return 0
  return neg ? -Math.abs(x) : x
}
export const toPaise = (rupees: number): number => Math.round(rupees * 100)

function median(a: number[]): number { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)] }
const titleCase = (s: string) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())

// ---------- shared regexes (same as the Credit Desk statement analyser) ----------
export const BOUNCE_RE = /RETURN|\bRTN\b|BOUNCE|INSUFF|DISHON|UNPAID|REJECT|\bRET\b|FUNDS INSUF/i
export const CHARGE_RE = /CHG|CHARGE|PENAL|FEE|GST/i
export const CASH_RE = /\bCASH\b|\bCDM\b|BY CASH|CSH DEP|CASH DEP|\bBNA\b/i
export const EMI_RE = /\bNACH\b|\bECS\b|\bEMI\b|ACH ?D|\bLOAN\b|\bSI\b|MANDATE|FINANCE|BAJAJ|HDFC ?LTD/i

// ---------- forensic helpers ----------
const FX_RISK = /bounce|cheque return|cash deposits|credits jump|closing balance|chit fund|round-tripping|own-account/i
export const fx = (level: FindingLevel, title: string, detail = '', examples: string[] = []): Finding =>
  ({ level, title, detail, examples: examples.slice(0, 6), type: FX_RISK.test(title) ? 'risk' : 'authenticity' })

export const FX_EDITORS = /ilovepdf|pdfescape|sejda|smallpdf|pdf-?xchange|phantompdf|foxit (?:pdf )?editor|nitro|pdfelement|wondershare|pdf ?candy|soda ?pdf|online2pdf|pdf24|pdffiller|dochub|canva|photoshop|illustrator|inkscape|gimp|libreoffice|openoffice|microsoft.{0,12}(?:word|excel)|wps (?:office|writer)|google docs|acrobat (?:pro|standard)|pdf ?editor|camscanner|pdfsam|master pdf|hipdf|lightpdf|pdfgear|pdf expert|apowerpdf|abbyy finereader/i
export const FX_PRINTERS = /print to pdf|microsoft: print|cutepdf|pdfcreator|dopdf|bullzip|novapdf|primopdf|ghostscript|quartz pdfcontext/i
const FX_NEFT = /\b([A-Z]{4})N(\d)(\d{3})(\d{7,8})\b/
const FX_RTGS = /\b([A-Z]{4})R[A-Z0-9]?(20\d{2})(\d{2})(\d{2})\d{6,8}\b/
const FX_IMPS = /\bIMPS\W*(?:P2A|P2P|MMT)?\W*(\d)(\d{3})\d{8}\b/i
const FX_REF = /\b(?=[A-Z0-9]*\d)[A-Z0-9]{10,22}\b/g
export const FX_CHIT = /\bCHIT|CHITS|KURI|\bFINANCE\b|FINANCIERS|FIN ?CORP|MICRO ?FIN|\bNIDHI\b|GOLD ?LOAN|MUTHOOT|MANAPPURAM|\bSHRIRAM\b|BAJAJ ?FIN/i
const FX_REV = /REV|REVERS|REFUND|RETURN|RTN|CANCEL/i
const FX_NOISE = /\b(NEFT|IMPS|RTGS|UPI|TRF|TRANSFER|TO|FROM|BY|MB|INB|IB|CR|DR|P2A|P2M|P2P|MMT|ACH|NACH|ECS|CMS|INFT|FT|TPT|OWN|AC|ACCOUNT|PAYMENT|PAY|FUND|FUNDS|REF|NO|THROUGH|VIA|CLG|CHQ|CHEQUE|DEP|DEPOSIT|SBIN|HDFC|ICIC|UTIB|KKBK|PUNB|CNRB|IOBA|IDIB|BARB|UBIN|YESB|INDB|FDRL|SIBL|KVBL|TMBL|CIUB|LAVB|PAYTM|YBL|OKSBI|OKAXIS|OKHDFCBANK|OKICICI|IBL|AXL|APL|YAPL|RAZORPAY|LTD|PVT|LIMITED|PRIVATE|BANK|AND|THE|SELF|MS|MR|MRS)\b/g

/** Counterparty key: upper case, letters only, channel/bank words removed, first 3 words longer than 2 letters. */
export function fxParty(n: string): string {
  return String(n).toUpperCase().replace(/[^A-Z ]/g, ' ').replace(FX_NOISE, ' ').split(/\s+/).filter((w) => w.length > 2).slice(0, 3).join(' ')
}

/** A date-looking cell that is not a real date (e.g. 31/06/2026). */
export function fxBadDate(s: unknown): boolean {
  const m = String(s ?? '').trim().match(/^(\d{1,2})[/\-. ]([A-Za-z]{3}|\d{1,2})[/\-. ](\d{2,4})$/)
  if (!m) return false
  const mo = /^\d+$/.test(m[2]) ? +m[2] - 1 : MON.indexOf(m[2].toLowerCase())
  if (mo < 0 || mo > 11) return false
  let y = +m[3]
  if (y < 100) y += 2000
  const d = +m[1]
  const o = new Date(Date.UTC(y, mo, d))
  return !(o.getUTCMonth() === mo && o.getUTCDate() === d)
}

/** The processing date carried inside an RTGS UTR, NEFT UTR or IMPS RRN, nearest to the entry date `d`. */
export function fxRefDate(text: string, d: number): [number, string] | null {
  const up = String(text).toUpperCase()
  let m = up.match(FX_RTGS)
  if (m) { const o = mkDate(+m[2], +m[3] - 1, +m[4]); return o != null ? [o, m[0]] : null }
  const tries: [RegExp, number, number][] = [[FX_NEFT, 2, 3]]
  if (up.includes('IMPS')) tries.push([FX_IMPS, 1, 2])
  for (const [rx, yi, di] of tries) {
    m = up.match(rx)
    if (!m) continue
    const yd = +m[yi], doy = +m[di]
    if (doy < 1 || doy > 366) return null
    const Y = new Date(d).getUTCFullYear()
    let best: number | null = null
    for (const y of [Y - 1, Y, Y + 1]) {
      if (y % 10 !== yd) continue
      const c = Date.UTC(y, 0, 1) + (doy - 1) * DAY
      if (best == null || Math.abs(c - d) < Math.abs(best - d)) best = c
    }
    if (best == null) { const y = Y - (((Y - yd) % 10) + 10) % 10; best = Date.UTC(y, 0, 1) + (doy - 1) * DAY }
    return [best, m[0]]
  }
  return null
}

// ---------- bank statement checks ----------
/**
 * tx: entries in date order. badDates: raw date cells that look like dates but do not exist. today: business day (UTC midnight ms).
 * fromAi: entries transcribed by Claude from images; then checks A-E are skipped (they would test the transcription). Not used in this app yet.
 */
export function forensicTx(tx: Tx[], badDates: string[], today: number, fromAi = false): { findings: Finding[]; stats: TxStats } {
  const F: Finding[] = [], n = tx.length
  if (!n) return { findings: F, stats: {} }
  const totCr = tx.reduce((a, t) => a + t.credit, 0) || 1, start = tx[0].date, end = tx[n - 1].date
  const stats: TxStats = { entries: n }
  if (!fromAi) {
    // A. running balance
    let breaks = 0, small = 0, prev: number | null = null
    const ex: string[] = [], up: string[] = []
    for (const t of tx) {
      if (t.balance == null) continue
      if (prev != null) {
        const should = prev + t.credit - t.debit, diff = t.balance - should
        if (Math.abs(diff) >= 10000) { breaks++; if (ex.length < 6) ex.push(`${fmtD(t.date)}: printed ${fxRs(t.balance)}, should be ${fxRs(should)} (off by ${fxRs(diff)})`) }
        else if (Math.abs(diff) >= 100) small++
        if (t.debit > 0 && !t.credit && t.balance > prev + 50) up.push(`${fmtD(t.date)}: debit ${fxRs(t.debit)} but the balance went up`)
      }
      prev = t.balance
    }
    stats.balance_breaks = breaks
    if (breaks) F.push(fx(breaks >= 3 ? 'high' : 'medium', `Running balance does not add up on ${breaks} entr${breaks === 1 ? 'y' : 'ies'}`,
      'Previous balance + credit − debit should equal the printed balance. A bank\'s system does not make these mistakes; edited amounts or removed rows do.' + (small ? ` ${small} more entries are off by less than ₹100.` : ''),
      [...ex, ...up.slice(0, 2)]))
    // B. dates
    if (badDates.length) F.push(fx('high', `${badDates.length} entr${badDates.length === 1 ? 'y has' : 'ies have'} a date that does not exist`, 'For example ' + [...new Set(badDates)].slice(0, 4).join(', '), badDates))
    const fut = tx.filter((t) => t.date > today)
    if (fut.length) F.push(fx('high', `${fut.length} entr${fut.length === 1 ? 'y is' : 'ies are'} dated in the future`, `Latest ${fmtD(fut[fut.length - 1].date)}.`, fut.map((t) => `${fmtD(t.date)}: ${t.narration.slice(0, 50)}`)))
    let back = 0
    for (let i = 1; i < n; i++) if (tx[i].date < tx[i - 1].date - 3 * DAY) back++
    if (back >= 3) F.push(fx('medium', `Dates go backwards ${back} times`, 'A bank-generated statement is in date order.'))
    // C. repeated references
    const refs = new Map<string, number[]>()
    tx.forEach((t, i) => {
      const toks = new Set<string>()
      if (t.ref && t.ref.length >= 6 && !/^0+$/.test(t.ref)) toks.add(t.ref)
      for (const m of String(t.narration).toUpperCase().matchAll(FX_REF)) if (!/^[A-Z]+$/.test(m[0])) toks.add(m[0])
      for (const k of toks) { if (!refs.has(k)) refs.set(k, []); (refs.get(k) as number[]).push(i) }
    })
    let dup = 0
    const dex: string[] = []
    for (const [k, idx] of refs) {
      if (idx.length < 2) continue
      const ts = idx.map((i) => tx[i])
      if (ts.length === 2 && ((ts[0].debit && ts[1].credit) || (ts[0].credit && ts[1].debit)) && Math.abs((ts[0].debit || ts[0].credit) - (ts[1].debit || ts[1].credit)) < 100) continue
      if (ts.some((t) => FX_REV.test(t.narration))) continue
      dup += idx.length - 1
      if (dex.length < 6) dex.push(`${k}: ` + ts.slice(0, 3).map((t) => `${fmtD(t.date)} ${fxRs(t.credit || t.debit)}`).join('; '))
    }
    stats.duplicate_refs = dup
    if (dup >= 3) F.push(fx(dup >= Math.max(5, n * 0.01) ? 'high' : 'medium', `${dup} entries repeat a bank reference used earlier`, 'Each UTR / RRN / cheque number belongs to one transaction. Repeats suggest copied rows.', dex))
    // D. reference date vs entry date
    let chk = 0, off = 0
    const oex: string[] = []
    for (const t of tx) {
      const r = fxRefDate(t.narration + ' ' + (t.ref || ''), t.date)
      if (!r) continue
      chk++
      const dl = (t.date - r[0]) / DAY
      if (dl < -2 || dl > 7) { off++; if (oex.length < 6) oex.push(`${fmtD(t.date)} entry, reference ${r[1]} dates to ${fmtD(r[0])}`) }
    }
    stats.refs_checked = chk; stats.refs_off = off
    if (chk >= 5 && off >= 3 && off / chk >= 0.2) F.push(fx('high', `${off} of ${chk} NEFT / RTGS / IMPS references carry a different date`, 'These reference numbers contain the date the bank processed the payment. Here they point to other dates, as if rows were copied from another period.', oex))
  }
  // F. round-tripping
  const MIN_TRIP = 1_000_000 // ₹10,000
  const cr = tx.filter((t) => t.credit >= MIN_TRIP), dr = tx.filter((t) => t.debit >= MIN_TRIP), used = new Set<number>()
  let trips = 0, tAmt = 0
  const tex: string[] = []
  for (const c of cr) {
    const pc = fxParty(c.narration)
    for (let j = 0; j < dr.length; j++) {
      const d = dr[j], gap = (d.date - c.date) / DAY
      if (used.has(j) || gap < 0 || gap > 3) continue
      const same = Math.abs(d.debit - c.credit) <= Math.max(100, 0.02 * c.credit), exact = Math.abs(d.debit - c.credit) < 100
      if (same && ((pc && pc === fxParty(d.narration)) || exact)) {
        used.add(j); trips++; tAmt += c.credit
        if (tex.length < 6) tex.push(`in ${fmtD(c.date)} ${fxRs(c.credit)} (${c.narration.slice(0, 28)}) → out ${fmtD(d.date)} ${fxRs(d.debit)} (${d.narration.slice(0, 28)})`)
        break
      }
    }
  }
  const share = (tAmt / totCr) * 100
  stats.round_trip_amount = tAmt; stats.round_trip_pct = Math.round(share * 10) / 10
  if (trips >= 3 && share >= 5) F.push(fx(share >= 20 ? 'high' : 'medium', `Round-tripping: ${fxRs(tAmt)} (${share.toFixed(0)}% of credits) came in and went straight out`, `${trips} credits were sent back out for the same amount within 3 days. Money passing through inflates turnover; it is not business income.`, tex))
  const parties: Record<string, Party> = {}
  for (const t of tx) { const p = fxParty(t.narration); if (!p) continue; const o = (parties[p] = parties[p] || { name: p, in: 0, out: 0, n: 0 }); o.in += t.credit; o.out += t.debit; o.n++ }
  stats.parties = Object.values(parties).sort((a, b) => b.in + b.out - a.in - a.out).slice(0, 25)
  stats.total_credits = totCr
  // H. bounces
  const bo = tx.filter((t) => BOUNCE_RE.test(t.narration)), charges = bo.filter((t) => CHARGE_RE.test(t.narration) && t.debit < 100_000), real = bo.filter((t) => !charges.includes(t))
  const emiB = real.filter((t) => EMI_RE.test(t.narration)), chqB = real.filter((t) => /CHQ|CHEQUE|CLG|INWARD|OUTWARD/i.test(t.narration) && !emiB.includes(t))
  stats.emi_bounces = emiB.length; stats.cheque_bounces = chqB.length; stats.bounce_charges = charges.length
  const li = (t: Tx) => `${fmtD(t.date)}: ${t.narration.slice(0, 60)}`
  if (emiB.length) F.push(fx(emiB.length >= 2 ? 'high' : 'medium', `${emiB.length} EMI / NACH / ECS bounce${emiB.length > 1 ? 's' : ''}`, 'Loan instalments were returned unpaid. Ask for the loan statements of these lenders.', emiB.map(li)))
  if (chqB.length) F.push(fx('medium', `${chqB.length} cheque return${chqB.length > 1 ? 's' : ''}`, '', chqB.map(li)))
  if (charges.length && !emiB.length && !chqB.length) F.push(fx('medium', `${charges.length} bounce / return charge${charges.length > 1 ? 's' : ''} without the bounced entry`, 'The bank charged for returns that do not appear as entries. Rows may have been removed.', charges.map(li)))
  // I. cash just under the PAN limit
  const under = tx.filter((t) => t.credit >= 4_500_000 && t.credit < 5_000_000 && CASH_RE.test(t.narration))
  if (under.length >= 3) F.push(fx('medium', `${under.length} cash deposits just under ₹50,000`, 'Deposits of ₹50,000 or more need the depositor\'s PAN. Repeated amounts just below it suggest splitting.', under.map((t) => `${fmtD(t.date)}: ${fxRs(t.credit)}`)))
  // J. window dressing
  if ((end - start) / DAY >= 120) {
    const cut = end - 30 * DAY
    const last = tx.filter((t) => t.date > cut).reduce((a, t) => a + t.credit, 0), before = tx.filter((t) => t.date <= cut).reduce((a, t) => a + t.credit, 0)
    const mb = (before / Math.max(1, (cut - start) / DAY)) * 30
    if (mb > 0 && last > 2.5 * mb && last - mb > 10_000_000) F.push(fx('medium', 'Credits jump in the last month before applying', `${fxRs(last)} came in during the last 30 days against about ${fxRs(mb)} a month before. Check where it came from and whether it stayed.`))
    const bals = tx.filter((t) => t.balance != null).map((t) => t.balance as number)
    if (bals.length) {
      const avg = bals.reduce((a, b) => a + b, 0) / bals.length, cl = bals[bals.length - 1]
      if (avg > 0 && cl > 4 * avg && cl - avg > 10_000_000) F.push(fx('medium', 'Closing balance far above normal', `Closing ${fxRs(cl)} against an average of ${fxRs(avg)}.`))
    }
  }
  // K. chit funds and private financiers
  const ch: Record<string, Tx[]> = {}
  for (const t of tx) if (t.debit > 0 && FX_CHIT.test(t.narration)) { const k = fxParty(t.narration) || t.narration.slice(0, 30); (ch[k] = ch[k] || []).push(t) }
  const reg = Object.entries(ch).filter(([, v]) => new Set(v.map((t) => ym(t.date))).size >= 3)
  if (reg.length) F.push(fx('medium', `Regular payments to ${reg.length} chit fund / financier${reg.length > 1 ? 's' : ''}`, 'These loans and chits usually do not show in CIBIL. Add them to existing EMIs if they are loans.', reg.map(([k, v]) => `${titleCase(k)}: about ${fxRs(median(v.map((t) => t.debit)))} a month, ${v.length} payments`)))
  return { findings: F, stats }
}

export function fxVerdict(F: Finding[]): Verdict {
  return F.some((f) => f.level === 'high' && f.type === 'authenticity') ? 'Signs of alteration'
    : F.some((f) => f.level === 'high') ? 'Serious risk'
      : F.some((f) => f.level === 'medium') ? 'Needs explanation' : 'No issue found'
}

// ---------- PDF file checks ----------
export interface PdfItem { s: string; x: number; y: number; w: number; h: number; font: string }
export interface PdfInfo { Producer?: string; Creator?: string; CreationDate?: string; ModDate?: string }

/** info: PDF metadata; raw: file bytes; pages: text items per page; sizes: "W×H" per page. */
export function forensicPdf(info: PdfInfo | null, raw: Uint8Array, pages: { items: PdfItem[] }[], kind: DocKind, sizes: string[] | null): Finding[] {
  const F: Finding[] = []
  const official = OFFICIAL.includes(kind)
  const tools = `${info?.Producer || ''} ${info?.Creator || ''}`.trim()
  if (FX_EDITORS.test(tools)) F.push(fx(official ? 'high' : 'medium', 'Made or edited with an editing program', `The file says it was produced by "${tools.slice(0, 80)}".` + (official ? ' Banks, bureaus and tax portals do not issue documents from this software. Get the original directly from the source.' : '')))
  else if (FX_PRINTERS.test(tools) && official) F.push(fx('low', 'Printed to PDF, not the original download', `Producer "${tools.slice(0, 80)}". Ask for the file as downloaded from the bank or portal.`))
  const pd = (s: unknown) => { const m = String(s || '').match(/(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?/); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)) : null }
  const c = pd(info?.CreationDate), m = pd(info?.ModDate)
  if (c && m && m - c > 5 * 60e3) {
    const days = Math.floor((m - c) / DAY)
    F.push(fx(official ? 'medium' : 'low', 'Saved again after it was made', `Created ${fmtD(c)}, last modified ${fmtD(m)}${days ? ` (${days} days later)` : ''}.`))
  }
  const txt = new TextDecoder('latin1').decode(raw)
  const eofs = (txt.match(/%%EOF/g) || []).length, signed = /\/ByteRange|\/Sig\b/.test(txt), extra = eofs - 1 - (signed ? 1 : 0)
  if (extra >= 1) F.push(fx(official ? 'medium' : 'low', `File has ${extra} later revision${extra > 1 ? 's' : ''} saved on top`, 'Each save after the original adds a revision. A bank download normally has one.' + (signed ? ' The file is digitally signed, so one revision for the signature is expected.' : '')))
  if (sizes && new Set(sizes).size > 1 && kind === 'bank_statement') F.push(fx('medium', 'Pages are different sizes', 'A statement printed by the bank has one page size throughout. Mixed sizes suggest pages from different files: ' + [...new Set(sizes)].join(', ')))
  const over: number[] = [], oex: string[] = [], odd: number[] = [], fex: string[] = []
  pages.forEach((pg, pi) => {
    const it = pg.items
    let hits = 0
    for (let i = 0; i < it.length; i++) for (let j = i + 1; j < Math.min(it.length, i + 40); j++) {
      const a = it[i], b = it[j]
      if (Math.abs(a.y - b.y) > a.h * 0.4 || a.s === b.s) continue
      const ov = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
      if (ov > Math.min(a.w, b.w) * 0.6 && ov > 2) { hits++; if (oex.length < 5) oex.push(`page ${pi + 1}: "${a.s.slice(0, 20)}" and "${b.s.slice(0, 20)}" printed in the same place`) }
    }
    if (hits >= 2) over.push(pi + 1)
    const fonts: Record<string, number> = {}, dig: Record<string, number> = {}
    let tot = 0
    for (const t of it) { const L = t.s.replace(/\s/g, '').length; tot += L; fonts[t.font] = (fonts[t.font] || 0) + L; if (/^[\d,.\s₹-]+$/.test(t.s)) dig[t.font] = (dig[t.font] || 0) + L }
    for (const [fn, k] of Object.entries(dig)) if (fonts[fn] === k && k >= 2 && k / tot < 0.02 && tot > 300) {
      odd.push(pi + 1)
      if (fex.length < 5) fex.push(`page ${pi + 1}: figures ${it.filter((t) => t.font === fn).map((t) => t.s).join(' ').slice(0, 30)} in a font used nowhere else`)
      break
    }
  })
  if (over.length) F.push(fx('high', 'Text written on top of other text', `Different text printed in the same spot on ${over.length} page(s) (${over.slice(0, 10).join(', ')}). This happens when figures are typed over the original.`, oex))
  if (odd.length) F.push(fx(kind === 'bank_statement' ? 'high' : 'medium', 'Figures in a font used nowhere else on the page', `Only these digits use their font on ${odd.length} page(s) (${odd.slice(0, 10).join(', ')}). Typical of an amount or date pasted in.`, fex))
  return F
}

// ---------- per-document report, own-account transfers, checks ----------
export interface DocumentReport {
  filename: string
  kind: DocKind
  verdict: Verdict
  findings: Finding[]
  /** Only while the file set is being checked; dropped by finaliseReports (as the Credit Desk's merge does). */
  stats?: TxStats | null
  /** e.g. "312 entries, 01 Apr 2026 to 30 Sep 2026" when a statement was read. */
  statementSummary?: string
  /** Why something could not be read (the file checks may still have run). */
  note?: string
  /** The statement's entries, when it was read (used by the credit assessment's statement analysis; never stored). */
  transactions?: Tx[]
  /** Page count of a PDF. */
  pages?: number
}

/** Money moved between the borrower's own accounts. Runs once the borrower's name is known; mutates the reports like the Credit Desk. */
export function fxOwnAccounts(reps: DocumentReport[], names: (string | null | undefined)[]): void {
  const STOP = new Set(['PRIVATE', 'LIMITED', 'ENTERPRISES', 'TRADERS', 'AGENCY', 'TRANSPORT', 'SOLUTIONS', 'GLOBAL', 'INDIA', 'SERVICES', 'INDUSTRIES'])
  const toks = new Set<string>()
  for (const n of names) for (const w of String(n || '').toUpperCase().replace(/[^A-Z ]/g, ' ').split(/\s+/)) if (w.length > 3 && !STOP.has(w)) toks.add(w)
  if (!toks.size) return
  for (const r of reps) {
    const p = r.stats?.parties
    if (!p || r.findings.some((f) => /^Own-account/.test(f.title))) continue
    const own = p.filter((x) => x.name.split(' ').filter((w) => toks.has(w)).length >= Math.min(2, toks.size))
    const amt = own.reduce((a, x) => a + x.in, 0), sh = (amt / (r.stats?.total_credits || 1)) * 100
    if (own.length && sh >= 10) {
      r.findings.push(fx('medium', `Own-account transfers: ${sh.toFixed(0)}% of credits`, `${fxRs(amt)} came from accounts in the borrower's own name. These are not income; ask for the other account's statement.`, own.map((x) => `${x.name}: in ${fxRs(x.in)}, out ${fxRs(x.out)}`)))
      r.verdict = fxVerdict(r.findings)
    }
  }
}

export type CheckPriority = 'P1' | 'P2'
/** high = P1 (must clear before lending), medium = P2 (needs explanation); low is in the report only. */
export function fxChecks(reps: DocumentReport[]): [CheckPriority, string][] {
  const out: [CheckPriority, string][] = []
  for (const r of reps || []) for (const f of r.findings || []) { const p = ({ high: 'P1', medium: 'P2' } as const)[f.level as 'high' | 'medium']; if (p) out.push([p, `${r.filename}: ${f.title}`]) }
  return out
}

/** The Credit Desk's merge step for forensics: own-account check with the borrower's names, verdicts recomputed, stats removed. */
export function finaliseReports(reps: DocumentReport[], borrowerNames: (string | null | undefined)[]): DocumentReport[] {
  const out = reps.map((r) => ({ ...r, findings: [...r.findings] }))
  fxOwnAccounts(out, borrowerNames)
  for (const r of out) { if (r.verdict !== 'Not checked') r.verdict = fxVerdict(r.findings); delete r.stats }
  return out
}

// ---------- reading statements ----------
/** RFC-4180-ish CSV (quotes, escaped quotes, CRLF), as the Credit Desk reads it. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], c = '', q = false
  text = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { c += '"'; i++ } else q = false } else c += ch }
    else if (ch === '"') q = true
    else if (ch === ',') { row.push(c); c = '' }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(c); rows.push(row); row = []; c = '' }
    else c += ch
  }
  if (c || row.length) { row.push(c); rows.push(row) }
  return rows
}

type Cell = string | number | null
interface Cols { date: number; debit: number; credit: number; balance: number | null; narration: number | null }

function findColumns(rows: Cell[][]): [number, Cols] {
  for (let i = 0; i < Math.min(60, rows.length); i++) {
    const c = rows[i].map((x) => String(x ?? '').trim().toLowerCase())
    const find = (w: string[], ex: string[] = []) => { const j = c.findIndex((x) => w.some((y) => x.includes(y)) && !ex.some((y) => x.includes(y))); return j < 0 ? null : j }
    let d = find(['txn date', 'tran date', 'transaction date'])
    if (d == null) d = find(['date'], ['value'])
    if (d == null) d = find(['date'])
    const dr = find(['debit', 'withdrawal', 'dr amount', 'withdrawl']), cr = find(['credit', 'deposit', 'cr amount']), bal = find(['balance']), nar = find(['narration', 'description', 'particulars', 'remarks', 'details'])
    if (d != null && dr != null && cr != null) return [i, { date: d, debit: dr, credit: cr, balance: bal, narration: nar }]
  }
  throw new Error('Could not find the header row. The statement needs columns for Date, Debit/Withdrawal, Credit/Deposit and ideally Balance and Narration.')
}

/** Statement rows (header + entries) -> entries in date order and the invalid date cells. Mirrors analyseRows + analyseTx's ordering. */
export function statementFromRows(rows: Cell[][]): { tx: Tx[]; badDates: string[] } {
  const [hi, col] = findColumns(rows)
  const mx = Math.max(...Object.values(col).filter((v): v is number => v != null))
  const tx: Tx[] = [], bad: string[] = []
  const hdr = rows[hi].map((x) => String(x ?? '').toLowerCase()), used = new Set(Object.values(col))
  const rc = hdr.findIndex((h, j) => /ref|chq|cheque|utr|instrument/.test(h) && !used.has(j))
  for (const r of rows.slice(hi + 1)) {
    if (r.length <= mx && r.length <= Math.max(col.date, col.debit, col.credit)) continue
    const d = parseDate(r[col.date])
    if (d == null) { if (fxBadDate(r[col.date])) bad.push(String(r[col.date]).trim()); continue }
    const balCell = col.balance != null ? r[col.balance] : null
    tx.push({
      date: d, narration: col.narration != null ? String(r[col.narration] ?? '') : '',
      debit: Math.abs(toPaise(numRupees(r[col.debit]))), credit: Math.abs(toPaise(numRupees(r[col.credit]))),
      balance: col.balance != null && String(balCell ?? '').trim() !== '' ? toPaise(numRupees(balCell)) : null,
      ref: rc >= 0 ? String(r[rc] ?? '').trim() : '',
    })
  }
  if (!tx.length) throw new Error('No transactions with readable dates were found.')
  if (tx[0].date > tx[tx.length - 1].date) tx.reverse()
  return { tx, badDates: bad }
}

// PDF statement: lines of positioned words -> rows (rupee cells). Same column-matching and balance-movement fallback as the Credit Desk.
export interface PdfLine { items: { s: string; x: number; w: number }[]; text: string }
const AMT_RE = /^-?\(?[\d,]+\.\d{2}\)?(?:\s?(?:Cr|Dr|CR|DR))?$/
const AMT_ONE = /-?\(?[\d,]+\.\d{2}\)?(?:\s?(?:Cr|Dr|CR|DR))?/
const AMT_G = /-?\(?[\d,]+\.\d{2}\)?(?:\s?(?:Cr|Dr|CR|DR))?/g
const LINE_DATE_RE = /^\s*(\d{1,2}[/\-. ](?:\d{1,2}|[A-Za-z]{3})[/\-. ]\d{2,4})\b/

type PdfRow = [string, string, number, number, number | null]
function columnsLookRight(out: PdfRow[]): boolean {
  const rows = out.slice(1)
  const moved = rows.filter((r) => r[2] || r[3]).length
  if (moved < rows.length * 0.6) return false
  let ok = 0, n = 0
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1][4], b = rows[i][4]
    if (a == null || b == null) continue
    n++
    if (Math.abs(toPaise(a) + toPaise(rows[i][3]) - toPaise(rows[i][2]) - toPaise(b)) < 100) ok++
  }
  return !n || ok >= n * 0.6
}

export function rowsFromPdfLines(lines: PdfLine[]): Cell[][] {
  let head = -1
  let cols: { dr: number; cr: number; bal: number | null; drR: number; crR: number; balR: number | null } | null = null
  for (let i = 0; i < Math.min(lines.length, 400); i++) {
    const it = lines[i].items, low = it.map((t) => t.s.toLowerCase())
    const f = (w: string[], ex: string[] = []) => it.find((_t, j) => w.some((y) => low[j].includes(y)) && !ex.some((y) => low[j].includes(y)))
    const d = f(['date'], ['value']) || f(['date']), dr = f(['debit', 'withdrawal', 'withdrawl']), cr = f(['credit', 'deposit']), bal = f(['balance'])
    if (d && dr && cr) { head = i; cols = { dr: dr.x + dr.w / 2, cr: cr.x + cr.w / 2, bal: bal ? bal.x + bal.w / 2 : null, drR: dr.x + dr.w, crR: cr.x + cr.w, balR: bal ? bal.x + bal.w : null }; break }
  }
  const out: PdfRow[] = [['Date', 'Narration', 0, 0, null]]
  if (cols) {
    const C = cols
    for (const ln of lines.slice(head + 1)) {
      const m = ln.text.match(LINE_DATE_RE)
      if (!m) { if (out.length > 1 && !AMT_ONE.test(ln.text)) out[out.length - 1][1] += ' ' + ln.text.trim(); continue }
      let dr = 0, cr = 0, bal: number | null = null
      const nar: string[] = []
      for (const t of ln.items) {
        const s = t.s.trim()
        if (AMT_RE.test(s)) {
          const c = t.x + t.w
          const cand: [string, number][] = [['dr', Math.min(Math.abs(c - C.drR), Math.abs(t.x + t.w / 2 - C.dr))], ['cr', Math.min(Math.abs(c - C.crR), Math.abs(t.x + t.w / 2 - C.cr))]]
          if (C.bal != null && C.balR != null) cand.push(['bal', Math.min(Math.abs(c - C.balR), Math.abs(t.x + t.w / 2 - C.bal))])
          cand.sort((a, b) => a[1] - b[1])
          const v = numRupees(s)
          if (cand[0][0] === 'dr') dr = Math.abs(v); else if (cand[0][0] === 'cr') cr = Math.abs(v); else bal = v
        } else nar.push(s)
      }
      const nn = nar.join(' ').replace(m[1], '').replace(/^\s*\d{1,2}[/\-. ](?:\d{1,2}|[A-Za-z]{3})[/\-. ]\d{2,4}\s*/, '').replace(/\s+/g, ' ').trim()
      if (dr || cr || bal != null) out.push([m[1], nn, dr, cr, bal])
    }
    if (out.length > 2 && columnsLookRight(out)) return out.map((r, i) => (i === 0 ? ['Date', 'Narration', 'Debit', 'Credit', 'Balance'] : r))
  }
  // fallback: work out debit or credit from how the balance moved
  out.length = 1
  let prev: number | null = null
  for (const ln of lines) {
    const t = ln.text, m = t.match(LINE_DATE_RE)
    if (!m) { if (out.length > 1 && !t.match(AMT_G)) out[out.length - 1][1] += ' ' + t.trim(); continue }
    const a = t.match(AMT_G)
    if (!a) continue
    const bal = numRupees(a[a.length - 1])
    let amt: number | null = a.length >= 2 ? numRupees(a[a.length - 2]) : null
    let nar = t.slice(m[0].length)
    for (const x of a) nar = nar.replace(x, ' ')
    nar = nar.replace(/\s+/g, ' ').trim()
    if (amt == null) { if (prev == null) { prev = bal; continue } amt = Math.abs(bal - prev) }
    let dr: number, cr: number
    if (prev != null && toPaise(bal) < toPaise(prev)) { dr = Math.abs(amt); cr = 0 }
    else if (prev != null) { dr = 0; cr = Math.abs(amt) }
    else { [dr, cr] = /\b(DR|Dr)\b/.test(t) ? [Math.abs(amt), 0] : [0, Math.abs(amt)] }
    prev = bal
    out.push([m[1], nar, dr, cr, bal])
  }
  if (out.length < 3) throw new Error('Could not find transactions in this PDF.')
  return out.map((r, i) => (i === 0 ? ['Date', 'Narration', 'Debit', 'Credit', 'Balance'] : r))
}

/** Which kind of document this is, from its file name and text (the Credit Desk's classify). */
export function classify(filename: string, text: string): DocKind {
  const f = filename.toLowerCase(), t = text.slice(0, 6000).toUpperCase()
  if (['cibil', 'crif', 'experian', 'equifax', 'credit_report', 'credit-report'].some((k) => f.includes(k)) || (t.includes('CIBIL') && t.includes('SCORE')) || t.includes('CREDIT INFORMATION REPORT') || t.includes('TRANSUNION')) return 'cibil'
  if (f.includes('gstr') || t.includes('GSTR-3B') || t.includes('GSTR3B') || t.includes('FORM GSTR')) return 'gst'
  if (f.includes('itr') || t.includes('INCOME TAX RETURN') || t.includes('ITR-V') || t.includes('ACKNOWLEDGEMENT NUMBER')) return 'itr'
  if (f.includes('udyam') || t.includes('UDYAM REGISTRATION') || (t.includes('REGISTRATION CERTIFICATE') && t.includes('GST'))) return 'business_proof'
  if (f.includes('aadhaar') || f.includes('aadhar') || t.includes('UNIQUE IDENTIFICATION AUTHORITY') || t.includes('AADHAAR')) return 'aadhaar'
  if (f.split(/[^a-z]/).includes('pan') || (t.includes('PERMANENT ACCOUNT NUMBER') && t.length < 2500)) return 'pan'
  if (['payslip', 'salary', 'ppo', 'pension'].some((k) => f.includes(k)) || ['PAY SLIP', 'PAYSLIP', 'SALARY SLIP', 'NET PAY', 'PENSION PAYMENT ORDER'].some((k) => t.includes(k))) return 'income_proof'
  if (['statement', 'stmt', 'passbook', 'account'].some((k) => f.includes(k)) || ['STATEMENT OF ACCOUNT', 'ACCOUNT STATEMENT', 'CLOSING BALANCE', 'OPENING BALANCE'].some((k) => t.includes(k))) return 'bank_statement'
  if (/\.(csv|xlsx|xls)$/.test(f)) return 'bank_statement'
  return 'other'
}
