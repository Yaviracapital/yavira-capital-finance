import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { listCustomers, listLoans, listOpenInstallments } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { todayInBusinessZone } from '../../domain/businessDate'
import { buildCustomerReport, buildLoanReport, type LoanReportRow } from '../../domain/reportRows'
import Decimal from 'decimal.js'
import { sumMoney } from '../../engine/financialEngine'
import { ErrorNote, Loading, Money, PageHeader, StatusBadge, BackLink } from '../../components/ui'
import { moneyCell, ReportTable, type ReportColumn } from '../../components/ReportTable'
import { formatDateDMY } from '../../utils/date'

function useLoanRows() {
  const today = todayInBusinessZone()
  const { data, error, loading } = useAsyncData(async () => {
    const [loans, customers, open] = await Promise.all([listLoans(), listCustomers(), listOpenInstallments()])
    return { customers, rows: buildLoanReport(loans, customers, open, today) }
  }, [today])
  return { data, error, loading }
}

const loanColumns: ReportColumn<LoanReportRow>[] = [
  { header: 'Loan', render: (r) => <Link to={`/loans/${r.loanId}`}>{r.loanCode}</Link>, exportValue: (r) => r.loanCode },
  { header: 'Customer', render: (r) => r.customerName, exportValue: (r) => r.customerName },
  { header: 'Issued', render: (r) => formatDateDMY(r.issueDate), exportValue: (r) => formatDateDMY(r.issueDate) },
  { header: 'Loan amount', align: 'right', render: (r) => <Money value={r.loanAmount} />, exportValue: (r) => moneyCell(r.loanAmount) },
  { header: 'Interest', align: 'right', render: (r) => <Money value={r.interestAmount} />, exportValue: (r) => moneyCell(r.interestAmount) },
  { header: 'Total repayment', align: 'right', render: (r) => <Money value={r.totalRepayment} />, exportValue: (r) => moneyCell(r.totalRepayment) },
  { header: 'Collected', align: 'right', render: (r) => <Money value={r.collected} />, exportValue: (r) => moneyCell(r.collected) },
  { header: 'Outstanding', align: 'right', render: (r) => <Money value={r.outstanding} />, exportValue: (r) => moneyCell(r.outstanding) },
  { header: 'Overdue', align: 'right', render: (r) => <Money value={r.overdueAmount} />, exportValue: (r) => moneyCell(r.overdueAmount) },
  { header: 'Next due', render: (r) => formatDateDMY(r.nextDue), exportValue: (r) => formatDateDMY(r.nextDue) },
  { header: 'Status', render: (r) => <StatusBadge status={r.status} />, exportValue: (r) => r.status },
]

export function LoansReportPage() {
  const { data, error, loading } = useLoanRows()
  const [status, setStatus] = useState('')
  const rows = useMemo(() => (data?.rows ?? []).filter((r) => !status || r.status === status), [data, status])
  return (
    <div>
      <BackLink to="/reports">Reports</BackLink>
      <PageHeader title="Loans report" />
      <div className="toolbar"><div className="field"><label htmlFor="status">Status</label><select id="status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option><option value="active">Active</option><option value="overdue">Overdue</option><option value="closed">Closed</option></select></div></div>
      <ErrorNote message={error} />
      {loading ? <Loading /> : <ReportTable title="Loans report" columns={loanColumns} rows={rows} rowKey={(r) => r.loanId}
        summary={<p>{rows.length} loans · Lent <Money value={sumMoney(rows.map((r) => r.loanAmount))} /> · Collected <Money value={sumMoney(rows.map((r) => r.collected))} /> · Outstanding <strong><Money value={sumMoney(rows.map((r) => r.outstanding))} /></strong></p>} />}
    </div>
  )
}

export function OutstandingReportPage() {
  const { data, error, loading } = useLoanRows()
  const rows = (data?.rows ?? []).filter((r) => new Decimal(r.outstanding).greaterThan(0)).sort((a, b) => new Decimal(b.outstanding).comparedTo(a.outstanding))
  const columns = loanColumns.filter((c) => !['Interest', 'Collected', 'Issued'].includes(c.header))
  return (
    <div>
      <BackLink to="/reports">Reports</BackLink>
      <PageHeader title="Outstanding balances" subtitle="Loans that still owe money, largest balance first." />
      <ErrorNote message={error} />
      {loading ? <Loading /> : <ReportTable title="Outstanding balances" columns={columns} rows={rows} rowKey={(r) => r.loanId}
        summary={<p>{rows.length} loans owe <strong><Money value={sumMoney(rows.map((r) => r.outstanding))} /></strong>, of which overdue <Money value={sumMoney(rows.map((r) => r.overdueAmount))} /></p>} emptyText="Nothing is outstanding." />}
    </div>
  )
}

export function CustomersReportPage() {
  const { data, error, loading } = useLoanRows()
  const rows = data ? buildCustomerReport(data.customers, data.rows) : []
  const columns: ReportColumn<(typeof rows)[number]>[] = [
    { header: 'Code', render: (r) => r.code, exportValue: (r) => r.code },
    { header: 'Customer', render: (r) => <Link to={`/customers/${r.customerId}`}>{r.name}</Link>, exportValue: (r) => r.name },
    { header: 'Mobile', render: (r) => r.mobile, exportValue: (r) => r.mobile },
    { header: 'Loans', align: 'right', render: (r) => r.loanCount, exportValue: (r) => r.loanCount },
    { header: 'Lent', align: 'right', render: (r) => <Money value={r.loanAmount} />, exportValue: (r) => moneyCell(r.loanAmount) },
    { header: 'Total repayment', align: 'right', render: (r) => <Money value={r.totalRepayment} />, exportValue: (r) => moneyCell(r.totalRepayment) },
    { header: 'Collected', align: 'right', render: (r) => <Money value={r.collected} />, exportValue: (r) => moneyCell(r.collected) },
    { header: 'Outstanding', align: 'right', render: (r) => <Money value={r.outstanding} />, exportValue: (r) => moneyCell(r.outstanding) },
    { header: 'Overdue', align: 'right', render: (r) => <Money value={r.overdueAmount} />, exportValue: (r) => moneyCell(r.overdueAmount) },
  ]
  return (
    <div>
      <BackLink to="/reports">Reports</BackLink>
      <PageHeader title="Customers report" subtitle="Totals across each customer's loans, largest balance first." />
      <ErrorNote message={error} />
      {loading ? <Loading /> : <ReportTable title="Customers report" columns={columns} rows={rows} rowKey={(r) => r.customerId} summary={<p>{rows.length} customers · Outstanding <strong><Money value={sumMoney(rows.map((r) => r.outstanding))} /></strong></p>} />}
    </div>
  )
}
