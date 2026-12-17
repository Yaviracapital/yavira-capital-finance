import { Link } from 'react-router-dom'
import { getDefaultPool, listCollectionsBetween, listCustomers, listExpenseCategories, listExpenses, listLedger, listLoans, listOpenInstallments } from '../../data/read'
import { can } from '../../auth/roles'
import { computeBusinessCash, computeLiquidity } from '../../engine/capitalEngine'
import { useAsyncData } from '../../hooks/useAsyncData'
import { useAuth } from '../../auth/AuthContext'
import { todayInBusinessZone } from '../../domain/businessDate'
import { isLiveLoan } from '../../domain/liveLoans'
import { sumMoney } from '../../engine/financialEngine'
import { collectionsByMonth, expensesByMonth, formatShortINR, monthSlots, percentOf, subtractMoney, topCategories } from '../../domain/dashboardStats'
import { formatINR } from '../../utils/currency'
import { formatDateDMY, weekdayName } from '../../utils/date'
import { BRAND } from '../../config/brand'
import { ErrorNote, Icon, Loading, Money, Panel, type IconName } from '../../components/ui'
import type { MonthTotal } from '../../domain/dashboardStats'

/**
 * Every figure comes from records the app already stores (loans, open installments, collections, expenses, the cash ledger);
 * nothing is estimated. Outstanding is summed from OPEN installments only (an installment's remaining amount is exactly what is
 * still owed), so the read cost shrinks as loans close instead of growing forever.
 */
export function DashboardPage() {
  const { currentUser, role } = useAuth()
  const showCash = can(role, 'capitalLedger', 'view')
  const today = todayInBusinessZone()
  const slots = monthSlots(today, 6)
  const { data, error, loading } = useAsyncData(async () => {
    const [customers, allLoans, open, collections, expenses, categories] = await Promise.all([
      listCustomers(), listLoans(), listOpenInstallments(), listCollectionsBetween(slots[0].from, today), listExpenses(slots[0].from, today), listExpenseCategories(),
    ])
    const customerName = new Map(customers.map((c) => [c.id, c.name]))
    const loans = allLoans.filter(isLiveLoan) // loans rolled into a consolidation are history: their balance lives on the new loan
    const liveLoanIds = new Set(loans.map((l) => l.id))
    const owed = open.filter((i) => liveLoanIds.has(i.loan_id))
    const pool = showCash ? await getDefaultPool() : undefined
    const cash = pool ? computeBusinessCash(await listLedger(pool.id), pool.id) : null
    const liquidity = pool && cash !== null ? computeLiquidity(cash, pool.minimum_reserve) : null
    const totalRepayment = sumMoney(loans.map((l) => l.total_repayment))
    const outstanding = sumMoney(owed.map((i) => i.remaining_amount))
    const liveCollections = collections.filter((c) => !c.deleted_at)
    const thisMonth = slots[slots.length - 1]
    const monthExpenses = expenses.filter((e) => e.expense_date >= thisMonth.from && e.expense_date <= thisMonth.to)
    return {
      cash, liquidity, minimumReserve: pool?.minimum_reserve ?? null,
      customers: customers.length, loanCount: loans.length, openLoans: loans.filter((l) => l.status !== 'closed').length,
      principal: sumMoney(loans.map((l) => l.loan_amount)), interest: sumMoney(loans.map((l) => l.interest_amount)),
      totalRepayment, outstanding, collectedToDate: subtractMoney(totalRepayment, outstanding),
      dueToday: sumMoney(owed.filter((i) => i.due_date === today).map((i) => i.remaining_amount)),
      overdue: sumMoney(owed.filter((i) => i.due_date < today).map((i) => i.remaining_amount)),
      overdueCount: owed.filter((i) => i.due_date < today).length,
      collectedToday: sumMoney(liveCollections.filter((c) => c.payment_date === today).map((c) => c.payment_amount)),
      trend: collectionsByMonth(slots, collections),
      expenseTrend: expensesByMonth(slots, expenses),
      monthExpenseTotal: sumMoney(monthExpenses.filter((e) => !e.deleted_at).map((e) => e.amount)),
      topCategories: topCategories(monthExpenses, 5).map((c) => ({ ...c, name: categories.find((x) => x.id === c.categoryId)?.name ?? 'Other' })),
      recent: [...liveCollections].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 6).map((c) => ({ ...c, customerName: customerName.get(c.customer_id) ?? '—' })),
    }
  }, [today])

  const first = (currentUser?.full_name ?? '').split(' ')[0]
  return (
    <div className="dash">
      <ErrorNote message={error} />
      {loading || !data ? <Loading what="Loading your portfolio" /> : <Body d={data} first={first} today={today} role={role ?? ''} canCreateLoan={can(role, 'loans', 'create')} canCreateCustomer={can(role, 'customers', 'create')} canExpense={can(role, 'expenses', 'create')} showCash={showCash} />}
    </div>
  )
}

interface BodyProps {
  d: {
    cash: string | null; liquidity: { isWarning: boolean } | null; minimumReserve: string | null
    customers: number; loanCount: number; openLoans: number; principal: string; interest: string; totalRepayment: string; outstanding: string; collectedToDate: string
    dueToday: string; overdue: string; overdueCount: number; collectedToday: string
    trend: MonthTotal[]; expenseTrend: MonthTotal[]; monthExpenseTotal: string
    topCategories: { categoryId: string; name: string; total: string; share: number }[]
    recent: { id: string; receipt_number: string; payment_amount: string; payment_date: string; loan_id: string; customerName: string }[]
  }
  first: string; today: string; role: string
  canCreateLoan: boolean; canCreateCustomer: boolean; canExpense: boolean; showCash: boolean
}

function Body({ d, first, today, role, canCreateLoan, canCreateCustomer, canExpense, showCash }: BodyProps) {
  const paidPct = percentOf(d.collectedToDate, d.totalRepayment)
  const closedLoans = d.loanCount - d.openLoans
  const openDeg = d.loanCount ? Math.round((d.openLoans / d.loanCount) * 360) : 0
  const trendTotal = sumMoney(d.trend.map((m) => m.total))
  const current = d.trend[d.trend.length - 1]
  const quick: { to: string; label: string; icon: IconName }[] = [
    ...(canCreateLoan ? [{ to: '/loans/new', label: 'New loan', icon: 'landmark' as const }] : []),
    ...(canCreateCustomer ? [{ to: '/customers/new', label: 'Add customer', icon: 'userPlus' as const }] : []),
    { to: '/collections', label: 'Collections', icon: 'wallet' },
    ...(canExpense ? [{ to: '/expenses/new', label: 'Record expense', icon: 'banknote' as const }] : []),
    { to: '/reports/dues', label: 'Dues and overdue', icon: 'calendarClock' },
    { to: '/reports', label: 'Reports', icon: 'barChart' },
  ]
  return (
    <>
      <section className="hero" aria-label="Financial overview">
        <div className="hero-copy">
          <span className="hero-kicker">{BRAND.name}</span>
          <h2>Welcome back, {first}</h2>
          <p>Your lending portfolio and collections at a glance.</p>
        </div>
        <div className="hero-date">
          <span><Icon name="calendar" size={13} />Today</span>
          <strong>{weekdayName(today)}, {formatDateDMY(today)}</strong>
          <small>Signed in as {role.replace('_', ' ')}</small>
        </div>
        <div className="hero-kpis">
          <Link className="kpi" to="/loans"><span className="kpi-label"><i className="kpi-dot plum" />Total loans</span><span className="kpi-value"><Money value={d.principal} /></span><span className="kpi-desc">Principal lent · {d.loanCount} loan{d.loanCount === 1 ? '' : 's'}, {d.openLoans} open</span></Link>
          <div className="kpi"><span className="kpi-label"><i className="kpi-dot" />Interest</span><span className="kpi-value"><Money value={d.interest} /></span><span className="kpi-desc">Contracted across all loans</span></div>
          <Link className="kpi" to="/reports/payments"><span className="kpi-label"><i className="kpi-dot ok" />Total collected</span><span className="kpi-value is-ok"><Money value={d.collectedToDate} /></span><span className="kpi-bar" aria-label={`${paidPct}% of total repayment collected`}><span style={{ width: `${paidPct}%` }} /></span><span className="kpi-desc">{paidPct}% of {formatINR(d.totalRepayment)}</span></Link>
          <Link className="kpi" to="/reports/outstanding"><span className="kpi-label"><i className="kpi-dot" />Outstanding</span><span className="kpi-value"><Money value={d.outstanding} /></span><span className="kpi-desc">Still to be collected</span></Link>
        </div>
      </section>

      <div className="dash-grid">
        <div className="span-7">
          <Panel eyebrow="Collections" title="Collection trend" note="Last 6 months">
            <div className="chart-total">{formatINR(trendTotal)}</div>
            <div className="chart-caption">Received over the last 6 months</div>
            <Bars months={d.trend} />
            <div className="chart-foot"><span>This month ({current.label})</span><strong>{formatINR(current.total)}</strong></div>
          </Panel>
        </div>
        <div className="span-5">
          <Panel eyebrow="Today" title="Today's position" link={{ to: '/reports/dues', label: 'Dues report' }}>
            <div className="list-fill">
              <Link className="list-row" to="/reports/dues"><i className="mark" /><span className="label">Due today</span><strong><Money value={d.dueToday} /></strong><Icon name="chevronRight" size={14} className="chev" /></Link>
              <Link className="list-row" to="/reports/dues"><i className="mark bad" /><span className="label">Overdue<small>{d.overdueCount} installment{d.overdueCount === 1 ? '' : 's'}</small></span><strong className={d.overdueCount ? 'error' : undefined}><Money value={d.overdue} /></strong><Icon name="chevronRight" size={14} className="chev" /></Link>
              <Link className="list-row" to="/collections"><i className="mark ok" /><span className="label">Collected today</span><strong><Money value={d.collectedToday} /></strong><Icon name="chevronRight" size={14} className="chev" /></Link>
              <Link className="list-row" to="/customers"><i className="mark" /><span className="label">Customers</span><strong>{d.customers}</strong><Icon name="chevronRight" size={14} className="chev" /></Link>
            </div>
          </Panel>
        </div>

        <div className="span-5">
          <Panel eyebrow="Expenses" title="Expense overview" link={{ to: '/expenses', label: 'View expenses' }}>
            <div className="chart-total">{formatINR(d.monthExpenseTotal)}</div>
            <div className="chart-caption">Spent this month</div>
            <Bars months={d.expenseTrend} tone="plum" />
            {d.topCategories.length > 0 && (
              <div style={{ marginTop: '0.9rem' }}>
                {d.topCategories.map((c) => (
                  <div className="list-row" key={c.categoryId} style={{ gridTemplateColumns: '8px minmax(0,1fr) auto' }}><i className="mark" /><span className="label">{c.name}<small>{c.share}% of this month</small></span><strong><Money value={c.total} /></strong></div>
                ))}
              </div>
            )}
          </Panel>
        </div>
        <div className="span-7">
          <Panel eyebrow="Activity" title="Recent payments" link={{ to: '/collections', label: 'All collections' }}>
            {d.recent.length === 0 ? <div className="empty-state"><span className="empty-icon"><Icon name="receipt" size={22} /></span><h3>No payments yet</h3><p>Payments you record will appear here with their receipts.</p></div> : (
              <div className="list-fill">
                {d.recent.map((c) => (
                  <Link className="list-row" key={c.id} to={`/receipts/${c.id}`}><i className="mark ok" /><span className="label">{c.customerName}<small>{c.receipt_number} · {formatDateDMY(c.payment_date)}</small></span><strong><Money value={c.payment_amount} /></strong><Icon name="chevronRight" size={14} className="chev" /></Link>
                ))}
              </div>
            )}
          </Panel>
        </div>

        <div className={showCash ? 'span-4' : 'span-6'}>
          <Panel eyebrow="Portfolio" title="Loan status">
            <div className="donut-wrap">
              <div className="donut" style={{ background: d.loanCount ? `conic-gradient(var(--marigold) 0deg ${openDeg}deg, var(--ok) ${openDeg}deg 360deg)` : 'var(--surface-3)' }} role="img" aria-label={`${d.openLoans} open and ${closedLoans} closed loans`}>
                <div className="donut-hole"><strong>{d.loanCount}</strong><span>loans</span></div>
              </div>
              <div className="legend">
                <div><i className="dot marigold" /><span>Open</span><strong>{d.openLoans}</strong></div>
                <div><i className="dot ok" /><span>Closed</span><strong>{closedLoans}</strong></div>
              </div>
            </div>
          </Panel>
        </div>
        {showCash && (
          <div className="span-4">
            <Panel eyebrow="Cash" title="Business cash" link={{ to: '/cash-ledger', label: 'Cash ledger' }}>
              <div className="cash-card">
                <span className={`amount${d.liquidity?.isWarning ? ' is-bad' : ''}`}>{d.cash === null ? '—' : <Money value={d.cash} />}</span>
                {d.cash === null ? <span className="muted small">No cash has been recorded yet.</span>
                  : d.liquidity?.isWarning ? <span className="badge badge-bad">Below the minimum reserve of {formatINR(d.minimumReserve ?? '0')}</span>
                  : <span className="muted small">Minimum reserve {formatINR(d.minimumReserve ?? '0')}</span>}
              </div>
            </Panel>
          </div>
        )}
        <div className={showCash ? 'span-4' : 'span-6'}>
          <Panel eyebrow="Shortcuts" title="Quick actions">
            <div className="quick">
              {quick.map((q) => <Link key={q.to} to={q.to}><span className="qi"><Icon name={q.icon} size={17} /></span>{q.label}</Link>)}
            </div>
          </Panel>
        </div>
      </div>
    </>
  )
}

function Bars({ months, tone }: { months: MonthTotal[]; tone?: 'plum' }) {
  return (
    <div className="bars" role="img" aria-label={months.map((m) => `${m.label}: ${formatINR(m.total)}`).join(', ')}>
      {months.map((m, i) => (
        <div className={`bar-col${i === months.length - 1 ? ' is-current' : ''}`} key={m.key}>
          <span className="bar-val">{m.height === 0 ? '—' : formatShortINR(m.total)}</span>
          <span className="bar-track"><span className={`bar${tone ? ` ${tone}` : ''}`} style={{ height: `${m.height}%` }} /></span>
          <span className="bar-label">{m.label}</span>
        </div>
      ))}
    </div>
  )
}
