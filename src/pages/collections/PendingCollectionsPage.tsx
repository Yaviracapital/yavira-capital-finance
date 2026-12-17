import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { can } from '../../auth/roles'
import { useAuth } from '../../auth/AuthContext'
import { getReminderSettings, listCustomers, listLoans, listOpenInstallments, listReminderTasks } from '../../data/read'
import { useAsyncData } from '../../hooks/useAsyncData'
import { callCommand } from '../../lib/commandApi'
import { todayInBusinessZone } from '../../domain/businessDate'
import { nextReminder, openCollectionTasks, taskTotals, type CollectionTask } from '../../domain/reminders'
import { Alert, EmptyState, ErrorNote, Loading, Money, PageHeader, SearchField, StatCard, TableWrap, useDialogs } from '../../components/ui'
import { formatDateDMY } from '../../utils/date'
import { QuickPayment } from './QuickPayment'
import type { LoanInstallmentRow, ReminderTaskRow } from '../../types/database.types'

type Filter = 'open' | 'overdue' | 'today' | 'partial' | 'handled'
const BADGE: Record<CollectionTask['status'], { cls: string; label: string }> = { overdue: { cls: 'bad', label: 'Overdue' }, partially_paid: { cls: 'warn', label: 'Partly paid' }, pending: { cls: 'info', label: 'Due today' }, completed: { cls: 'ok', label: 'Completed' } }
const clock = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '')

/** What the reminders are about: every unpaid or partly paid installment that is due today or overdue, each one a task of its own. */
export function PendingCollectionsPage() {
  const { role } = useAuth()
  const dialogs = useDialogs()
  const today = todayInBusinessZone()
  const [filter, setFilter] = useState<Filter>('open')
  const [q, setQ] = useState('')
  const [paying, setPaying] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const focusTask = useSearchParams()[0].get('task') // from a calendar event or notification link: scroll to and highlight this task

  const { data, error, loading, reload } = useAsyncData(async () => {
    const [installments, loans, customers, settings] = await Promise.all([listOpenInstallments(), listLoans(), listCustomers(), getReminderSettings()])
    const tasks = openCollectionTasks(installments, loans, customers, today)
    const tracking = await listReminderTasks(tasks.map((t) => t.id))
    return { tasks, tracking, installments, loans, customers, settings }
  }, [today])

  const model = useMemo(() => {
    if (!data) return null
    const handled = (t: CollectionTask) => data.tracking.get(t.id)?.handled === true
    const active = data.tasks.filter((t) => !handled(t))
    const view = (f: Filter) => data.tasks.filter((t) => (f === 'handled' ? handled(t) : !handled(t) && (f === 'open' || (f === 'overdue' && t.status === 'overdue') || (f === 'today' && t.dueDate === today) || (f === 'partial' && t.partlyPaid))))
    const needle = q.trim().toLowerCase()
    const rows = view(filter).filter((t) => !needle || t.customerName.toLowerCase().includes(needle) || t.loanCode.toLowerCase().includes(needle) || t.customerMobile.includes(needle))
    return { active, totals: taskTotals(active), rows, counts: { open: view('open').length, overdue: view('overdue').length, today: view('today').length, partial: view('partial').length, handled: view('handled').length } }
  }, [data, filter, q, today])

  async function setHandled(t: CollectionTask, handled: boolean) {
    setActionError(null)
    const reason = await dialogs.prompt({ title: handled ? 'Stop reminders for this collection?' : 'Resume reminders for this collection?', message: handled ? `${t.customerName}, ${t.code}. Use this only when it has been settled or will be followed up another way. The installment and the money are not changed; record a payment in the normal way when money is received.` : `${t.customerName}, ${t.code}: hourly reminders will start again at the next reminder time.`, label: 'Reason (kept in the audit log)', confirmLabel: handled ? 'Stop reminders' : 'Resume reminders', required: true })
    if (!reason) return
    try { await callCommand(handled ? 'markTaskHandled' : 'reopenTask', { installmentId: t.id, reason }); reload() } catch (e) { setActionError(e instanceof Error ? e.message : 'Could not save.') }
  }

  const payingTask = data && paying ? data.tasks.find((t) => t.id === paying) : undefined
  const next = data ? nextReminder(data.settings, new Date()) : null
  const track = (t: CollectionTask): ReminderTaskRow | undefined => data?.tracking.get(t.id)

  return (
    <div>
      <PageHeader title="Pending collections" subtitle="Every installment due today or overdue that is not yet fully paid. Each is its own task, and its reminders stop as soon as it is paid in full." actions={<Link className="btn secondary" to="/notifications">Notification settings</Link>} />
      <ErrorNote message={error ?? actionError} />
      {loading || !data || !model ? <Loading /> : (
        <>
          <div className="stat-grid">
            <StatCard label="Pending collections" value={String(model.totals.count)} icon="wallet" tone={model.totals.count ? 'marigold' : 'ok'} hint={model.totals.partlyPaidCount ? `${model.totals.partlyPaidCount} partly paid` : undefined} />
            <StatCard label="Pending amount" value={<Money value={model.totals.amount} />} icon="banknote" tone="marigold" />
            <StatCard label="Overdue" value={String(model.totals.overdueCount)} icon="alert" tone="bad" valueTone={model.totals.overdueCount ? 'bad' : undefined} hint={model.totals.overdueCount ? <Money value={model.totals.overdueAmount} /> : undefined} />
            <StatCard label="Next reminder" value={next ? next.time : 'Off'} icon="bell" hint={next ? (next.today ? 'today' : `tomorrow, ${formatDateDMY(next.date)}`) : 'reminders are switched off'} />
          </div>
          <div className="toolbar" style={{ display: 'flex', gap: '0.8rem', flexWrap: 'wrap', alignItems: 'center', margin: '0.9rem 0' }}>
            <div className="segmented wrap" role="tablist" aria-label="Filter tasks">
              {([['open', 'All pending'], ['overdue', 'Overdue'], ['today', 'Due today'], ['partial', 'Partly paid'], ['handled', 'Reminders stopped']] as const).map(([k, label]) => (
                <button key={k} type="button" role="tab" aria-selected={filter === k} className={filter === k ? 'active' : ''} onClick={() => setFilter(k)}>{label} ({model.counts[k]})</button>
              ))}
            </div>
            <SearchField value={q} onChange={setQ} placeholder="Search customer, mobile or loan code" label="Search tasks" />
          </div>
          {model.rows.length === 0 ? (
            <EmptyState icon="checkCircle" title={filter === 'handled' ? 'No reminders have been stopped' : model.counts.open === 0 ? 'Nothing is pending' : 'No tasks match'}>
              {model.counts.open === 0 ? 'Every installment that was due has been collected. Reminders resume the moment one falls due.' : 'Try another filter or search.'}
            </EmptyState>
          ) : (
            <TableWrap>
              <table className="table" aria-label="Pending collection tasks">
                <thead><tr><th>Customer</th><th>Task</th><th>Due</th><th>Status</th><th className="num">Pending</th><th>Reminders</th><th /></tr></thead>
                <tbody>
                  {model.rows.map((t) => {
                    const tr = track(t)
                    const b = BADGE[t.status]
                    return (
                      <tr key={t.id} id={`task-${t.id}`} ref={t.id === focusTask ? (el) => el?.scrollIntoView({ block: 'center' }) : undefined} className={`${t.status === 'overdue' ? 'row-late' : ''}${t.id === focusTask ? ' row-focus' : ''}`.trim() || undefined} aria-current={t.id === focusTask ? 'true' : undefined}>
                        <td><Link to={`/customers/${t.customerId}`}>{t.customerName}</Link><div className="muted small">{t.customerMobile}</div></td>
                        <td title={`Task id ${t.id}`}><Link to={`/loans/${t.loanId}`}>{t.code}</Link><div className="muted small">Installment {t.installmentNumber}</div></td>
                        <td>{formatDateDMY(t.dueDate)}{t.daysOverdue > 0 && <div className="muted small">{t.daysOverdue} day{t.daysOverdue === 1 ? '' : 's'} late</div>}</td>
                        <td><span className={`badge badge-${b.cls}`}>{b.label}</span>{t.partlyPaid && t.status === 'overdue' && <> <span className="badge badge-warn">Partly paid</span></>}</td>
                        <td className="num"><Money value={t.pendingAmount} />{t.partlyPaid && <div className="muted small">paid <Money value={t.paidAmount} /></div>}</td>
                        <td>{tr?.handled ? <span title={tr.handled_reason ?? undefined}>Stopped · {tr.handled_reason}</span> : tr?.reminder_count ? <>{tr.reminder_count} sent<div className="muted small">last {clock(tr.last_reminded_at)}</div></> : <span className="muted">none yet</span>}</td>
                        <td className="num">
                          {can(role, 'collections', 'create') && !tr?.handled && <button type="button" className="btn-sm" onClick={() => setPaying(t.id)}>Collect</button>}{' '}
                          {(role === 'Manager' || role === 'DB_Admin') && <button type="button" className="btn-sm secondary" onClick={() => void setHandled(t, !tr?.handled)}>{tr?.handled ? 'Resume reminders' : 'Stop reminders'}</button>}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </TableWrap>
          )}
          <Alert tone="info">Reminders go to everyone who turned notifications on, once an hour while anything here is pending. Paying an installment in full removes it from the list and from the next reminder; a partial payment keeps it, for the amount still owed.</Alert>
        </>
      )}
      {payingTask && data && (() => {
        const loan = data.loans.find((l) => l.id === payingTask.loanId)
        const installment: LoanInstallmentRow | undefined = data.installments.find((i) => i.id === payingTask.id)
        return loan && installment ? <QuickPayment key={installment.id} loan={loan} installment={installment} customer={data.customers.find((c) => c.id === payingTask.customerId)} onClose={() => setPaying(null)} onDone={() => { setPaying(null); reload() }} /> : null
      })()}
    </div>
  )
}
