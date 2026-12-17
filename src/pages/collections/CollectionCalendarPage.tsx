import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { QuickPayment } from './QuickPayment'
import { listCustomers, listInstallmentsDueBetween, listLoans } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { useAuth } from '../../auth/AuthContext'
import { can } from '../../auth/roles'
import { todayInBusinessZone } from '../../domain/businessDate'
import { buildCalendarModel, defaultSelectedDate, type CalendarEntry } from '../../domain/calendarMonth'
import { makeReminderUrlBuilder } from '../../domain/dueReminders'
import { formatShortINR } from '../../domain/dashboardStats'
import { classifyInstallment, monthBounds, shiftMonth, summarizeInstallments, type DayStatus } from '../../engine/collectionCalendarEngine'
import { toMoney } from '../../engine/financialEngine'
import { ErrorNote, Icon, Loading, Money, PageHeader, StatCard } from '../../components/ui'
import { formatDateDMY, weekdayName } from '../../utils/date'
import type { DueRow } from '../../domain/reportRows'

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const STATUS_TEXT: Record<DayStatus, string> = { none: 'Nothing due', collected: 'All collected', overdue: 'Has overdue', pending: 'Due today', upcoming: 'Upcoming' }
const monthTitle = (m: string) => `${MONTH_NAMES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`
const validMonth = (m: string | null) => (m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? m : null)
const validDate = (d: string | null, month: string) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) && d.slice(0, 7) === month ? d : null)

/** What falls due each day of a month, coloured by urgency, with the day's installments and a WhatsApp reminder per customer. */
export function CollectionCalendarPage() {
  const { role } = useAuth()
  const today = todayInBusinessZone()
  const [params, setParams] = useSearchParams()
  const month = validMonth(params.get('month')) ?? today.slice(0, 7)
  const { data, error, loading, reload } = useAsyncData(async () => {
    const { from, to } = monthBounds(month)
    const [installments, loans, customers] = await Promise.all([listInstallmentsDueBetween(from, to), listLoans(), listCustomers()])
    return { model: buildCalendarModel(month, installments, loans, customers, today), loans }
  }, [month, today])

  const go = (m: string, date?: string) => setParams(date ? { month: m, date } : { month: m }, { replace: false })
  const selected = data ? validDate(params.get('date'), month) ?? defaultSelectedDate(month, data.model, today) : null
  const entries = (data && selected ? data.model.byDate.get(selected) : undefined) ?? []

  return (
    <div>
      <PageHeader title="Collection calendar" subtitle="What falls due each day, and what has been collected. Pick a day to see who to collect from." actions={can(role, 'reports', 'view') && <Link className="btn secondary" to="/reports/dues">Dues report</Link>} />
      <div className="cal-nav" role="group" aria-label="Choose month">
        <button type="button" className="icon-btn" aria-label="Previous month" onClick={() => go(shiftMonth(month, -1))}><Icon name="chevronLeft" size={18} /></button>
        <h2 className="cal-title" aria-live="polite">{monthTitle(month)}</h2>
        <button type="button" className="icon-btn" aria-label="Next month" onClick={() => go(shiftMonth(month, 1))}><Icon name="chevronRight" size={18} /></button>
        {month !== today.slice(0, 7) && <button type="button" className="secondary btn-sm" onClick={() => go(today.slice(0, 7))}>Today</button>}
      </div>
      <ErrorNote message={error} />
      {loading || !data ? <Loading /> : (
        <>
          <div className="stat-grid">
            <StatCard label="Scheduled this month" value={<Money value={data.model.month.scheduled} />} hint={`${data.model.month.count} installment${data.model.month.count === 1 ? '' : 's'}`} icon="calendar" />
            <StatCard label="Collected" value={<Money value={data.model.month.collected} />} hint={`${data.model.month.counts.collected} fully paid`} icon="wallet" tone="ok" valueTone="ok" />
            <StatCard label="Still to collect" value={<Money value={data.model.month.pending} />} hint="Due today or later" icon="clock" tone="marigold" />
            <StatCard label="Overdue" value={<Money value={data.model.month.overdue} />} hint={`${data.model.month.counts.overdue} installment${data.model.month.counts.overdue === 1 ? '' : 's'} past due`} icon="alert" tone="bad" valueTone={data.model.month.counts.overdue ? 'bad' : undefined} />
          </div>

          <div className="cal-layout">
            <section className="panel cal-panel" aria-label={`Calendar for ${monthTitle(month)}`}>
              <div className="cal-grid cal-head" aria-hidden="true">{WEEKDAYS.map((d) => <span key={d}>{d}</span>)}</div>
              {data.model.weeks.map((week) => (
                <div className="cal-grid" key={week[0].date}>
                  {week.map((c) => c.inMonth ? (
                    <button type="button" key={c.date} className={`cal-day status-${c.status}${c.date === selected ? ' is-selected' : ''}${c.date === today ? ' is-today' : ''}`} onClick={() => go(month, c.date)} aria-pressed={c.date === selected}
                      aria-label={`${formatDateDMY(c.date)}: ${c.totals.count === 0 ? 'nothing due' : `${c.totals.count} due, ${STATUS_TEXT[c.status].toLowerCase()}`}`}>
                      <span className="cal-num">{Number(c.date.slice(8))}</span>
                      {c.totals.count > 0 && <><span className="cal-count">{c.totals.count}</span><span className="cal-amt">{formatShortINR(c.totals.scheduled)}</span></>}
                    </button>
                  ) : <span key={c.date} className="cal-day is-outside" aria-hidden="true" />)}
                </div>
              ))}
              <div className="cal-legend">
                {(['collected', 'overdue', 'pending', 'upcoming'] as DayStatus[]).map((s) => <span key={s}><i className={`cal-swatch status-${s}`} />{STATUS_TEXT[s]}</span>)}
              </div>
            </section>

            {selected && <DayPanel date={selected} today={today} entries={entries} loans={data.loans} onChanged={reload} />}
          </div>
        </>
      )}
    </div>
  )
}

function DayPanel({ date, today, entries, loans, onChanged }: { date: string; today: string; entries: CalendarEntry[]; loans: Parameters<typeof makeReminderUrlBuilder>[1]; onChanged: () => void }) {
  const { role } = useAuth()
  const [paying, setPaying] = useState<CalendarEntry | null>(null)
  const totals = summarizeInstallments(entries.map((e) => e.installment), today)
  // The reminder lists only what is still owed that day, in the same wording as the Dues report.
  const unpaid: DueRow[] = entries.filter((e) => e.installment.status !== 'paid').map((e) => ({
    installmentId: e.installment.id, loanId: e.loan.id, loanCode: e.loan.loan_code, customerId: e.loan.customer_id, customerName: e.customer?.name ?? 'Unknown customer', customerMobile: e.customer?.mobile ?? '',
    installmentNumber: e.installment.installment_number, installmentCount: e.loan.number_of_installments, dueDate: e.installment.due_date, remaining: toMoney(e.installment.remaining_amount), daysOverdue: Math.max(0, Math.round((Date.parse(today) - Date.parse(e.installment.due_date)) / 86400000)), partlyPaid: Number(e.installment.amount_paid) > 0,
  }))
  const reminderUrl = makeReminderUrlBuilder(unpaid, loans, today)
  return (
    <section className="panel cal-detail" aria-label={`Due on ${formatDateDMY(date)}`}>
      <div className="panel-head">
        <div><span className="eyebrow">{weekdayName(date)}{date === today ? ' · Today' : ''}</span><h2>{formatDateDMY(date)}</h2></div>
        <span className="panel-note">{totals.count} due</span>
      </div>
      {entries.length > 0 && (
        <div className="cal-sums">
          <div><span>Scheduled</span><strong><Money value={totals.scheduled} /></strong></div>
          <div><span>Collected</span><strong className="is-ok"><Money value={totals.collected} /></strong></div>
          <div><span>Left to collect</span><strong><Money value={toMoney(Number(totals.pending) + Number(totals.overdue))} /></strong></div>
        </div>
      )}
      {entries.length === 0 ? (
        <div className="empty-state"><span className="empty-icon"><Icon name="calendar" size={24} /></span><h3>Nothing due on this day</h3><p>Pick a day with a number on it, or change the month.</p></div>
      ) : (
        <ul className="cal-list">
          {entries.map((e) => {
            const { bucket, partial } = classifyInstallment(e.installment, today)
            const label = bucket === 'collected' ? 'Collected' : bucket === 'overdue' ? 'Overdue' : bucket === 'pending' ? 'Due today' : 'Upcoming'
            const tone = bucket === 'collected' ? 'ok' : bucket === 'overdue' ? 'bad' : bucket === 'pending' ? 'warn' : 'muted'
            return (
              <li key={e.installment.id}>
                <div className="cal-who">
                  <Link to={`/customers/${e.loan.customer_id}`}>{e.customer?.name ?? 'Unknown customer'}</Link>
                  <small>{e.customer?.mobile} · <Link to={`/loans/${e.loan.id}`}>{e.loan.loan_code}</Link> · installment {e.installment.installment_number} of {e.loan.number_of_installments}</small>
                </div>
                <div className="cal-amount">
                  <strong><Money value={e.installment.remaining_amount} /></strong>
                  <span className={`badge badge-${tone}`}>{label}</span>
                  {partial && bucket !== 'collected' && <small className="muted">part paid</small>}
                </div>
                {bucket !== 'collected' && (
                  <div className="cal-actions">
                    {e.customer?.mobile && can(role, 'collections', 'view') && <a className="btn btn-sm secondary" href={reminderUrl(e.loan.customer_id)} target="_blank" rel="noreferrer" aria-label={`Send WhatsApp reminder to ${e.customer.name}`}><Icon name="send" size={13} />WhatsApp</a>}
                    {can(role, 'collections', 'create') && <button type="button" className="btn-sm" onClick={() => setPaying(e)}>Collect</button>}
                    <Link className="btn btn-sm secondary" to={`/loans/${e.loan.id}`}>Open loan</Link>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {paying && <QuickPayment key={paying.installment.id} loan={paying.loan} installment={paying.installment} customer={paying.customer} onClose={() => setPaying(null)} onDone={() => { setPaying(null); onChanged() }} />}
    </section>
  )
}
