import React, { Suspense, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { BUSINESS_IDENTITY } from '../../../../shared/constants/vtu';
import {
  Activity,
  ArrowLeft,
  ArrowLeftRight,
  Award,
  BarChart3,
  Bell,
  BookOpen,
  Building2,
  ClipboardList,
  CreditCard,
  Database,
  DollarSign,
  FileSpreadsheet,
  Gift,
  HelpCircle,
  Home,
  LayoutDashboard,
  LogOut,
  Menu,
  MoreHorizontal,
  Phone,
  Receipt,
  Settings,
  Shield,
  Smartphone,
  User,
  UserCheck,
  Users,
  Wallet,
  Wifi,
  X,
  Zap,
} from 'lucide-react';
import { toast } from '../../services/notify';
import { LARAVEL_API_ROUTES } from '../../../../shared/constants/api';
import { useAppState } from '../../contexts/AppStateContext';
import { CompactThemeToggle, useDashboardTheme } from '../../contexts/ThemeContext';
import { apiRequest } from '../../services/apiClient';
import { isAdminRole, isSuperAdminRole } from '../../types';
import type { UserRole } from '../../types';
import { cn } from '../../utils/cn';
import { formatDateTime, formatNaira } from '../../utils/formatters';
import { BrandLogo } from '../common/BrandAndNetwork';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  end?: boolean;
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

const CUSTOMER_NAV_GROUPS: NavGroup[] = [
  {
    label: 'Main',
    items: [
      { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, end: true },
      { to: '/dashboard/buy-data', label: 'Buy Data', icon: Wifi },
      { to: '/dashboard/buy-airtime', label: 'Buy Airtime', icon: Smartphone },
      { to: '/dashboard/pay-bills', label: 'Pay Bills', icon: Receipt },
      { to: '/dashboard/wallet', label: 'Wallet', icon: Wallet },
    ],
  },
  {
    label: 'Activity',
    items: [
      { to: '/dashboard/transactions', label: 'History', icon: ArrowLeftRight },
      { to: '/dashboard/notifications', label: 'Notifications', icon: Bell },
      { to: '/dashboard/referrals', label: 'Referrals', icon: Gift },
    ],
  },
  {
    label: 'Account',
    items: [
      { to: '/dashboard/profile', label: 'Profile', icon: User },
      { to: '/dashboard/settings', label: 'Settings', icon: Settings },
      { to: '/dashboard/support', label: 'Support', icon: HelpCircle },
    ],
  },
];

const RESELLER_NAV_GROUPS: NavGroup[] = [
  {
    label: 'Main',
    items: [
      { to: '/reseller', label: 'Dashboard', icon: LayoutDashboard, end: true },
      { to: '/reseller/buy-services', label: 'Quick Vend', icon: Wifi },
      { to: '/reseller/buy-data', label: 'Buy Data', icon: Wifi },
      { to: '/reseller/buy-airtime', label: 'Buy Airtime', icon: Phone },
      { to: '/reseller/pay-bills', label: 'Pay Bills', icon: Receipt },
      { to: '/reseller/wallet', label: 'Wallet', icon: Wallet },
    ],
  },
  {
    label: 'Activity',
    items: [
      { to: '/reseller/transactions', label: 'History', icon: ArrowLeftRight },
      { to: '/reseller/notifications', label: 'Notifications', icon: Bell },
      { to: '/reseller/customers', label: 'Customers', icon: Users },
      { to: '/reseller/commissions', label: 'Commissions', icon: Award },
      { to: '/reseller/pricing', label: 'Pricing', icon: DollarSign },
      { to: '/reseller/referrals', label: 'Referrals', icon: Gift },
      { to: '/reseller/api-docs', label: 'API Docs', icon: BookOpen },
    ],
  },
  {
    label: 'Account',
    items: [
      { to: '/reseller/settings', label: 'Settings', icon: Settings },
      { to: '/reseller/support', label: 'Support', icon: HelpCircle },
    ],
  },
];

const ADMIN_NAV_GROUPS: NavGroup[] = [
  {
    label: 'Overview',
    items: [
      { to: '/admin', label: 'Dashboard', icon: LayoutDashboard, end: true },
      { to: '/admin/reports', label: 'Reports', icon: FileSpreadsheet },
    ],
  },
  {
    label: 'Operations',
    items: [
      { to: '/admin/customers', label: 'Customers', icon: Users },
      { to: '/admin/resellers', label: 'Resellers', icon: Building2 },
      { to: '/admin/transactions', label: 'Transactions', icon: ArrowLeftRight },
      { to: '/admin/wallet-management', label: 'Wallet Management', icon: Wallet },
      { to: '/admin/deposits', label: 'Deposits', icon: CreditCard },
      { to: '/admin/withdrawals', label: 'Withdrawals', icon: DollarSign },
      { to: '/admin/data-plans', label: 'Plans & Pricing', icon: Database },
      { to: '/admin/service-providers', label: 'Service Providers', icon: Activity },
      { to: '/admin/referral-management', label: 'Referrals', icon: Gift },
      { to: '/admin/support-tickets', label: 'Support Tickets', icon: HelpCircle },
    ],
  },
  {
    label: 'System',
    items: [
      { to: '/admin/notifications', label: 'Notifications', icon: Bell },
      { to: '/admin/audit-logs', label: 'Audit Logs', icon: ClipboardList },
      { to: '/admin/settings', label: 'Account Settings', icon: User },
      { to: '/admin/staff-management', label: 'User & Role Management', icon: UserCheck },
      { to: '/admin/security-monitoring', label: 'Security & Performance', icon: Shield },
      { to: '/admin/platform-settings', label: 'Platform Settings', icon: Settings },
    ],
  },
];

export function PortalLayout({ portalRole }: { portalRole: UserRole }) {
  const { state, currentUser, isLiveSession, logout, loginAsDemoPersona, saveUserGender } = useAppState();
  const { isDark } = useDashboardTheme();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [genderPromptDismissed, setGenderPromptDismissed] = useState(false);
  const [selectedGender, setSelectedGender] = useState<'male' | 'female'>('male');
  const [genderSaving, setGenderSaving] = useState(false);
  const [genderError, setGenderError] = useState('');
  const [liveUnreadCount, setLiveUnreadCount] = useState(0);
  const [liveNotifPreview, setLiveNotifPreview] = useState<
    Array<{ id: string; title: string; message: string; action_url: string | null; read: boolean; created_at: string | null }>
  >([]);
  const [maintenanceStatus, setMaintenanceStatus] = useState<{ active: boolean; message: string }>({
    active: false,
    message: '',
  });
  const [popupNotice, setPopupNotice] = useState<{
    id: string;
    title: string;
    message: string;
  } | null>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const isWalletFundingRoute =
    location.pathname === '/dashboard/wallet' || location.pathname === '/reseller/wallet';
  const isWalletManagementRoute = location.pathname === '/admin/wallet-management';

  React.useEffect(() => {
    setSidebarOpen(false);
    setNotifOpen(false);
  }, [location.pathname]);

  // 15-minute inactivity auto-logout: saves the current route so the user can resume on sign-in.
  React.useEffect(() => {
    if (!currentUser) return;

    const IDLE_TIMEOUT_MS = 15 * 60 * 1000;
    const IDLE_WARNING_MS = 14 * 60 * 1000;
    const LAST_ACTIVITY_KEY = 'swiftpay_last_activity_at';
    const RESUME_ROUTE_KEY = 'swiftpay_idle_resume_route';
    const RESUME_USER_KEY = 'swiftpay_idle_resume_user_id';

    let warned = false;
    let loggedOut = false;
    let lastWriteAt = 0;

    const markActive = (force = false) => {
      const now = Date.now();
      if (!force && now - lastWriteAt < 5000) return;
      lastWriteAt = now;
      warned = false;
      try {
        localStorage.setItem(LAST_ACTIVITY_KEY, String(now));
      } catch {
        // Ignore storage errors in private browsing.
      }
    };

    const performIdleLogout = () => {
      if (loggedOut) return;
      loggedOut = true;
      try {
        localStorage.setItem(RESUME_ROUTE_KEY, `${location.pathname}${location.search}`);
        localStorage.setItem(RESUME_USER_KEY, String(currentUser.id));
        localStorage.removeItem(LAST_ACTIVITY_KEY);
      } catch {
        // Ignore storage errors.
      }
      navigate('/login?reason=idle', { replace: true });
      logout();
      toast.warning('Signed out after 15 minutes of inactivity. Your page was saved—sign in to continue.');
    };

    const checkIdle = () => {
      if (loggedOut) return;
      let lastAt = Date.now();
      try {
        const stored = Number(localStorage.getItem(LAST_ACTIVITY_KEY) || '0');
        if (Number.isFinite(stored) && stored > 0) {
          lastAt = stored;
        }
      } catch {
        // Ignore storage errors.
      }

      const elapsed = Date.now() - lastAt;
      if (elapsed >= IDLE_TIMEOUT_MS) {
        performIdleLogout();
      } else if (elapsed >= IDLE_WARNING_MS && !warned) {
        warned = true;
        toast.info('You will be signed out in 1 minute due to inactivity.');
      }
    };

    markActive(true);

    const onActivity = () => markActive(false);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkIdle();
      }
    };

    const events: Array<keyof WindowEventMap> = [
      'mousemove',
      'mousedown',
      'keydown',
      'scroll',
      'touchstart',
      'click',
    ];
    events.forEach((evt) => window.addEventListener(evt, onActivity, { passive: true }));
    document.addEventListener('visibilitychange', onVisibility);
    const intervalId = window.setInterval(checkIdle, 15_000);

    return () => {
      events.forEach((evt) => window.removeEventListener(evt, onActivity));
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(intervalId);
    };
  }, [currentUser, location.pathname, location.search, logout, navigate]);

  React.useEffect(() => {
    if (!isLiveSession) {
      setLiveUnreadCount(0);
      setLiveNotifPreview([]);
      return;
    }
    let cancelled = false;
    void apiRequest<{
      data?: {
        unread_count?: number;
        notifications?: Array<{
          id: string;
          title: string;
          message: string;
          action_url: string | null;
          read: boolean;
          created_at: string | null;
        }>;
      };
    }>(`${LARAVEL_API_ROUTES.NOTIFICATIONS.LIST}?per_page=5`, { method: 'GET' }).then((res) => {
      if (cancelled || !res.ok || !res.data?.data) return;
      setLiveUnreadCount(Number(res.data.data.unread_count ?? 0));
      setLiveNotifPreview(res.data.data.notifications ?? []);
    });
    return () => {
      cancelled = true;
    };
  }, [isLiveSession]);

  React.useEffect(() => {
    if (!isLiveSession || portalRole !== 'customer') return;
    const timer = window.setTimeout(() => {
      void import('../../pages/customer/BuyDataPage');
      void import('../../pages/customer/BuyAirtimePage');
      void import('../../pages/customer/WalletAndTransactionsPages');
      void import('../../pages/customer/PayBillsPage');
    }, 300);
    return () => window.clearTimeout(timer);
  }, [isLiveSession, portalRole]);

  React.useEffect(() => {
    if (!isLiveSession) {
      setMaintenanceStatus({
        active: Boolean(state.settings.maintenanceMode),
        message: 'Platform is undergoing scheduled maintenance.',
      });
      return;
    }
    let cancelled = false;
    void apiRequest<{
      data?: {
        maintenance_mode?: boolean;
        maintenance_message?: string;
        popup_notice?: { active?: boolean; id?: string; title?: string; message?: string };
      };
    }>('/api/v1/platform/status', { method: 'GET' }).then((res) => {
      if (cancelled || !res.ok || !res.data?.data) return;
      const active = Boolean(res.data.data.maintenance_mode);
      const message =
        res.data.data.maintenance_message ||
        'Platform is undergoing scheduled maintenance. Purchases and wallet funding will resume shortly.';
      setMaintenanceStatus({ active, message });

      const pn = res.data.data.popup_notice;
      if (pn?.active && pn.id && pn.title && pn.message && portalRole !== 'admin') {
        let alreadyDismissed = false;
        try {
          alreadyDismissed = localStorage.getItem('swiftpay_popup_dismissed_id') === pn.id;
        } catch {
          alreadyDismissed = false;
        }
        if (!alreadyDismissed) {
          setPopupNotice({ id: pn.id, title: pn.title, message: pn.message });
        }
      } else {
        setPopupNotice(null);
      }

      if (active && portalRole !== 'admin') {
        logout();
        toast.warning(message);
        navigate('/', { replace: true });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isLiveSession, state.settings.maintenanceMode, location.pathname, portalRole, logout, navigate]);

  const isDarkSidebar = portalRole === 'admin' || isDark;

  const navGroups: NavGroup[] = (
    portalRole === 'admin'
      ? ADMIN_NAV_GROUPS.map((group) => ({
          ...group,
          items: group.items.filter(
            (item) =>
              isSuperAdminRole(currentUser?.role) ||
              ![
                '/admin/staff-management',
                '/admin/security-monitoring',
                '/admin/platform-settings',
              ].includes(item.to)
          ),
        }))
      : portalRole === 'reseller'
        ? RESELLER_NAV_GROUPS
        : CUSTOMER_NAV_GROUPS
  ).filter((g) => g.items.length > 0);

  const navItems = navGroups.flatMap((g) => g.items);

  const portalLabel =
    portalRole === 'admin'
      ? isSuperAdminRole(currentUser?.role)
        ? 'Super Admin Console'
        : 'Admin Console'
      : portalRole === 'reseller'
      ? 'Reseller Portal'
      : 'Customer Portal';

  const currentNavItem = navItems.find((item) =>
    item.end ? location.pathname === item.to : location.pathname.startsWith(item.to)
  );

  const recentNotifications = React.useMemo(() => {
    if (isLiveSession) return [];
    if (portalRole === 'admin') {
      return state.auditLogs.slice(0, 4).map((l) => ({
        id: l.id,
        title: l.action,
        detail: `${l.target} · ${l.actorName}`,
        time: formatDateTime(l.createdAt),
        to: '/admin/audit-logs',
      }));
    }
    return state.transactions
      .filter((t) => t.userId === currentUser?.id)
      .slice(0, 4)
      .map((t) => ({
        id: t.id,
        title: `${t.service} · ${t.status}`,
        detail: `${t.planName} (${formatNaira(t.totalCost)})`,
        time: formatDateTime(t.createdAt),
        to: portalRole === 'reseller' ? '/reseller/transactions' : '/dashboard/transactions',
      }));
  }, [portalRole, state.auditLogs, state.transactions, currentUser?.id]);

  const handleConfirmLogout = () => {
    logout();
    toast.success(isLiveSession ? 'Signed out.' : 'Signed out of demo session.');
    navigate('/login');
  };

  const handleDemoPortalSwitch = (role: UserRole) => {
    const switched = loginAsDemoPersona(role);
    toast.info(`Switched demo preview to ${switched.fullName} (${role}).`);
    if (isAdminRole(role)) navigate('/admin');
    else if (role === 'reseller') navigate('/reseller');
    else navigate('/dashboard');
  };

  const supportPath =
    portalRole === 'admin'
      ? '/admin/support-tickets'
      : portalRole === 'reseller'
      ? '/reseller/support'
      : '/dashboard/support';

  const renderSidebarContent = () => (
    <div
      className={cn(
        'flex flex-col h-full',
        isDarkSidebar
          ? 'bg-[#071633] text-slate-300'
          : 'bg-white text-[#111827] border-r border-[#E5E7EB]'
      )}
    >
      <div
        className={cn(
          'h-14 px-4 flex items-center justify-between shrink-0',
          isDarkSidebar ? 'border-b border-white/10' : 'border-b border-[#E5E7EB]'
        )}
      >
        <Link to="/" className="min-w-0">
          <BrandLogo inverted={isDarkSidebar} compact />
        </Link>
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          className={cn(
            'lg:hidden h-9 w-9 rounded-[12px] flex items-center justify-center cursor-pointer',
            isDarkSidebar
              ? 'text-slate-400 hover:text-white hover:bg-white/10'
              : 'text-[#6B7280] hover:text-[#111827] hover:bg-[#F6F8FF]'
          )}
          aria-label="Close sidebar"
        >
          <X className="h-5 w-5" strokeWidth={1.85} />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-4" aria-label={`${portalLabel} navigation`}>
        {navGroups.map((group) => (
          <div key={group.label} className="space-y-0.5">
            <p
              className={cn(
                'px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider',
                isDarkSidebar ? 'text-slate-400' : 'text-[#64748B]'
              )}
            >
              {group.label}
            </p>
            {group.items.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    cn(
                      'flex items-center gap-2.5 px-3 py-2 rounded-[12px] text-[13px] font-medium transition-colors whitespace-nowrap',
                      isActive
                        ? 'bg-[#0B3CFF] text-white'
                        : isDarkSidebar
                        ? 'text-slate-300 hover:bg-white/8 hover:text-white'
                        : 'text-[#64748B] hover:bg-[#EAF0FF] hover:text-[#0A1633]'
                    )
                  }
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </NavLink>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Bottom User Card, Demo Switcher & Logout */}
      <div
        className={cn(
          'p-3 space-y-2.5 shrink-0',
          isDarkSidebar ? 'border-t border-white/10' : 'border-t border-[#E2E8F0]'
        )}
      >
        <div
          className={cn(
            'flex items-center gap-2.5 rounded-[14px] border p-2.5',
            isDarkSidebar
              ? 'bg-white/5 border-white/10'
              : 'bg-[#F6F8FF] border-[#E2E8F0]'
          )}
        >
          <img
            src={currentUser?.gender === 'female' ? '/images/avatar-female.png' : '/images/avatar-male.png'}
            alt="Account avatar"
            className="h-9 w-9 rounded-full object-cover border border-[#E2E8F0] shrink-0 bg-white"
          />
          <div className="min-w-0">
            <p className={cn('text-[12px] font-semibold truncate', isDarkSidebar ? 'text-white' : 'text-[#0A1633]')}>
              {currentUser?.fullName}
            </p>
            {isDarkSidebar ? (
              <p className="text-[11px] text-slate-400 truncate">{currentUser?.email}</p>
            ) : currentUser ? (
              <p className="text-[11px] tabular-nums text-[#0B3CFF] font-semibold">
                {formatNaira(currentUser.walletBalance)}
              </p>
            ) : null}
          </div>
        </div>
        {!isLiveSession && (
          <div
            className={cn(
              'px-2.5 py-2.5 rounded-xl border',
              isDarkSidebar
                ? 'bg-white/5 border-white/5'
                : 'bg-[#F6F8FF] border-[#E5EAF2]'
            )}
          >
            <p
              className={cn(
                'text-xs mb-2 flex items-center gap-1.5',
                isDarkSidebar ? 'text-slate-400' : 'text-[#64748B]'
              )}
            >
              <Shield className="h-3 w-3 text-[#14B8A6]" />
              <span>Demo Switcher (Preview)</span>
            </p>
            <div className="grid grid-cols-3 gap-1">
              {(['customer', 'reseller', 'admin'] as UserRole[]).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => handleDemoPortalSwitch(r)}
                  className={cn(
                    'px-2 py-1.5 text-xs font-semibold rounded-lg capitalize transition-colors cursor-pointer',
                    portalRole === r
                      ? 'bg-[#0B3CFF] text-white'
                      : isDarkSidebar
                      ? 'text-slate-300 hover:bg-white/10 hover:text-white'
                      : 'text-[#64748B] hover:bg-white hover:text-[#101D35]'
                  )}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex items-center gap-1.5">
          <Link
            to="/"
            className={cn(
              'flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium transition-colors',
              isDarkSidebar
                ? 'text-slate-300 hover:bg-white/8 hover:text-white'
                : 'text-[#64748B] hover:bg-[#F6F8FF] hover:text-[#101D35]'
            )}
          >
            <Home className="h-3.5 w-3.5" />
            <span>Website</span>
          </Link>
          <button
            type="button"
            onClick={handleConfirmLogout}
            className={cn(
              'flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer',
              isDarkSidebar
                ? 'text-red-300 hover:bg-red-500/15 hover:text-red-200'
                : 'text-[#DC2626] hover:bg-red-50'
            )}
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Logout</span>
          </button>
        </div>
      </div>
    </div>
  );

  const renderTabletIconRail = () => (
    <div
      className={cn(
        'flex flex-col h-full transition-colors duration-200',
        isDarkSidebar
          ? 'bg-[#071633] text-white border-r border-white/10'
          : 'bg-white text-[#0A1633] border-r border-[#E2E8F0]'
      )}
    >
      <div
        className={cn(
          'h-14 flex items-center justify-center shrink-0',
          isDarkSidebar ? 'border-b border-white/10' : 'border-b border-[#E2E8F0]'
        )}
      >
        <button
          type="button"
          onClick={() => setSidebarOpen(true)}
          title="Expand navigation"
          aria-label="Expand navigation"
          className={cn(
            'h-11 w-11 rounded-[12px] flex items-center justify-center transition-colors cursor-pointer',
            isDarkSidebar
              ? 'text-slate-300 hover:bg-white/10 hover:text-white'
              : 'text-[#0A1633] hover:bg-[#F6F8FF]'
          )}
        >
          <Menu className="h-5 w-5" strokeWidth={1.85} />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-2 py-3 space-y-1.5" aria-label={`${portalLabel} tablet navigation`}>
        {navGroups.flatMap((g) => g.items).map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              title={item.label}
              aria-label={item.label}
              className={({ isActive }) =>
                cn(
                  'h-11 w-11 mx-auto flex items-center justify-center rounded-[12px] transition-colors',
                  isActive
                    ? 'bg-[#0B3CFF] text-white'
                    : isDarkSidebar
                    ? 'text-slate-300 hover:bg-white/10 hover:text-white'
                    : 'text-[#64748B] hover:bg-[#EAF0FF] hover:text-[#0A1633]'
                )
              }
            >
              <Icon className="h-5 w-5 shrink-0" />
            </NavLink>
          );
        })}
      </nav>

      <div
        className={cn(
          'p-2 space-y-1.5 shrink-0',
          isDarkSidebar ? 'border-t border-white/10' : 'border-t border-[#E2E8F0]'
        )}
      >
        <Link
          to="/"
          title="Website"
          aria-label="Website"
          className={cn(
            'h-11 w-11 mx-auto flex items-center justify-center rounded-[12px] transition-colors',
            isDarkSidebar
              ? 'text-slate-300 hover:bg-white/10 hover:text-white'
              : 'text-[#64748B] hover:bg-[#F6F8FF] hover:text-[#0A1633]'
          )}
        >
          <Home className="h-4 w-4" />
        </Link>
        <button
          type="button"
          onClick={handleConfirmLogout}
          title="Logout"
          aria-label="Logout"
          className={cn(
            'h-11 w-11 mx-auto flex items-center justify-center rounded-[12px] transition-colors cursor-pointer',
            isDarkSidebar
              ? 'text-red-300 hover:bg-red-500/15 hover:text-red-200'
              : 'text-[#DC2626] hover:bg-red-50'
          )}
        >
          <LogOut className="h-4 w-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div className={cn('min-h-screen flex transition-colors duration-200', isDark ? 'portal-dark bg-[#071633] text-[#F1F5F9]' : 'bg-[#F6F8FF]')}>
      {/* Tablet Collapsed Icon Rail (768px - 1023px) */}
      <aside className="hidden md:block lg:hidden w-[72px] shrink-0 sticky top-0 h-screen">
        {renderTabletIconRail()}
      </aside>

      {/* Desktop Sidebar (248px, 1024px+) */}
      <aside className="hidden lg:block w-[248px] shrink-0 sticky top-0 h-screen">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer Sidebar */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#071633]/50"
            onClick={() => setSidebarOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] h-full z-10 border-r border-[#E5E7EB]">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Main Viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar (Height 56px -> compact across mobile & desktop) */}
        <header className="sticky top-0 z-30 h-14 bg-white border-b border-[#E5E7EB] px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {isWalletFundingRoute ? (
              <button
                type="button"
                onClick={() => navigate(-1)}
                className="md:hidden h-11 w-11 rounded-[12px] flex items-center justify-center text-[#111827] hover:bg-[#F6F8FF] shrink-0 cursor-pointer"
                aria-label="Go back"
              >
                <ArrowLeft className="h-5 w-5" strokeWidth={1.85} />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="md:hidden h-11 w-11 rounded-[12px] flex items-center justify-center text-[#111827] hover:bg-[#F6F8FF] shrink-0 cursor-pointer"
                aria-label="Open menu"
              >
                <Menu className="h-5 w-5" strokeWidth={1.85} />
              </button>
            )}
            <div className="min-w-0 flex items-center gap-2 text-sm">
              <span className="text-[#6B7280] hidden sm:inline whitespace-nowrap">{portalLabel}</span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">/</span>
              <h1 className="font-sans text-[16px] font-semibold text-[#111827] truncate">
                {currentNavItem?.label ?? 'Overview'}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0 relative">
            <Link
              to={supportPath}
              className="hidden sm:inline-flex items-center gap-1.5 h-9 px-3 rounded-[12px] text-xs font-semibold text-[#6B7280] hover:text-[#111827] hover:bg-[#F6F8FF] transition-colors whitespace-nowrap"
            >
              <HelpCircle className="h-3.5 w-3.5" strokeWidth={1.85} />
              <span>Support</span>
            </Link>

            <CompactThemeToggle />

            {/* Notifications Popover Trigger */}
            <button
              type="button"
              onClick={() => setNotifOpen((v) => !v)}
              className="relative h-11 w-11 lg:h-9 lg:w-9 rounded-[12px] border border-[#E5E7EB] bg-white hover:bg-[#F6F8FF] flex items-center justify-center text-[#111827] transition-colors cursor-pointer"
              aria-label="View recent account notifications"
              aria-expanded={notifOpen}
            >
              <Bell className="h-4 w-4" strokeWidth={1.85} />
              {isLiveSession && liveUnreadCount > 0 && (
                <span className="absolute -right-1 -top-1 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#DC2626] px-1 text-xs font-bold text-white">
                  {liveUnreadCount > 9 ? '9+' : liveUnreadCount}
                </span>
              )}
            </button>

            {notifOpen && (
              <div className="absolute right-0 top-12 w-80 max-w-[calc(100vw-2rem)] bg-white rounded-2xl border border-[#E5EAF2] shadow-xl p-4 z-50">
                <div className="flex items-center justify-between pb-2.5 border-b border-[#E5EAF2]">
                  <p className="font-display font-bold text-sm text-[#101D35]">
                    {isLiveSession ? `Notifications (${liveUnreadCount} unread)` : 'Recent Activity'}
                  </p>
                  <button
                    type="button"
                    onClick={() => setNotifOpen(false)}
                    className="text-xs text-[#64748B] hover:text-[#101D35] cursor-pointer"
                  >
                    Close
                  </button>
                </div>
                <div className="divide-y divide-[#E5EAF2]/80 mt-1">
                  {isLiveSession ? (
                    liveNotifPreview.length === 0 ? (
                      <p className="py-4 text-xs text-[#64748B] text-center">No notifications yet.</p>
                    ) : (
                      liveNotifPreview.map((item) => (
                        <Link
                          key={item.id}
                          to={
                            portalRole === 'admin'
                              ? '/admin/notifications'
                              : portalRole === 'reseller'
                                ? '/reseller/notifications'
                                : '/dashboard/notifications'
                          }
                          onClick={() => setNotifOpen(false)}
                          className="block py-2.5 hover:bg-[#F6F8FF] rounded-lg px-2 -mx-2 transition-colors"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-semibold text-[#101D35] truncate">{item.title}</p>
                            {!item.read && (
                              <span className="h-2 w-2 rounded-full bg-[#2474E8] shrink-0" />
                            )}
                          </div>
                          <p className="text-xs text-[#64748B] truncate mt-0.5">{item.message}</p>
                          <p className="text-xs font-mono text-slate-400 mt-0.5">
                            {item.created_at ? formatDateTime(item.created_at) : '—'}
                          </p>
                        </Link>
                      ))
                    )
                  ) : recentNotifications.length === 0 ? (
                    <p className="py-4 text-xs text-[#64748B] text-center">No recent notifications yet.</p>
                  ) : (
                    recentNotifications.map((item) => (
                      <Link
                        key={item.id}
                        to={item.to}
                        onClick={() => setNotifOpen(false)}
                        className="block py-2.5 hover:bg-[#F6F8FF] rounded-lg px-2 -mx-2 transition-colors"
                      >
                        <p className="text-xs font-semibold text-[#101D35]">{item.title}</p>
                        <p className="text-xs text-[#64748B] truncate mt-0.5">{item.detail}</p>
                        <p className="text-xs font-mono text-slate-400 mt-0.5">{item.time}</p>
                      </Link>
                    ))
                  )}
                </div>
                {isLiveSession && (
                  <div className="pt-2.5 mt-1 border-t border-[#E5EAF2] text-center">
                    <Link
                      to={
                        portalRole === 'admin'
                          ? '/admin/notifications'
                          : portalRole === 'reseller'
                            ? '/reseller/notifications'
                            : '/dashboard/notifications'
                      }
                      onClick={() => setNotifOpen(false)}
                      className="text-xs font-semibold text-[#2474E8] hover:underline"
                    >
                      Open Notification Centre
                    </Link>
                  </div>
                )}
              </div>
            )}

            {portalRole === 'reseller' && (
              <Link
                to="/reseller/buy-services"
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[12px] bg-[#0B3CFF] hover:bg-[#0930CC] text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
              >
                <Wifi className="h-3.5 w-3.5" strokeWidth={1.85} />
                <span>Quick Vend</span>
              </Link>
            )}
          </div>
        </header>

        {/* Page Content (16px phone / 24px tablet / 32px desktop, max-width 1200px) */}
        <main className="flex-1 min-w-0 p-4 md:p-6 lg:p-8 pb-[calc(5.25rem+env(safe-area-inset-bottom))] md:pb-8 max-w-[1200px] w-full mx-auto overflow-x-clip">
          {maintenanceStatus.active && (
            <div
              role="status"
              className="mb-3 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2"
            >
              <span className="font-medium">
                <strong>Maintenance Mode:</strong> {maintenanceStatus.message}
              </span>
              {portalRole === 'admin' && (
                <Link
                  to="/admin/platform-settings"
                  className="font-bold text-amber-900 underline shrink-0"
                >
                  Manage Settings
                </Link>
              )}
            </div>
          )}
          <Suspense
            fallback={
              <div className="py-16 flex items-center justify-center">
                <div className="h-7 w-7 animate-spin rounded-full border-2 border-[#0B3CFF] border-t-transparent" />
              </div>
            }
          >
            <Outlet />
          </Suspense>
        </main>
      </div>

      {/* Mobile Bottom Navigation across Customer, Reseller, and Admin/Super Admin */}
      <nav
        className="md:hidden fixed bottom-0 inset-x-0 z-30 min-h-14 pb-[env(safe-area-inset-bottom)] bg-white border-t border-[#E5EAF2] grid grid-cols-5"
        aria-label="Mobile quick navigation"
      >
        {(portalRole === 'admin'
          ? [
              { to: '/admin', label: 'Home', icon: LayoutDashboard, end: true },
              { to: '/admin/customers', label: 'Users', icon: Users },
              { to: '/admin/transactions', label: 'Txns', icon: ArrowLeftRight },
              { to: '/admin/wallet-management', label: 'Wallets', icon: Wallet },
            ]
          : portalRole === 'reseller'
          ? [
              { to: '/reseller', label: 'Home', icon: LayoutDashboard, end: true },
              { to: '/reseller/buy-services', label: 'Vend', icon: Zap },
              { to: '/reseller/buy-data', label: 'Data', icon: Wifi },
              { to: '/reseller/transactions', label: 'History', icon: ArrowLeftRight },
            ]
          : [
              { to: '/dashboard', label: 'Home', icon: LayoutDashboard, end: true },
              { to: '/dashboard/buy-data', label: 'Data', icon: Wifi },
              { to: '/dashboard/buy-airtime', label: 'Airtime', icon: Phone },
              { to: '/dashboard/transactions', label: 'History', icon: ArrowLeftRight },
              { to: '/dashboard/profile', label: 'Profile', icon: User },
            ]
        ).map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  'min-w-0 px-0.5 flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors',
                  isActive ? 'text-[#0B3CFF]' : 'text-[#64748B]'
                )
              }
            >
              {({ isActive }) => (
                <>
                  <span className="inline-flex flex-col items-center justify-center gap-0.5">
                    <Icon className="h-[18px] w-[18px]" strokeWidth={1.85} />
                    {isActive ? (
                      <span className="h-1 w-1 rounded-full bg-[#00C2FF]" aria-hidden="true" />
                    ) : null}
                  </span>
                  <span className="truncate max-w-full">{item.label}</span>
                </>
              )}
            </NavLink>
          );
        })}
        {(portalRole === 'admin' || portalRole === 'reseller') && (
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-[#64748B] hover:text-[#0A1633] transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center justify-center px-3 py-0.5 rounded-full">
              <MoreHorizontal className="h-[18px] w-[18px]" strokeWidth={1.85} />
            </span>
            <span>More</span>
          </button>
        )}
      </nav>

      {popupNotice && !(isLiveSession && currentUser && !currentUser.gender && !genderPromptDismissed) && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#101D35]/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="service-popup-title"
        >
          <div className="w-full max-w-sm rounded-2xl border border-[#E5EAF2] bg-white p-5 shadow-xl">
            <h2 id="service-popup-title" className="font-display text-base font-extrabold text-[#101D35] uppercase">
              {popupNotice.title}
            </h2>
            <p className="mt-2.5 text-sm text-[#475569] leading-relaxed whitespace-pre-line">
              {popupNotice.message}
            </p>
            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => {
                  try {
                    localStorage.setItem('swiftpay_popup_dismissed_id', popupNotice.id);
                  } catch {
                    // Ignore storage errors.
                  }
                  setPopupNotice(null);
                }}
                className="rounded-xl px-4 py-2 text-sm font-bold text-[#2474E8] hover:bg-[#EAF2FF] transition-colors cursor-pointer"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}

      {isLiveSession && currentUser && !currentUser.gender && !genderPromptDismissed && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#101D35]/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="gender-avatar-title"
        >
          <div className="w-full max-w-sm rounded-2xl border border-[#E5EAF2] bg-white p-5 shadow-xl space-y-4">
            <div>
              <h2 id="gender-avatar-title" className="font-display text-base font-extrabold text-[#101D35]">
                Choose Your Profile Avatar
              </h2>
              <p className="mt-1 text-xs text-[#64748B]">
                Select Male or Female to personalise your account avatar.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              {(['male', 'female'] as const).map((g) => {
                const active = selectedGender === g;
                return (
                  <button
                    key={g}
                    type="button"
                    disabled={genderSaving}
                    onClick={() => setSelectedGender(g)}
                    className={cn(
                      'flex flex-col items-center gap-2 rounded-2xl border-2 p-4 transition-colors cursor-pointer',
                      active
                        ? 'border-[#2474E8] bg-[#EAF2FF] text-[#2474E8]'
                        : 'border-[#E5EAF2] bg-[#F6F8FF] text-[#101D35] hover:border-[#CBD5E1]'
                    )}
                  >
                    <img
                      src={g === 'female' ? '/images/avatar-female.png' : '/images/avatar-male.png'}
                      alt={g}
                      className="h-16 w-16 rounded-full object-cover border border-[#CBD5E1]"
                    />
                    <span className="text-xs font-bold">
                      {g === 'female' ? 'Female' : 'Male'}
                    </span>
                  </button>
                );
              })}
            </div>

            {genderError && (
              <p className="text-xs font-medium text-[#DC2626]">{genderError}</p>
            )}

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={genderSaving}
                onClick={() => setGenderPromptDismissed(true)}
                className="flex-1 rounded-xl border border-[#E5EAF2] px-3 py-2.5 text-xs font-bold text-[#64748B] hover:bg-[#F6F8FF] cursor-pointer"
              >
                Later
              </button>
              <button
                type="button"
                disabled={genderSaving}
                onClick={() => {
                  setGenderSaving(true);
                  setGenderError('');
                  void saveUserGender(selectedGender)
                    .then((res) => {
                      if (!res.ok) {
                        setGenderError(res.error || 'Could not save avatar.');
                      }
                    })
                    .finally(() => setGenderSaving(false));
                }}
                className="flex-[1.4] rounded-xl bg-[#2474E8] hover:bg-[#1B5FD1] px-3 py-2.5 text-xs font-bold text-white disabled:opacity-60 cursor-pointer"
              >
                {genderSaving ? 'Saving...' : 'Save Avatar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
