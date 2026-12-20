// The ONE entry point for every state-changing action. Browsers cannot write money-bearing collections directly
// (firestore.rules denies all client writes except a user's own profile fields); they call a command by name, the
// server resolves the caller's role from Firestore, runs the handler in a transaction and writes the audit entry.
import { archiveCreditAssessment, saveCreditAssessment } from './assessments'
import { applyActAs, CommandError, resolveActor, type Actor, type ServerContext } from './core'
import { createCustomer, deleteCustomer, updateCustomer } from './customers'
import { createLoan, deleteLoan } from './loans'
import { recordCollection, reverseCollection } from './collections'
import { createExpense, createExpenseCategory, deleteExpense, seedDefaultExpenseCategories, updateExpense, updateExpenseCategory } from './expenses'
import { setInstallmentPenalty } from './installments'
import { correctLoanSchedule } from './schedule'
import { createUser, deleteUser, resetUserPassword, updateUser } from './users'
import { updateBusinessProfile } from './settings'
import { consolidateLoans, reverseConsolidation } from './consolidation'
import { listClientErrors, reportClientError } from './clientErrors'
import { exportCollectionPage } from './backup'
import { importCustomers, importLoans } from './importData'
import { listNotificationHistory, myNotificationState, registerDevice, removeDevice, runReminderCheckNow, sendTestNotification, setMyReminderPreference, updateReminderSettings } from './notifications'
import { markTaskHandled, reopenTask } from './reminders'
import { previewRenumberCodes, renumberCodes } from './renumber'
import { calendarOverview, disconnectGoogleCalendar, myCalendarState, setCalendarPreferences, startGoogleConnect, syncMyCalendarNow, updateCalendarSettings } from './calendarConnect'
import { recordManualLedgerEntry, reverseManualLedgerEntry, setMinimumReserve } from './ledger'

type Handler = (ctx: ServerContext, actor: Actor, input: unknown) => Promise<unknown>

// Role checks live inside each handler (next to the logic they protect); this table is the whitelist of command names.
export const COMMANDS: Record<string, Handler> = {
  createCustomer,
  updateCustomer,
  deleteCustomer,
  createLoan,
  deleteLoan,
  recordCollection,
  reverseCollection,
  createExpense,
  updateExpense,
  deleteExpense,
  createExpenseCategory,
  updateExpenseCategory,
  seedDefaultExpenseCategories,
  recordManualLedgerEntry,
  reverseManualLedgerEntry,
  setMinimumReserve,
  createUser,
  updateUser,
  resetUserPassword,
  deleteUser,
  setInstallmentPenalty,
  correctLoanSchedule,
  updateBusinessProfile,
  consolidateLoans,
  reverseConsolidation,
  reportClientError,
  listClientErrors,
  exportCollectionPage,
  importCustomers,
  importLoans,
  registerDevice,
  removeDevice,
  setMyReminderPreference,
  myNotificationState,
  sendTestNotification,
  updateReminderSettings,
  listNotificationHistory,
  runReminderCheckNow,
  markTaskHandled,
  reopenTask,
  startGoogleConnect,
  disconnectGoogleCalendar,
  setCalendarPreferences,
  myCalendarState,
  syncMyCalendarNow,
  updateCalendarSettings,
  calendarOverview,
  previewRenumberCodes,
  renumberCodes,
  saveCreditAssessment,
  archiveCreditAssessment,
}

export async function runCommand(ctx: ServerContext, uid: string, name: string, input: unknown, actAs?: string | null): Promise<unknown> {
  const handler = Object.prototype.hasOwnProperty.call(COMMANDS, name) ? COMMANDS[name] : undefined
  if (!handler) throw new CommandError(`Unknown command "${name}".`, 404)
  const actor = applyActAs(await resolveActor(ctx, uid), actAs)
  return handler(ctx, actor, input)
}
