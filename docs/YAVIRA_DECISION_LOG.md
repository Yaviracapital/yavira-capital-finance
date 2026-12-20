# YAVIRA_DECISION_LOG.md — Phase 0

Purpose: record every business decision the Yavira Capital system depends on **before** any code is written.
How to use: for each decision, fill the **Owner decision** line (and date/name). Nothing here is decided yet — the "Recommended default" is my
suggestion only, chosen to be the lowest-risk reading of what IM Enterprises does today. "IM today" is verified from source (file in brackets).
Status values: `OPEN` · `DECIDED` · `DEFERRED` (not in MVP) · `N/A` (made moot by another decision).

Sign-off rule: Phase 1 does not start until every item marked **BLOCKER** is `DECIDED` or `DEFERRED`.

---

## A. Identity and ownership

| ID | Decision | IM today | Options | Recommended default | Owner decision | Status |
|---|---|---|---|---|---|---|
| A-1 **BLOCKER** | Legal/display name, short name, logo (SVG/PNG), colours | "IM Enterprises Finance", `public/logo.png` (1.1 MB), hard-coded in ~30 files | Supply assets; one `brand.ts` drives all text | Provide logo ≤200 KB + 2 brand colours | DECIDED 2026-12-16: the official Yavira Capital Brand Kit was supplied. Name "Yavira Capital"; palette Marigold #F2A93B, Terracotta #C4532D, Kumkum Plum #3A1230, Chai Cream #FFF6EA, Tulsi Green #2F6B4F; fonts Lexend (headings) and Hind (body); logo files as in docs/BRAND.md | DONE |
| A-2 **BLOCKER** | Is Yavira legally and operationally independent of IM (separate owner, accounts, data)? May this code be reused for it? | Repo has no licence field | Same owner (reuse OK) · different owner (need written permission) | Confirm same owner or obtain written licence | Same owner runs both IM and Yavira (confirmed by the owner, 2026-12-16); reuse of the IM code for Yavira is permitted. Separate accounts, data and credentials still apply (H-1) | DECIDED |
| A-3 | Domain and email | Only `*.vercel.app` | Custom domain (e.g. app.<yavira domain>) | Buy/point a domain before UAT | INPUT NEEDED: the domain name to use | OPEN |
| A-4 | ID prefixes for codes | `CUST- LOAN- RCPT- INV- WDR- POOL- CONS- PARTNER-` | Keep, or Yavira-specific (e.g. `YC-L-`) | Keep format `PREFIX-000001`, change prefix letters | Accepted recommended default (owner, 2026-12-16) | DECIDED |

## B. Lending model — drives the core engine (all BLOCKERS)

| ID | Decision | IM today [source] | Options | Recommended default | Owner decision | Status |
|---|---|---|---|---|---|---|
| B-1 **BLOCKER** | How is interest priced? | Flat **Interest Amount typed per loan**; Total = Principal + Interest [`financialEngine`, `LoanFormPage`] | (a) same flat amount (b) flat % of principal × tenure (c) reducing-balance EMI (d) other | (a) for parity; if (b)/(c) is wanted it is **new engine code + tests**, not a config change | Accepted recommended default (owner, 2026-12-16) | DECIDED |
| B-2 **BLOCKER** | Installment frequencies offered | daily, weekly, every-10-days (30-day-month rule), 2-weeks, monthly, custom days, fixed calendar dates (e.g. 5th & 20th), specific weekdays | Keep all / subset | Keep daily, weekly, monthly, fixed dates; drop `ten_days` unless Yavira uses it | Accepted recommended default (owner, 2026-12-16) | DECIDED |
| B-3 **BLOCKER** | Installment amounts | Equal split cent-exact, or manual per-installment amounts that sum exactly | Same / equal only | Same | Accepted recommended default (owner, 2026-12-16) | DECIDED |
| B-4 **BLOCKER** | Payment allocation | One payment → one installment, cannot exceed its remaining balance; no advance, no spill-over [`applyPayment`] | (a) same (b) allow advance credit (c) auto-spill to next installments | (a) for MVP; (c) is the usual field need — decide now because it changes receipts and ledger | Accepted recommended default (owner, 2026-12-16) | DECIDED |
| B-5 | Late fee / penalty | Manual number per installment; never added to outstanding or collected [`setInstallmentPenalty`] | None · manual (as IM) · formula (flat/%/per-day, grace days) | Manual (as IM) in MVP; formula as a later phase | Accepted recommended default (owner, 2026-12-16) | DECIDED |
| B-6 | Early closure / foreclosure | None | Not offered · pay outstanding in full · interest rebate formula | Not offered in MVP | Accepted recommended default (owner, 2026-12-16) | DECIDED |
| B-7 | Processing fee, documentation charge, GST/tax, insurance | None | None / add fee fields + ledger types | Decide with accountant | INPUT NEEDED: fees/GST/insurance policy (default is 'decide with accountant') | OPEN |
| B-8 | Loan limits | Max 300 installments; no min/max amount | Add min/max amount, tenure | Set explicit limits | INPUT NEEDED: min/max loan amount and tenure values | OPEN |
| B-9 | Cancel a loan | Status exists but nothing can set it | Build cancel flow (reverses disbursement) / remove status | Remove for MVP; use delete-with-reversal (DB_Admin) | Accepted recommended default (owner, 2026-12-16) | DECIDED |
| B-10 | Loan consolidation / rollover | Large IM-specific module | Exclude · include later | **Defer** (DEFERRED) unless Yavira rolls loans over | DECIDED 2026-12-17: include, using IM's method (original agreed repayment carried, paid history copied as paid rows). DB_Admin only; undo allowed until the new loan has a payment. See docs/CONSOLIDATION.md | DONE |
| B-11 | Customer data required for a loan | Name, mobile, address/area/district/state, occupation, reference; no KYC, guarantor or collateral | Add KYC IDs, documents (needs Firebase Storage), guarantor, collateral | Decide compliance minimum (see F-1) | BLOCKED by F-1: compliance minimum decides KYC/guarantor/collateral fields | OPEN |
| B-12 | Credit check before lending | None | (a) grade from the customer's own repayment record in this app (b) add income/affordability inputs (c) credit-bureau API | (a) now; (b)/(c) need new data, consent and a bureau contract | DECIDED 2026-12-20: (a), visible to DB_Admin only. Advisory only (never blocks a loan). Default policy in `src/config/creditPolicy.ts`: on-time 40, dues recovered 25, nothing overdue now 20, worst delay 10, loans repaid 5, −5 per rolled-over loan (max −10); A ≥ 80, B ≥ 65, C ≥ 50, D ≥ 35; over 60 days overdue = do not lend. Weights and thresholds are the owner's to confirm | DECIDED |
| B-13 | Checking borrower documents for tampering | None | (a) Credit Desk forensic checks in the browser, CSV/PDF only (b) also AI reading of scans and photos (c) store the files | (a) now; (b) needs an AI provider and consent for sending documents; (c) needs Firebase Storage and a retention policy | DECIDED 2026-12-20: (a), DB_Admin only. Files are read on the device, never uploaded or stored. Advisory only (never blocks a loan). See `docs/FORENSICS.md` | DECIDED |
| B-14 | Credit assessment report (due diligence, bank statement and credit risk) | None | (a) analyst writes the findings, the app fills in the statement figures and document checks (b) AI drafts the narrative | (a) now; (b) needs an AI provider and consent to send borrower documents | DECIDED 2026-12-20: (a), DB_Admin only, in Yavira's Credit Assessment and one-page Management Summary layouts, printable to PDF. Saved in `credit_assessments` (figures and findings, never the files). Scorecard KYC 15, stability 15, banking 20, income 20, debt 15, repayment 15; a heading without reliable evidence is NOT SCORABLE and indicative points are never added up. See `docs/CREDIT_ASSESSMENT.md` | DECIDED |
| B-15 | Testing the app as another role | None | (a) DB_Admin "View as" Manager or Staff, enforced by screens AND server (b) screens only | (a) | DECIDED 2026-12-20: (a). Only a DB_Admin, only downwards, this browser tab only; audit entries record `acting_as`. Firestore reads still use the real role, so a screen that reads directly may show data the real role could not read; every write is checked with the chosen role | DECIDED |

## C. Brokers / agents (BLOCKER if Yavira pays commission)

| ID | Decision | IM today | Options | Recommended default | Owner decision | Status |
|---|---|---|---|---|---|---|
| C-1 **BLOCKER** | Does Yavira pay commission to brokers/agents? | Yes: 2 % auto-booked per loan as an expense | No · Yes | — (business fact) | No — Yavira does not pay brokers at the moment (owner, 2026-12-16) | DECIDED |
| C-2 | If yes: rate, base (principal vs total repayment), timing (at disbursement vs on collection), per-broker rates | 2 % of **total repayment** at loan creation, one global rate | Per-broker configurable | Broker master (name, phone, rate) + rate stored on the loan | Not applicable while C-1 = No | N/A |
| C-3 | Approval/payout tracking | Auto-approved; no payout record | Approval step; mark paid | Mark-paid with date and mode | Not applicable while C-1 = No | N/A |

## D. Investors / partners and capital

| ID | Decision | IM today | Options | Recommended default | Owner decision | Status |
|---|---|---|---|---|---|---|
| D-1 **BLOCKER** | Does Yavira take money from investors/partners? | Partners module + portal | No (own funds only) · Yes | — (business fact). If **No**, drop Partners, portal, interest policy and most of the capital engine | No — Yavira has no investors/partners (owner, 2026-12-16) | DECIDED |
| D-2 | Return model to investors | Interest as a **cost**: 1.80 %/month up to ₹1 crore, 2.10 % above; daily balance ÷30 (31/30 accrual in 31-day months); versioned and approval-gated | Fixed rate · slabs · profit share | Reuse the versioned-config mechanism with Yavira's numbers | Not applicable (D-1 = No) | N/A |
| D-3 | Profit sharing | Fields stored, **never implemented** | Build / skip | Skip in MVP | Not applicable (D-1 = No) | N/A |
| D-4 | Capital pool(s) and minimum cash reserve | Pools with a reserve; withdrawal refused if it breaches reserve | Single pool · multiple | Single pool, reserve amount set by owner | Single capital pool with a configurable minimum cash reserve (owner decided to keep the ledger via D-7); the reserve amount is a setting to be supplied before go-live | DECIDED |
| D-5 | Four-eyes on investor money | Policies and settlements: yes. Investment/withdrawal approval: **no** (self-approve possible) | Enforce maker ≠ checker everywhere | Enforce everywhere | Not applicable (D-1 = No); four-eyes on money approvals is re-decided under E-5 | N/A |
| D-6 | Tax on investor interest (TDS) | None | Add | Decide with accountant | Not applicable (D-1 = No) | N/A |
| D-7 | Keep a Business Cash / capital ledger for the owner's own funds? | Append-only ledger; opening money enters only via partner investments (the `additional_capital` type exists but **no screen writes it**) | Keep (add an 'owner capital' entry screen) · drop and report collections/expenses only | Keep a simple single-pool ledger with an owner-capital entry; it keeps cash reconciliation and liquidity warnings | Yes — keep the cash ledger; add an 'owner capital' entry screen (owner, 2026-12-16) | DECIDED |
| D-8 | Owner drawings and correcting a wrong manual cash entry | Not in IM (no ledger type; IM corrected with offsetting rows of another type) | (a) add an `owner_drawing` ledger type + a DB_Admin-only "reverse entry" action (b) leave as is (entries cannot be undone) | **(a)** — needed so the cash ledger can reconcile to the bank. Touches the ported capital engine, so it needs a decision and a failing test first | Option (a) accepted by the owner (2026-12-16): add an `owner_drawing` ledger type and a DB_Admin-only reversal of manual entries | DECIDED |
| D-9 | Starter expense categories | IM's list, minus its agent-commission line | Accept the list in `src/config/business.ts` · supply Yavira's own | Accept, then edit in the app (categories are editable) | Starter list accepted for now (seeded on first visit; editable in the app) | DECIDED |
| D-10 | May an owner drawing take Business Cash below the minimum reserve? | IM refuses a partner WITHDRAWAL that would breach the reserve | (a) refuse (b) allow with a warning | **(a) refuse** — implemented as the safe default (`BUSINESS.drawingsMayBreachReserve = false`); confirm or change | | OPEN |

## E. Users, roles, security (BLOCKERS)

| ID | Decision | IM today | Options | Recommended default | Owner decision | Status |
|---|---|---|---|---|---|---|
| E-1 **BLOCKER** | Role set | DB_Admin, Manager, Staff, Partner | Same · add Collector/Accountant/Auditor | Same four (drop Partner if D-1 = No) | Three roles: DB_Admin, Manager, Staff (Partner dropped because D-1 = No) (owner answers 2026-12-16) | DECIDED |
| E-2 **BLOCKER** | Can Staff create/edit customers? | UI yes, server rules **no** (bug) | Yes · No | Decide, then align UI **and** rules | No — Staff cannot create customers (owner, 2026-12-16). Staff keeps view-only on customers; UI matrix must be changed to match the rules | DECIDED |
| E-3 | Who can reverse a payment / delete loan or customer | DB_Admin only | Same / add Manager with reason | Same | Accepted recommended default (owner, 2026-12-16) | DECIDED |
| E-4 | Staff scope | Staff sees every customer/loan | Restrict by branch/area/collector assignment | Decide if more than one collection team | INPUT NEEDED: one collection team or several (branch/area assignment)? | OPEN |
| E-5 **BLOCKER** | Server-side money integrity | Client writes payments/ledger; rules validate fields not values | (a) as IM (b) Vercel/Cloud Functions write money records, rules deny direct writes | **(b)** — closes the biggest audit finding; adds build time | Accepted recommended default (owner, 2026-12-16) | DECIDED |
| E-6 | Authentication hardening | Username + password; no MFA, lockout or reset | Add MFA for DB_Admin/Manager; email reset | MFA for admins | Accepted recommended default (owner, 2026-12-16) | DECIDED |
| E-7 **BLOCKER** | First admin bootstrap | Hard-coded default password | One-time generated secret, forced change | Required | Accepted recommended default (owner, 2026-12-16) | DECIDED |
| E-8 | Audit log | Client-written (forgeable) | Server-written (follows E-5) | Server-written | Accepted recommended default (owner, 2026-12-16) | DECIDED |

## F. Compliance and data

| ID | Decision | IM today | Options | Recommended default | Owner decision | Status |
|---|---|---|---|---|---|---|
| F-1 **BLOCKER** | Regulatory status and obligations (money-lender licence, NBFC, RBI digital-lending rules, receipt format, interest-rate caps, KYC) | Not addressed in code | Get written guidance from a legal/compliance adviser | **I cannot decide this; owner must obtain advice** | NO DEFAULT EXISTS: needs legal/compliance adviser (licence, KYC, caps, receipt format) | OPEN |
| F-2 | Data residency and retention | Firestore region unknown (UNVERIFIED) | Pick region (e.g. Mumbai `asia-south1`); retention period | Mumbai if India-only | Accepted recommended default (owner, 2026-12-16) | DECIDED |
| F-3 | Backups and recovery targets | None in repo | Scheduled backups/PITR; RPO/RTO | Daily backup + PITR | Accepted recommended default (owner, 2026-12-16) | DECIDED |
| F-4 | Migrating existing Yavira data (spreadsheets/other software)? | n/a (IM needed many repair scripts) | Import tool with dry-run/apply · start clean | Import tool, dry-run first | Accepted recommended default (owner, 2026-12-16) | DECIDED |

## G. Locale, notifications, reporting

| ID | Decision | IM today | Options | Recommended default | Owner decision | Status |
|---|---|---|---|---|---|---|
| G-1 | Locale | ₹, `en-IN`, India states/districts, `dd/mm/yyyy`, 10-digit mobile, device-time-zone "today" | Same · multi-currency/country · fixed business time zone (IST) | India-only; use a fixed IST business day instead of device time | Accepted recommended default (owner, 2026-12-16) | DECIDED |
| G-2 | Languages | English only | + Tamil/other | Decide before UI text is written (affects every screen) | INPUT NEEDED: English only, or add other languages? | OPEN |
| G-3 | Reminders | Manual WhatsApp click-to-chat only | Keep · WhatsApp Business API/SMS automation (vendor, templates, opt-in, cost) | Keep manual in MVP | Accepted recommended default (owner, 2026-12-16) | DECIDED |
| G-4 | Reports | 9 operational + 3 capital + exports (.xlsx, print-PDF) | Add aging/PAR (30/60/90), collector performance, P&L, cash-flow | Add aging + P&L in phase 2 | Accepted recommended default (owner, 2026-12-16) | DECIDED |
| G-5 | Non-loan income entry | Cannot be captured | Add income entry | Add | Accepted recommended default (owner, 2026-12-16) | DECIDED |
| G-6 | Receipt / schedule print format and wording | IM-branded | Yavira template, legal footer | Supply sample | INPUT NEEDED: sample receipt/schedule wording and footer | OPEN |

## H. Delivery

| ID | Decision | Options | Recommended default | Owner decision | Status |
|---|---|---|---|---|---|
| H-1 | Hosting accounts | New Firebase project + new Vercel project/team (required for independence) | Required | Accepted recommended default (owner, 2026-12-16) | DECIDED |
| H-2 | Environments | prod + staging with **separate** Firebase projects | Two Firebase projects | Accepted recommended default (owner, 2026-12-16) | DECIDED |
| H-3 | Keep local (browser-only) mode? | Drop · test-only | Test-only | Accepted recommended default (owner, 2026-12-16) | DECIDED |
| H-4 | Budget / Firestore plan | Blaze with budget alerts | Blaze + alerts (IM hit the free-tier limit once) | Accepted recommended default (owner, 2026-12-16) | DECIDED |
| H-5 | Volumes (customers, loans, collections per month) | — | Provide estimates (drives pagination and cost) | INPUT NEEDED: volume estimates | OPEN |
| H-6 | UAT users and sign-off owner | — | Name one decision-maker | INPUT NEEDED: name of the UAT sign-off owner | OPEN |

---

## Scope consequences of C-1, D-1, E-2 (all "No") — decided 2026-12-16

| Area | Effect on Yavira |
|---|---|
| Broker commission | **Drop** the automatic 2 % expense, its approval flow, the category and the reapply/correction tools. Keep the loan-creation code path clean so a broker/agent master can be added later if C-1 changes (not built now) |
| Partners / investors | **Drop**: Partners module, Partner portal (`/my/*`), partner capital transactions, interest rate configs/policies/settlements, month-end interest expense, the legacy investor ledger (`/investments`), the `Partner` role and the `partner_id` link on profiles, partner-scoped Firestore rules, `capitalEngine` partner-interest functions |
| Roles | Three roles: DB_Admin, Manager, Staff. Simplifies rules and `create-user` (no Partner branch) |
| Customers | Customer create/update = Manager and DB_Admin only. Change `roles.ts` (Staff: view only) so UI matches `firestore.rules`; add a test so the two cannot drift again |
| Capital ledger | **Kept (D-7 = Yes).** Add an owner-capital entry screen (writes the existing `additional_capital` ledger type, which has no screen in IM); keep Business Cash, Daily Ledger, single pool, liquidity reserve/warning and reconciliation; remove partner investment/withdrawal flows. Also needed: a way to record non-loan income (G-5) and owner drawings, so the ledger reconciles to the bank — to confirm in design |
| Expense categories | System categories 'Broker Commission' and 'Interest Amount Given' not seeded |
| Effort | Removes the largest optional part of IM's code (partner services/pages, interest engines, policy workflow, portal) and several of IM's biggest weaknesses (client-side four-eyes gap P-4, two investor ledgers T-8) |

## Decision dependencies

* **B-1, B-4 → engine code and tests** (the only items that change financial logic). Everything else is configuration or screens.
* **D-1 = No (decided)** removes Partners, portal, interest policy and the partner-interest parts of the capital engine; the cash ledger is kept (D-7 = Yes).
* **E-5 = (b)** adds a server layer before collections can be built.
* **F-1** may add mandatory fields, documents or caps and should be answered before the data model is frozen.

## Blockers still open: F-1 (compliance advice). A-1 (brand assets) is resolved: see docs/BRAND.md

Decided on 2026-12-16 by accepting the recommended defaults: B-1 flat interest amount (parity with IM), B-2 daily/weekly/monthly/fixed dates (no 10-day), B-3 equal or manual amounts, B-4 one payment → one installment (no advance) for MVP, E-5 server-side money writes, E-7 generated one-time admin secret, E-1 four roles, plus the non-blocking items marked DECIDED. C-1, D-1 and E-2 were answered by the owner (all No) — see "Scope consequences" below.

## Change history
| Date | Change | By |
|---|---|---|
| 2026-12-16 | Log created; all items OPEN | Claude (audit) |
| 2026-12-16 | Setup guide written; Firebase/Vercel creation waits on the owner's accounts (H-1: Yavira's own Vercel account/team) | Claude |
| 2026-12-16 | D-8 decided (owner drawings + reversal of manual entries); D-10 raised (drawings vs minimum reserve) | Claude, on owner instruction |
| 2026-12-16 | Phase 2c: D-8 raised (owner drawings / correcting manual entries), D-9 starter categories recorded | Claude |
| 2026-12-16 | Owner confirmed A-2: same owner runs IM and Yavira, reuse permitted | Claude, on owner instruction |
| 2026-12-16 | Owner answered D-7 = Yes (keep cash ledger); D-4 decided as single pool | Claude, on owner instruction |
| 2026-12-16 | Owner answered C-1 = No, D-1 = No, E-2 = No; dependent items marked N/A; D-7 added; scope consequences recorded | Claude, on owner instruction |
| 2026-12-16 | Owner accepted recommended defaults; items with a default marked DECIDED/DEFERRED, items needing a fact or input left OPEN | Claude, on owner instruction |
| 2026-12-17 | Pending-collection reminders (G-2): every Staff, Manager and Administrator who turns notifications on gets the same hourly reminder for all pending collections, each person able to opt out; no per-staff customer assignment. Window 08:00-20:00 India time, repeat 60 minutes, all configurable. Scheduler = Firebase Cloud Functions + Cloud Scheduler (needs Blaze). "Manual completion" = Stop reminders for one task (audited, money untouched); an installment is only completed by recording a payment. See docs/REMINDERS.md | Claude, on owner instruction |
| 2026-12-17 | Google Calendar sync (G-3): every person who connects their own Google account gets an event per collection task in their main calendar (no per-staff assignment, so no reassignment); scope calendar.events.owned; refresh tokens encrypted and bound to the user; completed events marked or deleted (Administrator's setting). See docs/CALENDAR.md | Claude, on owner instruction |
