// Business rules and limits that are DATA, not code. The IM Enterprises original hard-coded these inside
// engines and services; Yavira keeps them here so an owner decision changes one line, with a test.
// Values reflect the decisions in docs/YAVIRA_DECISION_LOG.md (all dates 2026-12-16).

export const BUSINESS = {
  /** B-1: interest is a flat amount typed per loan; there is no rate-based pricing. */
  interestModel: 'flat_amount',
  /** B-2: frequencies the loan form may offer. 'ten_days' stays supported by the engine but is NOT offered. */
  offeredFrequencies: ['daily', 'weekly', 'two_weeks', 'monthly', 'other'] as const,
  /** B-4: a payment goes to one installment and may not exceed its remaining balance (no advance payments in the MVP). */
  allowAdvancePayments: false,
  /** C-1: Yavira pays no brokers. A future broker feature must be an explicit new decision. */
  brokerCommissionEnabled: false,
  /** D-1: no investors/partners, so no Partner role. */
  investorsEnabled: false,
  /** Roles that exist (decision E-1). */
  roles: ['DB_Admin', 'Manager', 'Staff'] as const,
  /** B-8 (OPEN): loan limits are not decided yet; null = no limit enforced. */
  limits: { minLoanAmount: null as string | null, maxLoanAmount: null as string | null, maxInstallments: 300 },
  /** D-4 (OPEN value): the minimum cash reserve is a setting the owner supplies before go-live. */
  defaultMinimumReserve: '0.00',
  /**
   * D-10 (OPEN, safe default): may the owner draw money that would take Business Cash below the minimum reserve?
   * false = such a drawing is refused (the same rule IM applies to partner withdrawals). Change only by an explicit decision.
   */
  drawingsMayBreachReserve: false,
  /** Prefixes for human-readable codes: PREFIX-000001 (decision A-4: format kept, letters configurable). */
  codePrefixes: { customer: 'CUST', loan: 'LOAN', receipt: 'RCPT', pool: 'POOL' },
  /** G-1: India-only. */
  locale: { currency: 'INR', numberLocale: 'en-IN', country: 'India', timeZone: 'Asia/Kolkata' },
  /**
   * Starter expense categories, seeded once into an empty category list. Derived from IM Enterprises' list WITHOUT its
   * commission/agent line (Yavira pays no brokers, C-1). Fully editable in the app; the list itself is an open item in the decision log (D-9).
   */
  defaultExpenseCategories: [
    'Office Rent', 'Staff Salaries', 'Travel & Conveyance', 'Loan Processing & Documentation', 'Printing & Stationery',
    'Telephone & Internet', 'Electricity & Utilities', 'Legal & Professional Fees', 'Bank Charges', 'Bad Debts / Loan Write-off', 'Miscellaneous',
  ] as readonly string[],
  /** Minimum length of a user-chosen password (Firebase's own floor is 6). */
  minPasswordLength: 8,
} as const
