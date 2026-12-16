import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from './auth/AuthContext'
import { DialogProvider } from './components/ui'
import { AppShell } from './components/layout/AppShell'
import { RequireAuth } from './routing/RequireAuth'
import { RequireRole } from './routing/RequireRole'
import { DashboardPage } from './pages/dashboard/DashboardPage'
import { CustomersListPage } from './pages/customers/CustomersListPage'
import { CustomerFormPage } from './pages/customers/CustomerFormPage'
import { CustomerDetailPage } from './pages/customers/CustomerDetailPage'
import { LoansListPage } from './pages/loans/LoansListPage'
import { LoanFormPage } from './pages/loans/LoanFormPage'
import { LoanDetailPage } from './pages/loans/LoanDetailPage'
import { SettingsPage } from './pages/settings/SettingsPage'
import { CorrectSchedulePage } from './pages/loans/CorrectSchedulePage'
import { CollectionsPage } from './pages/collections/CollectionsPage'
import { ReceiptPage } from './pages/receipts/ReceiptPage'
import { ExpensesPage } from './pages/expenses/ExpensesPage'
import { ExpenseFormPage } from './pages/expenses/ExpenseFormPage'
import { CashLedgerPage } from './pages/capital/CashLedgerPage'
import { UsersPage } from './pages/users/UsersPage'
import { UserCreatePage } from './pages/users/UserCreatePage'
import { UserEditPage } from './pages/users/UserEditPage'
import { AuditLogPage } from './pages/auditlogs/AuditLogPage'
import { ReportsIndexPage } from './pages/reports/ReportsIndexPage'
import { LoansReportPage, OutstandingReportPage, CustomersReportPage } from './pages/reports/LoanReports'
import { DuesReportPage } from './pages/reports/DuesReportPage'
import { PaymentsReportPage } from './pages/reports/PaymentsReportPage'
import { CollectionSummaryPage } from './pages/reports/CollectionSummaryPage'
import { ExpensesReportPage } from './pages/reports/ExpensesReportPage'
import { NotFoundPage } from './pages/NotFoundPage'
import { NotConfiguredPage } from './pages/NotConfiguredPage'
import { isFirebaseConfigured, missingFirebaseConfig } from './lib/firebaseClient'

export default function App() {
  // Never run against browser-only storage by accident (a deployment missing its env vars would look
  // like a working but empty system). Refuse to start instead.
  if (!isFirebaseConfigured) return <NotConfiguredPage missing={missingFirebaseConfig} />
  return (
    <AuthProvider>
      <DialogProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<RequireAuth><AppShell /></RequireAuth>}>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/customers" element={<RequireRole module="customers"><CustomersListPage /></RequireRole>} />
            <Route path="/customers/new" element={<RequireRole module="customers" action="create"><CustomerFormPage /></RequireRole>} />
            <Route path="/customers/:id/edit" element={<RequireRole module="customers" action="update"><CustomerFormPage /></RequireRole>} />
            <Route path="/customers/:id" element={<RequireRole module="customers"><CustomerDetailPage /></RequireRole>} />
            <Route path="/loans" element={<RequireRole module="loans"><LoansListPage /></RequireRole>} />
            <Route path="/loans/new" element={<RequireRole module="loans" action="create"><LoanFormPage /></RequireRole>} />
            <Route path="/loans/:id/correct-schedule" element={<RequireRole module="loans" action="update"><CorrectSchedulePage /></RequireRole>} />
            <Route path="/loans/:id" element={<RequireRole module="loans"><LoanDetailPage /></RequireRole>} />
            <Route path="/collections" element={<RequireRole module="collections"><CollectionsPage /></RequireRole>} />
            <Route path="/expenses" element={<RequireRole module="expenses"><ExpensesPage /></RequireRole>} />
            <Route path="/expenses/new" element={<RequireRole module="expenses" action="create"><ExpenseFormPage /></RequireRole>} />
            <Route path="/expenses/:id/edit" element={<RequireRole module="expenses" action="update"><ExpenseFormPage /></RequireRole>} />
            <Route path="/users" element={<RequireRole module="users"><UsersPage /></RequireRole>} />
            <Route path="/users/new" element={<RequireRole module="users" action="create"><UserCreatePage /></RequireRole>} />
            <Route path="/users/:id" element={<RequireRole module="users" action="update"><UserEditPage /></RequireRole>} />
            <Route path="/reports" element={<RequireRole module="reports"><ReportsIndexPage /></RequireRole>} />
            <Route path="/reports/collection-summary" element={<RequireRole module="reports"><CollectionSummaryPage /></RequireRole>} />
            <Route path="/reports/payments" element={<RequireRole module="reports"><PaymentsReportPage /></RequireRole>} />
            <Route path="/reports/dues" element={<RequireRole module="reports"><DuesReportPage /></RequireRole>} />
            <Route path="/reports/loans" element={<RequireRole module="reports"><LoansReportPage /></RequireRole>} />
            <Route path="/reports/outstanding" element={<RequireRole module="reports"><OutstandingReportPage /></RequireRole>} />
            <Route path="/reports/customers" element={<RequireRole module="reports"><CustomersReportPage /></RequireRole>} />
            <Route path="/reports/expenses" element={<RequireRole module="reports"><ExpensesReportPage /></RequireRole>} />
            <Route path="/audit-logs" element={<RequireRole module="auditLogs"><AuditLogPage /></RequireRole>} />
            <Route path="/settings" element={<RequireRole module="settings"><SettingsPage /></RequireRole>} />
            <Route path="/cash-ledger" element={<RequireRole module="capitalLedger"><CashLedgerPage /></RequireRole>} />
            <Route path="/receipts/:collectionId" element={<RequireRole module="receipts"><ReceiptPage /></RequireRole>} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
      </DialogProvider>
    </AuthProvider>
  )
}
