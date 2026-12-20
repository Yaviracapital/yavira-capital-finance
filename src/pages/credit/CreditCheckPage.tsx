import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { listAllInstallments, listCustomers, listLoans } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { todayInBusinessZone } from '../../domain/businessDate'
import { analysePortfolio, DECISION_LABEL, type CreditDecision, type CreditReport } from '../../domain/creditCheck'
import { ErrorNote, Loading, Money, PageHeader, SearchField, StatCard } from '../../components/ui'
import { moneyCell, ReportTable, type ReportColumn } from '../../components/ReportTable'
import { DecisionBadge, GradeBadge } from './creditShared'

const columns: ReportColumn<CreditReport>[] = [
  { header: 'Customer', render: (r) => <Link to={`/credit-check/${r.customerId}`}>{r.customerName}</Link>, exportValue: (r) => r.customerName },
  { header: 'Grade', render: (r) => <GradeBadge grade={r.grade} />, exportValue: (r) => r.grade },
  { header: 'Score', align: 'right', render: (r) => r.score ?? '—', exportValue: (r) => r.score ?? '' },
  { header: 'Decision', render: (r) => <DecisionBadge decision={r.decision} />, exportValue: (r) => DECISION_LABEL[r.decision] },
  { header: 'Code', render: (r) => r.customerCode, exportValue: (r) => r.customerCode },
  { header: 'Mobile', render: (r) => r.customerMobile, exportValue: (r) => r.customerMobile },
  { header: 'On time', align: 'right', render: (r) => (r.onTimePercent ? `${r.onTimePercent}%` : '—'), exportValue: (r) => (r.onTimePercent ? Number(r.onTimePercent) : '') },
  { header: 'Oldest overdue (days)', align: 'right', render: (r) => (r.oldestOverdueDays ? <span className={r.oldestOverdueDays > 30 ? 'error' : undefined}>{r.oldestOverdueDays}</span> : '—'), exportValue: (r) => r.oldestOverdueDays },
  { header: 'Overdue', align: 'right', render: (r) => <Money value={r.overdue} />, exportValue: (r) => moneyCell(r.overdue) },
  { header: 'Outstanding', align: 'right', render: (r) => <Money value={r.outstanding} />, exportValue: (r) => moneyCell(r.outstanding) },
  { header: 'Loans', align: 'right', render: (r) => r.loans.total, exportValue: (r) => r.loans.total },
]

const FILTERS: { key: CreditDecision | 'all'; label: string }[] = [
  { key: 'all', label: 'All' }, { key: 'decline', label: DECISION_LABEL.decline }, { key: 'caution', label: DECISION_LABEL.caution },
  { key: 'lend', label: DECISION_LABEL.lend }, { key: 'no_history', label: DECISION_LABEL.no_history },
]

/** Credit-check analyser: every customer graded from their own repayment record, riskiest first. DB_Admin only. */
export function CreditCheckPage() {
  const today = todayInBusinessZone()
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<CreditDecision | 'all'>('all')
  const { data, error, loading } = useAsyncData(async () => {
    const [customers, loans, installments] = await Promise.all([listCustomers(), listLoans(), listAllInstallments()])
    return analysePortfolio(customers, loans, installments, today)
  }, [today])

  const counts = useMemo(() => {
    const c: Record<CreditDecision, number> = { lend: 0, caution: 0, decline: 0, no_history: 0 }
    for (const r of data ?? []) c[r.decision]++
    return c
  }, [data])
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (data ?? []).filter((r) => (filter === 'all' || r.decision === filter) && (!q || `${r.customerName} ${r.customerCode} ${r.customerMobile}`.toLowerCase().includes(q)))
  }, [data, search, filter])

  return (
    <div>
      <PageHeader title="Credit check" subtitle="Each customer graded from their own repayment record with Yavira: punctuality, money recovered, what is overdue now and past rollovers. Use it before giving a new loan." />
      <ErrorNote message={error} />
      {loading || !data ? <Loading what="Analysing repayment records" /> : (
        <>
          <div className="stat-grid">
            <StatCard label={DECISION_LABEL.lend} value={counts.lend} hint="Grade A or B" icon="checkCircle" tone="ok" />
            <StatCard label={DECISION_LABEL.caution} value={counts.caution} hint="Grade C" icon="alert" tone="warn" />
            <StatCard label={DECISION_LABEL.decline} value={counts.decline} hint="Grade D or E, or more than 60 days overdue" icon="shield" tone="bad" valueTone={counts.decline ? 'bad' : undefined} />
            <StatCard label={DECISION_LABEL.no_history} value={counts.no_history} hint="Nothing has fallen due yet" icon="users" tone="plum" />
          </div>
          <div className="actions no-print" style={{ flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <SearchField label="Search customers" value={search} onChange={setSearch} placeholder="Name, code or mobile" />
            <label className="small">Show{' '}
              <select value={filter} onChange={(e) => setFilter(e.target.value as CreditDecision | 'all')} aria-label="Filter by decision">
                {FILTERS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
              </select>
            </label>
          </div>
          <ReportTable title={`Credit check ${today}`} columns={columns} rows={rows} rowKey={(r) => r.customerId} emptyText="No customers match." />
          <p className="muted small">The grade is a guide built only from records in this app. It does not include credit-bureau data, income or other lenders. Click a customer for the reasons and the score breakdown.</p>
        </>
      )}
    </div>
  )
}
