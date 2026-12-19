// Turns raw audit_logs documents into something a person can read: a one-line description, a link to the record, and the
// fields that actually changed. Pure functions (tested); the audit-log screen only renders their output.
import { formatINR } from '../utils/currency'
import type { AuditLogRow } from '../types/database.types'

type Data = Record<string, unknown> | null

const text = (v: unknown): string => (v === null || v === undefined || v === '' ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v))
const pick = (d: Data, key: string): string | null => (d && typeof d[key] === 'string' ? (d[key] as string) : null)
const money = (d: Data, key: string): string => (pick(d, key) ? formatINR(pick(d, key) as string) : '')

/** Fields that are bookkeeping, not business changes: hidden from the diff to keep it readable. */
const NOISE = new Set(['updated_at', 'created_at', 'updated_by', 'ledger_version'])

export interface FieldChange {
  field: string
  before: string
  after: string
}

/** Top-level fields that differ. A create lists every field it set; a delete lists the values that were removed. */
export function diffAudit(oldData: Data, newData: Data): FieldChange[] {
  const keys = [...new Set([...Object.keys(oldData ?? {}), ...Object.keys(newData ?? {})])].filter((k) => !NOISE.has(k)).sort()
  return keys
    .filter((k) => JSON.stringify(oldData?.[k]) !== JSON.stringify(newData?.[k]))
    .map((k) => ({ field: k, before: oldData ? text(oldData[k]) : '—', after: newData ? text(newData[k]) : '—' }))
}

export interface AuditDescription {
  title: string
  /** An in-app path to the affected record, when one exists and is useful to open. */
  link: string | null
}

const MANUAL: Record<string, string> = { additional_capital: 'owner capital', owner_drawing: 'an owner drawing', other_income: 'other income', other_expense: 'other expense' }

export function describeAudit(e: Pick<AuditLogRow, 'action' | 'module' | 'record_id' | 'old_data' | 'new_data'>): AuditDescription {
  const n = e.new_data
  const o = e.old_data
  const id = e.record_id
  switch (e.module) {
    case 'customers': {
      const who = `${pick(n ?? o, 'name') ?? 'a customer'}${pick(n ?? o, 'customer_code') ? ` (${pick(n ?? o, 'customer_code')})` : ''}`
      return { title: `${verb(e.action)} customer ${who}`, link: id && e.action !== 'delete' ? `/customers/${id}` : null }
    }
    case 'loans':
      if (e.action === 'schedule_corrected') return { title: `Corrected the repayment schedule (now version ${typeof n?.schedule_version === 'number' ? n.schedule_version : '?'})${pick(n, 'reason') ? ` — ${pick(n, 'reason')}` : ''}`, link: id ? `/loans/${id}` : null }
      if (n && Array.isArray(n.rolled_loan_codes)) return { title: `Consolidated ${(n.rolled_loan_codes as string[]).join(', ')} into loan ${pick(n, 'loan_code') ?? ''}${pick(n, 'new_money') && Number(pick(n, 'new_money')) > 0 ? ` with new money of ${money(n, 'new_money')}` : ''}`.replace(/\s+/g, ' ').trim(), link: id ? `/loans/${id}` : null }
      if (n && n.consolidation_undone === true) return { title: `Undid the consolidation that created loan ${pick(o, 'loan_code') ?? ''}${pick(n, 'reason') ? ` — ${pick(n, 'reason')}` : ''}`.replace(/\s+/g, ' ').trim(), link: id ? `/loans/${id}` : null }
      return { title: `${e.action === 'loan_creation' ? 'Created' : verb(e.action)} loan ${pick(n ?? o, 'loan_code') ?? ''} for ${money(n ?? o, 'loan_amount') || 'an amount'}`.replace(/\s+/g, ' ').trim(), link: id && e.action !== 'delete' ? `/loans/${id}` : null }
    case 'collections':
      return {
        title: e.action === 'collection' ? `Recorded payment ${pick(n, 'receipt_number') ?? ''} of ${money(n, 'payment_amount')}`.replace(/\s+/g, ' ').trim() : `Reversed payment ${pick(o, 'receipt_number') ?? ''} of ${money(o, 'payment_amount')}`.replace(/\s+/g, ' ').trim(),
        link: id ? `/receipts/${id}` : null,
      }
    case 'loan_installments':
      return { title: `Set the penalty on installment ${n && typeof n.installment_number === 'number' ? n.installment_number : ''} to ${money(n, 'penalty_amount') || 'nothing'}`.replace(/\s+/g, ' ').trim(), link: pick(n, 'loan_id') ? `/loans/${pick(n, 'loan_id')}` : null }
    case 'expenses':
      return { title: `${verb(e.action)} expense of ${money(n ?? o, 'amount') || 'an amount'}${pick(n ?? o, 'description') ? ` — ${pick(n ?? o, 'description')}` : ''}`, link: null }
    case 'expense_categories':
      return { title: n && 'seeded' in n ? 'Added the starter expense categories' : `${verb(e.action)} expense category ${pick(n ?? o, 'name') ?? ''}`.trim(), link: null }
    case 'capital_transactions': {
      // A reversal entry's type is "<base>_reversal"; describe it as reversing the base kind.
      const type = (pick(n, 'type') ?? pick(o, 'type') ?? '').replace(/_reversal$/, '')
      const kind = MANUAL[type] ?? 'a cash entry'
      return { title: `${e.action === 'update' ? 'Reversed' : 'Recorded'} ${kind} of ${money(n ?? o, 'amount')}${pick(n, 'description') ? ` — ${pick(n, 'description')}` : ''}`.replace(/\s+/g, ' ').trim(), link: null }
    }
    case 'capital_pools':
      return { title: `Changed the minimum cash reserve to ${money(n, 'minimum_reserve')}`.trim(), link: null }
    case 'imports':
      return { title: n && n.kind === 'loans' ? `Imported ${n.created} running loan${n.created === 1 ? '' : 's'} (${Array.isArray(n.codes) && n.codes.length ? `${n.codes[0]}${n.codes.length > 1 ? ` to ${n.codes[n.codes.length - 1]}` : ''}` : 'none'})` : `Imported ${n?.created ?? 0} customer${n?.created === 1 ? '' : 's'}`, link: n && n.kind === 'loans' ? '/loans' : '/customers' }
    case 'reminder_tasks':
      return { title: n && n.handled === true ? `Stopped reminders for installment ${n.installment_number ?? ''} (${n.reason ?? 'no reason'})`.replace(/\s+/g, ' ') : 'Resumed reminders for a collection task', link: '/collections/pending' }
    case 'notifications':
      return { title: `Ran the collection reminder check by hand (${n?.sent ?? 0} sent)`, link: '/notifications' }
    case 'backup':
      return { title: 'Downloaded a full data backup', link: '/settings' }
    case 'settings':
      return id === 'reminders' ? { title: 'Changed the collection reminder settings', link: '/notifications' }
        : id === 'calendar' ? { title: 'Changed the Google Calendar settings', link: '/calendar-sync' }
        : id === 'renumber' ? { title: `Renumbered customer, loan and receipt codes (${n?.changed ?? 0} changed)`, link: '/settings' }
        : { title: 'Changed the business details printed on receipts', link: '/settings' }
    case 'profiles': {
      const who = pick(n ?? o, 'full_name') ? `${pick(n ?? o, 'full_name')} (${pick(n ?? o, 'username') ?? ''})` : 'a user'
      if (n && n.password_reset === true) return { title: 'Reset a user\'s password', link: id ? `/users/${id}` : null }
      return { title: `${verb(e.action)} user ${who}`, link: id && e.action !== 'delete' ? `/users/${id}` : null }
    }
    default:
      return { title: `${verb(e.action)} ${e.module}`, link: null }
  }
}

function verb(action: string): string {
  return ({ create: 'Created', update: 'Updated', delete: 'Deleted', settings_change: 'Changed settings for' } as Record<string, string>)[action] ?? action
}
