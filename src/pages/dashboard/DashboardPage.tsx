import { Link } from 'react-router-dom'
import { getDefaultPool, listCollectionsOn, listCustomers, listLedger, listLoans, listOpenInstallments } from '../../data/read'
import { can } from '../../auth/roles'
import { computeBusinessCash, computeLiquidity } from '../../engine/capitalEngine'
import { useAsyncData } from '../../hooks/useAsyncData'
import { useAuth } from '../../auth/AuthContext'
import { todayInBusinessZone } from '../../domain/businessDate'
import { sumMoney } from '../../engine/financialEngine'
import { ErrorNote, Loading, Money, PageHeader } from '../../components/ui'

/**
 * Same figures as the IM dashboard's headline cards, from open installments only (an installment's remaining amount is
 * exactly what is still owed), so the read cost shrinks as loans close instead of growing forever.
 */
export function DashboardPage() {
  const { currentUser, role } = useAuth()
  const showCash = can(role, 'capitalLedger', 'view')
  const today = todayInBusinessZone()
  const { data, error, loading } = useAsyncData(async () => {
    const [customers, loans, open, todays] = await Promise.all([listCustomers(), listLoans(), listOpenInstallments(), listCollectionsOn(today)])
    const liveLoanIds = new Set(loans.map((l) => l.id))
    const owed = open.filter((i) => liveLoanIds.has(i.loan_id))
    const pool = showCash ? await getDefaultPool() : undefined
    const cash = pool ? computeBusinessCash(await listLedger(pool.id), pool.id) : null
    const cashLow = pool && cash !== null ? computeLiquidity(cash, pool.minimum_reserve).isWarning : false
    return {
      cash,
      cashLow,
      customers: customers.length,
      activeLoans: loans.filter((l) => l.status !== 'closed').length,
      outstanding: sumMoney(owed.map((i) => i.remaining_amount)),
      dueToday: sumMoney(owed.filter((i) => i.due_date === today).map((i) => i.remaining_amount)),
      overdue: sumMoney(owed.filter((i) => i.due_date < today).map((i) => i.remaining_amount)),
      overdueCount: owed.filter((i) => i.due_date < today).length,
      collectedToday: sumMoney(todays.map((c) => c.payment_amount)),
    }
  }, [today])
  return (
    <div>
      <PageHeader title={`Welcome, ${currentUser?.full_name ?? ''}`} subtitle={`Signed in as ${currentUser?.role}`} />
      <ErrorNote message={error} />
      {loading || !data ? <Loading /> : (
        <div className="stat-grid">
          {data.cash !== null && <div className="card"><span className="muted small">Business Cash</span><br /><strong className={data.cashLow ? 'error' : undefined}><Money value={data.cash} /></strong>{data.cashLow && <span className="error small"> low</span>} <Link to="/cash-ledger">ledger</Link></div>}
          <div className="card"><span className="muted small">Customers</span><br /><strong>{data.customers}</strong></div>
          <div className="card"><span className="muted small">Open loans</span><br /><strong>{data.activeLoans}</strong></div>
          <div className="card"><span className="muted small">Outstanding</span><br /><strong><Money value={data.outstanding} /></strong></div>
          <div className="card"><span className="muted small">Due today</span><br /><strong><Money value={data.dueToday} /></strong></div>
          <div className="card"><span className="muted small">Overdue ({data.overdueCount} installments)</span><br /><strong className="error"><Money value={data.overdue} /></strong></div>
          <div className="card"><span className="muted small">Collected today</span><br /><strong><Money value={data.collectedToday} /></strong> <Link to="/collections">view</Link></div>
        </div>
      )}
    </div>
  )
}
