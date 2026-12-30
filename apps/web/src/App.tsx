import { Suspense, lazy, type ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { RequireAdmin, RequireAuth } from './components/guards';
import { Spinner } from './components/ui';
import { ErrorBoundary } from './components/ErrorBoundary';

const LoginPage = lazy(() => import('./pages/LoginPage'));
const RegisterPage = lazy(() => import('./pages/RegisterPage'));
const ForgotPasswordPage = lazy(() => import('./pages/ForgotPasswordPage'));
const ResetPasswordPage = lazy(() => import('./pages/ResetPasswordPage'));
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const AccountPage = lazy(() => import('./pages/AccountPage'));
const SessionsPage = lazy(() => import('./pages/SessionsPage'));
const TelegramAccountsPage = lazy(() => import('./pages/TelegramAccountsPage'));
const TelegramSourcesPage = lazy(() => import('./pages/TelegramSourcesPage'));
const TelegramIngestPage = lazy(() => import('./pages/TelegramIngestPage'));
const TelegramResultsPage = lazy(() => import('./pages/TelegramResultsPage'));
const TelegramFiltersPage = lazy(() => import('./pages/TelegramFiltersPage'));
const TelegramClassificationsPage = lazy(() => import('./pages/TelegramClassificationsPage'));
const TelegramResultDetailPage = lazy(() => import('./pages/TelegramResultDetailPage'));
const TelegramPublishPage = lazy(() => import('./pages/TelegramPublishPage'));
const AdminOverviewPage = lazy(() => import('./pages/AdminOverviewPage'));
const AdminUsersPage = lazy(() => import('./pages/AdminUsersPage'));
const AdminSettingsPage = lazy(() => import('./pages/AdminSettingsPage'));
const AdminSystemPage = lazy(() => import('./pages/AdminSystemPage'));
const AdminLogsPage = lazy(() => import('./pages/AdminLogsPage'));
const LogsPage = lazy(() => import('./pages/LogsPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const AdminAuditPage = lazy(() => import('./pages/AdminAuditPage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage'));

/** حدود التحميل تخص الصفحة فقط حتى تبقى الملاحة ظاهرة في الصفحات المحمية. */
function page(element: ReactNode) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-40 items-center justify-center p-6">
          <Spinner label="جارٍ تحميل الصفحة…" />
        </div>
      }
    >
      {element}
    </Suspense>
  );
}

export default function App() {
  return (
    // حاجز أعلى: أي خطأ خارج الصفحات المسجّلة (أو في التنقّل نفسه) لا يُبيّض الشاشة.
    <ErrorBoundary title="تعذّر تحميل التطبيق" hideHome>
      <Routes>
        <Route path="/login" element={page(<LoginPage />)} />
        <Route path="/register" element={page(<RegisterPage />)} />
        <Route path="/forgot-password" element={page(<ForgotPasswordPage />)} />
        <Route path="/reset-password" element={page(<ResetPasswordPage />)} />
        <Route element={<RequireAuth />}>
          <Route element={<Layout />}>
            <Route index element={page(<DashboardPage />)} />
            <Route path="/notifications" element={page(<NotificationsPage />)} />
            <Route path="/account" element={page(<AccountPage />)} />
            <Route path="/logs" element={page(<LogsPage />)} />
            <Route path="/settings" element={page(<SettingsPage />)} />
            <Route path="/sessions" element={page(<SessionsPage />)} />
            <Route path="/telegram" element={page(<TelegramAccountsPage />)} />
            <Route path="/telegram/sources" element={page(<TelegramSourcesPage />)} />
            <Route path="/telegram/ingest" element={page(<TelegramIngestPage />)} />
            <Route path="/telegram/filters" element={page(<TelegramFiltersPage />)} />
            <Route path="/telegram/classifications" element={page(<TelegramClassificationsPage />)} />
            <Route path="/telegram/results" element={page(<TelegramResultsPage />)} />
            <Route path="/telegram/results/:identityId" element={page(<TelegramResultDetailPage />)} />
            <Route path="/telegram/publish" element={page(<TelegramPublishPage />)} />
            <Route element={<RequireAdmin />}>
              <Route path="/admin" element={page(<AdminOverviewPage />)} />
              <Route path="/admin/users" element={page(<AdminUsersPage />)} />
              <Route path="/admin/system" element={page(<AdminSystemPage />)} />
              <Route path="/admin/logs" element={page(<AdminLogsPage />)} />
              <Route path="/admin/settings" element={page(<AdminSettingsPage />)} />
              <Route path="/admin/audit" element={page(<AdminAuditPage />)} />
            </Route>
          </Route>
        </Route>
        <Route path="/404" element={page(<NotFoundPage />)} />
        <Route path="*" element={<Navigate to="/404" replace />} />
      </Routes>
    </ErrorBoundary>
  );
}
