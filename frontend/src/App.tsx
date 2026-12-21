import { lazy, Suspense } from "react";
import { Link, Route, Routes } from "react-router-dom";
import DashboardLayout from "./components/DashboardLayout";
import ErrorBoundary from "./components/ErrorBoundary";
import ProtectedRoute from "./components/ProtectedRoute";
import { Spinner } from "./components/ui";
import LandingPage from "./pages/LandingPage";
import ForgotPasswordPage from "./pages/auth/ForgotPasswordPage";
import HostLoginPage from "./pages/auth/HostLoginPage";
import LoginPage from "./pages/auth/LoginPage";
import RegisterPage from "./pages/auth/RegisterPage";
import ResetPasswordPage from "./pages/auth/ResetPasswordPage";
import VerifyOtpPage from "./pages/auth/VerifyOtpPage";

const ResidentOverviewPage = lazy(() => import("./pages/resident/ResidentOverviewPage"));
const ResidentEnergyPage = lazy(() => import("./pages/resident/ResidentEnergyPage"));
const RoomsPage = lazy(() => import("./pages/resident/RoomsPage"));
const RoomDetailPage = lazy(() => import("./pages/resident/RoomDetailPage"));
const HouseholdPage = lazy(() => import("./pages/resident/HouseholdPage"));
const ResidentAnalyticsPage = lazy(() => import("./pages/resident/ResidentAnalyticsPage"));
const ResidentWastagePage = lazy(() => import("./pages/resident/ResidentWastagePage"));
const RecommendationsPage = lazy(() => import("./pages/resident/RecommendationsPage"));
const NotificationsPage = lazy(() => import("./pages/resident/NotificationsPage"));
const SettingsPage = lazy(() => import("./pages/resident/SettingsPage"));

const HostOverviewPage = lazy(() => import("./pages/host/HostOverviewPage"));
const HostHouseholdsPage = lazy(() => import("./pages/host/HostHouseholdsPage"));
const HostResidentsPage = lazy(() => import("./pages/host/HostResidentsPage"));
const HostEnergyPage = lazy(() => import("./pages/host/HostEnergyPage"));
const HostRoomsPage = lazy(() => import("./pages/host/HostRoomsPage"));
const HostDevicesPage = lazy(() => import("./pages/host/HostDevicesPage"));
const HostMlPage = lazy(() => import("./pages/host/HostMlPage"));
const HostWastagePage = lazy(() => import("./pages/host/HostWastagePage"));
const HostAlertsPage = lazy(() => import("./pages/host/HostAlertsPage"));
const HostReportsPage = lazy(() => import("./pages/host/HostReportsPage"));
const HostSimulationPage = lazy(() => import("./pages/host/HostSimulationPage"));
const HostSettingsPage = lazy(() => import("./pages/host/HostSettingsPage"));
const HostSecurityPage = lazy(() => import("./pages/host/HostSecurityPage"));

function RouteFallback() {
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3 text-sm text-muted">
      <Spinner size={24} />
      Loading…
    </div>
  );
}

function NotFoundPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="font-display text-6xl font-bold text-electric">404</p>
      <h1 className="font-display text-xl font-semibold text-paper">This page does not exist</h1>
      <p className="max-w-md text-sm text-muted">The link may be outdated, or the page may have moved. Head back to the landing page or sign in to your portal.</p>
      <div className="flex flex-wrap justify-center gap-2">
        <Link to="/" className="btn-primary">Back to home</Link>
        <Link to="/login" className="btn-secondary">Resident login</Link>
        <Link to="/host/login" className="btn-ghost">Host login</Link>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/verify-otp" element={<VerifyOtpPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/host/login" element={<HostLoginPage />} />

          <Route
            path="/app"
            element={
              <ProtectedRoute role="resident">
                <DashboardLayout />
              </ProtectedRoute>
            }
          >
            <Route index element={<ResidentOverviewPage />} />
            <Route path="me" element={<ResidentEnergyPage />} />
            <Route path="rooms" element={<RoomsPage />} />
            <Route path="rooms/:roomId" element={<RoomDetailPage />} />
            <Route path="household" element={<HouseholdPage />} />
            <Route path="analytics" element={<ResidentAnalyticsPage />} />
            <Route path="wastage" element={<ResidentWastagePage />} />
            <Route path="recommendations" element={<RecommendationsPage />} />
            <Route path="notifications" element={<NotificationsPage />} />
            <Route path="settings" element={<SettingsPage />} />
          </Route>

          <Route
            path="/host"
            element={
              <ProtectedRoute role="host">
                <DashboardLayout />
              </ProtectedRoute>
            }
          >
            <Route index element={<HostOverviewPage />} />
            <Route path="households" element={<HostHouseholdsPage />} />
            <Route path="residents" element={<HostResidentsPage />} />
            <Route path="energy" element={<HostEnergyPage />} />
            <Route path="rooms" element={<HostRoomsPage />} />
            <Route path="devices" element={<HostDevicesPage />} />
            <Route path="ml" element={<HostMlPage />} />
            <Route path="wastage" element={<HostWastagePage />} />
            <Route path="alerts" element={<HostAlertsPage />} />
            <Route path="reports" element={<HostReportsPage />} />
            <Route path="simulation" element={<HostSimulationPage />} />
            <Route path="settings" element={<HostSettingsPage />} />
            <Route path="security" element={<HostSecurityPage />} />
          </Route>

          <Route path="/host/*" element={<NotFoundPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
    </ErrorBoundary>
  );
}
