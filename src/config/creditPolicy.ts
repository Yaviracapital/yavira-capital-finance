// Credit-check scoring policy: DATA, not code (same rule as config/business.ts). The analyser only READS the customer's own
// repayment record in this system; it never blocks a loan and never changes money. Weights and thresholds are the default
// policy recorded as decision B-12 in docs/YAVIRA_DECISION_LOG.md; change them here, with the test in domain/creditCheck.test.ts.

export const CREDIT_POLICY = {
  /** An installment paid this many days after its due date still counts as on time (0 = must be paid on or before the due date). */
  graceDays: 0,
  /** Points per factor; they add up to 100. */
  weights: { punctuality: 40, recovery: 25, currentOverdue: 20, worstDelay: 10, trackRecord: 5 },
  /** Current-overdue factor: points kept when the oldest unpaid installment is at most `maxDays` late (first match wins). */
  currentOverdueSteps: [
    { maxDays: 0, share: 1 },
    { maxDays: 7, share: 0.75 },
    { maxDays: 30, share: 0.5 },
    { maxDays: 60, share: 0.25 },
  ],
  /** Worst-delay factor: points kept when the worst delay ever (paid late, or still unpaid) is at most `maxDays`. */
  worstDelaySteps: [
    { maxDays: 7, share: 1 },
    { maxDays: 30, share: 0.6 },
    { maxDays: 60, share: 0.3 },
  ],
  /** Track-record factor: share of points by number of loans fully repaid (closed). */
  trackRecordSteps: [
    { minClosed: 2, share: 1 },
    { minClosed: 1, share: 0.6 },
  ],
  /** Points taken off for each loan rolled into a consolidation (a rollover usually means the loan could not be repaid as agreed). */
  consolidationPenalty: 5,
  consolidationPenaltyCap: 10,
  /** Lowest score for each grade, best first. Anything below the last is 'E'. */
  grades: [
    { grade: 'A', minScore: 80 },
    { grade: 'B', minScore: 65 },
    { grade: 'C', minScore: 50 },
    { grade: 'D', minScore: 35 },
  ],
  /** Hard stop: an installment unpaid for more than this many days means "do not lend", whatever the score. */
  declineIfOverdueOverDays: 60,
} as const
