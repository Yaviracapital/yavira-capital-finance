# CONSOLIDATION.md: rolling loans together and topping up

Decision B-10 (2026-12-17): included, using IM's method. Verified by `src/domain/consolidation.test.ts` (IM's approved scenario),
`src/server/consolidation.emulator.test.ts` and the browser test.

```
Carried forward      = sum of the rolled loans' ORIGINAL agreed repayment (not their current balance)
New component        = new money handed over now + the flat interest typed on it
New loan repayment   = carried forward + new component
New loan interest    = the interest typed on the new component;  principal = repayment - interest
Cash out at creation = the new money only (carried balances and the new interest move no cash)
Opening outstanding  = new loan repayment - payments already made on the rolled loans
```

Approved scenario (IM): loans of 20L / 30L / 50L with 8L / 15L / 10L paid, new money 23L + 2L interest -> new loan 1.25 crore
(1.23 crore principal + 2L interest), cash out 23L, 33L treated as paid, 92L outstanding.

## What is created
* **New loan**: history rows first (one per day money was actually paid, dated that day, already paid, flagged
  `consolidation_transfer_paid_amount`), then the forward schedule the user previews and edits. Forward rows must add up to the
  opening outstanding exactly and start after the last payment already made. At most 300 rows in total.
* **Rolled loans**: status `consolidated`, `consolidated_into` set. Their installments, payments and receipts are untouched
  (nothing is copied or mirrored), so every receipt and the cash ledger stay single-counted.
* **Cash ledger**: one `loan_disbursement` of the new money (none when there is no new money).
* **Record**: `loan_consolidations/{id}` (server-only, no browser access, no security rule needed) and an audit entry.
* Everything is one transaction: all or nothing. Idempotent on `requestId`.

## Rules
* DB_Admin only. One loan needs new money (a top-up); two or more can be merged without any. Interest only on new money.
* A loan can be rolled only if it is open (not deleted, closed, cancelled or already consolidated) and its recorded payments equal
  what its schedule shows as paid. A loan made by a consolidation can itself be rolled again; its inherited history carries on.
* Payments cannot be recorded on, reversed on, or the loan deleted for a rolled loan. The new loan cannot be deleted either.
* **Undo** (DB_Admin, with a reason): allowed until a payment is recorded on the new loan. It archives the new loan, reverses the cash
  of the new money with an offsetting ledger entry, and returns every rolled loan to the status it had.
* Reporting: rolled loans and the new loan's history rows are left out of the dashboard, dues, calendar, loans/customers reports and
  customer-statement totals (their balance lives on the new loan). Their real payments still appear in receipts, the payments report,
  the cash ledger and statements.

## Deliberately not built (IM has them)
Mirror collection rows, the saved-draft wizard, schedule-by-rule helpers (end date, target instalment, weekdays), the client proposal
PDF, and the reporting-only "old interest recovered" view. Cash-basis interest in the cash ledger behaves exactly as in IM: the old
loans' unpaid interest, once carried, is received as part of the new loan's principal.
