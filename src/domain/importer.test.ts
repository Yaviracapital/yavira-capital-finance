import { describe, expect, it } from 'vitest'
import { allocatePaid, checkCustomerRow, CUSTOMER_COLUMNS, LOAN_COLUMNS, normalizeMobile, parseDelimited, parseFrequency, parseImportDate, parseImportMoney, planLoanRow, readTable, templateCsv, writesForLoan, type CustomerDirectory } from './importer'

describe('parseDelimited', () => {
  it('reads commas, quotes, doubled quotes, CRLF and a BOM', () => {
    expect(parseDelimited('\uFEFFName,Notes\r\n"Kumar, R","said ""hi"""\r\nAnu,\r\n')).toEqual([['Name', 'Notes'], ['Kumar, R', 'said "hi"'], ['Anu', '']])
  })
  it('detects semicolons and tabs (pasted from Excel) and skips blank lines', () => {
    expect(parseDelimited('a;b\n1;2\n\n')).toEqual([['a', 'b'], ['1', '2']])
    expect(parseDelimited('a\tb\n1\t2')).toEqual([['a', 'b'], ['1', '2']])
  })
  it('keeps a newline inside a quoted cell', () => {
    expect(parseDelimited('a,b\n"line1\nline2",x')).toEqual([['a', 'b'], ['line1\nline2', 'x']])
  })
})

describe('readTable', () => {
  it('matches headers by label, key or common alternative, ignoring case and punctuation, and reports what is missing or ignored', () => {
    const t = readTable('NAME, Phone ,Colour\nRavi,9876543210,red', CUSTOMER_COLUMNS)
    expect(t.rows[0]).toMatchObject({ line: 2, values: { name: 'Ravi', mobile: '9876543210', address: '' } })
    expect(t.ignoredHeaders).toEqual(['Colour'])
    expect(t.missingRequired).toEqual([])
    expect(readTable('Name\nRavi', CUSTOMER_COLUMNS).missingRequired).toEqual(['Mobile'])
    expect(readTable('', LOAN_COLUMNS).missingRequired.length).toBeGreaterThan(0)
  })
  it('the downloadable template reads back as a valid table', () => {
    const t = readTable(templateCsv(LOAN_COLUMNS), LOAN_COLUMNS)
    expect(t.missingRequired).toEqual([])
    expect(t.rows).toHaveLength(1)
  })
})

describe('field parsers', () => {
  it('mobiles: 10 digits, with +91, 0 prefix, spaces and dashes tolerated', () => {
    expect(['9876543210', '+91 98765 43210', '09876543210', '98765-43210', '(98765) 43210'].map(normalizeMobile)).toEqual(Array(5).fill('9876543210'))
    expect(['', '12345', '98765432101', 'abc'].map(normalizeMobile)).toEqual([null, null, null, null])
  })
  it('dates: DD/MM/YYYY first, ISO too, real dates only, no guessing two-digit years', () => {
    expect(parseImportDate('05/02/2027')).toBe('2027-02-05')
    expect(parseImportDate('5-2-2027')).toBe('2027-02-05')
    expect(parseImportDate('05.02.2027')).toBe('2027-02-05')
    expect(parseImportDate('2027-02-05')).toBe('2027-02-05')
    expect(['31/02/2027', '05/02/27', '2027/02/05', 'tomorrow', ''].map(parseImportDate)).toEqual([null, null, null, null, null])
    expect(parseImportDate('29/02/2028')).toBe('2028-02-29')
  })
  it('money: commas, rupee sign and Rs accepted; more than 2 decimals or text refused', () => {
    expect(['30000', '₹ 30,000.5', 'Rs. 1,20,000', '0'].map(parseImportMoney)).toEqual(['30000.00', '30000.50', '120000.00', '0.00'])
    expect(['', '1.234', '-5', 'ten'].map(parseImportMoney)).toEqual([null, null, null, null])
  })
  it('frequency words', () => {
    expect(['', 'Monthly', 'WEEKLY', 'Fortnightly', 'every 2 weeks', 'daily', 'custom'].map(parseFrequency)).toEqual(['monthly', 'monthly', 'weekly', 'two_weeks', 'two_weeks', 'daily', 'other'])
    expect(parseFrequency('yearly')).toBeNull()
  })
})

describe('checkCustomerRow', () => {
  const base = { name: 'Ravi Kumar', mobile: '98765 43210', shortName: '', altMobile: '', address: '', area: '', district: '', state: '', occupation: '', referenceName: '', referenceMobile: '', notes: '' }
  const none = new Map<string, string>()
  it('accepts a good row and normalises the mobile', () => {
    expect(checkCustomerRow(base, none, new Set(), true)).toMatchObject({ status: 'ok', customer: { name: 'Ravi Kumar', mobile: '9876543210', address: null } })
  })
  it('explains each kind of problem', () => {
    expect(checkCustomerRow({ ...base, name: '' }, none, new Set(), true)).toEqual({ status: 'error', message: 'Name is missing.' })
    expect(checkCustomerRow({ ...base, mobile: '123' }, none, new Set(), true)).toMatchObject({ status: 'error', message: expect.stringContaining('not a 10-digit') })
    expect(checkCustomerRow({ ...base, altMobile: 'x' }, none, new Set(), true)).toMatchObject({ status: 'error', message: expect.stringContaining('Alternate mobile') })
    expect(checkCustomerRow({ ...base, name: 'x'.repeat(121) }, none, new Set(), true)).toMatchObject({ status: 'error', message: expect.stringContaining('longer than 120') })
  })
  it('a mobile twice in the same file is an error; one already on file is skipped (or an error if skipping is off)', () => {
    const seen = new Set<string>()
    expect(checkCustomerRow(base, none, seen, true).status).toBe('ok')
    expect(checkCustomerRow(base, none, seen, true)).toMatchObject({ status: 'error', message: expect.stringContaining('more than once') })
    const existing = new Map([['9876543210', 'CUST-000007']])
    expect(checkCustomerRow(base, existing, new Set(), true)).toMatchObject({ status: 'exists', existingCode: 'CUST-000007' })
    expect(checkCustomerRow(base, existing, new Set(), false)).toMatchObject({ status: 'error', message: expect.stringContaining('CUST-000007') })
  })
})

describe('allocatePaid', () => {
  it('fills the oldest installments first and puts the remainder on the next one', () => {
    expect(allocatePaid(['1000.00', '1000.00', '1000.00'], '1500.50')).toEqual(['1000.00', '500.50', '0.00'])
    expect(allocatePaid(['1000.00', '1000.00'], '0')).toEqual(['0.00', '0.00'])
    expect(allocatePaid(['1000.00', '1000.00'], '2000.00')).toEqual(['1000.00', '1000.00'])
  })
})

describe('planLoanRow', () => {
  const ravi = { id: 'C1', customer_code: 'CUST-000001', name: 'Ravi' }
  const dir: CustomerDirectory = { byCode: new Map([['CUST-000001', ravi]]), byMobile: new Map([['9876543210', [ravi]], ['9111111111', [ravi, { id: 'C2', customer_code: 'CUST-000002', name: 'Twin' }]]]) }
  const row = { customer: '9876543210', loanAmount: '30,000', interestAmount: '6000', installments: '3', frequency: 'monthly', firstDueDate: '05/02/2027', issueDate: '05/01/2027', paidSoFar: '15000', customDays: '', contactPerson: '', contactNumber: '' }
  const TODAY = '2027-03-10'

  it('builds the loan exactly as a created loan would be, with the paid amount spread oldest first', () => {
    const r = planLoanRow(row, dir, TODAY)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const p = r.plan
    expect([p.customerCode, p.totalRepayment, p.dueDates, p.amounts]).toEqual(['CUST-000001', '36000.00', ['2027-02-05', '2027-03-05', '2027-04-05'], ['12000.00', '12000.00', '12000.00']])
    expect(p.paid).toEqual(['12000.00', '3000.00', '0.00'])
    expect([p.outstanding, p.paidTotal, p.nextDue, p.status]).toEqual(['21000.00', '15000.00', '2027-03-05', 'overdue']) // the March installment is part paid and past due
  })
  it('status: active when nothing is late, closed when fully paid', () => {
    const early = planLoanRow({ ...row, paidSoFar: '24000' }, dir, '2027-03-10')
    expect(early.ok && early.plan.status).toBe('active') // Feb and Mar paid, Apr not yet due
    const done = planLoanRow({ ...row, paidSoFar: '36000' }, dir, TODAY)
    expect(done.ok && [done.plan.status, done.plan.outstanding, done.plan.nextDue]).toEqual(['closed', '0.00', null])
  })
  it('finds the customer by code (any case) or mobile, and refuses an unknown or ambiguous one', () => {
    expect(planLoanRow({ ...row, customer: 'cust-000001' }, dir, TODAY).ok).toBe(true)
    expect(planLoanRow({ ...row, customer: '9000000000' }, dir, TODAY)).toMatchObject({ ok: false, message: expect.stringContaining('No customer found') })
    expect(planLoanRow({ ...row, customer: '9111111111' }, dir, TODAY)).toMatchObject({ ok: false, message: expect.stringContaining('CUST-000001, CUST-000002') })
    expect(planLoanRow({ ...row, customer: '' }, dir, TODAY)).toMatchObject({ ok: false })
  })
  it('names the field that is wrong', () => {
    const msg = (over: Record<string, string>) => { const r = planLoanRow({ ...row, ...over }, dir, TODAY); return r.ok ? 'OK' : r.message }
    expect(msg({ loanAmount: 'abc' })).toMatch(/Loan amount/)
    expect(msg({ installments: '0' })).toMatch(/installments/)
    expect(msg({ frequency: 'yearly' })).toMatch(/Frequency/)
    expect(msg({ firstDueDate: '31/02/2027' })).toMatch(/First due date/)
    expect(msg({ issueDate: '10/02/2027' })).toMatch(/issue date is after/)
    expect(msg({ paidSoFar: '36000.01' })).toMatch(/more than the total/)
    expect(msg({ frequency: 'other', customDays: '' })).toMatch(/Every N days/)
    expect(msg({ contactNumber: '12' })).toMatch(/Contact number/)
  })
  it('a custom frequency uses its day count', () => {
    const r = planLoanRow({ ...row, frequency: 'other', customDays: '10', installments: '2', paidSoFar: '0' }, dir, TODAY)
    expect(r.ok && r.plan.dueDates).toEqual(['2027-02-05', '2027-02-15'])
  })
  it('counts the writes a loan needs (loan + installments + revision) so imports can be split safely', () => {
    expect(writesForLoan({ dueDates: Array(10).fill('x') })).toBe(12)
  })
})
