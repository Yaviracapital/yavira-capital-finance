# PORTING_NOTES.md — what was taken from IM Enterprises Finance, and every deviation

Source: the IM Enterprises Finance reference application, commit `8fda1de`. The detailed audit of that application is kept with its owner and is deliberately NOT copied into this repository. Decisions: `docs/YAVIRA_DECISION_LOG.md`.
`docs/PORTED_FILES_FIDELITY.txt` lists, for every ported file, whether it is byte-identical to the IM source (sha256).

## Rule
Financial engines are the specification. They are copied **unchanged**; behaviour changes only through an explicit decision, a failing test first,
and an entry here.

## Byte-identical (24 of 30 ported files, including 8 engines and their tests)
`financialEngine`, `scheduleEngine`, `collectionCalendarEngine`, `collectionReportEngine`, `dueMessageEngine`, `customerLoanNumberEngine`,
`shortNameEngine`, `paymentModes`, `utils/{currency,date,setupCode,reportFilename}` and their IM tests (`financialEngine`, `scheduleEngine`,
`schedulePlan`, `collectionCalendar`, `collectionReport`, `customerLoanNumber`, `shortName`, `paymentModes`, `currency`, `date`, `reportFilename`).

Consequence: the engine still *supports* `ten_days` frequency and the `cancelled` / `consolidated` loan statuses, and the types keep them. Yavira's UI/services
never offer or set them (decisions B-2, B-9, B-10; `src/config/business.ts`). Removing them from the engine later is a separate, explicit change.

## Modified files and exactly how

| File | Change | Why | Formulas changed? |
|---|---|---|---|
| `engine/capitalEngine.ts` (960 → ~515 lines) | **Removed** (plus the one bug fix below):  `computePartnerCapital`, `computeCapitalRotationSummary`, broker commission (`BROKER_COMMISSION_RATE`, `computeBrokerCommission`), partner monthly expense and all daily-balance partner interest/slab/policy code, `partnerBalanceAfterEachTransaction`; the `partner_investment`, `partner_withdrawal`, `loan_consolidation_disbursement`, `upfront_interest_income` ledger types and the `partnerInvestment` / `partnerWithdrawal` ledger columns. In `computeInterestSummary` the `consolidation_transfer_paid_amount` subtraction was dropped (the field does not exist in Yavira) | D-1, C-1, B-10 | **One fix (see Behaviour change #1).** Otherwise untouched: principal/interest split, Daily Master Capital ledger, `computeBusinessCash`, `computeLiquidity`, `hideNettedDeletedPayments`, `computeDayLedgerLines`, interest summary, accounting-month helpers |
| `engine/capitalEngine.test.ts` | Dropped the describe blocks of the removed functions and two consolidation-only cases; fixtures use `additional_capital` (owner capital) instead of `partner_investment` | follows the engine | No |
| `utils/whatsappShare.ts` | Brand text now comes from `BRAND` (`config/brand.ts`) instead of hard-coded "IM Enterprises" | A-1 | No |
| `utils/whatsappShare.test.ts`, `engine/dueMessageEngine.test.ts`, `engine/collectionListFormat.test.ts` | Expected brand strings → "Yavira Capital"; a fixture URL made generic | follows brand | No |

## Behaviour change #1 (bug fix, test-first) — Daily Ledger rounding
`capitalEngine.computeDailyCapitalLedger` rounded `principalCollected` and `interestCollected` independently, so when a payment's interest share fell
exactly on a half paisa (e.g. 20,000 paid on a 40,000 installment with 6,666.67 interest → 3,333.335) the two columns added up to 20,000.01 against a
20,000.00 repayment, contradicting the engine's own documented invariant. Fix: interest is rounded once and principal = repayment − rounded interest.
Business Cash / closing balances are unaffected (these two columns never feed them). The same defect exists in the IM original (not changed there).
Pinned by two tests in `capitalEngine.test.ts` (the first failed before the fix with `20000.01`).
Known remaining: `computeDayLedgerLines` still rounds each line separately, so a per-line breakdown can differ from its day's figure by a paisa.

## Behaviour change #2 (new ledger types, test-first) — owner drawings and manual-entry reversals (decision D-8)
`capitalEngine` gained ledger types `owner_drawing` (cash out) and `additional_capital_reversal`, `other_income_reversal`, `other_expense_reversal`,
`owner_drawing_reversal`, a `ownerDrawing` Daily Ledger column, and matching `computeDayLedgerLines` columns. Reversals subtract from the column of the entry they
reverse (like `business_expense_reversal` already did), so a reversed pair nets to zero. No existing formula changed.
Also added: a compile-time exhaustiveness check (`never`) in both ledger switches, so a ledger type that is not handled is a TYPE ERROR instead of an amount that silently
drops out of the Daily Ledger (IM had no such check). Pinned by the "closing equals Business Cash for every ledger type" test, extended with the new types.

## New (not in IM) — improvements already made
* `config/brand.ts`, `config/business.ts`: all brand and rule constants in one place (IM had them in ~30 files).
* **No silent local mode**: a deployment missing Firebase config shows a "not configured" screen (IM silently fell back to browser storage).
* Role matrix: 3 roles; **Staff cannot create customers** (E-2) pinned by `auth/roles.test.ts` (IM's UI allowed what its rules denied).
* `scripts/bootstrapAdmin.mjs`: random one-time password + forced change (IM had a hard-coded default admin credential). Tested against the emulator: creates the admin; second run refuses.
* `firestore.rules` (Phase 1): deny-by-default; profiles only. **Emulator tests found and fixed an inherited gap**: IM let a *disabled* user keep editing their own profile; Yavira requires an active account.
* Vercel security headers; CI workflow (typecheck, tests, build, emulator job).
* `package.json`: `npm test` = pure tests (no Java needed); emulator tests are `*.emulator.test.ts` via `npm run test:emulators`.

## User management — improvements over IM (server commands in `src/server/users.ts`)
* Setup codes are 10 unambiguous characters (IM: 6 digits), generated on the server, shown once, never stored, never in the audit log.
* The last active DB_Admin can never be demoted, disabled or deleted; the check is transactional, so two admins acting on each other at the same instant cannot leave zero admins (tested).
* Nobody can change their own role/status or delete themselves.
* A Login ID that belonged to a deleted user is never reused (IM re-adopted it, which merged two people's audit history). An Auth account with no profile at all (an interrupted creation) is finished, not left stuck.
* Reset, disable and delete end the user's sessions immediately: the API checks token revocation. After choosing a password the user is signed out and signs in again (so the same rule never locks out a brand-new user).
* One normalisation of Login IDs everywhere (IM's create and update-credentials disagreed on case handling).
* Not built (not needed yet): changing a Login ID.

## Other improvements over IM
* **Money normalisation:** the server's shared money validator returns the canonical 2-decimal string, so an amount typed as `4000` is stored as `4000.00` in payments, receipts, the ledger and the audit log (found by the browser test; pinned by an emulator test).
* **Audit coverage guard:** `audit.emulator.test.ts` runs every command and fails if any writes no audit entry, or if a new command is added without being covered. The audit log is written by the server in the same transaction as each change (IM's was written by the browser and could be skipped or forged).

## Reports
Reports are built from the ported engines (`collectionReportEngine`, `collectionCalendarEngine`) plus `src/domain/reportRows.ts`. Loan, outstanding, customer and dues figures read only OPEN installments:
outstanding = Σ remaining amounts of unpaid/partial installments, which equals total repayment minus collections (a test pins the equivalence with `calculateOutstanding`), so the cost follows
what is still owed, not all history. `utils/tableExport.ts` (Excel writer, print-to-PDF) is IM's, with ONE presentation-only change: the printed PDF's stylesheet colours come from the Yavira brand kit (plum text, terracotta rule under the title, cream table header) instead of IM's blues; the Excel writer and all table logic are untouched. Excel cells for money are numbers (so Excel can sum them); the app never does arithmetic on them.
IM's separate Daily/Monthly collection, Today's Due and Overdue pages are consolidated into Payments received, Collection summary and Dues/Overdue with date filters. Capital/partner reports are not ported (no investors).
The PDF button uses the browser's print-to-PDF; it was not exercised by the automated browser test (the Excel download was).

## Not ported (by decision) — do not re-add without a new decision
Partners, partner portal, partner capital transactions, interest rate configs/policies/settlements, legacy investor ledger, broker commission,
loan consolidation's draft/wizard/old-interest/mirror machinery (rebuilt in a smaller form, see docs/CONSOLIDATION.md), conversion/relabel scripts, Renumber Codes, one-off backfill/cleanup/repair tools, local (localStorage) mode, `settings` scaffolding (to be built properly), `supabase/`.

## Known leftovers
* A few comments in `capitalEngine.ts` still mention IM service names (`expenseService`, "historical backfill"). Harmless; clean up in Phase 2.
* `LoanStatus`/`RepaymentFrequency` reserved values (above).
