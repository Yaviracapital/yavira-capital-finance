import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { listCreditAssessments } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { scoreSummary, highestRisk, RECOMMENDATION_LABEL, type CreditAssessmentRow } from '../../domain/assessment/model'
import { forensicStatus } from '../../domain/assessment/snapshot'
import { ErrorNote, Loading, PageHeader, SearchField } from '../../components/ui'
import { ReportTable, type ReportColumn } from '../../components/ReportTable'
import { RecommendationBadge, RiskTag, dateLabel, rupees } from './assessmentShared'

const columns: ReportColumn<CreditAssessmentRow>[] = [
  { header: 'Applicant', render: (a) => <Link to={`/credit-assessments/${a.id}`}>{a.applicantName}</Link>, exportValue: (a) => a.applicantName },
  { header: 'Recommendation', render: (a) => <RecommendationBadge value={a.recommendation} />, exportValue: (a) => (a.recommendation ? RECOMMENDATION_LABEL[a.recommendation] : '') },
  { header: 'Score', render: (a) => { const s = scoreSummary(a.scores); return s.scorable ? `${s.points} / 100` : 'Not scorable' }, exportValue: (a) => { const s = scoreSummary(a.scores); return s.scorable ? s.points : 'Not scorable' } },
  { header: 'Highest risk', render: (a) => { const r = highestRisk(a.risks); return r ? <RiskTag level={r} /> : '—' }, exportValue: (a) => highestRisk(a.risks) ?? '' },
  { header: 'Documents', render: (a) => forensicStatus(a.documents).label, exportValue: (a) => forensicStatus(a.documents).label },
  { header: 'Loan requested', align: 'right', render: (a) => (a.loanAmount ? rupees(a.loanAmount) : 'Not stated'), exportValue: (a) => (a.loanAmount ? Number(a.loanAmount) : '') },
  { header: 'Customer', render: (a) => (a.customerId ? <Link to={`/customers/${a.customerId}`}>{a.customerName}</Link> : '—'), exportValue: (a) => a.customerName ?? '' },
  { header: 'Status', render: (a) => (a.status === 'final' ? 'Final' : 'Draft'), exportValue: (a) => a.status },
  { header: 'Report date', render: (a) => dateLabel(a.reportDate), exportValue: (a) => a.reportDate },
]

/** Credit assessment reports (DB_Admin only). */
export function AssessmentListPage() {
  const [search, setSearch] = useState('')
  const { data, error, loading } = useAsyncData(listCreditAssessments, [])
  const rows = useMemo(() => (data ?? []).filter((a) => !search || `${a.applicantName} ${a.customerName ?? ''} ${a.appliedAs}`.toLowerCase().includes(search.toLowerCase())), [data, search])
  return (
    <>
      <PageHeader title="Credit assessments" subtitle="Due diligence, bank statement and credit risk reports, with a one-page management summary."
        actions={<Link className="btn" to="/credit-assessments/new">New assessment</Link>} />
      {loading ? <Loading /> : error ? <ErrorNote message={error} /> : (
        <>
          <SearchField label="Search" value={search} onChange={setSearch} placeholder="Applicant or customer" />
          <ReportTable title="Credit assessments" columns={columns} rows={rows} rowKey={(a) => a.id} emptyText="No credit assessments yet. Start one with New assessment." />
        </>
      )}
    </>
  )
}
