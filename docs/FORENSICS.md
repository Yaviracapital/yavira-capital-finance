# Document checks (forensics)

**Screen:** Document checks (`/document-checks`). DB_Admin only: decision B-13, module `forensics` in `src/auth/roles.ts`.

## How this app does it

**Files are read in the browser.**
- Statements and PDFs are read on the admin's device.
- Nothing is uploaded, written to Firestore or kept after the page is closed.
- PDF passwords are used only to open the file.

**Every finding is an indicator to check with the borrower or the bank.** None is proof of fraud.

| Part | File |
|---|---|
| Checks (a port of the Credit Desk's `forensicPdf`, `forensicTx`, own-account check, verdicts and P1/P2 list) | `src/domain/forensics/engine.ts` |
| Reading a file: CSV/TXT statement, or PDF through pdf.js (up to 40 pages) | `src/domain/forensics/readDocument.ts` |
| pdf.js for the browser (loaded only when a PDF is checked; worker bundled, no CDN) | `src/lib/pdfjs.ts` |
| Screen | `src/pages/forensics/DocumentChecksPage.tsx` |
| Tests (doctored statement, edited PDFs, clean statement) | `src/domain/forensics/*.test.ts`, fixtures in `testStatements.ts` |

### Differences from the Credit Desk

- **No AI transcription.** The Credit Desk asks Claude to read scans and photos. Here:
  - A scanned statement gets the PDF file checks only, with a note asking for the bank's own PDF or CSV.
  - Images are not accepted.
- **CSV/TXT and PDF only.** Excel files come back as "Not checked", with advice to save them as CSV.
- **Money is in whole paise (integers)**, not floating-point rupees, so balance checks are exact.
- **"Dated in the future"** is measured against today's business day in IST.
- **The overtyping check looks only at the next 40 drawn text items**, as in the Credit Desk. Text drawn over something far earlier in the page is not caught.

---

## Original specification: Yavira forensic checks: specification

Every document uploaded to Yavira runs through automatic forensic checks. This file describes each check, its rules and thresholds, and where the code lives. Use it as the reference when you change or move the checks, for example into another app.

Every finding is an **indicator to verify, not proof of fraud**. The report says so in its own wording.

---

### 1. Where the code lives

| Place | File | What it holds |
|---|---|---|
| Credit Desk (live, Claude-hosted page) | `borrower-system/credit-desk-artifact/engine.js` | All the check logic: `forensicTx`, `forensicPdf`, `fxOwnAccounts`, `fxVerdict`, `fxChecks`, the helpers (`fx`, `fxParty`, `fxBadDate`, `fxRefDate`) and the regexes `FX_*`. `analyseRows` collects the reference column and invalid dates and attaches `st.forensic`. `merge` turns per-document results into `merged.forensic` and adds P1/P2 checks. |
| Credit Desk | `borrower-system/credit-desk-artifact/app.js` | `readOne` wraps `readFile` and calls `addForensic`, which reads the PDF's metadata, page sizes and text items with pdf.js. `aiStatement` runs `forensicTx(tx, [], true)` on statements that Claude transcribed. `generate` saves `rep.forensic`. `forensicHTML` draws report section **04b Document forensics**. `fileRow` shows the verdict on the review screen. |
| Credit Desk | `borrower-system/credit-desk-artifact/shell.html` | Styles: `.fxdoc`, `.fxh`, `.fxv` (`.bad` / `.warn` / `.ok`), `small.fxex` |
| Credit Desk build | `build.py` | Puts the logo, `engine.js` and `app.js` into `shell.html` to make `index.html` (fix the paths in it before running). `index.html` is the page that is live now. Artifact slug `c13ebb30-c75d-4b03-8629-9ce16738f042`. |
| Python version (same rules) | `borrower-system/yavira-assess-cloud-draft/forensic.py` | `check_document`, `pdf_checks`, `_text_layer_checks`, `statement_checks`, `mark_own_accounts`, `checks_from`. Uses pypdf and pdfplumber. Written for the paused Firebase / office-app version. |

Keep the JS and Python versions in step when you change a rule.

---

### 2. Data shapes

**Finding**

```js
{ level: "high" | "medium" | "low",
  title: "Running balance does not add up on 8 entries",
  detail: "Plain-English explanation",
  examples: ["up to 6 cited lines"],
  type: "authenticity" | "risk" }
```

- `type` is `risk` when the title matches `/bounce|cheque return|cash deposits|credits jump|closing balance|chit fund|round-tripping|own-account/i`. Otherwise it is `authenticity`.
- `level` maps to a check: `high` becomes **P1** (must clear before approval), `medium` becomes **P2**, and `low` appears in the report only (`fxChecks`).

**Per-document report**

This is what gets saved as `report.forensic[]`:

```js
{ filename, kind, verdict, findings: [Finding] }
```

While the file is being read, `stats` is also there (entries, balance_breaks, duplicate_refs, refs_checked, refs_off, round_trip_amount, round_trip_pct, parties, total_credits, emi_bounces, cheque_bounces, bounce_charges). `merge` removes it before saving.

**Verdict (`fxVerdict`)**

| Verdict | When |
|---|---|
| Signs of alteration | Any `high` finding of type authenticity |
| Serious risk | Any other `high` finding |
| Needs explanation | Any `medium` finding |
| No issue found | Anything else |

**Decision effect.** Forensic P1s are added to the assessment's checks. Any P1 stops an automatic APPROVE, so the file becomes VERIFY. Nothing rejects a file automatically.

---

### 3. PDF checks (`forensicPdf`, any PDF)

"Official" means the kind is one of `bank_statement`, `cibil`, `itr`, `gst`, `pan` or `aadhaar`.

| Check | Rule | Level |
|---|---|---|
| Made or edited with an editing program | Producer or Creator matches `FX_EDITORS`: iLovePDF, PDFescape, Sejda, Smallpdf, PDF-XChange, Foxit editor, Nitro, PDFelement, Canva, Photoshop, LibreOffice, MS Word/Excel, WPS, Acrobat Pro/Standard, CamScanner, PDF24, HiPDF and others | high if official, else medium |
| Printed to PDF, not the original | Producer matches `FX_PRINTERS` (Microsoft Print to PDF, CutePDF, PDFCreator, Ghostscript, Quartz…) and the file is official | low |
| Saved again after it was made | ModDate is more than 5 minutes after CreationDate | medium if official, else low |
| Later revisions saved on top | Count of `%%EOF` − 1, minus 1 more if the file is digitally signed (`/ByteRange` or `/Sig`). Flags when 1 or more remain. | medium if official, else low |
| Pages are different sizes | Bank statement with more than one distinct page size | medium |
| Text written on top of other text | On a page, at least 2 pairs of different text items on the same line whose horizontal overlap is more than 60% of the narrower one (and more than 2 pt) | high |
| Figures in a font used nowhere else | A font used **only** for digits on a page, at least 2 characters, under 2% of the page's characters, page has over 300 characters | high for a bank statement, else medium |

Credit Desk reads up to the first 40 pages. Python reads up to 80.

---

### 4. Bank statement checks (`forensicTx`)

Input: transactions in date order `{date, narration, debit, credit, balance, ref}`, plus `badDates` (raw date cells that look like dates but don't exist). When Claude transcribed the statement from images (`fromAi = true`), checks A to E are **skipped**, because they would test the transcription rather than the bank's file. Checks F to K still run.

#### Authenticity

| | Check | Rule | Level |
|---|---|---|---|
| A | Running balance does not add up | For each row with a balance: `diff = balance − (prev + credit − debit)`. A **break** is \|diff\| ≥ ₹100. Breaks of ₹1–99 are counted and mentioned in the text. Also lists debits that made the balance go up. | high if 3 or more breaks, medium if 1–2 |
| B | Date that does not exist | Date cell matches `dd/mm/yyyy` or `dd-Mon-yy` but is not a real date (for example 31/06/2026) | high |
| B | Dated in the future | Entry date is after today | high |
| B | Dates go backwards | An entry dated more than 3 days before the previous one, 3 or more times | medium |
| C | Repeated bank reference | Tokens taken from the reference column (`ref` / `chq` / `cheque` / `utr` / `instrument`, at least 6 characters, not all zeros) and from narration tokens matching `[A-Z0-9]{10,22}` with at least one digit. A token on 2 or more entries counts. **Not counted:** one debit plus one credit of the same amount (a reversal pair), or any narration matching `REV|REFUND|RETURN|RTN|CANCEL`. | flagged at 3 or more repeat entries. high if at least max(5, 1% of entries), else medium |
| D | Reference date ≠ entry date | Decodes RTGS UTR `XXXXR?YYYYMMDD…`, NEFT UTR `XXXXN` + year digit + day of year, and IMPS RRN (year digit + day of year, only when the narration says IMPS). A mismatch is an entry more than 2 days **before** or more than 7 days **after** the reference date. | high when at least 5 references are checked, at least 3 mismatch, and mismatches are at least 20% |

#### Money-flow risk

| | Check | Rule | Level |
|---|---|---|---|
| F | Round-tripping | A credit of ₹10,000 or more matched to a debit of ₹10,000 or more 0–3 days later. The amount must be within 2% (minimum ₹1), and either the same counterparty (`fxParty`) or exactly the same amount. Each debit is used once. | flagged at 3 or more trips and at least 5% of credits. high if 20% or more, else medium |
| G | Own-account transfers | Runs after the borrower's name is known (`fxOwnAccounts`, in `merge`). Name words over 3 letters, minus generic business words, are matched against counterparties. A party matches if it shares 2 words (or 1 if the name has only 1). | medium if 10% or more of credits |
| H | EMI / NACH / ECS bounces | Narration matches `BOUNCE_RE` and `EMI_RE` and is not a small charge (under ₹1,000 and matching `CHARGE_RE`) | high if 2 or more, medium if 1 |
| H | Cheque returns | Bounce narration matching `CHQ|CHEQUE|CLG|INWARD|OUTWARD` that is not an EMI bounce | medium |
| H | Bounce charges with no bounced entry | Return charges are present but no EMI or cheque bounce entry | medium (suggests rows were removed) |
| I | Cash structuring | Cash credits (`CASH_RE`) of ₹45,000–49,999, 3 or more of them | medium |
| J | Credits jump before applying | Statement covers at least 120 days, and credits in the last 30 days are more than 2.5× the earlier monthly average **and** more than ₹1 lakh above it | medium |
| J | Closing balance far above normal | Statement covers at least 120 days, and the closing balance is more than 4× the average balance **and** more than ₹1 lakh above it | medium |
| K | Chit funds / private financiers | Debits matching `FX_CHIT` (CHIT, KURI, FINANCE, FINANCIERS, NIDHI, MICRO FIN…) to the same counterparty in 3 or more months. Lenders that report to CIBIL (`FX_BUREAU`: Bajaj, Muthoot, HDFC, ICICI, SBI and others) are left out. | medium |

`fxParty(narration)` gives the counterparty key: upper case, letters only, channel and bank words removed (`FX_NOISE`), first 3 words longer than 2 letters.

---

### 5. Tests that were run

| Test file | Result |
|---|---|
| `yavira-assess/tools/sample-statement.csv` (clean) | Verdict **Serious risk**: 2 real NACH bounces. No alteration flagged. |
| Doctored CSV: 4 edited balances, 4 copied references, one 31/06 date, one 2027 date, 14 round trips | Verdict **Signs of alteration**: 8 balance breaks, invalid date, future date, 4 repeated references, round-tripping 63% |
| `SBI_statement.pdf` (clean) | No PDF findings |
| SBI PDF with one amount typed over and re-saved as iLovePDF | Flagged: editing program, saved again after it was made, a figure in a different font, 1 balance break |
| `credit_report.pdf` | No issue found |

When you change a rule, test it the same way. Load `engine.js` in a Node `vm` context and call `analyseRows(parseCsv(text))`. For PDFs, use `pdfjs-dist` and `forensicPdf(info, bytes, pages, kind, sizes)`.

---

### 6. Ideas not built yet

- Split one edited balance into one break, not two (an edited row and the row after it both break).
- Compare statement closing balance with the balance sheet, and bank credits with GST and ITR, per party (done by hand in the Samsteve review).
- Check digits for GSTIN and GST ARN, and QR codes on GST and e-Aadhaar documents.
- Show cropped page images for each finding, like the manual forensic reports.
