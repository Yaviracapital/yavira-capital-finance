import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from './auth/AuthContext'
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
import { CollectionsPage } from './pages/collections/CollectionsPage'
import { ReceiptPage } from './pages/receipts/ReceiptPage'
import { NotFoundPage } from './pages/NotFoundPage'
import { NotConfiguredPage } from './pages/NotConfiguredPage'
import { isFirebaseConfigured, missingFirebaseConfig } from './lib/firebaseClient'

export default function App() {
  // Never run against browser-only storage by accident (a deployment missing its env vars would look
  // like a working but empty system). Refuse to start instead.
  if (!isFirebaseConfigured) return <NotConfiguredPage missing={missingFirebaseConfig} />
  return (
    <AuthProvider>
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
            <Route path="/loans/:id" element={<RequireRole module="loans"><LoanDetailPage /></RequireRole>} />
            <Route path="/collections" element={<RequireRole module="collections"><CollectionsPage /></RequireRole>} />
            <Route path="/receipts/:collectionId" element={<RequireRole module="receipts"><ReceiptPage /></RequireRole>} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  )
}
