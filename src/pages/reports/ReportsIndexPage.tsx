import { Link } from 'react-router-dom'
import { Icon, PageHeader, type IconName } from '../../components/ui'

const ICONS: Record<string, IconName> = { 'collection-summary': 'calendar', payments: 'wallet', dues: 'calendarClock', loans: 'landmark', outstanding: 'alert', customers: 'users', expenses: 'banknote' }
const REPORTS = [
  { to: '/reports/collection-summary', title: 'Collection summary', text: 'Scheduled vs collected for a month, by payment mode, with the customers still to follow up.' },
  { to: '/reports/payments', title: 'Payments received', text: 'Every payment in a date range, by customer, loan, mode and who collected it.' },
  { to: '/reports/dues', title: 'Dues and overdue', text: 'Installments due today or in a range, and everything overdue with days late and phone numbers.' },
  { to: '/reports/loans', title: 'Loans', text: 'All loans with collected, outstanding and overdue amounts and status.' },
  { to: '/reports/outstanding', title: 'Outstanding balances', text: 'Loans that still owe money, largest first.' },
  { to: '/reports/customers', title: 'Customers', text: 'Per-customer totals across all their loans.' },
  { to: '/reports/expenses', title: 'Expenses', text: 'Expenses in a date range, by category.' },
]

export function ReportsIndexPage() {
  return (
    <div>
      <PageHeader title="Reports" subtitle="Every report can be downloaded as an Excel file or a PDF." />
      <div className="stat-grid report-cards">
        {REPORTS.map((r) => (
          <Link key={r.to} to={r.to} className="card report-card"><span className="ri"><Icon name={ICONS[r.to.split('/').pop() ?? ''] ?? 'barChart'} size={20} /></span><span><strong>{r.title}</strong><span className="muted small">{r.text}</span></span></Link>
        ))}
      </div>
    </div>
  )
}
