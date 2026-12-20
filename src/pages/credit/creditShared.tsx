import { Link } from 'react-router-dom'
import { getCustomer, listInstallmentsForLoans, listLoans } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { todayInBusinessZone } from '../../domain/businessDate'
import { analyseCustomer, DECISION_LABEL, type CreditDecision, type CreditGrade, type CreditReport } from '../../domain/creditCheck'
import { Alert } from '../../components/ui'

const GRADE_TONE: Record<CreditGrade, string> = { A: 'ok', B: 'ok', C: 'warn', D: 'bad', E: 'bad', New: 'muted' }
const DECISION_TONE: Record<CreditDecision, string> = { lend: 'ok', caution: 'warn', decline: 'bad', no_history: 'muted' }
const DECISION_ALERT: Record<CreditDecision, 'ok' | 'warn' | 'error' | 'info'> = { lend: 'ok', caution: 'warn', decline: 'error', no_history: 'info' }

export function GradeBadge({ grade }: { grade: CreditGrade }) {
  return <span className={`badge badge-${GRADE_TONE[grade]}`} style={{ textTransform: 'none' }}>{grade === 'New' ? 'New' : `Grade ${grade}`}</span>
}

export function DecisionBadge({ decision }: { decision: CreditDecision }) {
  return <span className={`badge badge-${DECISION_TONE[decision]}`} style={{ textTransform: 'none' }}>{DECISION_LABEL[decision]}</span>
}

/** Loads one customer's loans and installments and grades them. */
export async function loadCustomerCredit(customerId: string, today: string): Promise<CreditReport | undefined> {
  const customer = await getCustomer(customerId)
  if (!customer) return undefined
  const loans = await listLoans(customerId)
  const installments = loans.length ? await listInstallmentsForLoans(loans.map((l) => l.id)) : []
  return analyseCustomer(customer, loans, installments, today)
}

/** A one-line verdict with a link to the full report: shown on the customer page and the new-loan form (DB_Admin only). */
export function CreditSummary({ customerId }: { customerId: string }) {
  const today = todayInBusinessZone()
  const { data, error, loading } = useAsyncData(() => loadCustomerCredit(customerId, today), [customerId, today])
  if (loading) return <p className="muted small">Checking credit history…</p>
  if (error || !data) return null
  return (
    <Alert tone={DECISION_ALERT[data.decision]}>
      <strong>Credit check: {DECISION_LABEL[data.decision]}</strong> · <GradeBadge grade={data.grade} />{data.score !== null && <> Score {data.score}/100</>}
      <div className="small">{data.reasons[0]} <Link to={`/credit-check/${customerId}`}>See full credit report</Link></div>
    </Alert>
  )
}
