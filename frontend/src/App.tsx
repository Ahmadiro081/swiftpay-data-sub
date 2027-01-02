import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AppStateProvider, useAppState } from './contexts/AppStateContext';
import { LoadingProvider, useGlobalLoading } from './contexts/LoadingContext';
import { NotificationProvider } from './contexts/NotificationContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { isAdminRole } from './types';
import type { UserRole } from './types';
import { DanmusaWelcomeLoader } from './components/common/BrandAndNetwork';
import { AppErrorBoundary, isChunkLoadError } from './components/common/AppErrorBoundary';
import { RouteSeo } from './components/common/RouteSeo';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function lazyWithRetry<T extends React.ComponentType<any>>(
  importer: () => Promise<{ default: T }>
) {
  return lazy(async () => {
    try {
      const mod = await importer();
      if (typeof window !== 'undefined') {
        try {
          window.sessionStorage.removeItem('swiftpay_chunk_reload_path');
        } catch {
          // Ignore storage errors.
        }
      }
      return mod;
    } catch (error) {
      if (isChunkLoadError(error) && typeof window !== 'undefined') {
        const currentPath = `${window.location.pathname}${window.location.search}`;
        try {
          if (window.sessionStorage.getItem('swiftpay_chunk_reload_path') !== currentPath) {
            window.sessionStorage.setItem('swiftpay_chunk_reload_path', currentPath);
            window.location.reload();
            return new Promise<{ default: T }>(() => {});
          }
        } catch {
          window.location.reload();
          return new Promise<{ default: T }>(() => {});
        }
      }
      throw error;
    }
  });
}

// Layouts & Public/Auth Entry (eagerly loaded for instant open)
import { PublicLayout } from './components/layout/PublicLayout';
import {
  AccountVerificationPage,
  ForgotPasswordPage,
  LoginPage,
  RegisterPage,
  VerifyEmailPage,
} from './pages/auth/AuthPages';

const HomePage = lazyWithRetry(() =>
  import('./pages/public/HomePage').then((m) => ({ default: m.HomePage }))
);

const PortalLayout = lazyWithRetry(() =>
  import('./components/layout/PortalLayout').then((m) => ({ default: m.PortalLayout }))
);

// Lazy Public Subpages
const AboutPage = lazyWithRetry(() =>
  import('./pages/public/PublicSubPages').then((m) => ({ default: m.AboutPage }))
);
const ContactPage = lazyWithRetry(() =>
  import('./pages/public/PublicSubPages').then((m) => ({ default: m.ContactPage }))
);
const PricingPage = lazyWithRetry(() =>
  import('./pages/public/PublicSubPages').then((m) => ({ default: m.PricingPage }))
);
const PrivacyPolicyPage = lazyWithRetry(() =>
  import('./pages/public/PublicSubPages').then((m) => ({ default: m.PrivacyPolicyPage }))
);
const TermsOfServicePage = lazyWithRetry(() =>
  import('./pages/public/PublicSubPages').then((m) => ({ default: m.TermsOfServicePage }))
);
const ServicesPage = lazyWithRetry(() =>
  import('./pages/public/PublicSubPages').then((m) => ({ default: m.ServicesPage }))
);

// Lazy Customer Pages
const CustomerOverviewPage = lazyWithRetry(() =>
  import('./pages/customer/CustomerOverviewPage').then((m) => ({ default: m.CustomerOverviewPage }))
);
const BuyDataPage = lazyWithRetry(() =>
  import('./pages/customer/BuyDataPage').then((m) => ({ default: m.BuyDataPage }))
);
const BuyAirtimePage = lazyWithRetry(() =>
  import('./pages/customer/BuyAirtimePage').then((m) => ({ default: m.BuyAirtimePage }))
);
const PayBillsPage = lazyWithRetry(() =>
  import('./pages/customer/PayBillsPage').then((m) => ({ default: m.PayBillsPage }))
);
const TransactionsPage = lazyWithRetry(() =>
  import('./pages/customer/WalletAndTransactionsPages').then((m) => ({ default: m.TransactionsPage }))
);
const WalletPage = lazyWithRetry(() =>
  import('./pages/customer/WalletAndTransactionsPages').then((m) => ({ default: m.WalletPage }))
);
const NotificationsPage = lazyWithRetry(() =>
  import('./pages/customer/NotificationsPage').then((m) => ({ default: m.NotificationsPage }))
);
const ProfilePage = lazyWithRetry(() =>
  import('./pages/customer/ReferralsSupportProfilePages').then((m) => ({ default: m.ProfilePage }))
);
const ReferralsPage = lazyWithRetry(() =>
  import('./pages/customer/ReferralsSupportProfilePages').then((m) => ({ default: m.ReferralsPage }))
);
const SettingsPage = lazyWithRetry(() =>
  import('./pages/customer/ReferralsSupportProfilePages').then((m) => ({ default: m.SettingsPage }))
);
const SupportPage = lazyWithRetry(() =>
  import('./pages/customer/ReferralsSupportProfilePages').then((m) => ({ default: m.SupportPage }))
);

// Lazy Reseller Pages
const ResellerApiDocsPage = lazyWithRetry(() =>
  import('./pages/reseller/ResellerPages').then((m) => ({ default: m.ResellerApiDocsPage }))
);
const ResellerBuyServicesPage = lazyWithRetry(() =>
  import('./pages/reseller/ResellerPages').then((m) => ({ default: m.ResellerBuyServicesPage }))
);
const ResellerCommissionsPage = lazyWithRetry(() =>
  import('./pages/reseller/ResellerPages').then((m) => ({ default: m.ResellerCommissionsPage }))
);
const ResellerCustomersPage = lazyWithRetry(() =>
  import('./pages/reseller/ResellerPages').then((m) => ({ default: m.ResellerCustomersPage }))
);
const ResellerOverviewPage = lazyWithRetry(() =>
  import('./pages/reseller/ResellerPages').then((m) => ({ default: m.ResellerOverviewPage }))
);
const ResellerPricingPage = lazyWithRetry(() =>
  import('./pages/reseller/ResellerPages').then((m) => ({ default: m.ResellerPricingPage }))
);

// Lazy Admin Pages
const AdminDepositsWithdrawalsPage = lazyWithRetry(() =>
  import('./pages/admin/AdminCorePages').then((m) => ({ default: m.AdminDepositsWithdrawalsPage }))
);
const AdminOverviewPage = lazyWithRetry(() =>
  import('./pages/admin/AdminCorePages').then((m) => ({ default: m.AdminOverviewPage }))
);
const AdminTransactionsPage = lazyWithRetry(() =>
  import('./pages/admin/AdminCorePages').then((m) => ({ default: m.AdminTransactionsPage }))
);
const AdminUsersPage = lazyWithRetry(() =>
  import('./pages/admin/AdminCorePages').then((m) => ({ default: m.AdminUsersPage }))
);
const AdminWalletManagementPage = lazyWithRetry(() =>
  import('./pages/admin/AdminCorePages').then((m) => ({ default: m.AdminWalletManagementPage }))
);
const AdminAuditLogsPage = lazyWithRetry(() =>
  import('./pages/admin/AdminOperationsPages').then((m) => ({ default: m.AdminAuditLogsPage }))
);
const AdminDataPlansPricingPage = lazyWithRetry(() =>
  import('./pages/admin/AdminOperationsPages').then((m) => ({ default: m.AdminDataPlansPricingPage }))
);
const AdminPlatformSettingsPage = lazyWithRetry(() =>
  import('./pages/admin/AdminOperationsPages').then((m) => ({ default: m.AdminPlatformSettingsPage }))
);
const AdminReferralManagementPage = lazyWithRetry(() =>
  import('./pages/admin/AdminOperationsPages').then((m) => ({ default: m.AdminReferralManagementPage }))
);
const AdminReportsPage = lazyWithRetry(() =>
  import('./pages/admin/AdminOperationsPages').then((m) => ({ default: m.AdminReportsPage }))
);
const AdminServiceProvidersPage = lazyWithRetry(() =>
  import('./pages/admin/AdminOperationsPages').then((m) => ({ default: m.AdminServiceProvidersPage }))
);
const AdminStaffManagementPage = lazyWithRetry(() =>
  import('./pages/admin/AdminOperationsPages').then((m) => ({ default: m.AdminStaffManagementPage }))
);
const AdminSupportTicketsPage = lazyWithRetry(() =>
  import('./pages/admin/AdminOperationsPages').then((m) => ({ default: m.AdminSupportTicketsPage }))
);
const AdminNotificationsPage = lazyWithRetry(() =>
  import('./pages/admin/AdminNotificationsPage').then((m) => ({ default: m.AdminNotificationsPage }))
);
const AdminSecurityMonitoringPage = lazyWithRetry(() =>
  import('./pages/admin/AdminSecurityMonitoringPage').then((m) => ({
    default: m.AdminSecurityMonitoringPage,
  }))
);

const ROUTE_TITLES: Record<string, string> = {
  '/': 'SWIFTPAY DATA SUB — Fast, Secure & Reliable Digital Services',
  '/about': 'About Us — SWIFTPAY DATA SUB',
  '/services': 'Our Services — SWIFTPAY DATA SUB',
  '/pricing': 'Pricing Matrix — SWIFTPAY DATA SUB',
  '/contact': 'Contact Us — SWIFTPAY DATA SUB',
  '/login': 'Sign In — SWIFTPAY DATA SUB',
  '/register': 'Create Account — SWIFTPAY DATA SUB',
  '/forgot-password': 'Reset Password — SWIFTPAY DATA SUB',
  '/verify-email': 'Verify Email — SWIFTPAY DATA SUB',
  '/account-verification': 'Account Verification — SWIFTPAY DATA SUB',
  '/dashboard': 'Customer Portal — SWIFTPAY DATA SUB',
  '/dashboard/buy-data': 'Buy Data — SWIFTPAY DATA SUB',
  '/dashboard/buy-airtime': 'Buy Airtime — SWIFTPAY DATA SUB',
  '/dashboard/pay-bills': 'Pay Bills — SWIFTPAY DATA SUB',
  '/dashboard/wallet': 'Wallet & Funding — SWIFTPAY DATA SUB',
  '/dashboard/transactions': 'Transaction History — SWIFTPAY DATA SUB',
  '/dashboard/referrals': 'Referrals — SWIFTPAY DATA SUB',
  '/dashboard/support': 'Support Centre — SWIFTPAY DATA SUB',
  '/dashboard/profile': 'Account Profile — SWIFTPAY DATA SUB',
  '/dashboard/settings': 'Account Settings — SWIFTPAY DATA SUB',
  '/reseller': 'Reseller Portal — SWIFTPAY DATA SUB',
  '/reseller/buy-services': 'Wholesale Quick Vend — SWIFTPAY DATA SUB',
  '/reseller/buy-data': 'Reseller Buy Data — SWIFTPAY DATA SUB',
  '/reseller/buy-airtime': 'Reseller Buy Airtime — SWIFTPAY DATA SUB',
  '/reseller/pay-bills': 'Reseller Pay Bills — SWIFTPAY DATA SUB',
  '/reseller/wallet': 'Reseller Wallet — SWIFTPAY DATA SUB',
  '/reseller/transactions': 'Reseller Transactions — SWIFTPAY DATA SUB',
  '/reseller/customers': 'Reseller Customers — SWIFTPAY DATA SUB',
  '/reseller/referrals': 'Reseller Referrals — SWIFTPAY DATA SUB',
  '/reseller/commissions': 'Reseller Commissions — SWIFTPAY DATA SUB',
  '/reseller/pricing': 'Reseller Pricing — SWIFTPAY DATA SUB',
  '/reseller/api-docs': 'Reseller API Docs — SWIFTPAY DATA SUB',
  '/reseller/support': 'Reseller Support — SWIFTPAY DATA SUB',
  '/reseller/settings': 'Reseller Settings — SWIFTPAY DATA SUB',
  '/admin': 'Admin Console — SWIFTPAY DATA SUB',
  '/admin/customers': 'Manage Customers — SWIFTPAY DATA SUB',
  '/admin/resellers': 'Manage Resellers — SWIFTPAY DATA SUB',
  '/admin/transactions': 'Global Transactions — SWIFTPAY DATA SUB',
  '/admin/wallet-management': 'Wallet Management — SWIFTPAY DATA SUB',
  '/admin/deposits': 'Deposit Queue — SWIFTPAY DATA SUB',
  '/admin/withdrawals': 'Withdrawals — SWIFTPAY DATA SUB',
  '/admin/data-plans': 'Data Plans — SWIFTPAY DATA SUB',
  '/admin/service-providers': 'Service Providers — SWIFTPAY DATA SUB',
  '/admin/pricing-management': 'Pricing Management — SWIFTPAY DATA SUB',
  '/admin/referral-management': 'Referral Management — SWIFTPAY DATA SUB',
  '/admin/support-tickets': 'Support Tickets — SWIFTPAY DATA SUB',
  '/admin/reports': 'Financial Reports — SWIFTPAY DATA SUB',
  '/admin/audit-logs': 'Audit Logs — SWIFTPAY DATA SUB',
  '/admin/staff-management': 'Administrator Roles — SWIFTPAY DATA SUB',
  '/admin/settings': 'Account Settings — SWIFTPAY DATA SUB',
  '/admin/platform-settings': 'Platform Settings — SWIFTPAY DATA SUB',
};

function ScrollToTop() {
  const { pathname } = useLocation();
  React.useEffect(() => {
    window.scrollTo(0, 0);
    document.title = ROUTE_TITLES[pathname] || 'SWIFTPAY DATA SUB — Nigerian VTU & Data Platform';
  }, [pathname]);
  return null;
}

/**
 * Role-aware route guard for Demo Mode navigation.
 * SECURITY NOTE: In production, authoritative authorization is enforced
 * server-side via the PHP Laravel backend (Sanctum tokens and role middleware).
 */
function PortalRouteGuard({
  requiredRole,
  children,
}: {
  requiredRole: UserRole;
  children: React.ReactNode;
}) {
  const { currentUser, logout, restoringSession } = useAppState();
  React.useEffect(() => {
    if (!restoringSession && currentUser?.status === 'Suspended') {
      logout();
    }
  }, [restoringSession, currentUser?.status, logout]);

  if (restoringSession) {
    return <DanmusaWelcomeLoader message="Preparing your dashboard..." />;
  }

  if (!currentUser || currentUser.status === 'Suspended') {
    return <Navigate to="/login" replace />;
  }
  const hasRequiredRole =
    requiredRole === 'admin'
      ? isAdminRole(currentUser.role)
      : currentUser.role === requiredRole;
  if (!hasRequiredRole) {
    const fallback =
      isAdminRole(currentUser.role)
        ? '/admin'
        : currentUser.role === 'reseller'
        ? '/reseller'
        : '/dashboard';
    return <Navigate to={fallback} replace />;
  }
  return <>{children}</>;
}

function AppRoutes() {
  return (
    <>
      <RouteSeo />
      <Routes>
      {/* 1. Public Marketing Website */}
      <Route element={<PublicLayout />}>
        <Route path="/" element={<HomePage />} />
        <Route path="/about" element={<AboutPage />} />
        <Route path="/services" element={<ServicesPage />} />
        <Route path="/pricing" element={<PricingPage />} />
        <Route path="/contact" element={<ContactPage />} />
        <Route path="/privacy-policy" element={<PrivacyPolicyPage />} />
        <Route path="/terms" element={<TermsOfServicePage />} />
      </Route>

      {/* 2. Authentication Suite */}
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/verify-email" element={<VerifyEmailPage />} />
      <Route path="/account-verification" element={<AccountVerificationPage />} />

      {/* 3. Customer Portal */}
      <Route
        path="/dashboard"
        element={
          <PortalRouteGuard requiredRole="customer">
            <PortalLayout portalRole="customer" />
          </PortalRouteGuard>
        }
      >
        <Route index element={<CustomerOverviewPage />} />
        <Route path="buy-data" element={<BuyDataPage />} />
        <Route path="buy-airtime" element={<BuyAirtimePage />} />
        <Route path="pay-bills" element={<PayBillsPage />} />
        <Route path="wallet" element={<WalletPage />} />
        <Route path="transactions" element={<TransactionsPage scope="user" />} />
        <Route path="referrals" element={<ReferralsPage />} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="support" element={<SupportPage />} />
        <Route path="profile" element={<ProfilePage />} />
        <Route path="settings" element={<SettingsPage />} />
      </Route>

      {/* 4. Reseller Portal */}
      <Route
        path="/reseller"
        element={
          <PortalRouteGuard requiredRole="reseller">
            <PortalLayout portalRole="reseller" />
          </PortalRouteGuard>
        }
      >
        <Route index element={<ResellerOverviewPage />} />
        <Route path="buy-services" element={<ResellerBuyServicesPage />} />
        <Route path="buy-data" element={<BuyDataPage />} />
        <Route path="buy-airtime" element={<BuyAirtimePage />} />
        <Route path="pay-bills" element={<PayBillsPage />} />
        <Route path="wallet" element={<WalletPage />} />
        <Route path="transactions" element={<TransactionsPage scope="reseller" />} />
        <Route path="customers" element={<ResellerCustomersPage />} />
        <Route path="referrals" element={<ReferralsPage />} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="commissions" element={<ResellerCommissionsPage />} />
        <Route path="pricing" element={<ResellerPricingPage />} />
        <Route path="api-docs" element={<ResellerApiDocsPage />} />
        <Route path="support" element={<SupportPage />} />
        <Route path="settings" element={<SettingsPage />} />
      </Route>

      {/* 5. Administrative Control Panel */}
      <Route
        path="/admin"
        element={
          <PortalRouteGuard requiredRole="admin">
            <PortalLayout portalRole="admin" />
          </PortalRouteGuard>
        }
      >
        <Route index element={<AdminOverviewPage />} />
        <Route path="customers" element={<AdminUsersPage roleFilter="customer" />} />
        <Route path="resellers" element={<AdminUsersPage roleFilter="reseller" />} />
        <Route path="transactions" element={<AdminTransactionsPage />} />
        <Route path="wallet-management" element={<AdminWalletManagementPage />} />
        <Route path="deposits" element={<AdminDepositsWithdrawalsPage mode="deposits" />} />
        <Route path="withdrawals" element={<AdminDepositsWithdrawalsPage mode="withdrawals" />} />
        <Route path="data-plans" element={<AdminDataPlansPricingPage title="Data Plans Catalog" />} />
        <Route path="service-providers" element={<AdminServiceProvidersPage />} />
        <Route path="pricing-management" element={<AdminDataPlansPricingPage title="Pricing & Margin Management" />} />
        <Route path="referral-management" element={<AdminReferralManagementPage />} />
        <Route path="support-tickets" element={<AdminSupportTicketsPage />} />
        <Route path="notifications" element={<AdminNotificationsPage />} />
        <Route path="reports" element={<AdminReportsPage />} />
        <Route path="audit-logs" element={<AdminAuditLogsPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route
          path="staff-management"
          element={
            <PortalRouteGuard requiredRole="super_admin">
              <AdminStaffManagementPage />
            </PortalRouteGuard>
          }
        />
        <Route
          path="platform-settings"
          element={
            <PortalRouteGuard requiredRole="super_admin">
              <AdminPlatformSettingsPage />
            </PortalRouteGuard>
          }
        />
        <Route
          path="security-monitoring"
          element={
            <PortalRouteGuard requiredRole="super_admin">
              <AdminSecurityMonitoringPage />
            </PortalRouteGuard>
          }
        />
      </Route>

      {/* Fallback */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </>
  );
}

function GlobalWelcomeOverlay() {
  const { isLoading, message } = useGlobalLoading();
  if (!isLoading) return null;
  return <DanmusaWelcomeLoader message={message} overlay />;
}

export default function App() {
  return (
    <ThemeProvider>
      <NotificationProvider>
        <LoadingProvider>
          <AppStateProvider>
            <BrowserRouter>
              <ScrollToTop />
              <AppErrorBoundary>
                <Suspense fallback={<DanmusaWelcomeLoader />}>
                  <AppRoutes />
                </Suspense>
              </AppErrorBoundary>
              <GlobalWelcomeOverlay />
            </BrowserRouter>
          </AppStateProvider>
        </LoadingProvider>
      </NotificationProvider>
    </ThemeProvider>
  );
}
