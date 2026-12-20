// The credit assessment report (DB_Admin): what is saved, the scorecard rules, and ONE validator used by both the form
// and the server (src/server/assessments.ts), so a report can never be saved in a shape the report pages cannot show.
// Layout follows the Yavira Credit Assessment and Management Summary reports (docs/CREDIT_ASSESSMENT.md).
import { toMoney } from '../../engine/financialEngine'

export type ProfileStatus = 'verified' | 'consistent' | 'not_verified' | 'mismatch' | 'unexplained'
export type RiskLevel = 'HIGH' | 'MEDIUM' | 'LOW'
export type DocStatus = 'provided' | 'partial' | 'not_provided' | 'not_applicable'
export type Recommendation = 'recommended' | 'with_conditions' | 'further_verification' | 'not_recommended'
export type AssessmentStatus = 'draft' | 'final'

export const PROFILE_STATUS_LABEL: Record<ProfileStatus, string> = {
  verified: 'Verified', consistent: 'Consistent', not_verified: 'Not verified', mismatch: 'Mismatch', unexplained: 'Unexplained',
}
export const DOC_STATUS_LABEL: Record<DocStatus, string> = { provided: 'Provided', partial: 'Partly provided', not_provided: 'Not provided', not_applicable: 'Not applicable' }
export const RECOMMENDATION_LABEL: Record<Recommendation, string> = {
  recommended: 'Recommended', with_conditions: 'Recommended with conditions', further_verification: 'Further verification required', not_recommended: 'Not recommended',
}
export const RECOMMENDATIONS = Object.keys(RECOMMENDATION_LABEL) as Recommendation[]

/** The six scorecard headings and their maximum points (total 100). */
export const SCORE_PARAMS = [
  { key: 'kyc', label: 'Customer KYC & identity', max: 15 },
  { key: 'stability', label: 'Business stability', max: 15 },
  { key: 'banking', label: 'Banking behaviour', max: 20 },
  { key: 'income', label: 'Income & profitability', max: 20 },
  { key: 'debt', label: 'Existing debt & liabilities', max: 15 },
  { key: 'repayment', label: 'Repayment capacity', max: 15 },
] as const
export type ScoreKey = (typeof SCORE_PARAMS)[number]['key']

/** points = null means NOT SCORABLE (no reliable evidence). indicative = where the documents point; never added into a score. */
export interface ScoreEntry { points: number | null; indicative: number | null; basis: string }

export interface ProfileItem { item: string; finding: string; status: ProfileStatus; source: string }
export interface ChecklistItem { label: string; status: DocStatus; note: string }
export interface RiskItem { factor: string; level: RiskLevel }
export interface LiabilityItem { lender: string; amount: string; outstanding: string; emi: string; frequency: string; evidence: string }

/** A checked file, as kept with the report (the file itself is never stored). */
export interface StoredDocument {
  filename: string
  kind: string
  verdict: string
  pages: number | null
  summary: string | null
  findings: { level: 'high' | 'medium' | 'low'; type: 'authenticity' | 'risk'; title: string }[]
}

/** Money values are 2-decimal rupee strings. */
export interface StoredMonth { month: string; entries: number; credits: string; debits: string; cashIn: string; emiOut: string; bounces: number; minBalance: string | null; closing: string | null }
export interface StoredParty { name: string; amount: string; count: number }
export interface StoredStatement {
  filename: string
  from: string
  to: string
  entries: number
  months: StoredMonth[]
  totals: { credits: string; debits: string; cashIn: string; cashOut: string; emiOut: string }
  avgMonthlyCredits: string
  cashSharePct: number
  bounces: { total: number; emi: number; cheque: number; charges: number }
  minBalance: string | null
  avgMonthEndBalance: string | null
  topPayers: StoredParty[]
  topPayees: StoredParty[]
  top3PayerSharePct: number
  financeFlows: StoredParty[]
}

export interface CreditAssessment {
  customerId: string | null
  applicantName: string
  appliedAs: string
  constitution: string
  businessNature: string
  address: string
  partners: string
  loanAmount: string | null
  tenure: string
  purpose: string
  security: string
  reportDate: string
  status: AssessmentStatus
  profile: ProfileItem[]
  background: string
  checklist: ChecklistItem[]
  documents: StoredDocument[]
  statements: StoredStatement[]
  positives: string[]
  negatives: string[]
  risks: RiskItem[]
  liabilities: LiabilityItem[]
  scores: Record<ScoreKey, ScoreEntry>
  recommendation: Recommendation | null
  reasons: string[]
  summary: string
  documentsRequired: string[]
  questions: string[]
  verifications: string[]
  preparedBy: string
  reviewedBy: string
}

/** A saved report (collection credit_assessments). */
export interface CreditAssessmentRow extends CreditAssessment {
  id: string
  customerName: string | null
  version: number
  created_by: string
  created_by_name: string
  created_at: string
  updated_by: string
  updated_by_name: string
  updated_at: string
  deleted_at: string | null
  deleted_by: string | null
}

/** The usual documents for a business borrower (the reports' "document checklist"). */
export const DEFAULT_CHECKLIST = [
  'Loan application (amount, tenure, purpose, security)',
  'Business registration (deed, COI / LLPIN, Udyam)',
  'PAN of the business and of each owner / partner',
  'Aadhaar of each owner / partner',
  'GST registration and GSTR-1 / GSTR-3B (12 months)',
  'ITR and audited financial statements (2 years)',
  'Bank statements (12 months, every account)',
  'Loan statements and sanction letters (existing loans)',
  'CIBIL / CRIF bureau reports (business and owners)',
  'Premises proof and site visit',
]

export const DEFAULT_PROFILE_ITEMS = [
  'Full legal name', 'Business name and constitution', 'Owners / partners / directors', 'Business address', 'Nature of business',
  'Establishment date', 'GST registration', 'PAN', 'Bank accounts supplied', 'Consistency across documents',
]

export function emptyScores(): Record<ScoreKey, ScoreEntry> {
  return Object.fromEntries(SCORE_PARAMS.map((p) => [p.key, { points: null, indicative: null, basis: '' }])) as Record<ScoreKey, ScoreEntry>
}

export function emptyAssessment(reportDate: string): CreditAssessment {
  return {
    customerId: null, applicantName: '', appliedAs: '', constitution: '', businessNature: '', address: '', partners: '',
    loanAmount: null, tenure: '', purpose: '', security: '', reportDate, status: 'draft',
    profile: DEFAULT_PROFILE_ITEMS.map((item) => ({ item, finding: '', status: 'not_verified', source: '' })),
    background: '',
    checklist: DEFAULT_CHECKLIST.map((label) => ({ label, status: 'not_provided', note: '' })),
    documents: [], statements: [], positives: [], negatives: [], risks: [], liabilities: [],
    scores: emptyScores(), recommendation: null, reasons: [], summary: '', documentsRequired: [], questions: [], verifications: [],
    preparedBy: '', reviewedBy: '',
  }
}

export interface ScoreSummary {
  /** Every heading was scored, so the total is a real score out of 100. */
  scorable: boolean
  /** Sum of the scored headings. */
  points: number
  /** Maximum of the scored headings (e.g. "4 supported out of 35"). */
  supportedMax: number
  scoredCount: number
  /** Sum of the indicative points of the headings that could NOT be scored (shown, never added to the score). */
  indicative: number
  indicativeMax: number
}

export function scoreSummary(scores: Record<ScoreKey, ScoreEntry>): ScoreSummary {
  let points = 0, supportedMax = 0, scoredCount = 0, indicative = 0, indicativeMax = 0
  for (const p of SCORE_PARAMS) {
    const s = scores[p.key]
    if (s.points != null) { points += s.points; supportedMax += p.max; scoredCount++ }
    else if (s.indicative != null) { indicative += s.indicative; indicativeMax += p.max }
  }
  return { scorable: scoredCount === SCORE_PARAMS.length, points, supportedMax, scoredCount, indicative, indicativeMax }
}

/** Overall risk of the assessment's flagged risk factors. */
export function highestRisk(risks: RiskItem[]): RiskLevel | null {
  if (risks.some((r) => r.level === 'HIGH')) return 'HIGH'
  if (risks.some((r) => r.level === 'MEDIUM')) return 'MEDIUM'
  return risks.length ? 'LOW' : null
}

// ---- validation (shared with the server) ----------------------------------------------------------------------

export class AssessmentInputError extends Error {}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
function fail(msg: string): never { throw new AssessmentInputError(msg) }

function text(o: Obj, key: string, max: number, label = key): string {
  const v = o[key]
  if (v == null) return ''
  if (typeof v !== 'string') fail(`${label} must be text.`)
  const t = v.trim()
  if (t.length > max) fail(`${label} is too long (at most ${max} characters).`)
  return t
}
function oneOf<T extends string>(v: unknown, allowed: readonly T[], label: string): T {
  if (!allowed.includes(v as T)) fail(`Choose a valid ${label}.`)
  return v as T
}
function list<T>(v: unknown, max: number, label: string, each: (item: unknown, i: number) => T): T[] {
  if (v == null) return []
  if (!Array.isArray(v)) fail(`${label} must be a list.`)
  if (v.length > max) fail(`${label} has too many entries (at most ${max}).`)
  return v.map(each)
}
const lines = (v: unknown, label: string, max = 30, len = 600): string[] =>
  list(v, max, label, (x) => { if (typeof x !== 'string') fail(`${label} must be text.`); const t = x.trim(); if (t.length > len) fail(`An entry in ${label} is too long.`); return t }).filter(Boolean)
function int(v: unknown, label: string, min = 0, max = 1e9): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) fail(`${label} must be a whole number.`)
  return v
}
function num(v: unknown, label: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(`${label} must be a number.`)
  return v
}
const MONEY_SIGNED = /^-?\d{1,15}\.\d{2}$/
function amt(v: unknown, label: string): string {
  if (typeof v !== 'string' || !MONEY_SIGNED.test(v)) fail(`${label} must be an amount with 2 decimals.`)
  return v
}
const amtOrNull = (v: unknown, label: string): string | null => (v == null ? null : amt(v, label))
const ISO = /^\d{4}-\d{2}-\d{2}$/
const MONTH = /^\d{4}-\d{2}$/

function party(v: unknown, label: string): StoredParty {
  if (!isObj(v)) fail(`${label} is invalid.`)
  return { name: text(v, 'name', 120, label), amount: amt(v.amount, label), count: int(v.count, label) }
}

function statement(v: unknown, i: number): StoredStatement {
  const label = `Statement ${i + 1}`
  if (!isObj(v)) fail(`${label} is invalid.`)
  const from = text(v, 'from', 10, label), to = text(v, 'to', 10, label)
  if (!ISO.test(from) || !ISO.test(to)) fail(`${label} has an invalid period.`)
  const t = isObj(v.totals) ? v.totals : fail(`${label} has no totals.`)
  const b = isObj(v.bounces) ? v.bounces : fail(`${label} has no bounce counts.`)
  return {
    filename: text(v, 'filename', 200, label), from, to, entries: int(v.entries, label),
    months: list(v.months, 36, `${label} months`, (m) => {
      if (!isObj(m) || typeof m.month !== 'string' || !MONTH.test(m.month)) fail(`${label} has an invalid month.`)
      return { month: m.month, entries: int(m.entries, label), credits: amt(m.credits, label), debits: amt(m.debits, label), cashIn: amt(m.cashIn, label), emiOut: amt(m.emiOut, label), bounces: int(m.bounces, label), minBalance: amtOrNull(m.minBalance, label), closing: amtOrNull(m.closing, label) }
    }),
    totals: { credits: amt(t.credits, label), debits: amt(t.debits, label), cashIn: amt(t.cashIn, label), cashOut: amt(t.cashOut, label), emiOut: amt(t.emiOut, label) },
    avgMonthlyCredits: amt(v.avgMonthlyCredits, label), cashSharePct: num(v.cashSharePct, label),
    bounces: { total: int(b.total, label), emi: int(b.emi, label), cheque: int(b.cheque, label), charges: int(b.charges, label) },
    minBalance: amtOrNull(v.minBalance, label), avgMonthEndBalance: amtOrNull(v.avgMonthEndBalance, label),
    topPayers: list(v.topPayers, 10, label, (p) => party(p, label)), topPayees: list(v.topPayees, 10, label, (p) => party(p, label)),
    top3PayerSharePct: num(v.top3PayerSharePct, label), financeFlows: list(v.financeFlows, 10, label, (p) => party(p, label)),
  }
}

function document(v: unknown, i: number): StoredDocument {
  const label = `Document ${i + 1}`
  if (!isObj(v)) fail(`${label} is invalid.`)
  return {
    filename: text(v, 'filename', 200, label), kind: text(v, 'kind', 40, label), verdict: text(v, 'verdict', 40, label),
    pages: v.pages == null ? null : int(v.pages, label, 0, 100000), summary: text(v, 'summary', 200, label) || null,
    findings: list(v.findings, 40, `${label} findings`, (f) => {
      if (!isObj(f)) fail(`${label} has an invalid finding.`)
      return { level: oneOf(f.level, ['high', 'medium', 'low'] as const, 'finding level'), type: oneOf(f.type, ['authenticity', 'risk'] as const, 'finding type'), title: text(f, 'title', 300, label) }
    }),
  }
}

/** Checks and tidies a report from the form. Throws AssessmentInputError with a message for the user. */
export function normaliseAssessment(raw: unknown): CreditAssessment {
  if (!isObj(raw)) fail('Invalid report.')
  const applicantName = text(raw, 'applicantName', 200, 'Applicant name')
  if (!applicantName) fail('Enter the applicant name.')
  const reportDate = text(raw, 'reportDate', 10, 'Report date')
  if (!ISO.test(reportDate)) fail('Enter a valid report date.')
  const rawAmount = raw.loanAmount == null || raw.loanAmount === '' ? null : String(raw.loanAmount).trim()
  if (rawAmount !== null && !/^\d{1,13}(\.\d{1,2})?$/.test(rawAmount)) fail('Enter the loan amount in rupees (at most 2 decimals), or leave it empty.')
  const loanAmount = rawAmount === null ? null : toMoney(rawAmount)
  if (loanAmount !== null && /^0+\.00$/.test(loanAmount)) fail('The loan amount must be more than zero, or leave it empty.')
  const scoresRaw = isObj(raw.scores) ? raw.scores : {}
  const scores = emptyScores()
  for (const p of SCORE_PARAMS) {
    const s = scoresRaw[p.key]
    if (s == null) continue
    if (!isObj(s)) fail(`${p.label}: invalid score.`)
    const points = s.points == null ? null : int(s.points, `${p.label} points`, 0, p.max)
    const indicative = points != null || s.indicative == null ? null : int(s.indicative, `${p.label} indicative points`, 0, p.max)
    scores[p.key] = { points, indicative, basis: text(s, 'basis', 1000, `${p.label} basis`) }
  }
  const customerId = raw.customerId == null || raw.customerId === '' ? null : text(raw, 'customerId', 100, 'Customer')
  return {
    customerId,
    applicantName,
    appliedAs: text(raw, 'appliedAs', 200, 'Applied as'),
    constitution: text(raw, 'constitution', 200, 'Constitution'),
    businessNature: text(raw, 'businessNature', 300, 'Business'),
    address: text(raw, 'address', 400, 'Address'),
    partners: text(raw, 'partners', 400, 'Owners / partners'),
    loanAmount,
    tenure: text(raw, 'tenure', 100, 'Tenure'),
    purpose: text(raw, 'purpose', 300, 'Purpose'),
    security: text(raw, 'security', 300, 'Security'),
    reportDate,
    status: oneOf(raw.status ?? 'draft', ['draft', 'final'] as const, 'status'),
    profile: list(raw.profile, 40, 'Customer profile', (v) => {
      if (!isObj(v)) fail('Customer profile has an invalid row.')
      return { item: text(v, 'item', 120, 'Profile item'), finding: text(v, 'finding', 800, 'Profile finding'), status: oneOf(v.status, Object.keys(PROFILE_STATUS_LABEL) as ProfileStatus[], 'verification status'), source: text(v, 'source', 300, 'Profile source') }
    }).filter((p) => p.item),
    background: text(raw, 'background', 4000, 'Background'),
    checklist: list(raw.checklist, 40, 'Document checklist', (v) => {
      if (!isObj(v)) fail('Document checklist has an invalid row.')
      return { label: text(v, 'label', 200, 'Checklist item'), status: oneOf(v.status, Object.keys(DOC_STATUS_LABEL) as DocStatus[], 'document status'), note: text(v, 'note', 300, 'Checklist note') }
    }).filter((c) => c.label),
    documents: list(raw.documents, 60, 'Documents checked', document),
    statements: list(raw.statements, 12, 'Statements', statement),
    positives: lines(raw.positives, 'Positive observations'),
    negatives: lines(raw.negatives, 'Negative observations'),
    risks: list(raw.risks, 40, 'Risk factors', (v) => {
      if (!isObj(v)) fail('Risk factors has an invalid row.')
      return { factor: text(v, 'factor', 400, 'Risk factor'), level: oneOf(v.level, ['HIGH', 'MEDIUM', 'LOW'] as const, 'risk level') }
    }).filter((r) => r.factor),
    liabilities: list(raw.liabilities, 40, 'Liabilities', (v) => {
      if (!isObj(v)) fail('Liabilities has an invalid row.')
      return { lender: text(v, 'lender', 200, 'Lender'), amount: text(v, 'amount', 100, 'Loan amount'), outstanding: text(v, 'outstanding', 100, 'Outstanding'), emi: text(v, 'emi', 100, 'EMI'), frequency: text(v, 'frequency', 60, 'Frequency'), evidence: text(v, 'evidence', 200, 'Evidence') }
    }).filter((l) => l.lender),
    scores,
    recommendation: raw.recommendation == null || raw.recommendation === '' ? null : oneOf(raw.recommendation, RECOMMENDATIONS, 'recommendation'),
    reasons: lines(raw.reasons, 'Reasons', 8),
    summary: text(raw, 'summary', 3000, 'Summary'),
    documentsRequired: lines(raw.documentsRequired, 'Documents still required'),
    questions: lines(raw.questions, 'Questions for the customer'),
    verifications: lines(raw.verifications, 'Verifications'),
    preparedBy: text(raw, 'preparedBy', 120, 'Prepared by'),
    reviewedBy: text(raw, 'reviewedBy', 120, 'Reviewed by'),
  }
}

/** A final report needs a recommendation. */
export function finalProblems(a: CreditAssessment): string[] {
  const out: string[] = []
  if (!a.recommendation) out.push('Choose a recommendation.')
  if (!a.summary) out.push('Write the summary (why).')
  return out
}
