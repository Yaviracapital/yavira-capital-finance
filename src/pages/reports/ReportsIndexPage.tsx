import { Link } from 'react-router-dom'
import { useAuth } from '../../auth/AuthContext'
import { can, type Module } from '../../auth/roles'
import { Icon, PageHeader, type IconName } from '../../components/ui'

const ICONS: Record<string, IconName> = { 'collection-summary': 'calendar', payments: 'wallet', ageing: 'clock', efficiency: 'trendingUp', collectors: 'users', forecast: 'calendarClock', dues: 'calendarClock', loans: 'landmark', outstanding: 'alert', customers: 'users', expenses: 'banknote' }
const REPORTS: { to: string; title: string; text: string; module?: Module }[] = [
  { to: '/reports/collection-summary', title: 'Collection summary', text: 'Scheduled vs collected for a month, by payment mode, with the customers still to follow up.' },
  { to: '/reports/payments', title: 'Payments received', text: 'Every payment in a date range, by customer, loan, mode and who collected it.' },
  { to: '/reports/dues', title: 'Dues and overdue', text: 'Installments due today or in a range, and everything overdue with days late and phone numbers.' },
  { to: '/reports/loans', title: 'Loans', text: 'All loans with collected, outstanding and overdue amounts and status.' },
  { to: '/reports/outstanding', title: 'Outstanding balances', text: 'Loans that still owe money, largest first.' },
  { to: '/reports/customers', title: 'Customers', text: 'Per-customer totals across all their loans.' },
  { to: '/reports/ageing', title: 'Overdue ageing', text: 'How late the overdue money is (1-30, 31-60, 61-90, over 90 days), the share of the book at risk, and each customer worst first.' },
  { to: '/reports/efficiency', title: 'Collection efficiency', text: 'For each of the last 12 months, how much fell due and how much of it has been collected.' },
  { to: '/reports/collectors', title: 'Collections by staff', text: 'Who recorded how much money in a period.', module: 'users' },
  { to: '/reports/forecast', title: 'Cash forecast', text: 'What falls due over the next 13 weeks and your cash if all of it is collected on time.', module: 'capitalLedger' },
  { to: '/reports/expenses', title: 'Expenses', text: 'Expenses in a date range, by category.' },
]

export function ReportsIndexPage() {
  const { role } = useAuth()
  return (
    <div>
      <PageHeader title="Reports" subtitle="Every report can be downloaded as an Excel file or a PDF." />
      <div className="stat-grid report-cards">
        {REPORTS.filter((r) => !r.module || can(role, r.module, 'view')).map((r) => (
          <Link key={r.to} to={r.to} className="card report-card"><span className="ri"><Icon name={ICONS[r.to.split('/').pop() ?? ''] ?? 'barChart'} size={20} /></span><span><strong>{r.title}</strong><span className="muted small">{r.text}</span></span></Link>
        ))}
      </div>
    </div>
  )
}
