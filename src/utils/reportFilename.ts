// The ONLY place a downloadable report's filename is built anywhere in this app -- every
// print/export entry point calls generateReportFilename (loan-specific) or
// generateFallbackReportFilename (everything else) instead of inventing its own naming, so the
// convention can never drift between one report and another.
//
// This app has no CSV/Excel export and no PDF-generation library anywhere in the codebase --
// "Download PDF" is the browser's own print-to-PDF dialog (see PrintableLayout.tsx), which lets
// the browser suggest `document.title` as the save-as filename. These helpers exist so that
// suggested name follows the same convention as everything else, ready to reuse as-is the day an
// actual CSV/Excel export is added.

/** Strips everything except letters and digits -- matches the spec's own examples exactly:
 *  "Ravi Kumar" -> "RaviKumar" (space removed, not replaced), "Ravi Kumar." -> "RaviKumar"
 *  (trailing punctuation dropped), "Ravi/Kumar" -> "RaviKumar", "Ravi & Kumar" -> "RaviKumar".
 *  Falls back to `fallback` if nothing alphanumeric survives (e.g. a name that was only
 *  punctuation), so a filename segment is never left empty. */
export function sanitizeFilenamePart(value: string | null | undefined, fallback = 'Unknown'): string {
  const cleaned = (value ?? '').replace(/[^a-zA-Z0-9]/g, '')
  return cleaned || fallback
}

/** A Loan ID (loan_code, e.g. "LN-000123") keeps its hyphen -- it's already a filesystem-safe,
 *  human-assigned code, unlike a free-text name -- but still strips the handful of characters
 *  that are actually invalid in a filename ( / \ : * ? " < > | ) plus any whitespace. */
export function sanitizeLoanId(value: string | null | undefined, fallback = 'UnknownLoan'): string {
  const cleaned = (value ?? '').replace(/[\\/:*?"<>|\s]/g, '')
  return cleaned || fallback
}

function stripExtensionDot(extension: string): string {
  return extension.replace(/^\./, '')
}

/**
 * `LOANID_CUSTOMERNAME_REPORTNAME`, with no extension -- the shared base both
 * generateReportFilename and PrintableLayout's document.title-based "Download PDF" (which must
 * never see a `.pdf` baked into the title, or the browser suggests "....pdf.pdf") build from.
 */
export function generateReportFilenameBase(loanId: string, customerName: string, reportName: string): string {
  return [sanitizeLoanId(loanId), sanitizeFilenamePart(customerName), sanitizeFilenamePart(reportName, 'Report')].join('_')
}

/**
 * `generateReportFilename("LN-000123", "Ravi Kumar", "Loan Report", "pdf")` ->
 * `"LN-000123_RaviKumar_LoanReport.pdf"` -- for any report/export that belongs to one specific
 * loan (a printed Repayment Schedule, a payment Receipt, a future Loan Statement/Ledger, etc.).
 */
export function generateReportFilename(loanId: string, customerName: string, reportName: string, extension: string): string {
  return `${generateReportFilenameBase(loanId, customerName, reportName)}.${stripExtensionDot(extension)}`
}

/** Same as generateFallbackReportFilename, minus the extension -- see generateReportFilenameBase. */
export function generateFallbackReportFilenameBase(reportName: string): string {
  const sanitized = sanitizeFilenamePart(reportName, 'Report')
  return /report$/i.test(sanitized) ? sanitized : `${sanitized}_Report`
}

/**
 * For a report/export with no single associated loan (every cross-loan/cross-partner report --
 * Loan Report list, Collection Report, Capital Ledger, Partner Investment Statement, ...):
 * `generateFallbackReportFilename("Capital Ledger", "pdf")` -> `"CapitalLedger_Report.pdf"`.
 * Avoids a doubled "...Report_Report.pdf" for a report whose own name already ends in "Report"
 * (e.g. "Loan Report" -> "LoanReport.pdf", not "LoanReport_Report.pdf").
 */
export function generateFallbackReportFilename(reportName: string, extension: string): string {
  return `${generateFallbackReportFilenameBase(reportName)}.${stripExtensionDot(extension)}`
}
