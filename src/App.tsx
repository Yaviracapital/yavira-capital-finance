import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from './auth/AuthContext'
import { AppShell } from './components/layout/AppShell'
import { RequireAuth } from './routing/RequireAuth'
import { DashboardPage } from './pages/dashboard/DashboardPage'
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
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  )
}
