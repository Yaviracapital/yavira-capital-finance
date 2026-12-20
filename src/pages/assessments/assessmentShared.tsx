import Decimal from 'decimal.js'
import type { Recommendation, RiskLevel, ProfileStatus, DocStatus, StoredStatement } from '../../domain/assessment/model'
import { RECOMMENDATION_LABEL, PROFILE_STATUS_LABEL, DOC_STATUS_LABEL } from '../../domain/assessment/model'

const REC_TONE: Record<Recommendation, string> = { recommended: 'badge-ok', with_conditions: 'badge-info', further_verification: 'badge-warn', not_recommended: 'badge-bad' }
export function RecommendationBadge({ value }: { value: Recommendation | null }) {
  if (!value) return <span className="badge badge-muted">No recommendation yet</span>
  return <span className={`badge ${REC_TONE[value]}`}>{RECOMMENDATION_LABEL[value]}</span>
}

const RISK_TONE: Record<RiskLevel, string> = { HIGH: 'badge-bad', MEDIUM: 'badge-warn', LOW: 'badge-ok' }
export function RiskTag({ level }: { level: RiskLevel }) {
  return <span className={`badge ${RISK_TONE[level]}`}>{level}</span>
}

const PROFILE_TONE: Record<ProfileStatus, string> = { verified: 'ok', consistent: 'ok', not_verified: 'warn', mismatch: 'bad', unexplained: 'warn' }
export function ProfileStatusText({ status }: { status: ProfileStatus }) {
  return <strong className={`ca-tone-${PROFILE_TONE[status]}`}>{PROFILE_STATUS_LABEL[status].toUpperCase()}</strong>
}

const DOC_TONE: Record<DocStatus, string> = { provided: 'ok', partial: 'warn', not_provided: 'bad', not_applicable: 'muted' }
export function DocStatusText({ status }: { status: DocStatus }) {
  return <strong className={`ca-tone-${DOC_TONE[status]}`}>{DOC_STATUS_LABEL[status]}</strong>
}

/** A money string in lakh with 2 decimals ("2500000.00" -> "25.00"), exact. */
export const lakh = (v: string | null | undefined): string => (v == null ? '–' : new Decimal(v).div(100000).toFixed(2))
/** Indian-grouped rupees for a money string ("-534275356.00" -> "-₹53,42,753.56"). */
export function rupees(v: string | null | undefined): string {
  if (v == null) return '–'
  const neg = v.startsWith('-')
  const [i, d] = (neg ? v.slice(1) : v).split('.')
  const last3 = i.slice(-3), rest = i.slice(0, -3)
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${last3}` : last3
  return `${neg ? '-' : ''}₹${grouped}.${(d ?? '00').padEnd(2, '0')}`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`
export function dateLabel(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso
  return `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`
}
export const periodLabel = (s: StoredStatement) => `${dateLabel(s.from)} – ${dateLabel(s.to)}`
