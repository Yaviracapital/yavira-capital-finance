import { lazy, Suspense } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from './auth/AuthContext'
import { DialogProvider, Loading } from './components/ui'
import { AppShell } from './components/layout/AppShell'
import { RequireAuth } from './routing/RequireAuth'
import { RequireRole } from './routing/RequireRole'
import { NotConfiguredPage } from './pages/NotConfiguredPage'
import { isFirebaseConfigured, missingFirebaseConfig } from './lib/firebaseClient'

// Each screen is its own chunk, loaded on first visit: the first page opens fast, especially on a phone.
const DashboardPage = lazy(() => import('./pages/dashboard/DashboardPage').then((m) => ({ default: m.DashboardPage })))
const CustomersListPage = lazy(() => import('./pages/customers/CustomersListPage').then((m) => ({ default: m.CustomersListPage })))
const CustomerFormPage = lazy(() => import('./pages/customers/CustomerFormPage').then((m) => ({ default: m.CustomerFormPage })))
const CustomerDetailPage = lazy(() => import('./pages/customers/CustomerDetailPage').then((m) => ({ default: m.CustomerDetailPage })))
const LoansListPage = lazy(() => import('./pages/loans/LoansListPage').then((m) => ({ default: m.LoansListPage })))
const LoanFormPage = lazy(() => import('./pages/loans/LoanFormPage').then((m) => ({ default: m.LoanFormPage })))
const LoanDetailPage = lazy(() => import('./pages/loans/LoanDetailPage').then((m) => ({ default: m.LoanDetailPage })))
const SettingsPage = lazy(() => import('./pages/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })))
const CorrectSchedulePage = lazy(() => import('./pages/loans/CorrectSchedulePage').then((m) => ({ default: m.CorrectSchedulePage })))
const CollectionCalendarPage = lazy(() => import('./pages/collections/CollectionCalendarPage').then((m) => ({ default: m.CollectionCalendarPage })))
const ReceiptsPage = lazy(() => import('./pages/receipts/ReceiptsPage').then((m) => ({ default: m.ReceiptsPage })))
const EmiSchedulePage = lazy(() => import('./pages/loans/EmiSchedulePage').then((m) => ({ default: m.EmiSchedulePage })))
const LoanStatementPage = lazy(() => import('./pages/statements/LoanStatementPage').then((m) => ({ default: m.LoanStatementPage })))
const CustomerStatementPage = lazy(() => import('./pages/statements/CustomerStatementPage').then((m) => ({ default: m.CustomerStatementPage })))
const ConsolidatePage = lazy(() => import('./pages/loans/ConsolidatePage').then((m) => ({ default: m.ConsolidatePage })))
const AgeingReportPage = lazy(() => import('./pages/reports/AgeingReportPage').then((m) => ({ default: m.AgeingReportPage })))
const EfficiencyReportPage = lazy(() => import('./pages/reports/EfficiencyReportPage').then((m) => ({ default: m.EfficiencyReportPage })))
const CollectorsReportPage = lazy(() => import('./pages/reports/CollectorsReportPage').then((m) => ({ default: m.CollectorsReportPage })))
const ForecastReportPage = lazy(() => import('./pages/reports/ForecastReportPage').then((m) => ({ default: m.ForecastReportPage })))
const PendingCollectionsPage = lazy(() => import('./pages/collections/PendingCollectionsPage').then((m) => ({ default: m.PendingCollectionsPage })))
const CalendarSyncPage = lazy(() => import('./pages/calendar/CalendarSyncPage').then((m) => ({ default: m.CalendarSyncPage })))
const NotificationsPage = lazy(() => import('./pages/notifications/NotificationsPage').then((m) => ({ default: m.NotificationsPage })))
const ImportPage = lazy(() => import('./pages/import/ImportPage').then((m) => ({ default: m.ImportPage })))
const CollectionsPage = lazy(() => import('./pages/collections/CollectionsPage').then((m) => ({ default: m.CollectionsPage })))
const ReceiptPage = lazy(() => import('./pages/receipts/ReceiptPage').then((m) => ({ default: m.ReceiptPage })))
const ExpensesPage = lazy(() => import('./pages/expenses/ExpensesPage').then((m) => ({ default: m.ExpensesPage })))
const ExpenseFormPage = lazy(() => import('./pages/expenses/ExpenseFormPage').then((m) => ({ default: m.ExpenseFormPage })))
const CashLedgerPage = lazy(() => import('./pages/capital/CashLedgerPage').then((m) => ({ default: m.CashLedgerPage })))
const UsersPage = lazy(() => import('./pages/users/UsersPage').then((m) => ({ default: m.UsersPage })))
const UserCreatePage = lazy(() => import('./pages/users/UserCreatePage').then((m) => ({ default: m.UserCreatePage })))
const UserEditPage = lazy(() => import('./pages/users/UserEditPage').then((m) => ({ default: m.UserEditPage })))
const AuditLogPage = lazy(() => import('./pages/auditlogs/AuditLogPage').then((m) => ({ default: m.AuditLogPage })))
const ReportsIndexPage = lazy(() => import('./pages/reports/ReportsIndexPage').then((m) => ({ default: m.ReportsIndexPage })))
const LoansReportPage = lazy(() => import('./pages/reports/LoanReports').then((m) => ({ default: m.LoansReportPage })))
const OutstandingReportPage = lazy(() => import('./pages/reports/LoanReports').then((m) => ({ default: m.OutstandingReportPage })))
const CustomersReportPage = lazy(() => import('./pages/reports/LoanReports').then((m) => ({ default: m.CustomersReportPage })))
const DuesReportPage = lazy(() => import('./pages/reports/DuesReportPage').then((m) => ({ default: m.DuesReportPage })))
const PaymentsReportPage = lazy(() => import('./pages/reports/PaymentsReportPage').then((m) => ({ default: m.PaymentsReportPage })))
const CollectionSummaryPage = lazy(() => import('./pages/reports/CollectionSummaryPage').then((m) => ({ default: m.CollectionSummaryPage })))
const ExpensesReportPage = lazy(() => import('./pages/reports/ExpensesReportPage').then((m) => ({ default: m.ExpensesReportPage })))
const CreditCheckPage = lazy(() => import('./pages/credit/CreditCheckPage').then((m) => ({ default: m.CreditCheckPage })))
const CreditReportPage = lazy(() => import('./pages/credit/CreditReportPage').then((m) => ({ default: m.CreditReportPage })))
const DocumentChecksPage = lazy(() => import('./pages/forensics/DocumentChecksPage').then((m) => ({ default: m.DocumentChecksPage })))
const AssessmentListPage = lazy(() => import('./pages/assessments/AssessmentListPage').then((m) => ({ default: m.AssessmentListPage })))
const AssessmentFormPage = lazy(() => import('./pages/assessments/AssessmentFormPage').then((m) => ({ default: m.AssessmentFormPage })))
const AssessmentReportPage = lazy(() => import('./pages/assessments/AssessmentReportPage').then((m) => ({ default: m.AssessmentReportPage })))
const AboutPage = lazy(() => import('./pages/public/PublicPages').then((m) => ({ default: m.AboutPage })))
const PrivacyPage = lazy(() => import('./pages/public/PublicPages').then((m) => ({ default: m.PrivacyPage })))
const NotFoundPage = lazy(() => import('./pages/NotFoundPage').then((m) => ({ default: m.NotFoundPage })))

export default function App() {
  // Never run against browser-only storage by accident (a deployment missing its env vars would look
  // like a working but empty system). Refuse to start instead.
  if (!isFirebaseConfigured) return <NotConfiguredPage missing={missingFirebaseConfig} />
  return (
    <AuthProvider>
      <DialogProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/about" element={<Suspense fallback={<Loading />}><AboutPage /></Suspense>} />
          <Route path="/privacy" element={<Suspense fallback={<Loading />}><PrivacyPage /></Suspense>} />
          <Route element={<RequireAuth><AppShell /></RequireAuth>}>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/customers" element={<RequireRole module="customers"><CustomersListPage /></RequireRole>} />
            <Route path="/customers/new" element={<RequireRole module="customers" action="create"><CustomerFormPage /></RequireRole>} />
            <Route path="/customers/:id/edit" element={<RequireRole module="customers" action="update"><CustomerFormPage /></RequireRole>} />
            <Route path="/customers/:id/statement" element={<RequireRole module="customers"><CustomerStatementPage /></RequireRole>} />
            <Route path="/customers/:id" element={<RequireRole module="customers"><CustomerDetailPage /></RequireRole>} />
            <Route path="/loans" element={<RequireRole module="loans"><LoansListPage /></RequireRole>} />
            <Route path="/loans/consolidate" element={<RequireRole module="loans" action="delete"><ConsolidatePage /></RequireRole>} />
            <Route path="/loans/new" element={<RequireRole module="loans" action="create"><LoanFormPage /></RequireRole>} />
            <Route path="/loans/:id/correct-schedule" element={<RequireRole module="loans" action="update"><CorrectSchedulePage /></RequireRole>} />
            <Route path="/loans/:id/statement" element={<RequireRole module="loans"><LoanStatementPage /></RequireRole>} />
            <Route path="/loans/:id/emi-schedule" element={<RequireRole module="loans"><EmiSchedulePage /></RequireRole>} />
            <Route path="/loans/:id" element={<RequireRole module="loans"><LoanDetailPage /></RequireRole>} />
            <Route path="/collections/pending" element={<RequireRole module="collections"><PendingCollectionsPage /></RequireRole>} />
            <Route path="/notifications" element={<NotificationsPage />} />
            <Route path="/calendar-sync" element={<CalendarSyncPage />} />
            <Route path="/collections/calendar" element={<RequireRole module="collections"><CollectionCalendarPage /></RequireRole>} />
            <Route path="/collections" element={<RequireRole module="collections"><CollectionsPage /></RequireRole>} />
            <Route path="/expenses" element={<RequireRole module="expenses"><ExpensesPage /></RequireRole>} />
            <Route path="/expenses/new" element={<RequireRole module="expenses" action="create"><ExpenseFormPage /></RequireRole>} />
            <Route path="/expenses/:id/edit" element={<RequireRole module="expenses" action="update"><ExpenseFormPage /></RequireRole>} />
            <Route path="/users" element={<RequireRole module="users"><UsersPage /></RequireRole>} />
            <Route path="/users/new" element={<RequireRole module="users" action="create"><UserCreatePage /></RequireRole>} />
            <Route path="/users/:id" element={<RequireRole module="users" action="update"><UserEditPage /></RequireRole>} />
            <Route path="/reports" element={<RequireRole module="reports"><ReportsIndexPage /></RequireRole>} />
            <Route path="/reports/ageing" element={<RequireRole module="reports"><AgeingReportPage /></RequireRole>} />
            <Route path="/reports/efficiency" element={<RequireRole module="reports"><EfficiencyReportPage /></RequireRole>} />
            <Route path="/reports/collectors" element={<RequireRole module="users"><CollectorsReportPage /></RequireRole>} />
            <Route path="/reports/forecast" element={<RequireRole module="capitalLedger"><ForecastReportPage /></RequireRole>} />
            <Route path="/reports/collection-summary" element={<RequireRole module="reports"><CollectionSummaryPage /></RequireRole>} />
            <Route path="/reports/payments" element={<RequireRole module="reports"><PaymentsReportPage /></RequireRole>} />
            <Route path="/reports/dues" element={<RequireRole module="reports"><DuesReportPage /></RequireRole>} />
            <Route path="/reports/loans" element={<RequireRole module="reports"><LoansReportPage /></RequireRole>} />
            <Route path="/reports/outstanding" element={<RequireRole module="reports"><OutstandingReportPage /></RequireRole>} />
            <Route path="/reports/customers" element={<RequireRole module="reports"><CustomersReportPage /></RequireRole>} />
            <Route path="/reports/expenses" element={<RequireRole module="reports"><ExpensesReportPage /></RequireRole>} />
            <Route path="/audit-logs" element={<RequireRole module="auditLogs"><AuditLogPage /></RequireRole>} />
            <Route path="/import" element={<RequireRole module="settings"><ImportPage /></RequireRole>} />
            <Route path="/settings" element={<RequireRole module="settings"><SettingsPage /></RequireRole>} />
            <Route path="/cash-ledger" element={<RequireRole module="capitalLedger"><CashLedgerPage /></RequireRole>} />
            <Route path="/credit-check" element={<RequireRole module="creditCheck"><CreditCheckPage /></RequireRole>} />
            <Route path="/credit-check/:customerId" element={<RequireRole module="creditCheck"><CreditReportPage /></RequireRole>} />
            <Route path="/credit-assessments" element={<RequireRole module="creditAssessment"><AssessmentListPage /></RequireRole>} />
            <Route path="/credit-assessments/new" element={<RequireRole module="creditAssessment" action="create"><AssessmentFormPage /></RequireRole>} />
            <Route path="/credit-assessments/:id" element={<RequireRole module="creditAssessment"><AssessmentReportPage /></RequireRole>} />
            <Route path="/credit-assessments/:id/edit" element={<RequireRole module="creditAssessment" action="update"><AssessmentFormPage /></RequireRole>} />
            <Route path="/document-checks" element={<RequireRole module="forensics"><DocumentChecksPage /></RequireRole>} />
            <Route path="/receipts" element={<RequireRole module="receipts"><ReceiptsPage /></RequireRole>} />
            <Route path="/receipts/:collectionId" element={<RequireRole module="receipts"><ReceiptPage /></RequireRole>} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
      </DialogProvider>
    </AuthProvider>
  )
}
