// Reading and checking import files (customers, and running loans with the amount paid so far) before anything is saved.
// Pure functions: the browser uses them to preview every row, and the server re-runs the SAME code on what it receives, so a row
// that previews clean is a row the server accepts, and a tampered file cannot get past the server's own checks.
import Decimal from 'decimal.js'
import { determineLoanStatus, sumMoney, toMoney, type Money } from '../engine/financialEngine'
import { buildLoanSchedule } from './loanSchedule'
import { BUSINESS } from '../config/business'
import type { CustomerRow, LoanStatus, RepaymentFrequency } from '../types/database.types'

// ---------- Reading the file ----------

/** CSV / TSV text -> rows of cells. Handles quotes, doubled quotes, a BOM, CRLF, and picks the delimiter (comma, semicolon or tab) from the header line. */
export function parseDelimited(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '')
  const firstLine = src.split(/\r?\n/, 1)[0] ?? ''
  const counts: [string, number][] = [[',', firstLine.split(',').length], [';', firstLine.split(';').length], ['\t', firstLine.split('\t').length]]
  const delim = counts.sort((a, b) => b[1] - a[1])[0][0]
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (quoted) {
      if (c === '"') { if (src[i + 1] === '"') { cell += '"'; i++ } else quoted = false } else cell += c
    } else if (c === '"') quoted = true
    else if (c === delim) { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') { if (c === '\r' && src[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = '' }
    else cell += c
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row) }
  return rows.filter((r) => r.some((c) => c.trim() !== ''))
}

export interface ColumnSpec { key: string; label: string; required: boolean; aliases: string[]; example: string }
const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '')

export const CUSTOMER_COLUMNS: ColumnSpec[] = [
  { key: 'name', label: 'Name', required: true, aliases: ['customername', 'fullname'], example: 'Ravi Kumar' },
  { key: 'mobile', label: 'Mobile', required: true, aliases: ['phone', 'mobilenumber', 'phonenumber'], example: '9876543210' },
  { key: 'shortName', label: 'Short name', required: false, aliases: ['short'], example: 'Ravi' },
  { key: 'altMobile', label: 'Alternate mobile', required: false, aliases: ['alternatemobile', 'altphone', 'mobile2'], example: '' },
  { key: 'address', label: 'Address', required: false, aliases: [], example: '12 Market Road' },
  { key: 'area', label: 'Area', required: false, aliases: ['locality'], example: 'Gandhipuram' },
  { key: 'district', label: 'District', required: false, aliases: [], example: 'Coimbatore' },
  { key: 'state', label: 'State', required: false, aliases: [], example: 'Tamil Nadu' },
  { key: 'occupation', label: 'Occupation', required: false, aliases: ['work', 'job'], example: 'Shop owner' },
  { key: 'referenceName', label: 'Reference name', required: false, aliases: ['reference', 'referredby'], example: '' },
  { key: 'referenceMobile', label: 'Reference mobile', required: false, aliases: ['referencephone'], example: '' },
  { key: 'notes', label: 'Notes', required: false, aliases: ['remarks', 'note'], example: '' },
]
export const LOAN_COLUMNS: ColumnSpec[] = [
  { key: 'customer', label: 'Customer (code or mobile)', required: true, aliases: ['customercode', 'customermobile', 'mobile', 'customerid'], example: '9876543210' },
  { key: 'loanAmount', label: 'Loan amount', required: true, aliases: ['principal', 'amount', 'loan'], example: '30000' },
  { key: 'interestAmount', label: 'Interest amount', required: false, aliases: ['interest'], example: '6000' },
  { key: 'installments', label: 'Number of installments', required: true, aliases: ['numberofinstallments', 'emis', 'noofinstallments', 'instalments'], example: '10' },
  { key: 'frequency', label: 'Frequency', required: false, aliases: ['repaymentfrequency'], example: 'monthly' },
  { key: 'firstDueDate', label: 'First due date', required: true, aliases: ['startdate', 'firstinstallmentdate', 'firstemidate'], example: '05/02/2027' },
  { key: 'issueDate', label: 'Loan issue date', required: true, aliases: ['loanissuedate', 'issued', 'disbursementdate'], example: '05/01/2027' },
  { key: 'paidSoFar', label: 'Paid so far', required: false, aliases: ['amountpaid', 'collected', 'paid'], example: '9000' },
  { key: 'customDays', label: 'Every N days (only for "other")', required: false, aliases: ['customfrequencydays', 'days'], example: '' },
  { key: 'contactPerson', label: 'Contact person', required: false, aliases: [], example: '' },
  { key: 'contactNumber', label: 'Contact number', required: false, aliases: ['contactmobile'], example: '' },
]

export interface FileRow { line: number; values: Record<string, string> }
export interface ReadTable { rows: FileRow[]; ignoredHeaders: string[]; missingRequired: string[] }

/** Maps the header row to the known columns (case, spaces and punctuation ignored, common alternative names accepted). */
export function readTable(text: string, columns: ColumnSpec[]): ReadTable {
  const cells = parseDelimited(text)
  if (cells.length === 0) return { rows: [], ignoredHeaders: [], missingRequired: columns.filter((c) => c.required).map((c) => c.label) }
  const header = cells[0].map(norm)
  const index = new Map<string, number>()
  columns.forEach((c) => {
    const at = header.findIndex((h) => h === norm(c.key) || h === norm(c.label) || c.aliases.includes(h))
    if (at >= 0) index.set(c.key, at)
  })
  const used = new Set(index.values())
  return {
    rows: cells.slice(1).map((r, i) => ({ line: i + 2, values: Object.fromEntries(columns.map((c) => [c.key, (index.has(c.key) ? r[index.get(c.key) as number] ?? '' : '').trim()])) })),
    ignoredHeaders: cells[0].filter((_, i) => !used.has(i) && cells[0][i].trim() !== ''),
    missingRequired: columns.filter((c) => c.required && !index.has(c.key)).map((c) => c.label),
  }
}

export const templateCsv = (columns: ColumnSpec[]): string => `${columns.map((c) => c.label).join(',')}\n${columns.map((c) => c.example).join(',')}\n`

// ---------- Field parsers ----------

export function normalizeMobile(raw: string): string | null {
  const digits = raw.replace(/[\s()-]/g, '').replace(/^\+?91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '')
  return /^\d{10}$/.test(digits) ? digits : null
}

/** DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY or YYYY-MM-DD, as a real calendar date; null otherwise. Two-digit years are refused rather than guessed. */
export function parseImportDate(raw: string): string | null {
  const s = raw.trim()
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s) ?? ((x) => (x ? [x[0], x[3], x[2], x[1]] : null))(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s))
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const iso = `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  const t = new Date(`${iso}T00:00:00Z`)
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === iso ? iso : null
}

export function parseImportMoney(raw: string): Money | null {
  const s = raw.replace(/[₹\s,]/g, '').replace(/^rs\.?/i, '')
  return /^\d+(\.\d{1,2})?$/.test(s) ? toMoney(s) : null
}

const FREQUENCIES: Record<string, RepaymentFrequency> = { daily: 'daily', day: 'daily', weekly: 'weekly', week: 'weekly', fortnightly: 'two_weeks', biweekly: 'two_weeks', twoweeks: 'two_weeks', every2weeks: 'two_weeks', monthly: 'monthly', month: 'monthly', other: 'other', custom: 'other' }
export function parseFrequency(raw: string): RepaymentFrequency | null {
  if (!raw.trim()) return 'monthly'
  const f = FREQUENCIES[raw.toLowerCase().replace(/[^a-z0-9]/g, '')]
  return f && (BUSINESS.offeredFrequencies as readonly string[]).includes(f) ? f : null
}

// ---------- Customers ----------

export interface CustomerInput { name: string; mobile: string; shortName: string | null; altMobile: string | null; address: string | null; area: string | null; district: string | null; state: string | null; occupation: string | null; referenceName: string | null; referenceMobile: string | null; notes: string | null }
export type CustomerRowResult = { status: 'ok'; customer: CustomerInput } | { status: 'exists'; customer: CustomerInput; existingCode: string } | { status: 'error'; message: string }

const LIMITS: Record<string, number> = { name: 120, shortName: 60, address: 300, area: 100, district: 100, state: 100, occupation: 100, referenceName: 120, notes: 1000 }

/** `existingByMobile`: mobile -> code of a customer already on file. `seen`: mobiles already used earlier in this file (mutated). */
export function checkCustomerRow(values: Record<string, string>, existingByMobile: ReadonlyMap<string, string>, seen: Set<string>, skipExisting: boolean): CustomerRowResult {
  const v = values
  if (!v.name) return { status: 'error', message: 'Name is missing.' }
  for (const [k, max] of Object.entries(LIMITS)) if ((v[k] ?? '').length > max) return { status: 'error', message: `${k} is longer than ${max} characters.` }
  const mobile = normalizeMobile(v.mobile ?? '')
  if (!mobile) return { status: 'error', message: `Mobile "${v.mobile ?? ''}" is not a 10-digit number.` }
  const opt = (key: string, label: string): { value: string | null; error?: string } => {
    if (!v[key]) return { value: null }
    const n = normalizeMobile(v[key])
    return n ? { value: n } : { value: null, error: `${label} "${v[key]}" is not a 10-digit number.` }
  }
  const alt = opt('altMobile', 'Alternate mobile')
  const ref = opt('referenceMobile', 'Reference mobile')
  if (alt.error || ref.error) return { status: 'error', message: (alt.error ?? ref.error) as string }
  const customer: CustomerInput = { name: v.name, mobile, shortName: v.shortName || null, altMobile: alt.value, address: v.address || null, area: v.area || null, district: v.district || null, state: v.state || null, occupation: v.occupation || null, referenceName: v.referenceName || null, referenceMobile: ref.value, notes: v.notes || null }
  if (seen.has(mobile)) return { status: 'error', message: `Mobile ${mobile} appears more than once in this file.` }
  seen.add(mobile)
  const existing = existingByMobile.get(mobile)
  if (existing) return skipExisting ? { status: 'exists', customer, existingCode: existing } : { status: 'error', message: `Mobile ${mobile} already belongs to ${existing}.` }
  return { status: 'ok', customer }
}

// ---------- Running loans ----------

export interface CustomerDirectory { byCode: ReadonlyMap<string, Pick<CustomerRow, 'id' | 'customer_code' | 'name'>>; byMobile: ReadonlyMap<string, Pick<CustomerRow, 'id' | 'customer_code' | 'name'>[]> }

export interface LoanImportPlan {
  customerId: string
  customerCode: string
  customerName: string
  loanAmount: Money
  interestAmount: Money
  totalRepayment: Money
  frequency: RepaymentFrequency
  customFrequencyDays: number | null
  issueDate: string
  contactPerson: string | null
  contactNumber: string | null
  dueDates: string[]
  amounts: Money[]
  /** How much of each installment was already paid before this system: oldest first, one part-paid at most. */
  paid: Money[]
  paidTotal: Money
  outstanding: Money
  status: LoanStatus
  nextDue: string | null
}
export type LoanRowResult = { ok: true; plan: LoanImportPlan } | { ok: false; message: string }

/** Spreads what was paid over the installments, oldest first: whole installments, then the remainder on the next one. */
export function allocatePaid(amounts: Money[], paid: Money): Money[] {
  let left = new Decimal(paid)
  return amounts.map((a) => {
    const take = Decimal.min(left, new Decimal(a))
    left = left.minus(take)
    return toMoney(take)
  })
}

export function planLoanRow(values: Record<string, string>, directory: CustomerDirectory, today: string): LoanRowResult {
  const v = values
  const ref = (v.customer ?? '').trim()
  if (!ref) return { ok: false, message: 'Customer (code or mobile) is missing.' }
  let customer = directory.byCode.get(ref.toUpperCase())
  if (!customer) {
    const mobile = normalizeMobile(ref)
    const matches = mobile ? directory.byMobile.get(mobile) ?? [] : []
    if (matches.length > 1) return { ok: false, message: `Mobile ${mobile} belongs to ${matches.length} customers (${matches.map((m) => m.customer_code).join(', ')}). Use the customer code instead.` }
    customer = matches[0]
  }
  if (!customer) return { ok: false, message: `No customer found for "${ref}". Import the customer first, or check the code or mobile.` }

  const loanAmount = parseImportMoney(v.loanAmount ?? '')
  if (!loanAmount || new Decimal(loanAmount).lessThanOrEqualTo(0)) return { ok: false, message: `Loan amount "${v.loanAmount ?? ''}" is not a valid amount.` }
  const interestAmount = v.interestAmount ? parseImportMoney(v.interestAmount) : '0.00'
  if (!interestAmount) return { ok: false, message: `Interest amount "${v.interestAmount}" is not a valid amount.` }
  const count = Number(v.installments)
  if (!Number.isInteger(count) || count < 1 || count > BUSINESS.limits.maxInstallments) return { ok: false, message: `Number of installments "${v.installments ?? ''}" must be a whole number from 1 to ${BUSINESS.limits.maxInstallments}.` }
  const frequency = parseFrequency(v.frequency ?? '')
  if (!frequency) return { ok: false, message: `Frequency "${v.frequency}" is not one of: daily, weekly, every 2 weeks, monthly, other.` }
  let customDays: number | null = null
  if (frequency === 'other') {
    customDays = Number(v.customDays)
    if (!Number.isInteger(customDays) || customDays < 1) return { ok: false, message: 'Frequency "other" needs "Every N days" (a whole number).' }
  }
  const firstDue = parseImportDate(v.firstDueDate ?? '')
  if (!firstDue) return { ok: false, message: `First due date "${v.firstDueDate ?? ''}" is not a valid date (use DD/MM/YYYY).` }
  const issueDate = parseImportDate(v.issueDate ?? '')
  if (!issueDate) return { ok: false, message: `Loan issue date "${v.issueDate ?? ''}" is not a valid date (use DD/MM/YYYY).` }
  if (issueDate > firstDue) return { ok: false, message: 'The loan issue date is after the first due date.' }
  const paidSoFar = v.paidSoFar ? parseImportMoney(v.paidSoFar) : '0.00'
  if (!paidSoFar) return { ok: false, message: `Paid so far "${v.paidSoFar}" is not a valid amount.` }
  const contactNumber = v.contactNumber ? normalizeMobile(v.contactNumber) : null
  if (v.contactNumber && !contactNumber) return { ok: false, message: `Contact number "${v.contactNumber}" is not a 10-digit number.` }

  let schedule
  try {
    schedule = buildLoanSchedule({ loanAmount, interestAmount, numberOfInstallments: count, repaymentFrequency: frequency, customFrequencyDays: customDays ?? undefined, startDate: firstDue })
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'The schedule could not be built.' }
  }
  if (new Decimal(paidSoFar).greaterThan(schedule.totalRepayment)) return { ok: false, message: `Paid so far (${paidSoFar}) is more than the total repayment (${schedule.totalRepayment}).` }
  const paid = allocatePaid(schedule.installmentAmounts, paidSoFar)
  const remaining = schedule.installmentAmounts.map((a, i) => toMoney(new Decimal(a).minus(paid[i])))
  const outstanding = sumMoney(remaining)
  const unpaid = schedule.dueDates.map((d, i) => ({ d, r: remaining[i] })).filter((x) => new Decimal(x.r).greaterThan(0))
  return {
    ok: true,
    plan: {
      customerId: customer.id, customerCode: customer.customer_code, customerName: customer.name, loanAmount, interestAmount: schedule.interestAmount, totalRepayment: schedule.totalRepayment,
      frequency, customFrequencyDays: customDays, issueDate, contactPerson: v.contactPerson || null, contactNumber,
      dueDates: schedule.dueDates, amounts: schedule.installmentAmounts, paid, paidTotal: paidSoFar, outstanding,
      status: determineLoanStatus(outstanding, unpaid.some((x) => x.d < today)), nextDue: unpaid.length ? unpaid[0].d : null,
    },
  }
}

/** Firestore writes a loan import needs: the loan, its installments and its first schedule revision. */
export const writesForLoan = (plan: Pick<LoanImportPlan, 'dueDates'>): number => plan.dueDates.length + 2
