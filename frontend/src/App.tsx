import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import ErrorBoundary from "./components/ErrorBoundary";
import Layout from "./components/Layout";
import { useAuth } from "./context/AuthContext";
import LoginPage from "./pages/LoginPage";
import RegisterPage from "./pages/RegisterPage";
import ForgotPasswordPage from "./pages/ForgotPasswordPage";
import OverviewPage from "./pages/OverviewPage";
import TransactionsPage from "./pages/TransactionsPage";
import AccountsPage from "./pages/AccountsPage";
import NetworkPage from "./pages/NetworkPage";
import InvestigationsPage from "./pages/InvestigationsPage";
import AssistantPage from "./pages/AssistantPage";
import ModelsPage from "./pages/ModelsPage";
import SettingsPage from "./pages/SettingsPage";

function Protected({ children }: { children: ReactNode }) {
  const { token } = useAuth();
  const location = useLocation();
  if (!token) return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  return <>{children}</>;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route
        element={
          <Protected>
            <Layout />
          </Protected>
        }
      >
        <Route
          index
          element={
            <ErrorBoundary>
              <OverviewPage />
            </ErrorBoundary>
          }
        />
        <Route
          path="transactions"
          element={
            <ErrorBoundary>
              <TransactionsPage />
            </ErrorBoundary>
          }
        />
        <Route
          path="accounts"
          element={
            <ErrorBoundary>
              <AccountsPage />
            </ErrorBoundary>
          }
        />
        <Route
          path="accounts/:accountId"
          element={
            <ErrorBoundary>
              <AccountsPage />
            </ErrorBoundary>
          }
        />
        <Route
          path="network"
          element={
            <ErrorBoundary>
              <NetworkPage />
            </ErrorBoundary>
          }
        />
        <Route
          path="investigations"
          element={
            <ErrorBoundary>
              <InvestigationsPage />
            </ErrorBoundary>
          }
        />
        <Route
          path="assistant"
          element={
            <ErrorBoundary>
              <AssistantPage />
            </ErrorBoundary>
          }
        />
        <Route
          path="models"
          element={
            <ErrorBoundary>
              <ModelsPage />
            </ErrorBoundary>
          }
        />
        <Route
          path="settings"
          element={
            <ErrorBoundary>
              <SettingsPage />
            </ErrorBoundary>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
