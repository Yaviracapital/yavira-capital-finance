// Statement analysis for the credit assessment: the figures an analyst reads off a bank statement (monthly credits and
// debits, cash, bounces, balances, who pays and who is paid), worked out from the entries the forensic reader extracted.
// Pure and integer: amounts are whole paise from the reader, converted to 2-decimal money strings only for storage.
import { BOUNCE_RE, CASH_RE, CHARGE_RE, EMI_RE, FX_CHIT, fxParty, type DocumentReport, type Tx } from '../forensics/engine'

export interface MonthRow {
  /** YYYY-MM */
  month: string
  entries: number
  credits: number
  debits: number
  cashIn: number
  cashOut: number
  /** Debits that look like loan EMIs / NACH / finance (visible debt service). */
  emiOut: number
  bounces: number
  /** Lowest printed balance in the month (null when the statement has no balance column). */
  minBalance: number | null
  closing: number | null
}

export interface PartyTotal { name: string; amount: number; count: number }

export interface StatementAnalysis {
  filename: string
  from: number
  to: number
  entries: number
  months: MonthRow[]
  totals: { credits: number; debits: number; cashIn: number; cashOut: number; emiOut: number }
  /** Average gross credits per calendar month covered (part months count as months). */
  avgMonthlyCredits: number
  cashSharePct: number
  bounces: { total: number; emi: number; cheque: number; charges: number }
  minBalance: number | null
  avgMonthEndBalance: number | null
  topPayers: PartyTotal[]
  topPayees: PartyTotal[]
  top3PayerSharePct: number
  /** Money to or from chit funds, finance companies, NBFCs and gold-loan lenders (paise, both directions). */
  financeFlows: PartyTotal[]
}

const monthOf = (t: number): string => new Date(t).toISOString().slice(0, 7)
const pct = (part: number, whole: number): number => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0)

function top(map: Map<string, PartyTotal>, n: number): PartyTotal[] {
  return [...map.values()].filter((p) => p.amount > 0).sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name)).slice(0, n)
}
function add(map: Map<string, PartyTotal>, name: string, amount: number): void {
  const p = map.get(name) ?? { name, amount: 0, count: 0 }
  p.amount += amount; p.count++
  map.set(name, p)
}

/** Analyses one statement's entries (already in date order, as the reader returns them). */
export function analyseStatement(filename: string, tx: Tx[]): StatementAnalysis | null {
  if (!tx.length) return null
  const months = new Map<string, MonthRow>()
  const payers = new Map<string, PartyTotal>(), payees = new Map<string, PartyTotal>(), finance = new Map<string, PartyTotal>()
  const bounces = { total: 0, emi: 0, cheque: 0, charges: 0 }
  let minBalance: number | null = null
  for (const t of tx) {
    const key = monthOf(t.date)
    const m = months.get(key) ?? { month: key, entries: 0, credits: 0, debits: 0, cashIn: 0, cashOut: 0, emiOut: 0, bounces: 0, minBalance: null, closing: null }
    m.entries++; m.credits += t.credit; m.debits += t.debit
    const cash = CASH_RE.test(t.narration)
    if (cash) { m.cashIn += t.credit; m.cashOut += t.debit }
    if (t.debit && EMI_RE.test(t.narration) && !BOUNCE_RE.test(t.narration)) m.emiOut += t.debit
    if (BOUNCE_RE.test(t.narration)) {
      if (CHARGE_RE.test(t.narration) && t.debit < 100_000) bounces.charges++
      else {
        bounces.total++; m.bounces++
        if (EMI_RE.test(t.narration)) bounces.emi++
        else if (/CHQ|CHEQUE|CLG|INWARD|OUTWARD/i.test(t.narration)) bounces.cheque++
      }
    }
    if (t.balance != null) {
      m.minBalance = m.minBalance == null ? t.balance : Math.min(m.minBalance, t.balance)
      m.closing = t.balance
      minBalance = minBalance == null ? t.balance : Math.min(minBalance, t.balance)
    }
    months.set(key, m)
    const party = fxParty(t.narration)
    if (party && !cash) {
      if (t.credit) add(payers, party, t.credit)
      if (t.debit) add(payees, party, t.debit)
    }
    if (FX_CHIT.test(t.narration)) add(finance, party || t.narration.slice(0, 40), t.credit + t.debit)
  }
  const rows = [...months.values()].sort((a, b) => a.month.localeCompare(b.month))
  const totals = rows.reduce((a, m) => ({ credits: a.credits + m.credits, debits: a.debits + m.debits, cashIn: a.cashIn + m.cashIn, cashOut: a.cashOut + m.cashOut, emiOut: a.emiOut + m.emiOut }), { credits: 0, debits: 0, cashIn: 0, cashOut: 0, emiOut: 0 })
  const closings = rows.map((m) => m.closing).filter((c): c is number => c != null)
  const topPayers = top(payers, 5)
  return {
    filename,
    from: tx[0].date,
    to: tx[tx.length - 1].date,
    entries: tx.length,
    months: rows,
    totals,
    avgMonthlyCredits: Math.round(totals.credits / rows.length),
    cashSharePct: pct(totals.cashIn, totals.credits),
    bounces,
    minBalance,
    avgMonthEndBalance: closings.length ? Math.round(closings.reduce((a, b) => a + b, 0) / closings.length) : null,
    topPayers,
    topPayees: top(payees, 5),
    top3PayerSharePct: pct(topPayers.slice(0, 3).reduce((a, p) => a + p.amount, 0), totals.credits),
    financeFlows: top(finance, 8),
  }
}

/** Every statement in a set of checked documents that was read entry by entry. */
export function analyseReports(reports: DocumentReport[]): StatementAnalysis[] {
  return reports.flatMap((r) => (r.transactions?.length ? [analyseStatement(r.filename, r.transactions)].filter((a): a is StatementAnalysis => a !== null) : []))
}

/** Whole paise as a 2-decimal money string ("123456" -> "1234.56"), exact (no floating point). */
export function paiseToMoney(paise: number): string {
  const p = Math.round(paise)
  const sign = p < 0 ? '-' : ''
  const abs = Math.abs(p)
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
}
