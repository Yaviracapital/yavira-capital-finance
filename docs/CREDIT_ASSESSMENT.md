# Credit assessment reports

**Screen:** Credit assessments (`/credit-assessments`). DB_Admin only: decision B-14, module `creditAssessment`.

Each assessment prints in two layouts, the same as the Yavira reports used so far:
- **Credit assessment.** The full report, sections 00 to 09.
- **Management summary.** One page per statement set.

Use *Print / save as PDF* on the report page.

## Who fills in what

| Part | Filled in by |
|---|---|
| Document inventory and authenticity checks (01, 03) | The app: the document checks (`docs/FORENSICS.md`) run on each file added in the form |
| Bank statement analysis (04) | The app: `src/domain/assessment/statementAnalysis.ts`. Works out monthly credits, debits, cash in, EMI and finance debits, returns, lowest and month-end balance, largest payers and payees, and chit or finance flows |
| Repayment record with Yavira (05) | The app: the credit check of the linked customer, worked out when the report is opened |
| Suggested risks and observations | The app, on request ("Add suggested risks and observations"). The analyst keeps, edits or deletes them |
| Profile, background, observations, liabilities, scores, recommendation, questions, verifications | The analyst |

**Files.** They are read on the analyst's device only. The report keeps the figures and the findings, never the files.

**Money.** It is kept as 2-decimal rupee strings, and the report tables show it in lakh.

## Scorecard (out of 100)

| Heading | Max |
|---|---|
| Customer KYC & identity | 15 |
| Business stability | 15 |
| Banking behaviour | 20 |
| Income & profitability | 20 |
| Existing debt & liabilities | 15 |
| Repayment capacity | 15 |

**Scoring rules:**
- A heading is scored only when the documents support it. Otherwise it is marked **NOT SCORABLE**.
- When any heading is NOT SCORABLE, the total is reported as "x points supported out of y" instead of a score.
- Indicative points show where the documents point. They are never added into a score.

**Recommendation.** It is one of:
- Recommended
- Recommended with conditions
- Further verification required
- Not recommended

**Saving as final.** A report can be marked final only when it has a recommendation and a summary.

## Code

| Part | File |
|---|---|
| Model, validation (shared by the form and the server), score rules | `src/domain/assessment/model.ts` |
| Saved form of the files and suggestions | `src/domain/assessment/snapshot.ts` |
| Server commands `saveCreditAssessment`, `archiveCreditAssessment` | `src/server/assessments.ts` |
| Screens | `src/pages/assessments/*` |

# Testing as another role ("View as")

The account menu of a DB_Admin offers **View the app as (testing)**: DB Admin, Manager or Staff. While another role is chosen:
- A banner shows the role, with **Back to DB Admin**.
- Menus and pages follow that role's permissions.
- Every command is sent with the header `x-act-as-role`, and the server runs it with that role, so a refused action is refused exactly as it would be for the real role.
- Audit entries record `acting_as`.

**Who can switch.** Only a DB_Admin, and only to a lower role. Any other request carrying the header is refused.

**How long it lasts.** The choice lasts for the browser tab and ends at sign-out.

**Limitation.** Screens read Firestore directly with the signed-in user's real rights. A page that the chosen role may open can therefore show data that the real Manager or Staff could not read. Writes are always checked with the chosen role.
