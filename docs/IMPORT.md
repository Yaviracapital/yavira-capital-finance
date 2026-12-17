# Importing existing customers and running loans (go-live)

For the day you move from your spreadsheet or old system to Yavira. **DB_Admin only** — the screen is in the sidebar as **Import data**.

## Order of work

1. **Customers first** (tab 1). Then **running loans** (tab 2): a loan is matched to its customer by customer code (`CUST-000012`) or by mobile number.
2. **Record your opening cash** in *Cash ledger* as an **Owner capital** entry equal to the cash you actually hold on the go-live day. Imported loans and the payments already made on them are opening history and **do not create any cash-ledger entry** — otherwise the ledger would pretend that money moved today.
3. Check *Reports → Outstanding* against your old books. Totals should agree.

## Preparing the file

- Click **Download template** on each tab; fill one row per customer / loan.
- In Excel: *File → Save As → CSV*. Or copy the rows from Excel and paste them into the box (include the header row). Semicolon and tab separated text also work.
- Dates are **DD/MM/YYYY** (DD-MM-YYYY, DD.MM.YYYY and YYYY-MM-DD also accepted). Amounts may contain commas or ₹ / Rs.
- Mobile numbers: 10 digits; spaces, dashes and +91 are removed.
- Column names are matched forgivingly (`Phone` = `Mobile`); unknown columns are ignored and listed.

### Loans

| Column | Notes |
|---|---|
| Customer (code or mobile) | Must already exist and be active. If two customers share a mobile, use the code. |
| Loan amount, Interest amount, Number of installments, Frequency | The **original agreed terms**. The schedule is rebuilt from these exactly as for a new loan. |
| First due date, Loan issue date | Both required. |
| Paid so far | Total collected to date. Spread over the **oldest installments first**; a partly paid installment stays partly paid. |

A loan whose paid-so-far covers everything is imported as **closed**; one with unpaid installments in the past is **overdue**.

## What the screen does

- Every row is **checked and shown before anything is saved** (Ready / Skipped / Error). The Import button stays disabled while any row has an error — fix the file and choose it again.
- Customers whose mobile is already on file are **skipped** (not duplicated); untick the box to treat them as errors instead.
- The same checks run again on the server, so a tampered file cannot get past them.
- Large files are sent in batches. If your connection drops half way, press **Import** again with the same file: rows that were already saved are recognised and not doubled.
- Every import is written to the **Audit log** (module *Import*).

## After import

- Imported loans show in the lists and calendar like any other; collecting the next installment posts to the cash ledger as normal.
- A payment reversal can never take an imported loan below what was paid before go-live (that history has no receipt in Yavira).
- Imported loans can later be **consolidated / topped up** like any other (history carries over).

## Not imported

Receipts for old payments, per-payment dates for the past, customer documents. If you need individual past payments on record, keep the old spreadsheet as the archive.
