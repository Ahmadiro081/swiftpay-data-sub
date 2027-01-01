import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Activity,
  AlertCircle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  Eye,
  HelpCircle,
  RefreshCw,
  Search,
  ShieldCheck,
  TrendingUp,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { toast } from '../../services/notify';
import { useAppState } from '../../contexts/AppStateContext';
import { isAdminRole } from '../../types';
import {
  apiRequest,
  getStoredWebAuthToken,
  integrationConfig,
  LARAVEL_API_ROUTES,
} from '../../services/apiClient';
import {
  ADMIN_MONTHLY_TRENDS,
  NETWORK_DISTRIBUTION_DATA,
  SERVICE_PERFORMANCE_DATA,
} from '../../data/demoData';
import type { AdminOverviewData, ResellerLevel, Transaction, UserProfile } from '../../types';
import {
  createIdempotencyKey,
  exportTransactionsCsv,
  formatCompactNaira,
  formatDateTime,
  formatKobo,
  formatNaira,
  formatShortDate,
} from '../../utils/formatters';
import { adminAdjustmentSchema, type AdminAdjustmentFormValues } from '../../utils/validation';
import {
  CustomerGrowthChart,
  NetworkDistributionChart,
  RevenueVolumeChart,
  ServicePerformanceChart,
} from '../../components/charts/AnalyticsCharts';
import { DemoNotice, ReceiptModal } from '../../components/common/BrandAndNetwork';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  FieldError,
  FieldLabel,
  InlineLoading,
  Input,
  Modal,
  Select,
  StatCard,
  Textarea,
} from '../../components/ui/primitives';
import { Badge, Card } from '../../design-system';

type LiveAdminOverviewData = AdminOverviewData & {
  wallets?: {
    total_float_kobo?: number;
    total_wallets?: number;
  };
};

interface LiveTicketSummary {
  total: number;
  open: number;
  in_progress: number;
  resolved: number;
  closed: number;
}

export function AdminOverviewPage() {
  const { state, currentUser, isLiveSession, logout } = useAppState();
  const isLiveAdmin = Boolean(
    isLiveSession && isAdminRole(currentUser?.role) && getStoredWebAuthToken()
  );

  const [overview, setOverview] = useState<LiveAdminOverviewData | null>(null);
  const [ticketSummary, setTicketSummary] = useState<LiveTicketSummary | null>(null);
  const [liveTransactions, setLiveTransactions] = useState<LiveAdminTxRow[]>([]);
  const [liveAccounts, setLiveAccounts] = useState<Array<{ created_at?: string | null }>>([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');

  const fetchOverview = useCallback(
    async (kind: 'initial' | 'refresh' = 'initial') => {
      if (!isLiveAdmin) return;
      if (kind === 'refresh') setRefreshing(true);
      else setLoading(true);
      setLoadError('');

      const [res, ticketsRes, txRes, customersRes, resellersRes] = await Promise.all([
        apiRequest<{
          success?: boolean;
          message?: string;
          data?: LiveAdminOverviewData;
        }>(LARAVEL_API_ROUTES.ADMIN.METRICS, {
          method: 'GET',
        }),
        apiRequest<{
          success?: boolean;
          data?: { summary?: LiveTicketSummary };
        }>(`${LARAVEL_API_ROUTES.ADMIN.TICKETS}?per_page=1`, {
          method: 'GET',
        }),
        apiRequest<{
          success?: boolean;
          data?: { items?: LiveAdminTxRow[] };
        }>(`${LARAVEL_API_ROUTES.ADMIN.TRANSACTIONS}?per_page=100`, {
          method: 'GET',
        }),
        apiRequest<{
          success?: boolean;
          data?: { items?: Array<{ created_at?: string | null }> };
        }>(`${LARAVEL_API_ROUTES.ADMIN.USERS}?per_page=100`, {
          method: 'GET',
        }),
        apiRequest<{
          success?: boolean;
          data?: { items?: Array<{ created_at?: string | null }> };
        }>(`${ADMIN_RESELLERS_ENDPOINT}?per_page=100`, {
          method: 'GET',
        }),
      ]);

      setLoading(false);
      setRefreshing(false);

      if (res.statusCode === 401) {
        logout();
        return;
      }

      if (!res.ok || !res.data?.success || !res.data?.data) {
        setLoadError(
          res.error || res.data?.message || 'Unable to load platform overview metrics.'
        );
        return;
      }

      setOverview(res.data.data);
      if (ticketsRes.ok && ticketsRes.data?.success && ticketsRes.data?.data?.summary) {
        setTicketSummary(ticketsRes.data.data.summary);
      } else if (res.data.data.support_tickets) {
        setTicketSummary(res.data.data.support_tickets);
      }

      setLiveTransactions(
        txRes.ok && Array.isArray(txRes.data?.data?.items) ? txRes.data.data.items : []
      );
      setLiveAccounts([
        ...(customersRes.ok && Array.isArray(customersRes.data?.data?.items)
          ? customersRes.data.data.items
          : []),
        ...(resellersRes.ok && Array.isArray(resellersRes.data?.data?.items)
          ? resellersRes.data.data.items
          : []),
      ]);
    },
    [isLiveAdmin, logout]
  );

  useEffect(() => {
    if (isLiveAdmin) {
      void fetchOverview('initial');
    } else {
      setOverview(null);
      setTicketSummary(null);
      setLiveTransactions([]);
      setLiveAccounts([]);
      setLoadError('');
    }
  }, [isLiveAdmin, fetchOverview]);

  const liveMonthlyTrends = useMemo(() => {
    if (!isLiveAdmin) return [];
    const now = new Date();
    const months: Array<{ key: string; month: string; volume: number; revenue: number; customers: number; transactions: number }> = [];
    for (let i = 5; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const label = d.toLocaleString('en-US', { month: 'short' });
      months.push({ key, month: label, volume: 0, revenue: 0, customers: 0, transactions: 0 });
    }
    const byKey = new Map(months.map((m) => [m.key, m]));
    for (const tx of liveTransactions) {
      if (!tx.created_at) continue;
      const d = new Date(tx.created_at);
      if (Number.isNaN(d.getTime())) continue;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const bucket = byKey.get(key);
      if (!bucket) continue;
      const amountNgn = Math.round((tx.amount_kobo ?? 0) / 100);
      bucket.transactions += 1;
      if (tx.status.toLowerCase() === 'successful') {
        bucket.volume += amountNgn;
        if (tx.direction === 'debit') {
          bucket.revenue += Math.round(amountNgn * 0.04);
        }
      }
    }
    for (const m of months) {
      const [yr, mo] = m.key.split('-').map(Number);
      const monthEnd = new Date(yr, mo, 0, 23, 59, 59, 999);
      m.customers = liveAccounts.filter((acc) => {
        if (!acc.created_at) return false;
        const d = new Date(acc.created_at);
        return !Number.isNaN(d.getTime()) && d <= monthEnd;
      }).length;
    }
    return months;
  }, [isLiveAdmin, liveTransactions, liveAccounts]);

  const liveNetworkDistribution = useMemo(() => {
    if (!isLiveAdmin) return [];
    const colors: Record<string, string> = {
      MTN: '#F4B942',
      Airtel: '#0B3CFF',
      Glo: '#16A34A',
      '9mobile': '#0B3CFF',
    };
    const totals: Record<string, number> = { MTN: 0, Airtel: 0, Glo: 0, '9mobile': 0 };
    for (const tx of liveTransactions) {
      const rawNet = (tx.related_order?.network || '').trim().toUpperCase();
      const net =
        rawNet === 'MTN'
          ? 'MTN'
          : rawNet === 'AIRTEL'
            ? 'Airtel'
            : rawNet === 'GLO'
              ? 'Glo'
              : rawNet === '9MOBILE' || rawNet === 'T2MOBILE'
                ? '9mobile'
                : '';
      if (!net) continue;
      totals[net] += Math.round((tx.amount_kobo ?? 0) / 100);
    }
    const grandTotal = Object.values(totals).reduce((s, v) => s + v, 0);
    if (grandTotal <= 0) return [];
    return Object.entries(totals)
      .filter(([, vol]) => vol > 0)
      .map(([name, volume]) => ({
        name,
        volume,
        share: Math.max(1, Math.round((volume / grandTotal) * 100)),
        color: colors[name] || '#0B3CFF',
      }));
  }, [isLiveAdmin, liveTransactions]);

  const liveServicePerformance = useMemo(() => {
    if (!isLiveAdmin) return [];
    const buckets = new Map<string, { service: string; count: number; revenue: number }>();
    for (const tx of liveTransactions) {
      const mapped = mapLiveAdminTxToTransaction(tx);
      const label = mapped.service === 'Wallet Funding' ? 'Deposits' : mapped.service;
      const existing = buckets.get(label) ?? { service: label, count: 0, revenue: 0 };
      existing.count += 1;
      if (tx.status.toLowerCase() === 'successful') {
        existing.revenue += Math.round((tx.amount_kobo ?? 0) / 100);
      }
      buckets.set(label, existing);
    }
    return Array.from(buckets.values()).sort((a, b) => b.revenue - a.revenue);
  }, [isLiveAdmin, liveTransactions]);

  const customers = state.users.filter((u) => u.role === 'customer');
  const resellers = state.users.filter((u) => u.role === 'reseller');
  const successfulTx = state.transactions.filter((t) => t.status === 'Successful');
  const failedTx = state.transactions.filter((t) => t.status === 'Failed');
  const pendingTx = state.transactions.filter((t) => t.status === 'Pending');

  const pendingDeposits = state.deposits.filter((d) => d.status === 'Pending');
  const pendingDepositsAmt = pendingDeposits.reduce((s, d) => s + d.amount, 0);
  const pendingWithdrawals = state.withdrawals.filter((w) => w.status === 'Pending');
  const pendingWithdrawalsAmt = pendingWithdrawals.reduce((s, w) => s + w.amount, 0);
  const totalWalletFloat = state.users.reduce((s, u) => s + u.walletBalance, 0);
  const openTicketsCount = state.tickets.filter((t) => t.status === 'Open' || t.status === 'In Progress').length;

  const liveDemoVolume = state.transactions.reduce((s, t) => s + t.totalCost, 0);
  const historicalVolume = ADMIN_MONTHLY_TRENDS.reduce((s, m) => s + m.volume, 0);
  const totalVolume = historicalVolume + liveDemoVolume;
  const totalRevenue = ADMIN_MONTHLY_TRENDS.reduce((s, m) => s + m.revenue, 0) + Math.round(liveDemoVolume * 0.06);

  const liveMetricValue = (resolve: (data: AdminOverviewData) => string): string => {
    if (loading && !overview) return 'Loading...';
    if (!overview) return 'Unavailable';
    return resolve(overview);
  };

  const pendingQueueDisplay = isLiveAdmin
    ? overview
      ? overview.transactions.pending.toLocaleString()
      : '—'
    : pendingTx.length.toLocaleString();
  const auditLogsCountDisplay = isLiveAdmin
    ? overview
      ? overview.audit_logs.total.toLocaleString()
      : '—'
    : state.auditLogs.length.toLocaleString();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[#6B7280]">
          Sales overview, transactions, resellers, and pending requests.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {isLiveAdmin && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void fetchOverview('refresh')}
              disabled={loading || refreshing}
              isLoading={refreshing}
              loadingText="Refreshing..."
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </Button>
          )}
          <Link to="/admin/transactions">
            <Button variant="secondary" size="sm">
              Pending Queue ({pendingQueueDisplay})
            </Button>
          </Link>
          <Link to="/admin/audit-logs">
            <Button variant="primary" size="sm">
              <ShieldCheck className="h-4 w-4" />
              Audit Logs ({auditLogsCountDisplay})
            </Button>
          </Link>
        </div>
      </div>

      {isLiveAdmin ? (
        <>
          {loadError ? (
            <div
              className="rounded-[16px] border border-red-200 bg-red-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-sm text-[#B91C1C]"
              role="alert"
            >
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{loadError}</span>
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void fetchOverview('refresh')}
                disabled={loading || refreshing}
              >
                Retry
              </Button>
            </div>
          ) : loading && !overview ? (
            <Card className="p-4 flex items-center justify-between gap-3">
              <InlineLoading size="inline" label="Loading live platform metrics..." />
            </Card>
          ) : (
            <Card className="p-4 border-[#BFDBFE] bg-[#F8FBFF]">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[#111827]">
                  Live Platform Metrics Active
                </span>
                <span className="text-[#64748B]">
                  Real-time figures synced from production ledger
                </span>
              </div>
            </Card>
          )}
        </>
      ) : (
        <DemoNotice
          compact
          title="Enterprise Demo Control Panel"
          message="Analytics charts combine illustrative historical series with your live browser session changes. Every administrative adjustment requires an explicit audit reason."
        />
      )}

      {/* Needs Attention Now + Pinned Daily Shortcuts */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Link
          to="/admin/support-tickets"
          className="bg-white rounded-[16px] border border-[#E5EAF2] hover:border-[#EA580C]/50 p-4 flex items-center justify-between gap-3 transition-all"
        >
          <div>
            <p className="text-xs font-semibold text-[#64748B]">Open Support Tickets</p>
            <p className="text-2xl font-display font-extrabold text-[#EA580C] mt-0.5">
              {isLiveAdmin
                ? overview?.support_tickets
                  ? overview.support_tickets.open.toLocaleString()
                  : '—'
                : state.tickets.filter((t) => t.status === 'Open').length}
            </p>
          </div>
          <span className="text-xs font-semibold text-[#0B3CFF] inline-flex items-center gap-1">
            Review <ArrowRight className="h-3.5 w-3.5" />
          </span>
        </Link>

        <Link
          to="/admin/deposits"
          className="bg-white rounded-[16px] border border-[#E5EAF2] hover:border-[#EA580C]/50 p-4 flex items-center justify-between gap-3 transition-all"
        >
          <div>
            <p className="text-xs font-semibold text-[#64748B]">Pending Deposits</p>
            <p className="text-2xl font-display font-extrabold text-[#EA580C] mt-0.5">
              {isLiveAdmin
                ? overview
                  ? overview.deposits.pending.toLocaleString()
                  : '—'
                : '0'}
            </p>
          </div>
          <span className="text-xs font-semibold text-[#0B3CFF] inline-flex items-center gap-1">
            Inspect <ArrowRight className="h-3.5 w-3.5" />
          </span>
        </Link>

        <Link
          to="/admin/transactions"
          className="bg-white rounded-[16px] border border-[#E5EAF2] hover:border-[#DC2626]/40 p-4 flex items-center justify-between gap-3 transition-all"
        >
          <div>
            <p className="text-xs font-semibold text-[#64748B]">Failed Orders</p>
            <p className="text-2xl font-display font-extrabold text-[#DC2626] mt-0.5">
              {isLiveAdmin
                ? overview
                  ? overview.transactions.failed.toLocaleString()
                  : '—'
                : state.transactions.filter((t) => t.status === 'Failed').length}
            </p>
          </div>
          <span className="text-xs font-semibold text-[#0B3CFF] inline-flex items-center gap-1">
            View <ArrowRight className="h-3.5 w-3.5" />
          </span>
        </Link>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-[#64748B] mr-1">Pinned Shortcuts:</span>
        {[
          { to: '/admin/customers', label: 'Customers', icon: Users },
          { to: '/admin/transactions', label: 'Transactions', icon: Activity },
          { to: '/admin/data-plans', label: 'Data Plans', icon: TrendingUp },
          { to: '/admin/notifications', label: 'Send Notification', icon: HelpCircle },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.to}
              to={item.to}
              className="text-xs font-semibold text-[#0B3CFF] bg-white border border-[#E5EAF2] hover:border-[#0B3CFF]/50 rounded-full px-3 py-1.5 inline-flex items-center gap-1.5 transition-colors"
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </div>

      {/* 8 Enterprise KPIs with Unified Fintech Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Total Registered Users"
          value={
            isLiveAdmin
              ? liveMetricValue((d) => d.users.total.toLocaleString())
              : (1333 + state.users.length).toLocaleString()
          }
          sublabel={
            isLiveAdmin
              ? overview
                ? `Active: ${overview.users.active.toLocaleString()} · Pending: ${overview.users.pending_verification.toLocaleString()} · Suspended: ${overview.users.suspended.toLocaleString()}`
                : loadError
                ? 'API request failed'
                : 'Registered platform accounts'
              : `Active demo directory: ${state.users.length}`
          }
          icon={<Users className="h-4 w-4" />}
          iconTone="blue"
        />
        <StatCard
          label="Total Customers"
          value={
            isLiveAdmin
              ? liveMetricValue((d) => d.users.customers.toLocaleString())
              : (1210 + customers.length).toLocaleString()
          }
          sublabel={
            isLiveAdmin
              ? overview
                ? `Staff accounts: ${overview.users.staff.toLocaleString()}`
                : 'Individual retail accounts'
              : 'Individual retail accounts'
          }
          icon={<UserCheck className="h-4 w-4" />}
          iconTone="violet"
        />
        <StatCard
          label="Total Resellers"
          value={
            isLiveAdmin
              ? liveMetricValue((d) => d.users.resellers.toLocaleString())
              : (120 + resellers.length).toLocaleString()
          }
          sublabel="Agents & Enterprise partners"
          icon={<Building2 className="h-4 w-4" />}
          iconTone="blue"
          valueClassName="text-[#0B3CFF]"
        />
        <div className="rounded-[20px] bg-[#071633] text-white p-5">
          <div className="flex items-start justify-between gap-2">
            <p className="text-[12px] text-slate-300 font-medium">
              {isLiveAdmin ? 'Total Wallet Credits' : 'Total Revenue (Demo)'}
            </p>
            <span className="h-8 w-8 rounded-full bg-white/10 flex items-center justify-center text-[#00C2FF] shrink-0">
              <TrendingUp className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 font-sans text-[28px] leading-tight font-bold text-white tabular-nums">
            {isLiveAdmin
              ? liveMetricValue((d) => formatKobo(d.transactions.credit_volume_kobo))
              : formatCompactNaira(totalRevenue)}
          </p>
          <p className="mt-1 text-[12px] text-slate-300">
            {isLiveAdmin
              ? 'Cumulative user wallet funding'
              : '6-month simulated gross margin'}
          </p>
        </div>

        <StatCard
          label="Total Transaction Volume"
          value={
            isLiveAdmin
              ? liveMetricValue((d) => formatKobo(d.transactions.total_volume_kobo))
              : formatCompactNaira(totalVolume)
          }
          sublabel={
            isLiveAdmin
              ? overview
                ? `${overview.transactions.total.toLocaleString()} platform ledger records`
                : 'Cumulative NGN ledger throughput'
              : 'Cumulative NGN throughput'
          }
          icon={<Activity className="h-4 w-4" />}
          iconTone="navy"
        />
        <StatCard
          label="Successful Transactions"
          value={
            isLiveAdmin
              ? liveMetricValue((d) => d.transactions.successful.toLocaleString())
              : (30812 + successfulTx.length).toLocaleString()
          }
          sublabel={
            isLiveAdmin
              ? overview
                ? `Credits: ${formatKobo(overview.transactions.credit_volume_kobo)}`
                : 'Verified platform ledger'
              : `Session records: ${successfulTx.length}`
          }
          icon={<CheckCircle2 className="h-4 w-4" />}
          iconTone="green"
          valueClassName="text-[#16A34A]"
        />
        {((isLiveAdmin ? (overview?.transactions.pending ?? 0) : pendingTx.length) > 0) && (
          <StatCard
            label="Pending Transactions"
            value={
              isLiveAdmin
                ? liveMetricValue((d) => d.transactions.pending.toLocaleString())
                : pendingTx.length
            }
            sublabel="Requires operator review"
            icon={<Clock className="h-4 w-4" />}
            iconTone="orange"
            valueClassName="text-[#EA580C]"
          />
        )}
        <StatCard
          label="Failed Transactions"
          value={
            isLiveAdmin
              ? liveMetricValue((d) => d.transactions.failed.toLocaleString())
              : failedTx.length
          }
          sublabel={
            isLiveAdmin
              ? overview
                ? `Reversed: ${overview.transactions.reversed.toLocaleString()}`
                : 'In platform ledger'
              : 'In current session ledger'
          }
          icon={<AlertCircle className="h-4 w-4" />}
          iconTone="danger"
          valueClassName="text-[#DC2626]"
        />
      </div>

      {/* Operational Queues & Wallet Funding Summary */}
      <Card className="p-6 ">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
          <div>
            <h3 className="font-display font-bold text-base text-[#111827]">
              Operational Queues &amp; Wallet Funding Summary
            </h3>
            <p className="text-xs text-[#64748B] mt-0.5">
              {isLiveAdmin
                ? 'Live deposit and withdrawal queues.'
                : 'Live session funding queues, reseller payout approvals, and support backlog'}
            </p>
          </div>
          <Link
            to="/admin/reports"
            className="text-xs font-semibold text-[#0B3CFF] hover:text-[#0B3CFF] inline-flex items-center gap-1 bg-white px-3 py-1.5 rounded-full border border-[#E5EAF2] transition-colors"
          >
            View Financial Reports <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {((isLiveAdmin ? (overview?.deposits.pending ?? 0) : pendingDeposits.length) > 0) && (
          <Link
            to="/admin/deposits"
            className="p-4 rounded-[20px] bg-white border border-[#E5E7EB] hover:border-[#0B3CFF]/50 transition-colors flex flex-col justify-between gap-2.5"
          >
            <div className="flex items-center justify-between">
              <span className="h-8 w-8 rounded-xl bg-[#FFF9EB] text-[#B45309] flex items-center justify-center">
                <CreditCard className="h-4 w-4" />
              </span>
              <span className="font-mono text-xs font-bold text-[#B45309]">
                {isLiveAdmin
                  ? overview
                    ? `${overview.deposits.pending} queued`
                    : 'Unavailable'
                  : `${pendingDeposits.length} queued`}
              </span>
            </div>
            <div>
              <p className="text-xs font-semibold text-[#64748B]">Pending Deposits</p>
              <p className="font-sans text-[22px] font-bold text-[#071633] tabular-nums mt-0.5">
                {isLiveAdmin
                  ? liveMetricValue((d) => formatKobo(d.deposits.pending_volume_kobo))
                  : formatNaira(pendingDepositsAmt)}
              </p>
            </div>
            <span className="text-xs font-semibold text-[#0B3CFF] inline-flex items-center gap-1">
              {isLiveAdmin && overview && overview.deposits.reconciliation_required > 0
                ? `${overview.deposits.reconciliation_required} need review`
                : 'Reconcile deposits'}{' '}
              <ArrowRight className="h-3 w-3" />
            </span>
          </Link>
          )}

          {((isLiveAdmin ? (overview?.withdrawals.pending ?? 0) : pendingWithdrawals.length) > 0) && (
          <Link
            to="/admin/withdrawals"
            className="p-4 rounded-[20px] bg-white border border-[#E5E7EB] hover:border-[#0B3CFF]/50 transition-colors flex flex-col justify-between gap-2.5"
          >
            <div className="flex items-center justify-between">
              <span className="h-8 w-8 rounded-xl bg-[#EAF0FF] text-[#0B3CFF] flex items-center justify-center">
                <TrendingUp className="h-4 w-4" />
              </span>
              <span className="font-mono text-xs font-bold text-[#0B3CFF]">
                {isLiveAdmin
                  ? overview
                    ? `${overview.withdrawals.pending} pending`
                    : 'Unavailable'
                  : `${pendingWithdrawals.length} pending`}
              </span>
            </div>
            <div>
              <p className="text-xs font-semibold text-[#64748B]">Pending Withdrawals</p>
              <p className="font-sans text-[22px] font-bold text-[#071633] tabular-nums mt-0.5">
                {isLiveAdmin
                  ? liveMetricValue((d) => formatKobo(d.withdrawals.pending_volume_kobo))
                  : formatNaira(pendingWithdrawalsAmt)}
              </p>
            </div>
            <span className="text-xs font-semibold text-[#0B3CFF] inline-flex items-center gap-1">
              Review payouts <ArrowRight className="h-3 w-3" />
            </span>
          </Link>
          )}

          <Link
            to="/admin/wallet-management"
            className="p-4 rounded-[20px] bg-white border border-[#E5E7EB] hover:border-[#0B3CFF]/50 transition-colors flex flex-col justify-between gap-2.5"
          >
            <div className="flex items-center justify-between">
              <span className="h-8 w-8 rounded-xl bg-[#DCFCE7] text-[#16A34A] flex items-center justify-center">
                <Wallet className="h-4 w-4" />
              </span>
              <span className="font-mono text-xs font-semibold text-[#16A34A]">
                {isLiveAdmin
                  ? overview?.wallets?.total_wallets !== undefined
                    ? `${overview.wallets.total_wallets.toLocaleString()} wallets`
                    : 'Live Ledger'
                  : 'Demo Ledger'}
              </span>
            </div>
            <div>
              <p className="text-xs font-semibold text-[#64748B]">Total Wallet Float</p>
              <p className="font-sans text-[22px] font-bold text-[#071633] tabular-nums mt-0.5">
                {isLiveAdmin
                  ? loading && !overview
                    ? 'Loading...'
                    : overview?.wallets?.total_float_kobo !== undefined
                      ? formatKobo(overview.wallets.total_float_kobo)
                      : 'Unavailable'
                  : formatNaira(totalWalletFloat)}
              </p>
            </div>
            <span className="text-xs font-semibold text-[#0B3CFF] inline-flex items-center gap-1">
              Manage wallets <ArrowRight className="h-3 w-3" />
            </span>
          </Link>

          {((isLiveAdmin ? ((ticketSummary?.open ?? 0) + (ticketSummary?.in_progress ?? 0)) : openTicketsCount) > 0) && (
          <Link
            to="/admin/support-tickets"
            className="p-4 rounded-[20px] bg-white border border-[#E5E7EB] hover:border-[#0B3CFF]/50 transition-colors flex flex-col justify-between gap-2.5"
          >
            <div className="flex items-center justify-between">
              <span className="h-8 w-8 rounded-xl bg-[#EAF2FF] text-[#0B3CFF] flex items-center justify-center">
                <HelpCircle className="h-4 w-4" />
              </span>
              <span className="font-mono text-xs font-bold text-[#0B3CFF]">
                {isLiveAdmin
                  ? ticketSummary
                    ? `${ticketSummary.total.toLocaleString()} total`
                    : loading
                      ? 'Loading...'
                      : 'Unavailable'
                  : `${state.tickets.length} total`}
              </span>
            </div>
            <div>
              <p className="text-xs font-semibold text-[#64748B]">Open Support Tickets</p>
              <p className="font-sans text-[22px] font-bold text-[#071633] tabular-nums mt-0.5">
                {isLiveAdmin
                  ? loading && !ticketSummary
                    ? 'Loading...'
                    : ticketSummary
                      ? `${(ticketSummary.open + ticketSummary.in_progress).toLocaleString()} active`
                      : 'Unavailable'
                  : `${openTicketsCount} active`}
              </p>
            </div>
            <span className="text-xs font-semibold text-[#0B3CFF] inline-flex items-center gap-1">
              Open ticket desk <ArrowRight className="h-3 w-3" />
            </span>
          </Link>
          )}
        </div>
      </Card>

      {/* Primary Charts: Volume & Revenue + Customer Growth */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-7 p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display font-bold text-base text-[#111827]">
                Transaction Volume &amp; Revenue Trends
              </h3>
              <p className="text-xs text-[#64748B] mt-0.5">
                {isLiveAdmin
                  ? 'Last 6 months live NGN volume vs. estimated VTU margin'
                  : 'Monthly simulated NGN volume vs. platform margin'}
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs font-semibold text-[#111827]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#0B3CFF]" /> Volume
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#16A34A]" /> Margin
              </span>
            </div>
          </div>
          <RevenueVolumeChart data={isLiveAdmin ? liveMonthlyTrends : ADMIN_MONTHLY_TRENDS} />
        </Card>

        <Card className="lg:col-span-5 p-6">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div>
              <h3 className="font-display font-bold text-base text-[#111827]">Customer Growth</h3>
              <p className="text-xs text-[#64748B] mt-0.5">
                {isLiveAdmin
                  ? 'Cumulative live customer & reseller accounts'
                  : 'Cumulative registered accounts (Demo dataset)'}
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0B3CFF]">
              <span className="h-2.5 w-2.5 rounded-full bg-[#0B3CFF]" /> Accounts
            </span>
          </div>
          <CustomerGrowthChart data={isLiveAdmin ? liveMonthlyTrends : ADMIN_MONTHLY_TRENDS} />
        </Card>
      </div>

      {/* Secondary Charts: Network Distribution + Service Performance */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-6 p-6">
          <div className="mb-4">
            <h3 className="font-display font-bold text-base text-[#111827]">Network Distribution</h3>
            <p className="text-xs text-[#64748B] mt-0.5">
              {isLiveAdmin
                ? 'Live VTU share across MTN, Airtel, Glo, and 9mobile'
                : 'Simulated share across MTN, Airtel, Glo, and 9mobile'}
            </p>
          </div>
          {isLiveAdmin && liveNetworkDistribution.length === 0 ? (
            <EmptyState
              title="No Network Orders Yet"
              description="MTN, Airtel, Glo, and 9mobile distribution will appear once VTU orders are recorded."
            />
          ) : (
            <NetworkDistributionChart
              data={isLiveAdmin ? liveNetworkDistribution : NETWORK_DISTRIBUTION_DATA}
            />
          )}
        </Card>

        <Card className="lg:col-span-6 p-6">
          <div className="mb-4">
            <h3 className="font-display font-bold text-base text-[#111827]">Service Performance</h3>
            <p className="text-xs text-[#64748B] mt-0.5">
              {isLiveAdmin
                ? 'Live transaction volume by service line'
                : 'Simulated revenue contribution by service line'}
            </p>
          </div>
          {isLiveAdmin && liveServicePerformance.length === 0 ? (
            <EmptyState
              title="No Service Transactions Yet"
              description="Service breakdown will appear once deposits or VTU orders are recorded."
            />
          ) : (
            <ServicePerformanceChart
              data={isLiveAdmin ? liveServicePerformance : SERVICE_PERFORMANCE_DATA}
            />
          )}
        </Card>
      </div>
    </div>
  );
}

const ADMIN_RESELLERS_ENDPOINT = '/api/v1/admin/resellers';
const ADMIN_USERS_PER_PAGE = 20;
const RESELLER_TIER_OPTIONS: readonly ResellerLevel[] = [
  'Standard',
  'Agent',
  'Premium Agent',
  'Enterprise',
];

interface AdminUserWalletSummary {
  currency: string;
  available_balance_kobo: number;
  ledger_balance_kobo: number;
  locked_balance_kobo: number;
  status: string;
}

interface AdminResellerProfileSummary {
  reseller_level: ResellerLevel;
  business_name: string | null;
  api_access_enabled: boolean;
}

interface AdminDirectoryUser {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  role: string;
  status: string;
  state: string;
  referral_code: string | null;
  email_verified: boolean;
  kyc_verified: boolean;
  created_at: string | null;
  wallet: AdminUserWalletSummary | null;
  reseller_profile?: AdminResellerProfileSummary | null;
}

interface AdminDirectorySummary {
  total: number;
  active: number;
  pending_verification: number;
  suspended: number;
}

interface AdminDirectoryPagination {
  current_page: number;
  per_page: number;
  total: number;
  last_page: number;
  from: number | null;
  to: number | null;
}

interface AdminDirectoryListData {
  items: AdminDirectoryUser[];
  summary: AdminDirectorySummary;
  pagination: AdminDirectoryPagination;
}

interface AdminAccountMutationData {
  user: AdminDirectoryUser;
  changed: boolean;
  audit_logged: boolean;
}

interface AdminDirectoryEnvelope<T> {
  success: boolean;
  message?: string;
  data: T;
}

function formatDirectoryStatus(status: string): string {
  const normalized = status.trim().toLowerCase();
  if (normalized === 'suspended') return 'Suspended';
  if (normalized === 'pending verification' || normalized === 'pending') {
    return 'Pending Verification';
  }
  if (normalized === 'active') return 'Active';
  return status || 'Unavailable';
}

export function AdminUsersPage({ roleFilter }: { roleFilter: 'customer' | 'reseller' }) {
  const { currentUser, logout } = useAppState();
  const isLiveAdmin =
    isAdminRole(currentUser?.role) &&
    integrationConfig.laravelApiConfigured &&
    Boolean(getStoredWebAuthToken());

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | 'Active' | 'Pending Verification' | 'Suspended'>('All');
  const [tierFilter, setTierFilter] = useState<'All' | ResellerLevel>('All');

  const [items, setItems] = useState<AdminDirectoryUser[]>([]);
  const [summary, setSummary] = useState<AdminDirectorySummary | null>(null);
  const [pagination, setPagination] = useState<AdminDirectoryPagination | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [listError, setListError] = useState('');
  const [listErrorStatus, setListErrorStatus] = useState<number | undefined>();

  const [statusTarget, setStatusTarget] = useState<AdminDirectoryUser | null>(null);
  const [savingStatusId, setSavingStatusId] = useState('');
  const [tierTarget, setTierTarget] = useState<AdminDirectoryUser | null>(null);
  const [selectedTier, setSelectedTier] = useState<ResellerLevel>('Agent');
  const [tierReason, setTierReason] = useState('');
  const [tierError, setTierError] = useState('');
  const [savingTier, setSavingTier] = useState(false);
  const requestSequence = useRef(0);

  const endpoint =
    roleFilter === 'reseller'
      ? ADMIN_RESELLERS_ENDPOINT
      : LARAVEL_API_ROUTES.ADMIN.USERS;

  useEffect(() => {
    setSearch('');
    setDebouncedSearch('');
    setStatusFilter('All');
    setTierFilter('All');
    setStatusTarget(null);
    setTierTarget(null);
    setTierReason('');
    setTierError('');
  }, [roleFilter]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 350);
    return () => window.clearTimeout(timer);
  }, [search]);

  const buildQuery = useCallback(
    (page: number) => {
      const params = new URLSearchParams({
        per_page: String(ADMIN_USERS_PER_PAGE),
        page: String(page),
      });
      const normalizedSearch = debouncedSearch.trim();
      if (normalizedSearch) {
        params.set('search', normalizedSearch);
      }
      if (statusFilter !== 'All') {
        params.set('status', statusFilter);
      }
      if (roleFilter === 'reseller' && tierFilter !== 'All') {
        params.set('tier', tierFilter);
      }
      return `?${params.toString()}`;
    },
    [debouncedSearch, roleFilter, statusFilter, tierFilter]
  );

  const fetchPage = useCallback(
    async (page: number, kind: 'initial' | 'refresh' | 'more' = 'initial') => {
      if (!isLiveAdmin) return;
      const sequence = ++requestSequence.current;
      if (kind === 'more') setLoadingMore(true);
      else if (kind === 'refresh') setRefreshing(true);
      else setLoading(true);
      setListError('');
      setListErrorStatus(undefined);

      try {
        const response = await apiRequest<AdminDirectoryEnvelope<AdminDirectoryListData>>(
          `${endpoint}${buildQuery(page)}`,
          { method: 'GET' }
        );
        if (sequence !== requestSequence.current) return;

        if (response.statusCode === 401) {
          logout();
          return;
        }

        const payload = response.data?.data;
        if (
          !response.ok ||
          !response.data?.success ||
          !payload ||
          !Array.isArray(payload.items) ||
          !payload.summary ||
          !payload.pagination
        ) {
          setListError(
            response.error ||
              response.data?.message ||
              `Could not load ${roleFilter}s from the Laravel API.`
          );
          setListErrorStatus(response.statusCode);
          if (kind !== 'more') {
            setItems([]);
            setSummary(null);
            setPagination(null);
            setHasLoaded(false);
          }
          return;
        }

        setItems((previous) => (kind === 'more' ? [...previous, ...payload.items] : payload.items));
        setSummary(payload.summary);
        setPagination(payload.pagination);
        setHasLoaded(true);
      } finally {
        if (sequence === requestSequence.current) {
          setLoading(false);
          setRefreshing(false);
          setLoadingMore(false);
        }
      }
    },
    [buildQuery, endpoint, isLiveAdmin, logout, roleFilter]
  );

  useEffect(() => {
    if (!isLiveAdmin) {
      requestSequence.current += 1;
      setItems([]);
      setSummary(null);
      setPagination(null);
      setHasLoaded(false);
      setListError('');
      setListErrorStatus(undefined);
      return;
    }
    setItems([]);
    setSummary(null);
    setPagination(null);
    setHasLoaded(false);
    void fetchPage(1, 'initial');
  }, [fetchPage, isLiveAdmin]);

  const handleUpdateStatus = async (target: AdminDirectoryUser, reason: string) => {
    if (!isLiveAdmin || savingStatusId) return;
    const nextStatus = formatDirectoryStatus(target.status) === 'Suspended' ? 'Active' : 'Suspended';
    setSavingStatusId(target.id);
    try {
      const response = await apiRequest<AdminDirectoryEnvelope<AdminAccountMutationData>>(
        LARAVEL_API_ROUTES.ADMIN.USER_STATUS(target.id),
        {
          method: 'PATCH',
          body: JSON.stringify({ status: nextStatus, reason: reason.trim() }),
        }
      );

      if (response.statusCode === 401) {
        logout();
        return;
      }

      const updatedUser = response.data?.data?.user;
      if (!response.ok || !response.data?.success || !updatedUser) {
        toast.error(
          response.error ||
            response.data?.message ||
            `Could not update ${target.full_name}'s account status.`
        );
        return;
      }

      setItems((previous) =>
        previous.map((item) => (item.id === target.id ? updatedUser : item))
      );
      toast.success(
        response.data.message || `${updatedUser.full_name} marked ${updatedUser.status}. Audit log recorded.`
      );
      void fetchPage(1, 'refresh');
    } finally {
      setSavingStatusId('');
    }
  };

  const handleSaveTier = async () => {
    if (!tierTarget || !isLiveAdmin || savingTier) return;
    const cleanReason = tierReason.trim();
    if (cleanReason.length < 8) {
      setTierError('Enter an audit reason (min. 8 characters).');
      return;
    }

    setSavingTier(true);
    setTierError('');
    try {
      const response = await apiRequest<AdminDirectoryEnvelope<AdminAccountMutationData>>(
        LARAVEL_API_ROUTES.ADMIN.RESELLER_TIER(tierTarget.id),
        {
          method: 'PATCH',
          body: JSON.stringify({
            reseller_level: selectedTier,
            reason: cleanReason,
          }),
        }
      );

      if (response.statusCode === 401) {
        logout();
        return;
      }

      const updatedUser = response.data?.data?.user;
      if (!response.ok || !response.data?.success || !updatedUser) {
        const message =
          response.error ||
          response.data?.message ||
          'Could not update the reseller tier.';
        setTierError(message);
        toast.error(message);
        return;
      }

      setItems((previous) =>
        previous.map((item) => (item.id === tierTarget.id ? updatedUser : item))
      );
      toast.success(
        response.data.message || `Updated ${updatedUser.full_name} to ${selectedTier} tier and logged audit entry.`
      );
      setTierTarget(null);
      setTierReason('');
      setTierError('');
      void fetchPage(1, 'refresh');
    } finally {
      setSavingTier(false);
    }
  };

  const hasFilters =
    search.trim() !== '' ||
    statusFilter !== 'All' ||
    (roleFilter === 'reseller' && tierFilter !== 'All');
  const hasMore = Boolean(pagination && pagination.current_page < pagination.last_page);

  const totalLabel = summary
    ? String(summary.total)
    : loading
      ? 'Loading…'
      : 'Unavailable';
  const activeLabel = summary
    ? String(summary.active)
    : loading
      ? 'Loading…'
      : 'Unavailable';
  const suspendedLabel = summary
    ? String(summary.suspended)
    : loading
      ? 'Loading…'
      : 'Unavailable';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[#6B7280]">
          {roleFilter === 'reseller'
            ? 'Manage reseller accounts, wallet balances, and pricing tiers.'
            : 'View registered customer profiles, wallet balances, and account statuses.'}
        </p>
        <Button
          variant="secondary"
          size="sm"
          disabled={!isLiveAdmin || refreshing || loading}
          isLoading={refreshing}
          onClick={() => void fetchPage(1, 'refresh')}
        >
          <RefreshCw className="h-4 w-4" />
          Refresh
        </Button>
      </div>

      {!isLiveAdmin ? (
        <div className="rounded-[12px] border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">
          {!isAdminRole(currentUser?.role)
            ? 'Administrator access is required.'
            : !integrationConfig.laravelApiConfigured
              ? `Live ${roleFilter} records are unavailable because the Laravel API URL is not configured.`
              : `Sign in through the Laravel backend as an administrator to view and manage live ${roleFilter}s. Demo session data is not displayed here.`}
        </div>
      ) : (
        <div className="rounded-[12px] border border-[#E5E7EB] bg-white px-4 py-3 text-xs text-[#6B7280]" role="status">
          {roleFilter === 'reseller'
            ? 'Manage reseller accounts, tiers, and status.'
            : 'Manage customer accounts and status.'}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          label={roleFilter === 'reseller' ? 'Total Resellers' : 'Total Customers'}
          value={totalLabel}
          sublabel={pagination ? `${pagination.total} matching current filters` : undefined}
          icon={roleFilter === 'reseller' ? <Building2 className="h-4 w-4" /> : <Users className="h-4 w-4" />}
          iconTone="blue"
        />
        <StatCard
          label="Active Accounts"
          value={activeLabel}
          sublabel={
            summary && summary.pending_verification > 0
              ? `${summary.pending_verification} pending verification`
              : summary
                ? 'Live API summary'
                : undefined
          }
          icon={<CheckCircle2 className="h-4 w-4" />}
          iconTone="teal"
          valueClassName="text-[#16A34A]"
        />
        <StatCard
          label="Suspended Accounts"
          value={suspendedLabel}
          sublabel={summary ? 'Live API summary' : undefined}
          icon={<AlertCircle className="h-4 w-4" />}
          iconTone={summary && summary.suspended > 0 ? 'amber' : 'violet'}
        />
      </div>

      <Card className="space-y-4 overflow-hidden p-4 sm:p-5">
        <div
          className={
            roleFilter === 'reseller'
              ? 'grid grid-cols-1 gap-3 md:grid-cols-[minmax(240px,1fr)_200px_200px]'
              : 'grid grid-cols-1 gap-3 md:grid-cols-[minmax(240px,1fr)_220px]'
          }
        >
          <div className="relative">
            <Search className="h-4 w-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                roleFilter === 'reseller'
                  ? 'Search resellers by name, business, email, or phone…'
                  : 'Search customers by name, email, or phone…'
              }
              className="pl-10"
              aria-label={`Search ${roleFilter}s`}
              disabled={!isLiveAdmin}
            />
          </div>
          <Select
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(
                e.target.value as 'All' | 'Active' | 'Pending Verification' | 'Suspended'
              )
            }
            aria-label="Filter by account status"
            disabled={!isLiveAdmin}
          >
            <option value="All">All statuses</option>
            <option value="Active">Active</option>
            <option value="Pending Verification">Pending Verification</option>
            <option value="Suspended">Suspended</option>
          </Select>
          {roleFilter === 'reseller' ? (
            <Select
              value={tierFilter}
              onChange={(e) => setTierFilter(e.target.value as 'All' | ResellerLevel)}
              aria-label="Filter by reseller tier"
              disabled={!isLiveAdmin}
            >
              <option value="All">All tiers</option>
              {RESELLER_TIER_OPTIONS.map((tier) => (
                <option key={tier} value={tier}>
                  {tier}
                </option>
              ))}
            </Select>
          ) : null}
        </div>

        {listError ? (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
            <p>{listError}</p>
            <Button className="mt-3" variant="secondary" size="sm" onClick={() => void fetchPage(1, 'initial')}>
              Retry
            </Button>
            {listErrorStatus === 401 ? (
              <Button className="ml-2 mt-3" variant="ghost" size="sm" onClick={logout}>
                Sign out
              </Button>
            ) : null}
          </div>
        ) : null}

        {loading && items.length === 0 ? (
          <div className="py-12 text-center">
            <InlineLoading size="page" label="Loading..." />
          </div>
        ) : !isLiveAdmin ? (
          <EmptyState
            icon={<Users className="h-5 w-5" />}
            title="Admin Sign-In Required"
            description={`Sign in as an admin to manage ${roleFilter} accounts.`}
          />
        ) : !listError && hasLoaded && items.length === 0 ? (
          <EmptyState
            icon={<Users className="h-5 w-5" />}
            title={`No matching ${roleFilter}s found`}
            description={
              hasFilters
                ? 'Try adjusting your search query or filters to locate another account.'
                : `No ${roleFilter} accounts were returned by the Laravel API.`
            }
          />
        ) : items.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 z-10 bg-[#F6F8FF]">
                <tr className="border-b border-[#E5EAF2] bg-[#F6F8FF] text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                  <th className="py-2.5 px-3">Account</th>
                  <th className="py-2.5 px-3">Contact</th>
                  {roleFilter === 'reseller' && <th className="py-2.5 px-3">Tier</th>}
                  <th className="py-2.5 px-3 text-right">Balance</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF2]/80">
                {items.map((u) => {
                  const displayStatus = formatDirectoryStatus(u.status);
                  const isSuspended = displayStatus === 'Suspended';
                  const isSelf = String(u.id) === String(currentUser?.id ?? '');
                  const isSavingThisStatus = savingStatusId === u.id;
                  const resellerLevel = u.reseller_profile?.reseller_level;

                  return (
                    <tr key={u.id} className="hover:bg-[#F6F8FF]/80 transition-colors">
                      <td className="py-2.5 px-3">
                        <p className="font-semibold text-[#111827]">{u.full_name}</p>
                        <p className="text-[11px] text-[#64748B]">
                          {roleFilter === 'reseller' && u.reseller_profile?.business_name
                            ? `${u.reseller_profile.business_name} · `
                            : ''}
                          {u.email}
                          {u.created_at ? ` · ${formatShortDate(u.created_at)}` : ''}
                        </p>
                      </td>
                      <td className="py-2.5 px-3">
                        <p className="font-mono text-[11px] text-[#111827]">{u.phone || '—'}</p>
                        <p className="text-[11px] text-[#64748B]">{u.state || '—'}</p>
                      </td>
                      {roleFilter === 'reseller' && (
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span className="font-semibold text-[#0B3CFF]">
                            {resellerLevel || '—'}
                          </span>
                          {u.reseller_profile?.api_access_enabled ? (
                            <span className="ml-1.5 inline-flex rounded-full bg-[#EAF2FF] px-1.5 py-0.5 text-[10px] font-semibold text-[#0B3CFF]">
                              API
                            </span>
                          ) : null}
                        </td>
                      )}
                      <td className="py-2.5 px-3 text-right tabular-nums tabular-nums font-semibold text-[#111827] whitespace-nowrap">
                        {u.wallet ? formatKobo(u.wallet.available_balance_kobo) : 'Unavailable'}
                      </td>
                      <td className="py-2.5 px-3">
                        <Badge status={displayStatus} />
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-2.5">
                        {roleFilter === 'reseller' && (
                          <button
                            type="button"
                            disabled={isSelf || savingTier || Boolean(savingStatusId)}
                            onClick={() => {
                              setTierTarget(u);
                              setSelectedTier(resellerLevel || 'Standard');
                              setTierReason('');
                              setTierError('');
                            }}
                            className="text-xs font-semibold text-[#0B3CFF] hover:underline cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            Set Tier
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isSelf || Boolean(savingStatusId)}
                          onClick={() => setStatusTarget(u)}
                          className="text-xs font-semibold text-[#64748B] hover:text-[#111827] hover:underline cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {isSavingThisStatus ? 'Updating…' : isSuspended ? 'Reactivate' : 'Suspend'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}

        {pagination && items.length > 0 ? (
          <div className="flex flex-col gap-3 border-t border-[#E5EAF2] pt-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-[#64748B]">
              Showing {pagination.from ?? 0}–{pagination.to ?? items.length} of {pagination.total} accounts
            </p>
            {hasMore ? (
              <Button
                variant="secondary"
                size="sm"
                disabled={loadingMore}
                isLoading={loadingMore}
                onClick={() => void fetchPage(pagination.current_page + 1, 'more')}
              >
                Load more
              </Button>
            ) : (
              <span className="text-xs text-[#64748B]">End of results</span>
            )}
          </div>
        ) : null}
      </Card>

      <ConfirmDialog
        open={Boolean(statusTarget)}
        onClose={() => setStatusTarget(null)}
        onConfirm={(reason) => {
          if (!statusTarget) return;
          void handleUpdateStatus(statusTarget, reason);
        }}
        title={
          statusTarget && formatDirectoryStatus(statusTarget.status) === 'Suspended'
            ? 'Reactivate Account'
            : 'Suspend Account'
        }
        description={`Confirm updating account status for ${statusTarget?.full_name || 'this user'}.`}
        confirmLabel={
          statusTarget && formatDirectoryStatus(statusTarget.status) === 'Suspended'
            ? 'Reactivate'
            : 'Suspend Account'
        }
        variant={
          statusTarget && formatDirectoryStatus(statusTarget.status) === 'Suspended'
            ? 'success'
            : 'danger'
        }
        requireReason
      />

      <Modal
        open={Boolean(tierTarget)}
        onClose={() => {
          if (savingTier) return;
          setTierTarget(null);
          setTierReason('');
          setTierError('');
        }}
        title="Assign Reseller Level"
        subtitle={`Manage reseller tier for ${tierTarget?.full_name || ''}`}
        maxWidth="max-w-md"
      >
        <div className="space-y-4">
          <div>
            <FieldLabel htmlFor="adm-tier" required>Reseller Tier</FieldLabel>
            <Select
              id="adm-tier"
              value={selectedTier}
              onChange={(e) => setSelectedTier(e.target.value as ResellerLevel)}
              disabled={savingTier}
            >
              {RESELLER_TIER_OPTIONS.map((tier) => (
                <option key={tier} value={tier}>
                  {tier}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <FieldLabel htmlFor="adm-tier-reason" required>Audit Reason</FieldLabel>
            <Textarea
              id="adm-tier-reason"
              rows={3}
              value={tierReason}
              onChange={(e) => {
                setTierReason(e.target.value);
                setTierError('');
              }}
              disabled={savingTier}
              placeholder="e.g. Verified monthly volume exceeded ₦1,000,000 threshold..."
            />
            <FieldError message={tierError} />
          </div>
          <div className="flex justify-end gap-2.5">
            <Button
              variant="secondary"
              disabled={savingTier}
              onClick={() => {
                setTierTarget(null);
                setTierReason('');
                setTierError('');
              }}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              isLoading={savingTier}
              disabled={savingTier}
              onClick={() => void handleSaveTier()}
            >
              Update Tier
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

interface LiveAdminTxRow {
  id: string;
  user_id: string;
  reference: string;
  direction: string;
  source: string;
  amount_kobo: number;
  status: string;
  description: string | null;
  created_at: string | null;
  customer: {
    id: string;
    full_name: string;
    email: string;
    phone: string | null;
    role: string;
    status: string;
  } | null;
  related_order: {
    id: string;
    reference: string;
    service: string;
    network: string | null;
    recipient: string | null;
    status: string;
    provider?: string | null;
    provider_status?: string | null;
    pending_reason?: string | null;
    completed_at: string | null;
  } | null;
}

interface AdminTxRow extends Transaction {
  provider?: string;
  providerStatus?: string;
  pendingReason?: string;
}

function mapLiveAdminTxToTransaction(row: LiveAdminTxRow): AdminTxRow {
  const source = row.source.toLowerCase();
  const orderService = (row.related_order?.service || '').toLowerCase();
  let service: Transaction['service'] = 'Wallet Funding';
  if (source === 'vtu_data' || orderService === 'data') service = 'Data';
  else if (source === 'vtu_airtime' || orderService === 'airtime') service = 'Airtime';
  else if (source === 'vtu_bill' || orderService === 'electricity') service = 'Electricity';
  else if (orderService === 'cable_tv' || orderService === 'cable') service = 'Cable TV';
  else if (orderService === 'education') service = 'Education PIN';

  const effectiveStatusRaw =
    row.direction === 'debit' && row.related_order?.status ? row.related_order.status : row.status;
  const statusLower = effectiveStatusRaw.toLowerCase();
  let status: Transaction['status'] = 'Pending';
  if (statusLower === 'successful' || statusLower === 'success' || statusLower === 'completed') {
    status = 'Successful';
  } else if (statusLower === 'failed') {
    status = 'Failed';
  } else if (statusLower === 'reversed') {
    status = 'Reversed';
  }

  const roleRaw = (row.customer?.role || 'customer').toLowerCase();
  const userRole: Transaction['userRole'] =
    roleRaw === 'super_admin' || roleRaw === 'admin' || roleRaw === 'reseller'
      ? roleRaw
      : 'customer';

  const amountNaira = (row.amount_kobo ?? 0) / 100;
  return {
    id: row.id,
    reference: row.reference,
    userId: row.user_id,
    userName: row.customer?.full_name || row.customer?.email || 'Account',
    userRole,
    service,
    network: (row.related_order?.network as Transaction['network']) || undefined,
    recipient: row.related_order?.recipient || row.customer?.phone || row.customer?.email || '—',
    planName: row.description || `${service} (${row.direction})`,
    amount: amountNaira,
    fee: 0,
    totalCost: amountNaira,
    status,
    createdAt: row.created_at || new Date().toISOString(),
    isDemo: false,
    provider: row.related_order?.provider ?? undefined,
    providerStatus: row.related_order?.provider_status ?? undefined,
    pendingReason: row.related_order?.pending_reason ?? undefined,
  };
}

export function AdminTransactionsPage() {
  const { currentUser, state, isLiveSession, adminUpdateTransactionStatus } = useAppState();
  const isLiveAdmin = Boolean(isLiveSession && getStoredWebAuthToken());
  const isSuperAdmin = currentUser?.role === 'super_admin';
  const [liveRows, setLiveRows] = useState<AdminTxRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [serviceFilter, setServiceFilter] = useState('ALL');
  const [receiptTx, setReceiptTx] = useState<AdminTxRow | null>(null);
  const [reviewAction, setReviewAction] = useState<{
    tx: AdminTxRow;
    targetStatus: 'Successful' | 'Reversed';
  } | null>(null);

  const loadLiveTransactions = useCallback(async () => {
    if (!isLiveAdmin) return;
    setLoading(true);
    setLoadError('');
    try {
      const params = new URLSearchParams({ per_page: '100' });
      if (search.trim() !== '') params.set('search', search.trim());
      if (statusFilter !== 'ALL') params.set('status', statusFilter);
      if (serviceFilter !== 'ALL') {
        const typeMap: Record<string, string> = {
          Data: 'data',
          Airtime: 'airtime',
          Electricity: 'bills',
          'Cable TV': 'bills',
          'Education PIN': 'bills',
          'Wallet Funding': 'funding',
        };
        const mappedType = typeMap[serviceFilter];
        if (mappedType) params.set('type', mappedType);
      }

      const res = await apiRequest<{
        success?: boolean;
        data?: { items?: LiveAdminTxRow[] };
      }>(`${LARAVEL_API_ROUTES.ADMIN.TRANSACTIONS}?${params.toString()}`, { method: 'GET' });

      if (!res.ok || !Array.isArray(res.data?.data?.items)) {
        setLoadError(res.error || 'Unable to load platform transactions right now.');
        return;
      }

      setLiveRows(res.data.data.items.map(mapLiveAdminTxToTransaction));
    } finally {
      setLoading(false);
    }
  }, [isLiveAdmin, search, statusFilter, serviceFilter]);

  useEffect(() => {
    void loadLiveTransactions();
  }, [loadLiveTransactions]);

  const filtered = useMemo(() => {
    if (isLiveAdmin) {
      return liveRows.filter((t) => {
        if (serviceFilter !== 'ALL' && t.service !== serviceFilter) return false;
        return true;
      });
    }
    const q = search.trim().toLowerCase();
    return state.transactions.filter((t) => {
      if (statusFilter !== 'ALL' && t.status !== statusFilter) return false;
      if (serviceFilter !== 'ALL' && t.service !== serviceFilter) return false;
      if (!q) return true;
      return (
        t.reference.toLowerCase().includes(q) ||
        t.userName.toLowerCase().includes(q) ||
        t.recipient.toLowerCase().includes(q) ||
        t.planName.toLowerCase().includes(q)
      );
    });
  }, [isLiveAdmin, liveRows, state.transactions, search, statusFilter, serviceFilter]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[#6B7280]">
          {isLiveAdmin
            ? 'Inspect live platform-wide transactions across the platform ledger.'
            : 'Inspect demo transactions, resolve pending deliveries, or execute reversals.'}
        </p>
        <div className="flex items-center gap-2">
          {isLiveAdmin && (
            <Button
              variant="secondary"
              size="sm"
              disabled={loading}
              onClick={() => void loadLiveTransactions()}
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              exportTransactionsCsv(filtered, 'dds-admin-transactions.csv');
              toast.success('Exported filtered transactions to CSV.');
            }}
          >
            <Download className="h-4 w-4" />
            Export CSV
          </Button>
        </div>
      </div>

      {isLiveAdmin && loadError && (
        <Card className="p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm text-red-600">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{loadError}</span>
            </div>
            <Button variant="secondary" size="sm" onClick={() => void loadLiveTransactions()}>
              Retry
            </Button>
          </div>
        </Card>
      )}

      <Card className="p-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="relative">
            <Search className="h-4 w-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ref, user, phone..."
              className="pl-10"
            />
          </div>
          <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="ALL">All Statuses</option>
            <option value="Pending">Pending Only</option>
            <option value="Successful">Successful</option>
            <option value="Failed">Failed</option>
            <option value="Reversed">Reversed</option>
          </Select>
          <Select value={serviceFilter} onChange={(e) => setServiceFilter(e.target.value)}>
            <option value="ALL">All Services</option>
            <option value="Data">Data</option>
            <option value="Airtime">Airtime</option>
            <option value="Electricity">Electricity</option>
            <option value="Cable TV">Cable TV</option>
            <option value="Education PIN">Education PIN</option>
            <option value="Wallet Funding">Wallet Funding</option>
          </Select>
        </div>
      </Card>

      <Card className="overflow-hidden">
        {filtered.length === 0 ? (
          <EmptyState
            title="No matching transactions"
            description="Adjust your search query or filters to inspect records."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 z-10 bg-[#F6F8FF]">
                <tr className="border-b border-[#E5EAF2] bg-[#F6F8FF] text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                  <th className="py-2.5 px-3">Reference</th>
                  <th className="py-2.5 px-3">Account</th>
                  <th className="py-2.5 px-3">Service &amp; Recipient</th>
                  <th className="py-2.5 px-3 text-right">Total</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF2]/80">
                {filtered.map((tx) => (
                  <tr key={tx.id} className="hover:bg-[#F6F8FF]/80 transition-colors">
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <p className="font-mono text-[11px] font-medium text-[#111827]">{tx.reference}</p>
                      <p className="font-mono text-[10px] text-[#64748B]">{formatDateTime(tx.createdAt)}</p>
                    </td>
                    <td className="py-2.5 px-3">
                      <p className="font-semibold text-[#111827]">{tx.userName}</p>
                      <p className="text-[11px] text-[#64748B] capitalize">{tx.userRole}</p>
                    </td>
                    <td className="py-2.5 px-3 max-w-[260px]">
                      <p className="text-[#172033] font-medium truncate" title={tx.planName}>{tx.planName}</p>
                      <p className="text-[11px] font-mono text-[#64748B]">{tx.recipient}</p>
                      {(tx as AdminTxRow).pendingReason && (tx.status === 'Pending' || tx.status === 'Failed') && (
                        <p
                          className="text-[11px] text-[#B45309] truncate mt-0.5"
                          title={(tx as AdminTxRow).pendingReason || undefined}
                        >
                          Reason: {(tx as AdminTxRow).pendingReason}
                        </p>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums tabular-nums font-semibold text-[#111827] whitespace-nowrap">
                      {formatNaira(tx.totalCost)}
                    </td>
                    <td className="py-2.5 px-3">
                      <Badge status={tx.status} />
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        onClick={() => setReceiptTx(tx)}
                        className="text-xs font-semibold text-[#0B3CFF] hover:underline cursor-pointer"
                      >
                        View
                      </button>
                      {!isLiveAdmin && tx.status === 'Pending' && (
                        <>
                          <button
                            type="button"
                            onClick={() => setReviewAction({ tx, targetStatus: 'Successful' })}
                            className="text-xs font-semibold text-[#16A34A] hover:underline cursor-pointer"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => setReviewAction({ tx, targetStatus: 'Reversed' })}
                            className="text-xs font-semibold text-[#DC2626] hover:underline cursor-pointer"
                          >
                            Reverse
                          </button>
                        </>
                      )}
                      {isLiveAdmin &&
                        isSuperAdmin &&
                        tx.status === 'Pending' &&
                        (tx.service === 'Data' || tx.service === 'Airtime') && (
                          <button
                            type="button"
                            onClick={() => setReviewAction({ tx, targetStatus: 'Reversed' })}
                            className="text-xs font-semibold text-[#DC2626] hover:underline cursor-pointer"
                          >
                            Reverse &amp; Refund
                          </button>
                        )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <ConfirmDialog
        open={Boolean(reviewAction)}
        onClose={() => setReviewAction(null)}
        onConfirm={async (reason) => {
          if (!reviewAction) return;
          if (isLiveAdmin && reviewAction.targetStatus === 'Reversed') {
            const res = await apiRequest<{ success?: boolean; message?: string }>(
              LARAVEL_API_ROUTES.ADMIN.TRANSACTION_REVERSE(reviewAction.tx.id),
              {
                method: 'POST',
                idempotencyKey: `rev-${reviewAction.tx.id}-${Date.now()}`,
                body: JSON.stringify({ reason }),
              }
            );
            if (!res.ok) {
              toast.error(res.error || res.data?.message || 'Unable to reverse transaction.');
              return;
            }
            toast.success(
              res.data?.message ||
                `Transaction ${reviewAction.tx.reference} reversed and customer wallet refunded.`
            );
            void loadLiveTransactions();
            return;
          }
          adminUpdateTransactionStatus(reviewAction.tx.id, reviewAction.targetStatus, reason);
          toast.success(
            `Transaction ${reviewAction.tx.reference} marked ${reviewAction.targetStatus} and logged in Audit Logs.`
          );
        }}
        title={
          reviewAction?.targetStatus === 'Reversed'
            ? 'Confirm Audited Transaction Reversal'
            : 'Mark Pending Transaction Successful'
        }
        description={
          reviewAction?.targetStatus === 'Reversed'
            ? `Reversing ${reviewAction.tx.reference} will restore ${formatNaira(reviewAction.tx.totalCost)} to ${reviewAction.tx.userName}'s ${isLiveAdmin ? 'live' : 'demo'} wallet and write an immutable audit entry.`
            : `Confirm provider reconciliation for ${reviewAction?.tx.reference} (${reviewAction?.tx.planName}).`
        }
        details={
          reviewAction ? (
            <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs text-[#92400E] space-y-1">
              <p className="font-semibold uppercase tracking-wide text-[10px] text-[#B45309]">
                Pending / Provider Diagnostic
              </p>
              <p className="font-medium text-[#78350F]">
                {reviewAction.tx.pendingReason ||
                  'No provider error message was recorded (awaiting provider callback or manual verification).'}
              </p>
              {(reviewAction.tx.provider || reviewAction.tx.providerStatus) && (
                <p className="text-[11px] font-mono text-[#92400E]/90">
                  {[
                    reviewAction.tx.provider ? `Provider: ${reviewAction.tx.provider}` : null,
                    reviewAction.tx.providerStatus ? `Status: ${reviewAction.tx.providerStatus}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              )}
            </div>
          ) : undefined
        }
        confirmLabel={reviewAction?.targetStatus === 'Reversed' ? 'Reverse & Refund' : 'Mark Successful'}
        variant={reviewAction?.targetStatus === 'Reversed' ? 'danger' : 'success'}
        requireReason
      />

      <ReceiptModal transaction={receiptTx} open={Boolean(receiptTx)} onClose={() => setReceiptTx(null)} />
    </div>
  );
}

interface LiveWalletAccountRow {
  id: string;
  full_name: string;
  email: string;
  phone?: string | null;
  role: string;
  status: string;
  wallet: {
    currency: string;
    available_balance_kobo: number;
    ledger_balance_kobo: number;
    locked_balance_kobo: number;
    status: string;
  } | null;
}

export function AdminWalletManagementPage() {
  const { state, currentUser, isLiveSession, adminAdjustWallet, logout } = useAppState();
  const isLiveAdmin = Boolean(
    isLiveSession && isAdminRole(currentUser?.role) && getStoredWebAuthToken()
  );
  const isLiveSuperAdmin = isLiveAdmin && currentUser?.role === 'super_admin';
  const [confirmPayload, setConfirmPayload] = useState<AdminAdjustmentFormValues | null>(null);
  const [liveOverview, setLiveOverview] = useState<LiveAdminOverviewData | null>(null);
  const [liveAccounts, setLiveAccounts] = useState<LiveWalletAccountRow[]>([]);
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState('');
  const [liveTargetUserId, setLiveTargetUserId] = useState('');
  const [liveUserSearch, setLiveUserSearch] = useState('');
  const [liveSearchOpen, setLiveSearchOpen] = useState(false);
  const [liveDirection, setLiveDirection] = useState<'credit' | 'debit'>('credit');
  const [liveAmountNaira, setLiveAmountNaira] = useState('');
  const [liveReason, setLiveReason] = useState('');
  const [liveConfirmOpen, setLiveConfirmOpen] = useState(false);
  const [liveAdjusting, setLiveAdjusting] = useState(false);

  const loadLiveWallets = useCallback(async () => {
    if (!isLiveAdmin) return;
    setLiveLoading(true);
    setLiveError('');
    try {
      const [overviewRes, customersRes, resellersRes] = await Promise.all([
        apiRequest<{
          success?: boolean;
          message?: string;
          data?: LiveAdminOverviewData;
        }>(LARAVEL_API_ROUTES.ADMIN.METRICS, { method: 'GET' }),
        apiRequest<{
          success?: boolean;
          data?: { items?: LiveWalletAccountRow[] };
        }>(`${LARAVEL_API_ROUTES.ADMIN.USERS}?per_page=100`, { method: 'GET' }),
        apiRequest<{
          success?: boolean;
          data?: { items?: LiveWalletAccountRow[] };
        }>('/api/v1/admin/resellers?per_page=100', { method: 'GET' }),
      ]);

      if (
        overviewRes.statusCode === 401 ||
        customersRes.statusCode === 401 ||
        resellersRes.statusCode === 401
      ) {
        toast.error('Your admin session expired. Please sign in again.');
        void logout();
        return;
      }

      if (!overviewRes.ok && !customersRes.ok && !resellersRes.ok) {
        setLiveError(overviewRes.error || 'Unable to load wallet balances.');
        return;
      }

      if (overviewRes.ok && overviewRes.data?.data) {
        setLiveOverview(overviewRes.data.data);
      }

      const combined: LiveWalletAccountRow[] = [
        ...(Array.isArray(customersRes.data?.data?.items) ? customersRes.data.data.items : []),
        ...(Array.isArray(resellersRes.data?.data?.items) ? resellersRes.data.data.items : []),
      ];
      combined.sort(
        (a, b) =>
          (b.wallet?.available_balance_kobo ?? 0) - (a.wallet?.available_balance_kobo ?? 0)
      );
      setLiveAccounts(combined);
      setLiveTargetUserId((prev) => prev || combined[0]?.id || '');
    } finally {
      setLiveLoading(false);
    }
  }, [isLiveAdmin, logout]);

  useEffect(() => {
    if (isLiveAdmin) {
      void loadLiveWallets();
    }
  }, [isLiveAdmin, loadLiveWallets]);

  const nonAdminUsers = state.users.filter((u) => !isAdminRole(u.role));
  const totalWalletFloat = nonAdminUsers.reduce((s, u) => s + u.walletBalance, 0);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<AdminAdjustmentFormValues>({
    resolver: zodResolver(adminAdjustmentSchema),
    defaultValues: {
      userId: nonAdminUsers[0]?.id || '',
      type: 'Credit',
      amount: 5000,
      reason: '',
    },
  });

  const onRequestAdjust = (values: AdminAdjustmentFormValues) => {
    setConfirmPayload(values);
  };

  const executeAdjust = () => {
    if (!confirmPayload) return;
    const res = adminAdjustWallet(
      confirmPayload.userId,
      confirmPayload.type,
      confirmPayload.amount,
      confirmPayload.reason
    );
    if (!res.ok) {
      toast.error(res.error || 'Adjustment failed.');
      return;
    }
    toast.success(`Audited wallet ${confirmPayload.type} applied in demo ledger.`);
    setConfirmPayload(null);
    reset({ userId: nonAdminUsers[0]?.id || '', type: 'Credit', amount: 5000, reason: '' });
  };

  const handleLiveAdjustRequest = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isLiveSuperAdmin) return;
    if (!liveTargetUserId) {
      toast.error('Select a customer or reseller account first.');
      return;
    }
    const parsedNaira = Number(liveAmountNaira);
    if (!Number.isFinite(parsedNaira) || parsedNaira < 1 || parsedNaira > 5000000) {
      toast.error('Enter an amount between ₦1 and ₦5,000,000.');
      return;
    }
    if (liveReason.trim().length < 8) {
      toast.error('Provide an audit reason of at least 8 characters.');
      return;
    }
    setLiveConfirmOpen(true);
  };

  const executeLiveAdjust = async () => {
    if (!isLiveSuperAdmin || !liveTargetUserId) return;
    const amountKobo = Math.round(Number(liveAmountNaira) * 100);
    setLiveAdjusting(true);
    try {
      const res = await apiRequest<{
        success?: boolean;
        message?: string;
        data?: { transaction?: { reference?: string } };
      }>(LARAVEL_API_ROUTES.ADMIN.WALLET_ADJUST, {
        method: 'POST',
        headers: {
          'Idempotency-Key': createIdempotencyKey(),
        },
        body: JSON.stringify({
          user_id: liveTargetUserId,
          direction: liveDirection,
          amount_kobo: amountKobo,
          reason: liveReason.trim(),
        }),
      });

      if (res.statusCode === 401) {
        toast.error('Your admin session expired. Please sign in again.');
        void logout();
        return;
      }

      if (!res.ok || !res.data?.success) {
        toast.error(res.error || res.data?.message || 'Manual wallet adjustment failed.');
        return;
      }

      const ref = res.data.data?.transaction?.reference;
      toast.success(
        ref
          ? `Audited ${liveDirection} applied (${ref}).`
          : `Audited ${liveDirection} applied successfully.`
      );
      setLiveConfirmOpen(false);
      setLiveReason('');
      await loadLiveWallets();
    } finally {
      setLiveAdjusting(false);
    }
  };

  if (isLiveAdmin) {
    const floatKobo = liveOverview?.wallets?.total_float_kobo ?? 0;
    const totalWallets = liveOverview?.wallets?.total_wallets ?? liveAccounts.length;
    const customerCount =
      liveOverview?.users?.customers ??
      liveAccounts.filter((a) => a.role.toLowerCase() === 'customer').length;
    const resellerCount =
      liveOverview?.users?.resellers ??
      liveAccounts.filter((a) => a.role.toLowerCase() === 'reseller').length;
    const selectedLiveAccount = liveAccounts.find((a) => a.id === liveTargetUserId) ?? null;

    const searchQuery = liveUserSearch.trim().toLowerCase();
    const filteredLiveAccounts = searchQuery
      ? liveAccounts.filter(
          (acc) =>
            acc.full_name.toLowerCase().includes(searchQuery) ||
            acc.email.toLowerCase().includes(searchQuery) ||
            (acc.phone ?? '').toLowerCase().includes(searchQuery)
        )
      : liveAccounts;

    const currentBalanceKobo = selectedLiveAccount?.wallet?.available_balance_kobo ?? 0;
    const parsedAmountNaira = Number(liveAmountNaira);
    const hasValidAmount =
      Number.isFinite(parsedAmountNaira) && parsedAmountNaira >= 1 && parsedAmountNaira <= 5000000;
    const adjustmentKobo = hasValidAmount ? Math.round(parsedAmountNaira * 100) : 0;
    const projectedBalanceKobo =
      liveDirection === 'credit'
        ? currentBalanceKobo + adjustmentKobo
        : currentBalanceKobo - adjustmentKobo;
    const debitExceedsBalance =
      liveDirection === 'debit' && hasValidAmount && adjustmentKobo > currentBalanceKobo;

    return (
      <div className="w-full max-w-6xl mx-auto space-y-4 font-sans">
        {liveError ? (
          <div className="rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] p-3.5 flex items-center justify-between gap-3">
            <p className="text-xs font-medium text-[#DC2626]">{liveError}</p>
            <button
              type="button"
              onClick={() => void loadLiveWallets()}
              className="shrink-0 rounded-[10px] border border-[#FECACA] bg-white px-3 py-1.5 text-xs font-semibold text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : null}

        {/* Flat Deep Navy Platform Float Card */}
        <div className="rounded-[16px] bg-[#071633] text-white p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-[#16A34A] shrink-0" aria-hidden="true" />
              <p className="text-xs text-slate-300 font-medium">Total Platform Float</p>
            </div>
            <button
              type="button"
              disabled={liveLoading}
              onClick={() => void loadLiveWallets()}
              aria-label="Refresh platform float"
              className="h-8 w-8 rounded-[10px] flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${liveLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <p className="font-sans text-[28px] leading-tight font-bold tabular-nums tracking-tight text-white">
            {liveLoading && !liveOverview ? 'Loading...' : formatKobo(floatKobo)}
          </p>

          <div className="border-t border-white/15 pt-3 grid grid-cols-3 divide-x divide-white/15">
            <div className="pr-2">
              <p className="text-[11px] text-slate-300">Total Wallets</p>
              <p className="text-sm font-bold tabular-nums text-white mt-0.5">
                {totalWallets.toLocaleString()}
              </p>
            </div>
            <div className="px-3">
              <p className="text-[11px] text-slate-300">Customers</p>
              <p className="text-sm font-bold tabular-nums text-white mt-0.5">
                {customerCount.toLocaleString()}
              </p>
            </div>
            <div className="pl-3">
              <p className="text-[11px] text-slate-300">Resellers</p>
              <p className="text-sm font-bold tabular-nums text-white mt-0.5">
                {resellerCount.toLocaleString()}
              </p>
            </div>
          </div>
        </div>

        {/* Manual Adjustment Card */}
        <div className="rounded-[16px] border border-[#E5EAF2] bg-white p-4 space-y-4">
          <div>
            <h2 className="text-[15px] font-bold text-[#0F172A]">Manual Adjustment</h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Credit or debit a user wallet. All actions are logged.
            </p>
          </div>

          {isLiveSuperAdmin ? (
            <form onSubmit={handleLiveAdjustRequest} className="space-y-4" noValidate>
              {/* Searchable User Picker */}
              <div className="space-y-2">
                <label
                  htmlFor="live-adj-search"
                  className="block text-[13px] font-medium text-[#0F172A]"
                >
                  Select User Account
                </label>

                <div className="relative">
                  <Search className="h-4 w-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="live-adj-search"
                    type="text"
                    value={liveUserSearch}
                    onFocus={() => setLiveSearchOpen(true)}
                    onChange={(e) => {
                      setLiveUserSearch(e.target.value);
                      setLiveSearchOpen(true);
                    }}
                    placeholder="Search by name, phone, or email"
                    disabled={liveAdjusting || liveAccounts.length === 0}
                    className="w-full h-12 rounded-[12px] border border-[#D1D5DB] bg-white pl-10 pr-4 text-[15px] text-[#0F172A] placeholder:text-[#9CA3AF] focus:border-[#0B3CFF] focus:ring-2 focus:ring-[#0B3CFF]/15 focus:outline-none"
                  />
                </div>

                {(liveSearchOpen || !selectedLiveAccount) && (
                  <div className="max-h-56 overflow-y-auto divide-y divide-[#E5EAF2] rounded-[12px] border border-[#E5EAF2] bg-white">
                    {liveLoading && liveAccounts.length === 0 ? (
                      <div className="p-4">
                        <InlineLoading label="Loading accounts..." />
                      </div>
                    ) : filteredLiveAccounts.length === 0 ? (
                      <p className="p-4 text-xs text-[#64748B] text-center">
                        No matching customer or reseller found.
                      </p>
                    ) : (
                      filteredLiveAccounts.slice(0, 25).map((acc) => {
                        const isSelected = acc.id === liveTargetUserId;
                        return (
                          <button
                            key={acc.id}
                            type="button"
                            onClick={() => {
                              setLiveTargetUserId(acc.id);
                              setLiveUserSearch('');
                              setLiveSearchOpen(false);
                            }}
                            className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                              isSelected ? 'bg-[#EAF0FF]' : 'hover:bg-[#F6F8FF]'
                            }`}
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-[#0F172A] break-words">
                                {acc.full_name}
                              </p>
                              <p className="text-[11px] text-[#64748B] mt-0.5 break-all">
                                {acc.phone ? `${acc.phone} · ` : ''}
                                {acc.email}
                              </p>
                            </div>
                            <div className="text-right shrink-0 space-y-0.5">
                              <p className="text-xs font-bold tabular-nums text-[#0F172A]">
                                {formatKobo(acc.wallet?.available_balance_kobo ?? 0)}
                              </p>
                              <p className="text-[11px] font-medium capitalize text-[#0B3CFF]">
                                {acc.role}
                              </p>
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                )}

                {selectedLiveAccount && (
                  <div className="rounded-[12px] border border-[#E5EAF2] bg-[#F6F8FF] p-3.5 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#0F172A] break-words">
                          {selectedLiveAccount.full_name}
                        </p>
                        <p className="text-[11px] text-[#64748B] mt-0.5 break-all">
                          {selectedLiveAccount.phone
                            ? `${selectedLiveAccount.phone} · ${selectedLiveAccount.email}`
                            : selectedLiveAccount.email}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setLiveSearchOpen((v) => !v)}
                        className="shrink-0 text-xs font-semibold text-[#0B3CFF] hover:underline cursor-pointer"
                      >
                        {liveSearchOpen ? 'Done' : 'Change'}
                      </button>
                    </div>
                    <div className="pt-1.5 border-t border-[#E5EAF2] flex items-center justify-between gap-2 text-xs">
                      <span className="capitalize font-medium text-[#475569]">
                        {selectedLiveAccount.role}
                      </span>
                      <span className="font-bold tabular-nums text-[#0F172A]">
                        Balance: {formatKobo(currentBalanceKobo)}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* Operation Segmented Control */}
              <div>
                <span className="block text-[13px] font-medium text-[#0F172A] mb-1.5">
                  Operation
                </span>
                <div className="grid grid-cols-2 gap-1 p-1 rounded-[12px] bg-[#F1F5F9] border border-[#E5EAF2]">
                  <button
                    type="button"
                    disabled={liveAdjusting}
                    onClick={() => setLiveDirection('credit')}
                    className={`h-10 rounded-[10px] text-sm font-semibold transition-colors cursor-pointer ${
                      liveDirection === 'credit'
                        ? 'bg-[#16A34A] text-white'
                        : 'text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    Credit
                  </button>
                  <button
                    type="button"
                    disabled={liveAdjusting}
                    onClick={() => setLiveDirection('debit')}
                    className={`h-10 rounded-[10px] text-sm font-semibold transition-colors cursor-pointer ${
                      liveDirection === 'debit'
                        ? 'bg-[#DC2626] text-white'
                        : 'text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    Debit
                  </button>
                </div>
              </div>

              {/* Amount with ₦ prefix */}
              <div>
                <label
                  htmlFor="live-adj-amt"
                  className="block text-[13px] font-medium text-[#0F172A] mb-1.5"
                >
                  Amount
                </label>
                <div className="relative">
                  <span className="absolute left-4 top-1/2 -translate-y-1/2 text-[15px] font-semibold text-[#475569] pointer-events-none">
                    ₦
                  </span>
                  <input
                    id="live-adj-amt"
                    type="number"
                    min={1}
                    step="1"
                    placeholder="0.00"
                    value={liveAmountNaira}
                    onChange={(e) => setLiveAmountNaira(e.target.value)}
                    disabled={liveAdjusting}
                    className="w-full h-12 rounded-[12px] border border-[#D1D5DB] bg-white pl-9 pr-4 text-[15px] font-semibold tabular-nums text-[#0F172A] placeholder:text-[#9CA3AF] focus:border-[#0B3CFF] focus:ring-2 focus:ring-[#0B3CFF]/15 focus:outline-none"
                  />
                </div>
              </div>

              {/* Reason */}
              <div>
                <label
                  htmlFor="live-adj-reason"
                  className="block text-[13px] font-medium text-[#0F172A] mb-1.5"
                >
                  Reason
                </label>
                <textarea
                  id="live-adj-reason"
                  rows={3}
                  placeholder="Reason for this adjustment (required for audit)"
                  value={liveReason}
                  onChange={(e) => setLiveReason(e.target.value)}
                  disabled={liveAdjusting}
                  className="w-full rounded-[12px] border border-[#D1D5DB] bg-white px-4 py-3 text-[15px] text-[#0F172A] placeholder:text-[#9CA3AF] focus:border-[#0B3CFF] focus:ring-2 focus:ring-[#0B3CFF]/15 focus:outline-none resize-none"
                />
              </div>

              {/* Balance Preview */}
              {selectedLiveAccount && hasValidAmount && (
                <div
                  className={`rounded-[12px] border px-3.5 py-2.5 text-xs tabular-nums ${
                    debitExceedsBalance
                      ? 'border-[#FECACA] bg-[#FEF2F2] text-[#DC2626]'
                      : 'border-[#E5EAF2] bg-[#F6F8FF] text-[#0F172A]'
                  }`}
                >
                  <span className="font-medium">
                    Current: {formatKobo(currentBalanceKobo)} → New:{' '}
                    <strong className="font-bold">{formatKobo(Math.max(0, projectedBalanceKobo))}</strong>
                  </span>
                  {debitExceedsBalance && (
                    <p className="mt-1 font-medium">Debit amount exceeds current balance.</p>
                  )}
                </div>
              )}

              <button
                type="submit"
                disabled={
                  liveAdjusting ||
                  !selectedLiveAccount ||
                  !hasValidAmount ||
                  liveReason.trim().length < 8 ||
                  debitExceedsBalance
                }
                className={`w-full h-12 rounded-[12px] text-white text-[15px] font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                  liveDirection === 'debit'
                    ? 'bg-[#DC2626] hover:bg-[#B91C1C]'
                    : 'bg-[#0B3CFF] hover:bg-[#0930CC]'
                }`}
              >
                {liveDirection === 'debit' ? 'Debit Wallet' : 'Credit Wallet'}
              </button>
            </form>
          ) : (
            <p className="text-xs text-[#64748B] leading-relaxed">
              Manual credit/debit adjustments are restricted to Super Admin accounts.
            </p>
          )}
        </div>

        {/* Detailed Confirmation Modal */}
        <Modal
          open={liveConfirmOpen}
          onClose={() => {
            if (!liveAdjusting) setLiveConfirmOpen(false);
          }}
          title={liveDirection === 'debit' ? 'Confirm Wallet Debit' : 'Confirm Wallet Credit'}
          maxWidth="max-w-md"
        >
          {selectedLiveAccount && (
            <div className="space-y-4 font-sans">
              <div className="rounded-[12px] border border-[#E5EAF2] bg-[#F6F8FF] p-3.5 space-y-2 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-[#64748B]">User</span>
                  <span className="font-semibold text-[#0F172A] text-right">
                    {selectedLiveAccount.full_name}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#64748B]">Operation</span>
                  <span
                    className={`font-bold uppercase ${
                      liveDirection === 'debit' ? 'text-[#DC2626]' : 'text-[#16A34A]'
                    }`}
                  >
                    {liveDirection}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#64748B]">Amount</span>
                  <span className="font-bold tabular-nums text-[#0F172A]">
                    {formatNaira(parsedAmountNaira || 0)}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#64748B]">Old Balance</span>
                  <span className="tabular-nums text-[#475569]">
                    {formatKobo(currentBalanceKobo)}
                  </span>
                </div>
                <div className="flex justify-between gap-2 pt-1.5 border-t border-[#E5EAF2]">
                  <span className="text-[#64748B]">New Balance</span>
                  <span className="font-bold tabular-nums text-[#0F172A]">
                    {formatKobo(Math.max(0, projectedBalanceKobo))}
                  </span>
                </div>
                <div className="pt-1.5 border-t border-[#E5EAF2]">
                  <p className="text-[#64748B]">Reason</p>
                  <p className="mt-0.5 text-[#0F172A] font-medium break-words">
                    {liveReason.trim()}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={liveAdjusting}
                  onClick={() => setLiveConfirmOpen(false)}
                  className="h-11 rounded-[12px] border border-[#D1D5DB] bg-white text-sm font-semibold text-[#0F172A] hover:bg-[#F6F8FF] cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={liveAdjusting}
                  onClick={() => void executeLiveAdjust()}
                  className={`h-11 rounded-[12px] text-sm font-semibold text-white cursor-pointer disabled:opacity-50 ${
                    liveDirection === 'debit'
                      ? 'bg-[#DC2626] hover:bg-[#B91C1C]'
                      : 'bg-[#0B3CFF] hover:bg-[#0930CC]'
                  }`}
                >
                  {liveAdjusting ? 'Applying...' : 'Confirm'}
                </button>
              </div>
            </div>
          )}
        </Modal>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 space-y-4">
          <div className="rounded-[16px] bg-[#071633] text-white p-5">
            <p className="text-xs text-white/80 font-medium">Total Platform Float (Demo)</p>
            <p className="mt-2 font-sans text-3xl font-bold tabular-nums text-white">
              {formatNaira(totalWalletFloat)}
            </p>
            <p className="mt-2 text-xs text-white/75">
              {nonAdminUsers.length} demo accounts
            </p>
          </div>

          <Card className="p-5">
            <div className="flex items-center gap-2.5 mb-4">
              <span className="h-9 w-9 rounded-[12px] bg-[#EAF0FF] text-[#0B3CFF] flex items-center justify-center">
                <Wallet className="h-4 w-4" />
              </span>
              <h3 className="font-sans text-base font-bold text-[#111827]">
                Manual Adjustment
              </h3>
            </div>

            <form onSubmit={handleSubmit(onRequestAdjust)} className="space-y-4" noValidate>
              <div>
                <FieldLabel htmlFor="adj-user" required>Select User Account</FieldLabel>
                <Select id="adj-user" {...register('userId')}>
                  {nonAdminUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.fullName} ({u.role}) — {formatNaira(u.walletBalance)}
                    </option>
                  ))}
                </Select>
                <FieldError message={errors.userId?.message} />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <FieldLabel htmlFor="adj-type" required>Operation</FieldLabel>
                  <Select id="adj-type" {...register('type')}>
                    <option value="Credit">Credit (+)</option>
                    <option value="Debit">Debit (-)</option>
                  </Select>
                </div>
                <div>
                  <FieldLabel htmlFor="adj-amt" required>Amount (NGN)</FieldLabel>
                  <Input id="adj-amt" type="number" className="font-mono" error={errors.amount?.message} {...register('amount', { valueAsNumber: true })} />
                  <FieldError message={errors.amount?.message} />
                </div>
              </div>

              <div>
                <FieldLabel htmlFor="adj-reason" required>Mandatory Audit Reason</FieldLabel>
                <Textarea
                  id="adj-reason"
                  rows={3}
                  placeholder="State reconciliation reference or customer ticket ID..."
                  error={errors.reason?.message}
                  {...register('reason')}
                />
                <FieldError message={errors.reason?.message} />
              </div>

              <Button type="submit" variant="primary" className="w-full">
                Review &amp; Confirm Adjustment
              </Button>
            </form>
          </Card>
        </div>

        <Card className="lg:col-span-7 overflow-hidden self-start">
          <div className="px-6 py-4 border-b border-[#E5EAF2] flex items-center justify-between">
            <h3 className="font-display text-base font-bold text-[#111827]">User Wallet Balances</h3>
            <span className="text-xs font-mono text-[#64748B]">{nonAdminUsers.length} accounts</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 z-10 bg-[#F6F8FF]">
                <tr className="border-b border-[#E5EAF2] bg-[#F6F8FF] text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                  <th className="py-2.5 px-3">Account</th>
                  <th className="py-2.5 px-3">Role</th>
                  <th className="py-2.5 px-3 text-right">Balance</th>
                  <th className="py-2.5 px-3 text-right">Deposits</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF2]/80">
                {nonAdminUsers.map((u) => (
                  <tr key={u.id} className="hover:bg-[#F6F8FF]/80 transition-colors">
                    <td className="py-2.5 px-3">
                      <p className="font-semibold text-[#111827]">{u.fullName}</p>
                      <p className="text-[11px] text-[#64748B]">{u.email}</p>
                    </td>
                    <td className="py-2.5 px-3 capitalize text-[11px] font-semibold text-[#0B3CFF]">{u.role}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums tabular-nums font-bold text-[#111827]">
                      {formatNaira(u.walletBalance)}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums tabular-nums text-[11px] text-[#64748B]">
                      {formatNaira(u.totalDeposits)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      <ConfirmDialog
        open={Boolean(confirmPayload)}
        onClose={() => setConfirmPayload(null)}
        onConfirm={executeAdjust}
        title="Confirm Financial Adjustment"
        description={
          confirmPayload
            ? `Apply a simulated ${confirmPayload.type} of ${formatNaira(confirmPayload.amount)} with audit reason: "${confirmPayload.reason}".`
            : ''
        }
        confirmLabel="Execute Adjustment"
        variant={confirmPayload?.type === 'Debit' ? 'danger' : 'success'}
      />
    </div>
  );
}

interface AdminFinanceCustomer {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  role: string;
  status: string;
}

interface AdminFinanceRecord {
  id: string;
  reference: string;
  user_id: string;
  amount_kobo: number;
  fee_kobo?: number;
  net_amount_kobo?: number;
  channel?: string;
  status: string;
  reconciliation_state?: string;
  can_reconcile?: boolean;
  gateway_reference?: string | null;
  note?: string | null;
  verified_at?: string | null;
  created_at: string | null;
  customer: AdminFinanceCustomer | null;
  payment?: {
    reference: string;
    channel: string | null;
    status: string;
    paid_at: string | null;
  } | null;
  wallet_transaction?: {
    reference: string;
    amount_kobo: number;
  } | null;
  bank_name?: string | null;
  account_number_masked?: string | null;
  account_name?: string | null;
  processed_at?: string | null;
  review_reason?: string | null;
}

interface AdminFinanceSummary {
  total: number;
  pending: number;
  approved: number;
  rejected?: number;
  reconciliation_required?: number;
  pending_volume_kobo?: number;
  approved_volume_kobo?: number;
}

interface AdminFinancePagination {
  current_page: number;
  per_page: number;
  total: number;
  last_page: number;
  from: number | null;
  to: number | null;
}

interface AdminFinanceListData {
  items: AdminFinanceRecord[];
  summary: AdminFinanceSummary;
  pagination: AdminFinancePagination;
}

interface AdminFinanceDetailData {
  deposit?: AdminFinanceRecord;
  withdrawal?: AdminFinanceRecord;
}

interface AdminFinanceEnvelope<T> {
  success: boolean;
  message?: string;
  data: T;
}

interface AdminReconcileResult {
  deposit_id: string;
}

function FinanceDetailRow({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="grid grid-cols-1 gap-1 border-b border-[#E5EAF2] pb-2 sm:grid-cols-[180px_1fr] sm:gap-4">
      <span className="text-xs font-semibold text-[#64748B]">{label}</span>
      <span className={`break-all text-sm text-[#111827] ${mono ? 'font-mono' : ''}`}>{value}</span>
    </div>
  );
}

function formatFinanceStatus(status: string): string {
  return status.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function AdminDepositsWithdrawalsPage({ mode }: { mode: 'deposits' | 'withdrawals' }) {
  const { currentUser, logout } = useAppState();
  const isLiveAdmin =
    isAdminRole(currentUser?.role) &&
    integrationConfig.laravelApiConfigured &&
    Boolean(getStoredWebAuthToken());
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [channelFilter, setChannelFilter] = useState('All');
  const [items, setItems] = useState<AdminFinanceRecord[]>([]);
  const [summary, setSummary] = useState<AdminFinanceSummary | null>(null);
  const [pagination, setPagination] = useState<AdminFinancePagination | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [listError, setListError] = useState('');
  const [listErrorStatus, setListErrorStatus] = useState<number | undefined>();
  const [selected, setSelected] = useState<AdminFinanceRecord | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [confirmReconcile, setConfirmReconcile] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [reconcileError, setReconcileError] = useState('');
  const requestSequence = useRef(0);
  const detailSequence = useRef(0);
  const endpoint = mode === 'deposits'
    ? LARAVEL_API_ROUTES.ADMIN.DEPOSITS
    : LARAVEL_API_ROUTES.ADMIN.WITHDRAWALS;
  const pageTitle = mode === 'deposits' ? 'Deposit Reconciliation Queue' : 'Reseller Withdrawal Requests';

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 350);
    return () => window.clearTimeout(timer);
  }, [search]);

  const buildQuery = useCallback((page: number) => {
    const params = new URLSearchParams({ per_page: '20', page: String(page) });
    const normalizedSearch = debouncedSearch.trim();
    if (normalizedSearch) params.set('search', normalizedSearch);
    if (statusFilter !== 'All') {
      params.set(
        'status',
        mode === 'deposits'
          ? statusFilter === 'Reconciliation Required'
            ? 'reconciliation_required'
            : statusFilter === 'Failed'
              ? 'failed'
              : statusFilter.toLowerCase()
          : statusFilter.toLowerCase()
      );
    }
    if (mode === 'deposits' && channelFilter !== 'All') {
      params.set('channel', channelFilter === 'Bank Transfer' ? 'bank_transfer' : 'paystack');
    }
    return `?${params.toString()}`;
  }, [channelFilter, debouncedSearch, mode, statusFilter]);

  const fetchPage = useCallback(async (page: number, kind: 'initial' | 'refresh' | 'more' = 'initial') => {
    if (!isLiveAdmin) return;
    const sequence = ++requestSequence.current;
    if (kind === 'more') setLoadingMore(true);
    else if (kind === 'refresh') setRefreshing(true);
    else setLoading(true);
    setListError('');
    setListErrorStatus(undefined);

    try {
      const response = await apiRequest<AdminFinanceEnvelope<AdminFinanceListData>>(
        `${endpoint}${buildQuery(page)}`,
        { method: 'GET' }
      );
      if (sequence !== requestSequence.current) return;

      const payload = response.data?.data;
      if (
        !response.ok ||
        !response.data?.success ||
        !payload ||
        !Array.isArray(payload.items) ||
        !payload.summary ||
        !payload.pagination
      ) {
        setListError(response.error || response.data?.message || `Could not load ${mode}.`);
        setListErrorStatus(response.statusCode);
        if (kind !== 'more') {
          setItems([]);
          setSummary(null);
          setPagination(null);
          setHasLoaded(false);
        }
        return;
      }

      setItems((previous) => kind === 'more' ? [...previous, ...payload.items] : payload.items);
      setSummary(payload.summary);
      setPagination(payload.pagination);
      setHasLoaded(true);
    } finally {
      if (sequence === requestSequence.current) {
        setLoading(false);
        setRefreshing(false);
        setLoadingMore(false);
      }
    }
  }, [buildQuery, endpoint, isLiveAdmin, mode]);

  useEffect(() => {
    if (!isLiveAdmin) {
      requestSequence.current += 1;
      setItems([]);
      setSummary(null);
      setPagination(null);
      setHasLoaded(false);
      return;
    }
    setItems([]);
    setSummary(null);
    setPagination(null);
    setHasLoaded(false);
    void fetchPage(1);
  }, [fetchPage, isLiveAdmin]);

  const openDetail = useCallback(async (record: AdminFinanceRecord) => {
    setSelected(record);
    setDetailError('');
    setReconcileError('');
    if (!isLiveAdmin) return;

    const sequence = ++detailSequence.current;
    setDetailLoading(true);
    const detailRoute = mode === 'deposits'
      ? LARAVEL_API_ROUTES.ADMIN.DEPOSIT_DETAIL(record.id)
      : LARAVEL_API_ROUTES.ADMIN.WITHDRAWAL_DETAIL(record.id);
    try {
      const response = await apiRequest<AdminFinanceEnvelope<AdminFinanceDetailData>>(
        detailRoute,
        { method: 'GET' }
      );
      if (sequence !== detailSequence.current) return;
      const detail = mode === 'deposits'
        ? response.data?.data?.deposit
        : response.data?.data?.withdrawal;
      if (response.ok && response.data?.success && detail) {
        setSelected(detail);
      } else {
        setDetailError(response.error || response.data?.message || 'Could not load full record details.');
      }
    } finally {
      if (sequence === detailSequence.current) setDetailLoading(false);
    }
  }, [isLiveAdmin, mode]);

  const handleReconcile = async (reason: string) => {
    if (
      !selected ||
      !isLiveAdmin ||
      mode !== 'deposits' ||
      !selected.can_reconcile ||
      selected.channel !== 'paystack' ||
      reconciling
    ) return;

    setReconciling(true);
    setReconcileError('');
    try {
      const response = await apiRequest<AdminFinanceEnvelope<AdminReconcileResult>>(
        LARAVEL_API_ROUTES.ADMIN.DEPOSIT_RECONCILE(selected.id),
        {
          method: 'POST',
          idempotencyKey: createIdempotencyKey('admin_reconcile'),
          body: JSON.stringify({ reason }),
        }
      );
      const result = response.data?.data;
      if (!response.ok || !response.data?.success || !result?.deposit_id) {
        setReconcileError(response.error || response.data?.message || 'Paystack verification failed. The server did not confirm reconciliation.');
        return;
      }

      toast.success(response.data.message || 'Deposit reconciled through server-side Paystack verification.');
      setConfirmReconcile(false);
      await fetchPage(1, 'refresh');
      const detailResponse = await apiRequest<AdminFinanceEnvelope<AdminFinanceDetailData>>(
        LARAVEL_API_ROUTES.ADMIN.DEPOSIT_DETAIL(selected.id),
        { method: 'GET' }
      );
      if (detailResponse.ok && detailResponse.data?.success && detailResponse.data.data?.deposit) {
        setSelected(detailResponse.data.data.deposit);
      } else {
        setDetailError(detailResponse.error || detailResponse.data?.message || 'Reconciliation succeeded, but updated details could not be refreshed.');
      }
    } finally {
      setReconciling(false);
    }
  };

  const statusOptions = mode === 'deposits'
    ? ['All', 'Pending', 'Reconciliation Required', 'Approved', 'Failed']
    : ['All', 'Pending', 'Approved', 'Rejected'];
  const hasFilters = search.trim() !== '' || statusFilter !== 'All' ||
    (mode === 'deposits' && channelFilter !== 'All');
  const hasMore = Boolean(pagination && pagination.current_page < pagination.last_page);
  const pendingValue = summary ? String(summary.pending ?? 0) : loading ? 'Loading…' : 'Unavailable';
  const approvedVolume = summary
    ? formatKobo(summary.approved_volume_kobo ?? 0)
    : loading ? 'Loading…' : 'Unavailable';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[#6B7280]">
          {mode === 'deposits'
            ? 'Review live funding records and reconcile Paystack deposits.'
            : 'Inspect live withdrawal requests and masked bank details.'}
        </p>
        <Button
          variant="secondary"
          size="sm"
          disabled={!isLiveAdmin || refreshing}
          isLoading={refreshing}
          onClick={() => void fetchPage(1, 'refresh')}
        >
          <RefreshCw className="h-4 w-4" />
          Refresh
        </Button>
      </div>

      {!isLiveAdmin ? (
        <div className="rounded-[16px] border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">
          {!isAdminRole(currentUser?.role)
            ? 'Administrator access is required.'
            : !integrationConfig.laravelApiConfigured
              ? 'Financial records are unavailable right now.'
              : 'Sign in as an administrator to view financial records.'}
        </div>
      ) : (
        <div className="rounded-[16px] border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-900" role="status">
          {mode === 'deposits'
            ? 'Deposit records & Paystack verification.'
            : 'Withdrawal records (monitoring only).'}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label={mode === 'deposits' ? 'Pending Deposits' : 'Pending Withdrawals'}
          value={pendingValue}
          sublabel={summary ? formatKobo(summary.pending_volume_kobo ?? 0) : undefined}
          icon={<Clock className="h-4 w-4" />}
          iconTone="amber"
          valueClassName="text-[#B45309]"
        />
        <StatCard
          label="Approved Volume"
          value={approvedVolume}
          sublabel={summary ? 'Live API summary' : undefined}
          icon={<CheckCircle2 className="h-4 w-4" />}
          iconTone="teal"
          valueClassName="text-[#16A34A]"
        />
        <StatCard
          label="Matching Records"
          value={summary ? String(summary.total ?? pagination?.total ?? items.length) : loading ? 'Loading…' : 'Unavailable'}
          sublabel={pagination ? `Page ${pagination.current_page} of ${pagination.last_page}` : undefined}
          icon={<CreditCard className="h-4 w-4" />}
          iconTone="blue"
        />
        {mode === 'deposits' ? (
          <StatCard
            label="Needs Reconciliation"
            value={summary ? String(summary.reconciliation_required ?? 0) : loading ? 'Loading…' : 'Unavailable'}
            icon={<ShieldCheck className="h-4 w-4" />}
            iconTone="violet"
          />
        ) : (
          <StatCard
            label="Payout Processing"
            value="Disabled"
            sublabel="Monitoring only"
            icon={<AlertCircle className="h-4 w-4" />}
            iconTone="amber"
          />
        )}
      </div>

      <Card className="space-y-4 overflow-hidden p-4 sm:p-5">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(240px,1fr)_220px_220px]">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={mode === 'deposits'
                ? 'Search reference, customer, email, phone…'
                : 'Search reference, customer, email, phone, bank…'}
              className="pl-9"
              aria-label={`Search ${mode}`}
            />
          </div>
          <Select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            aria-label="Filter by status"
          >
            {statusOptions.map((option) => <option key={option} value={option}>{option}</option>)}
          </Select>
          {mode === 'deposits' ? (
            <Select
              value={channelFilter}
              onChange={(event) => setChannelFilter(event.target.value)}
              aria-label="Filter by deposit channel"
            >
              {['All', 'Paystack', 'Bank Transfer'].map((option) => (
                <option key={option} value={option}>{option === 'All' ? 'All channels' : option}</option>
              ))}
            </Select>
          ) : <div />}
        </div>

        {listError ? (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
            <p>{listError}</p>
            <Button className="mt-3" variant="secondary" size="sm" onClick={() => void fetchPage(1)}>
              Retry
            </Button>
            {listErrorStatus === 401 ? (
              <Button className="ml-2 mt-3" variant="ghost" size="sm" onClick={logout}>Sign out</Button>
            ) : null}
          </div>
        ) : null}

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10 bg-[#F6F8FF]">
              <tr className="border-b border-[#E5EAF2] bg-[#F6F8FF] text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                <th className="px-3 py-2.5">Reference</th>
                <th className="px-3 py-2.5">Account</th>
                <th className="px-3 py-2.5">{mode === 'deposits' ? 'Channel' : 'Destination'}</th>
                <th className="px-3 py-2.5 text-right">Amount</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5 text-right">View</th>
              </tr>
            </thead>
            {loading && items.length === 0 ? (
              <tbody><tr><td colSpan={6} className="py-10 text-center">
                <InlineLoading size="page" label="Loading..." />
              </td></tr></tbody>
            ) : null}
            {!loading && isLiveAdmin && hasLoaded && items.length === 0 ? (
              <tbody><tr><td colSpan={6} className="py-10 text-center text-xs text-[#64748B]">
                {hasFilters ? 'No records match your filters.' : `No ${mode} records found.`}
              </td></tr></tbody>
            ) : null}
            {items.length > 0 ? (
              <tbody className="divide-y divide-[#E5EAF2]/80">
                {items.map((record) => (
                  <tr key={record.id} className="transition-colors hover:bg-[#F6F8FF]/80">
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <p className="font-mono text-[11px] font-medium text-[#111827]">{record.reference}</p>
                      <p className="font-mono text-[10px] text-[#64748B]">{record.created_at ? formatDateTime(record.created_at) : '—'}</p>
                    </td>
                    <td className="px-3 py-2.5">
                      <p className="font-semibold text-[#111827]">{record.customer?.full_name || 'Unavailable'}</p>
                      <p className="text-[11px] text-[#64748B]">{record.customer?.email || record.user_id}</p>
                    </td>
                    <td className="px-3 py-2.5 text-[11px] text-[#64748B]">
                      {mode === 'deposits'
                        ? String(record.channel || '—').replace(/_/g, ' ')
                        : `${record.bank_name || 'Bank unavailable'} · ${record.account_number_masked || 'Account masked'}`}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums font-semibold tabular-nums text-[#111827] whitespace-nowrap">
                      {formatKobo(record.amount_kobo)}
                    </td>
                    <td className="px-3 py-2.5">
                      <Badge status={formatFinanceStatus(mode === 'deposits' ? (record.reconciliation_state || record.status) : record.status)} />
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <Button variant="ghost" size="sm" onClick={() => void openDetail(record)} aria-label={`View ${record.reference}`}>
                        <Eye className="h-3.5 w-3.5" /> View
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            ) : null}
          </table>
        </div>

        {pagination ? (
          <div className="flex flex-col gap-3 border-t border-[#E5EAF2] pt-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-[#64748B]">
              Showing {pagination.from ?? 0}–{pagination.to ?? 0} of {pagination.total} records
            </p>
            {hasMore ? (
              <Button
                variant="secondary"
                size="sm"
                disabled={loadingMore}
                isLoading={loadingMore}
                onClick={() => void fetchPage(pagination.current_page + 1, 'more')}
              >
                Load more
              </Button>
            ) : <span className="text-xs text-[#64748B]">End of results</span>}
          </div>
        ) : null}
      </Card>

      <Modal
        open={Boolean(selected)}
        onClose={() => {
          detailSequence.current += 1;
          setSelected(null);
          setDetailError('');
          setReconcileError('');
          setConfirmReconcile(false);
        }}
        title={selected?.reference || (mode === 'deposits' ? 'Deposit Details' : 'Withdrawal Details')}
        subtitle={selected ? `${mode === 'deposits' ? selected.channel : 'Withdrawal'} · ${formatFinanceStatus(selected.status)}` : undefined}
        maxWidth="max-w-2xl"
      >
        {selected ? (
          <div className="space-y-3">
            {detailLoading ? <InlineLoading size="inline" label="Loading..." /> : null}
            {detailError ? <p className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800" role="alert">{detailError}</p> : null}
            <FinanceDetailRow label={mode === 'deposits' ? 'Deposit ID' : 'Withdrawal ID'} value={selected.id} mono />
            <FinanceDetailRow label="Reference" value={selected.reference} mono />
            <FinanceDetailRow label="Status" value={formatFinanceStatus(selected.status)} />
            <FinanceDetailRow label="Amount" value={formatKobo(selected.amount_kobo)} mono />
            {mode === 'deposits' ? (
              <>
                <FinanceDetailRow label="Fee / Net amount" value={`${formatKobo(selected.fee_kobo ?? 0)} / ${formatKobo(selected.net_amount_kobo ?? 0)}`} mono />
                <FinanceDetailRow label="Reconciliation state" value={selected.reconciliation_state ? formatFinanceStatus(selected.reconciliation_state) : '—'} />
                <FinanceDetailRow label="Customer" value={selected.customer?.full_name || 'Unavailable'} />
                <FinanceDetailRow label="Customer email / phone" value={`${selected.customer?.email || 'Unavailable'} · ${selected.customer?.phone || 'Not provided'}`} />
                <FinanceDetailRow label="Gateway reference" value={selected.gateway_reference || '—'} mono />
                <FinanceDetailRow label="Payment reference / status" value={selected.payment ? `${selected.payment.reference} · ${formatFinanceStatus(selected.payment.status)}` : 'No linked payment'} mono />
                <FinanceDetailRow label="Payment channel / paid at" value={`${selected.payment?.channel || '—'} · ${selected.payment?.paid_at ? formatDateTime(selected.payment.paid_at) : '—'}`} />
                <FinanceDetailRow label="Verified at" value={selected.verified_at ? formatDateTime(selected.verified_at) : '—'} />
                <FinanceDetailRow label="Note" value={selected.note || '—'} />
                {selected.wallet_transaction ? (
                  <FinanceDetailRow label="Settlement transaction" value={`${selected.wallet_transaction.reference} · ${formatKobo(selected.wallet_transaction.amount_kobo)}`} mono />
                ) : null}
                {reconcileError ? <p className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800" role="alert">{reconcileError}</p> : null}
                {selected.can_reconcile && selected.channel === 'paystack' ? (
                  <div className="border-t border-[#E5EAF2] pt-4">
                    <p className="mb-3 text-xs leading-relaxed text-[#64748B]">
                      Reconciliation asks Laravel to verify directly with Paystack. The browser never changes wallet balances.
                    </p>
                    <Button
                      variant="primary"
                      disabled={reconciling}
                      isLoading={reconciling}
                      onClick={() => setConfirmReconcile(true)}
                    >
                      Verify with Paystack &amp; Reconcile
                    </Button>
                  </div>
                ) : null}
              </>
            ) : (
              <>
                <FinanceDetailRow label="Fee" value={formatKobo(selected.fee_kobo ?? 0)} mono />
                <FinanceDetailRow label="Customer" value={selected.customer?.full_name || 'Unavailable'} />
                <FinanceDetailRow label="Customer email / phone" value={`${selected.customer?.email || 'Unavailable'} · ${selected.customer?.phone || 'Not provided'}`} />
                <FinanceDetailRow label="Bank" value={selected.bank_name || 'Unavailable'} />
                <FinanceDetailRow label="Account name" value={selected.account_name || 'Unavailable'} />
                <FinanceDetailRow label="Account number" value={selected.account_number_masked || 'Masked by server'} mono />
                <FinanceDetailRow label="Created / processed" value={`${selected.created_at ? formatDateTime(selected.created_at) : '—'} · ${selected.processed_at ? formatDateTime(selected.processed_at) : '—'}`} />
                <FinanceDetailRow label="Review reason" value={selected.review_reason || '—'} />
                <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                  Monitoring only. Withdrawal approval and rejection are disabled until secure wallet reservation, release, and payout processing are implemented.
                </p>
              </>
            )}
          </div>
        ) : null}
      </Modal>

      <ConfirmDialog
        open={confirmReconcile}
        onClose={() => setConfirmReconcile(false)}
        onConfirm={(reason) => void handleReconcile(reason)}
        title="Verify Paystack Deposit"
        description={`Verify ${selected?.reference || 'this deposit'} with Paystack.`}
        confirmLabel="Verify & Reconcile"
        requireReason
        reasonLabel="Reconciliation reason"
        reasonPlaceholder="Enter the support case or reason for verification…"
      />
    </div>
  );
}
