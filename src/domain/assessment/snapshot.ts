// Turns checked files and statement analyses into what a credit assessment keeps (figures and findings, never the files),
// and suggests report entries from them for the analyst to accept or edit.
import { KINDS, type DocKind, type DocumentReport } from '../forensics/engine'
import { paiseToMoney, type PartyTotal, type StatementAnalysis } from './statementAnalysis'
import { formatShortINR } from '../dashboardStats'
import type { RiskItem, StoredDocument, StoredStatement } from './model'

const iso = (t: number) => new Date(t).toISOString().slice(0, 10)
const party = (p: PartyTotal) => ({ name: p.name.slice(0, 120), amount: paiseToMoney(p.amount), count: p.count })
const moneyOrNull = (p: number | null) => (p == null ? null : paiseToMoney(p))

export function toStoredStatement(a: StatementAnalysis): StoredStatement {
  return {
    filename: a.filename.slice(0, 200), from: iso(a.from), to: iso(a.to), entries: a.entries,
    months: a.months.slice(-36).map((m) => ({ month: m.month, entries: m.entries, credits: paiseToMoney(m.credits), debits: paiseToMoney(m.debits), cashIn: paiseToMoney(m.cashIn), emiOut: paiseToMoney(m.emiOut), bounces: m.bounces, minBalance: moneyOrNull(m.minBalance), closing: moneyOrNull(m.closing) })),
    totals: { credits: paiseToMoney(a.totals.credits), debits: paiseToMoney(a.totals.debits), cashIn: paiseToMoney(a.totals.cashIn), cashOut: paiseToMoney(a.totals.cashOut), emiOut: paiseToMoney(a.totals.emiOut) },
    avgMonthlyCredits: paiseToMoney(a.avgMonthlyCredits), cashSharePct: a.cashSharePct, bounces: a.bounces,
    minBalance: moneyOrNull(a.minBalance), avgMonthEndBalance: moneyOrNull(a.avgMonthEndBalance),
    topPayers: a.topPayers.map(party), topPayees: a.topPayees.map(party), top3PayerSharePct: a.top3PayerSharePct, financeFlows: a.financeFlows.map(party),
  }
}

export function toStoredDocument(r: DocumentReport): StoredDocument {
  return {
    filename: r.filename.slice(0, 200), kind: KINDS[r.kind as DocKind] ?? r.kind, verdict: r.verdict, pages: r.pages ?? null,
    summary: r.statementSummary ?? null,
    findings: r.findings.slice(0, 40).map((f) => ({ level: f.level, type: f.type, title: f.title.slice(0, 300) })),
  }
}

/** Overall forensic status of the checked files, as the reports headline it. */
export function forensicStatus(docs: StoredDocument[]): { label: 'CRITICAL' | 'CONCERNS' | 'CLEAR' | 'NOT CHECKED'; detail: string } {
  if (!docs.length) return { label: 'NOT CHECKED', detail: 'No documents were checked' }
  const altered = docs.filter((d) => d.verdict === 'Signs of alteration').length
  const serious = docs.filter((d) => d.verdict === 'Serious risk').length
  const explain = docs.filter((d) => d.verdict === 'Needs explanation').length
  if (altered) return { label: 'CRITICAL', detail: `${altered} of ${docs.length} file${docs.length === 1 ? '' : 's'} show signs of alteration; not a finding of fraud` }
  if (serious || explain) return { label: 'CONCERNS', detail: `${serious + explain} file${serious + explain === 1 ? '' : 's'} need explanation` }
  if (docs.every((d) => d.verdict === 'Not checked')) return { label: 'NOT CHECKED', detail: 'The files could not be checked' }
  return { label: 'CLEAR', detail: 'No sign of alteration found; a bank-sourced copy is still advised' }
}

/** Risk factors suggested from the P1 / P2 findings (the analyst keeps, edits or drops them). */
export function suggestedRisks(docs: StoredDocument[]): RiskItem[] {
  const seen = new Set<string>()
  const out: RiskItem[] = []
  for (const d of docs) for (const f of d.findings) {
    if (f.level === 'low') continue
    const factor = `${f.title} (${d.filename})`
    if (seen.has(f.title)) continue
    seen.add(f.title)
    out.push({ factor, level: f.level === 'high' ? 'HIGH' : 'MEDIUM' })
  }
  return out
}

/** Short observations from the statement figures, for the analyst to accept or edit. */
export function suggestedObservations(statements: StoredStatement[]): { positives: string[]; negatives: string[] } {
  const positives: string[] = [], negatives: string[] = []
  for (const s of statements) {
    const tag = `${s.filename} (${s.from} to ${s.to})`
    if (s.bounces.total === 0) positives.push(`No cheque or EMI returns in ${tag}.`)
    else negatives.push(`${s.bounces.total} returned payment${s.bounces.total === 1 ? '' : 's'} (${s.bounces.emi} EMI, ${s.bounces.cheque} cheque) in ${tag}.`)
    if (s.cashSharePct >= 20) negatives.push(`Cash deposits are ${s.cashSharePct}% of credits in ${tag}.`)
    if (s.top3PayerSharePct >= 60 && s.topPayers.length >= 1) negatives.push(`High concentration: the top payers are ${s.top3PayerSharePct}% of credits (${s.topPayers.slice(0, 3).map((p) => p.name).join(', ')}).`)
    if (s.minBalance != null && Number(s.minBalance) < 1000) negatives.push(`Thin balances: the lowest balance was ₹${s.minBalance} in ${tag}.`)
    if (s.financeFlows.length) negatives.push(`Money to or from finance companies / chit funds: ${s.financeFlows.slice(0, 4).map((p) => `${p.name} ${formatShortINR(p.amount)}`).join(', ')}.`)
    positives.push(`Average gross credits of ${formatShortINR(s.avgMonthlyCredits)} a month in ${tag} (not income until matched to invoices or returns).`)
  }
  return { positives, negatives }
}
