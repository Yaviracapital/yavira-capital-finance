// Firestore document shapes for Yavira Capital Finance.
//
// Derived from the IM Enterprises Finance model (see docs/PORTING_NOTES.md) and PRUNED to the decided
// Yavira scope: no Partner role/investors, no broker commission, no loan consolidation.
// Every field the retained engines read keeps its IM name and meaning, so the engines (and their tests)
// port unchanged. Money = 2-dp string (`Money`); dates = "YYYY-MM-DD"; instants = ISO timestamps.
//
// Reserved values: `RepaymentFrequency 'ten_days'` and `LoanStatus 'cancelled' | 'consolidated'` are kept in the
// unions ONLY because the byte-identical financialEngine still branches on them. Decisions B-2/B-9/B-10 say
// the Yavira UI and services never offer or set them.

export type UserRole = 'DB_Admin' | 'Manager' | 'Staff'

export type RepaymentFrequency = 'daily' | 'weekly' | 'ten_days' | 'two_weeks' | 'monthly' | 'other'
export type LoanStatus = 'active' | 'closed' | 'overdue' | 'cancelled' | 'consolidated'
export type InstallmentStatus = 'unpaid' | 'partial' | 'paid'
export type PaymentMode = 'cash' | 'cheque' | 'rtgs' | 'online' | 'upi' | 'bank_transfer' | 'other'

export type AuditAction =
  | 'create'
  | 'update'
  | 'delete'
  | 'collection'
  | 'loan_creation'
  | 'loan_closure'
  | 'settings_change'
  | 'schedule_activated'
  | 'schedule_corrected'

export interface ProfileRow {
  id: string // == Firebase Auth uid
  full_name: string
  username: string
  role: UserRole
  phone: string | null
  active: boolean
  last_login_at: string | null
  created_at: string
  updated_at: string
  created_by: string | null
  deleted_at: string | null
  deleted_by: string | null
  /** True after a Setup Code / admin reset: forces the Change Password screen on next login. */
  must_change_password: boolean
}

export interface CustomerRow {
  id: string
  customer_code: string
  name: string
  mobile: string
  short_name: string | null
  alt_mobile: string | null
  address: string | null
  area: string | null
  district: string | null
  state: string | null
  country: string
  occupation: string | null
  reference_name: string | null
  reference_mobile: string | null
  notes: string | null
  active: boolean
  created_by: string | null
  created_at: string
  updated_at: string
  deleted_at: string | null
  deleted_by: string | null
}

export interface LoanRow {
  id: string
  loan_code: string
  customer_id: string
  loan_amount: string
  interest_amount: string // flat amount entered per loan (decision B-1)
  total_repayment: string
  number_of_installments: number
  repayment_frequency: RepaymentFrequency
  custom_frequency_days: number | null
  monthly_payment_dates: number[] | null
  start_date: string // first installment due date
  end_date: string
  loan_issue_date: string // disbursement date; mandatory, distinct from start_date
  status: LoanStatus
  contact_person: string | null
  contact_number: string | null
  capital_pool_id: string
  /** 1 when first activated, +1 per confirmed schedule correction. */
  schedule_version: number
  /** New loan only: the loans rolled into it (decision B-10, IM method: original repayment carried, paid history copied as rows). */
  consolidated_from?: string[]
  /** Rolled-over loan only: the new loan that replaced it. Its status is then 'consolidated' (never derived). */
  consolidated_into?: string | null
  consolidation_id?: string
  /** Entered from a go-live import file as a running loan (its earlier payments are opening history, not cash events). */
  imported_opening?: boolean
  created_by: string | null
  created_at: string
  updated_at: string
  deleted_at: string | null
  deleted_by: string | null
}

export interface LoanInstallmentRow {
  id: string
  loan_id: string
  installment_number: number
  due_date: string
  installment_amount: string
  amount_paid: string
  remaining_amount: string
  status: InstallmentStatus
  payment_date: string | null
  remarks: string | null
  /** Manual late-fee figure (decision B-5); never part of outstanding. */
  penalty_amount: string
  /** Pro-rata split of installment_amount, fixed at schedule creation (capitalEngine.splitInstallmentPrincipalInterest). */
  principal_component: string
  interest_component: string
  /** History row of a consolidation: the part of amount_paid paid earlier, on the loans rolled into this one. Not new cash. */
  consolidation_transfer_paid_amount?: string
  created_at: string
  updated_at: string
}

export interface CollectionRow {
  id: string
  receipt_number: string
  loan_id: string
  customer_id: string
  installment_id: string
  payment_amount: string
  payment_date: string
  payment_mode: PaymentMode
  collector_id: string | null
  notes: string | null
  created_at: string
  deleted_at: string | null
  deleted_by: string | null
}

export interface ReceiptRow {
  id: string
  collection_id: string
  receipt_number: string
  previous_outstanding: string
  current_outstanding: string
  generated_at: string
  generated_by: string | null
  deleted_at: string | null
  deleted_by: string | null
}

export interface ExpenseCategoryRow {
  id: string
  name: string
  active: boolean
  created_at: string
}

export interface ExpenseRow {
  id: string
  expense_date: string
  category_id: string
  description: string | null
  amount: string
  payment_mode: PaymentMode
  capital_pool_id: string | null
  /** Which posting of this expense is current in the ledger (1 on create, +1 whenever amount/date changes). */
  ledger_version: number
  created_by: string | null
  created_at: string
  updated_at: string
  deleted_at: string | null
  deleted_by: string | null
}

export interface AuditLogRow {
  id: string
  user_id: string | null
  action: AuditAction
  module: string
  record_id: string | null
  old_data: Record<string, unknown> | null
  new_data: Record<string, unknown> | null
  created_at: string
}

export interface SettingRow {
  key: string
  value: Record<string, unknown>
  updated_by: string | null
  updated_at: string
}

// ---------------------------------------------------------------------------------------
// Capital ledger for the OWNER'S OWN FUNDS (decision D-7). Single pool, append-only.
// ---------------------------------------------------------------------------------------
export type CapitalPoolStatus = 'active' | 'inactive'

export interface CapitalPoolRow {
  id: string
  pool_code: string
  name: string
  is_default: boolean
  /** Minimum cash balance new lending must not breach (configurable setting). */
  minimum_reserve: string
  status: CapitalPoolStatus
  created_by: string | null
  created_at: string
  updated_at: string
}

export type CapitalTransactionType =
  | 'loan_disbursement'
  | 'loan_disbursement_reversal'
  | 'loan_repayment'
  | 'loan_repayment_reversal'
  | 'business_expense'
  | 'business_expense_reversal'
  /** Owner puts money into the business (written by the owner-capital entry screen). */
  | 'additional_capital'
  | 'other_income'
  | 'other_expense'
  /** Owner takes money out of the business (decision D-8). */
  | 'owner_drawing'
  /** Offsetting entries for a mistaken manual entry (DB_Admin only). Each reverses exactly one manual type, in the opposite direction. */
  | 'additional_capital_reversal'
  | 'other_income_reversal'
  | 'other_expense_reversal'
  | 'owner_drawing_reversal'

export type CapitalTransactionDirection = 'in' | 'out'
export type CapitalTransactionReferenceType = 'loan' | 'collection' | 'expense' | 'manual'

export interface CapitalTransactionRow {
  id: string
  capital_pool_id: string
  date: string
  type: CapitalTransactionType
  direction: CapitalTransactionDirection
  amount: string
  reference_type: CapitalTransactionReferenceType
  reference_id: string
  description: string | null
  created_by: string | null
  created_at: string
}

// ---------------------------------------------------------------------------------------
// Repayment schedule preview / draft / confirm workflow.
// ---------------------------------------------------------------------------------------
export type ScheduleDraftStatus = 'draft' | 'activating' | 'confirmed' | 'discarded'

export interface ScheduleDraftLine {
  installment_number: number
  line_key: string
  installment_id: string | null
  due_date: string
  installment_amount: string
  base_due_date: string | null
  base_installment_amount: string | null
  base_amount_paid: string | null
  base_updated_at: string | null
  locked: boolean
}

export interface ScheduleDraftRow {
  id: string
  kind: 'new_loan' | 'existing_loan'
  loan_id: string | null
  loan_input: Record<string, unknown> | null
  base_schedule_version: number | null
  lines: ScheduleDraftLine[]
  status: ScheduleDraftStatus
  reason: string | null
  created_by: string
  updated_by: string
  created_at: string
  updated_at: string
  confirmed_by: string | null
  confirmed_at: string | null
  resulting_version: number | null
  pending_loan_id: string | null
  activation_started_at: string | null
}

export interface ScheduleSnapshotLine {
  installment_number: number
  due_date: string
  installment_amount: string
  principal_component: string
  interest_component: string
  amount_paid: string
}

export interface ScheduleRevisionRow {
  id: string // `${loan_id}_v${version}`
  loan_id: string
  version: number
  action: 'activated' | 'corrected'
  reason: string | null
  before: ScheduleSnapshotLine[] | null
  after: ScheduleSnapshotLine[]
  draft_id: string
  actor_id: string
  /** The client request that produced this revision: lets a retry after a lost response be recognised as already applied. */
  request_id?: string
  created_at: string
}

/** `settings/business`: the details printed on receipts. Editable by DB_Admin only; falls back to the brand name when absent. */
export interface BusinessProfileRow {
  id: string
  display_name: string
  address: string
  phone: string
  receipt_footer: string
  updated_at: string
  updated_by: string
}

/** Server-only record of one consolidation (written with the Admin SDK; browsers never read it, so no security rule is needed). */
export interface ConsolidationRow {
  id: string
  customer_id: string
  source_loan_ids: string[]
  new_loan_id: string
  /** Sum of the rolled loans' ORIGINAL agreed repayment. */
  carried_forward: string
  /** Sum of live payments already made on them (copied as history rows). */
  history_paid: string
  /** carried_forward - history_paid. */
  pending_balance: string
  new_money: string
  new_interest: string
  /** pending_balance + new_money + new_interest: what the new loan's forward schedule must add up to. */
  opening_outstanding: string
  previous_statuses: Record<string, LoanStatus>
  created_by: string
  created_at: string
  reversed_at: string | null
  reversed_by: string | null
  reversal_reason: string | null
}

/** Server-only: an error reported by the app running in someone's browser (see server/clientErrors.ts). */
export interface ClientErrorRow {
  user_id: string
  role: UserRole
  message: string
  stack: string
  path: string
  source: 'render' | 'window' | 'promise'
  count: number
  first_seen: string
  last_seen: string
}

// ---------------------------------------------------------------------------------------
// Pending-collection reminders (push notifications). All of these are server-only collections (no browser access except where stated).
// ---------------------------------------------------------------------------------------
/** One phone / browser that can receive push notifications. `settings/reminders` and `reminder_tasks` are readable by signed-in staff; the rest is server-only. */
export interface DeviceTokenRow {
  id: string // sha-256 of the token (so the same device is never stored twice)
  user_id: string
  token: string
  label: string
  active: boolean
  created_at: string
  last_seen_at: string
  last_success_at: string | null
  last_error: string | null
}

/** A person's own choice. No document = opted in (they still need a registered device to receive anything). */
export interface NotificationPrefRow {
  user_id: string
  hourly_reminders: boolean
  updated_at: string
  last_test_at?: string
}

/** `settings/reminders`: the owner's schedule for the reminders. */
export interface ReminderSettingsRow {
  enabled: boolean
  start_time: string
  end_time: string
  interval_minutes: number
  notify_manager: boolean
  notify_staff: boolean
  notify_admin: boolean
  updated_at: string
  updated_by: string | null
}

/** One per installment ("collection task"), created the first time it is reminded or marked handled. Doc id == the installment id. */
export interface ReminderTaskRow {
  loan_id: string
  installment_number: number
  first_reminded_at: string | null
  last_reminded_at: string | null
  last_slot_key: string | null
  reminder_count: number
  /** Reminders stopped by hand (Manager/DB_Admin, with a reason). The installment and the money are not touched. */
  handled: boolean
  handled_at: string | null
  handled_by: string | null
  handled_reason: string | null
  reopened_at: string | null
  reopened_by: string | null
}

export type NotificationStatus = 'sending' | 'sent' | 'failed'
/** One notification to one person (all of their devices). Doc id is deterministic per person and reminder slot, which is what prevents duplicates. */
export interface NotificationLogRow {
  kind: 'reminder' | 'test'
  slot_key: string | null
  user_id: string
  user_name: string
  role: UserRole
  status: NotificationStatus
  attempts: number
  task_count: number
  overdue_count: number
  pending_amount: string
  task_ids: string[]
  devices: number
  devices_ok: number
  devices_failed: number
  tokens_removed: number
  error: string | null
  created_at: string
  finished_at: string | null
}

/** One reminder slot's processing record (doc id = slot key, e.g. 2027-02-10_03). */
export interface ReminderRunRow {
  slot_key: string
  date: string
  slot_index: number
  status: 'running' | 'done' | 'partial' | 'failed'
  trigger: 'schedule' | 'manual'
  tasks: number
  recipients: number
  sent: number
  failed: number
  skipped: number
  error: string | null
  started_at: string
  finished_at: string | null
}

// ---------------------------------------------------------------------------------------
// Google Calendar sync. All server-only except `settings/calendar` (readable by signed-in staff, like the other settings).
// ---------------------------------------------------------------------------------------
export type CalendarConnectionStatus = 'connected' | 'needs_reconnect'
/** One per user who connected their own Google account. The refresh token is stored ENCRYPTED and never leaves the server. */
export interface CalendarConnectionRow {
  user_id: string
  google_email: string
  google_sub: string
  status: CalendarConnectionStatus
  /** AES-256-GCM, bound to this user id (see calendarCrypto.ts); never returned to a browser. */
  refresh_token_enc: string
  scope: string
  auto_sync: boolean
  /** Minutes before the event for the pop-up reminder; null = no reminder. */
  reminder_minutes: number | null
  connected_at: string
  last_sync_at: string | null
  last_success_at: string | null
  last_error: string | null
  /** A sync run holds this until it ends (or it expires), so two runs never overlap. */
  lock_until: string | null
}

export type CalendarEventState = 'open' | 'done'
/** The Google event for one collection task in one user's calendar. Doc id = `${installmentId}__${userId}`. */
export interface CalendarEventRow {
  task_id: string
  user_id: string
  google_event_id: string
  /** 0 normally; +1 each time the person deleted our event in Google and a fresh one had to be made. */
  generation: number
  state: CalendarEventState
  due_date: string
  hash: string
  attempts: number
  last_error: string | null
  updated_at: string
}

export interface CalendarSyncLogRow {
  user_id: string
  user_name: string
  trigger: 'schedule' | 'manual' | 'connect' | 'disconnect'
  status: 'ok' | 'partial' | 'error' | 'needs_reconnect'
  created: number
  updated: number
  completed: number
  deleted: number
  failed: number
  remaining: number
  error: string | null
  started_at: string
  finished_at: string
}

export interface CalendarSettingsRow {
  enabled: boolean
  lookahead_days: number
  completed_policy: 'mark' | 'delete'
  event_time: string
  event_minutes: number
  updated_at: string
  updated_by: string | null
}
