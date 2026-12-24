import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./auth/AuthContext";
import { PreferencesProvider } from "./auth/PreferencesContext";
import { Layout } from "./components/Layout";
import { LoginPage } from "./pages/LoginPage";
import { DesktopSetup, WorkspaceSetup } from "./pages/Setup";
import { DashboardPage } from "./pages/DashboardPage";
import { AccountsPage } from "./pages/AccountsPage";
import { AccountDetailPage } from "./pages/AccountDetailPage";
import { SegmentsPage } from "./pages/SegmentsPage";
import { ReportsPage } from "./pages/ReportsPage";
import { AgentsPage } from "./pages/AgentsPage";
import { IntegrationsPage } from "./pages/IntegrationsPage";
import { AuditPage } from "./pages/AuditPage";
import { SettingsPage } from "./pages/SettingsPage";
import InboxPage from "./pages/InboxPage";
import VerakionPage from "./pages/VerakionPage";

function RequireAuth({ children }: { children: JSX.Element }) {
  const { isAuthenticated } = useAuth();
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  return children;
}

export function App() {
  return (
    <AuthProvider>
      <PreferencesProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={window.verakisSetupToken
              ? <DesktopSetup token={window.verakisSetupToken}><LoginPage/></DesktopSetup> : <LoginPage/>} />
            <Route
              element={
                <RequireAuth>
                  <Layout />
                </RequireAuth>
              }
            >
              <Route path="/" element={<VerakionPage />} />
              <Route path="/dashboard" element={<DashboardPage />} />
              <Route path="/setup" element={<WorkspaceSetup />} />
              <Route path="/inbox" element={<InboxPage />} />
              <Route path="/accounts" element={<AccountsPage />} />
              <Route path="/accounts/:id" element={<AccountDetailPage />} />
              <Route path="/segments" element={<SegmentsPage />} />
              <Route path="/reports" element={<ReportsPage />} />
              <Route path="/agents" element={<AgentsPage />} />
              <Route path="/integrations" element={<IntegrationsPage />} />
              <Route path="/audit" element={<AuditPage />} />
              <Route path="/settings" element={<SettingsPage />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </PreferencesProvider>
    </AuthProvider>
  );
}
