import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  AlertCircle,
  ArrowRight,
  Award,
  CheckCircle2,
  Clock,
  Code2,
  Copy,
  Eye,
  EyeOff,
  Lock,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  TrendingUp,
  Users,
  Wallet,
  Wifi,
} from 'lucide-react';
import { toast } from '../../services/notify';
import { useAppState } from '../../contexts/AppStateContext';
import { apiRequest } from '../../services/apiClient';
import { LARAVEL_API_ROUTES } from '../../../../shared/constants/api';
import { detectNigerianNetwork } from '../../../../shared/constants/vtu';
import type { DataPlan, NetworkId, ResellerLevel, Transaction } from '../../types';
import { cn } from '../../utils/cn';
import { formatDateTime, formatNaira, formatShortDate, isValidNigerianPhone, koboToNaira, normalizeNigerianPhone } from '../../utils/formatters';
import { consumeOneTimePhonePrefill, setOneTimePhonePrefill } from '../../utils/smartBuy';
import { resellerCustomerSchema, type ResellerCustomerFormValues } from '../../utils/validation';
import { DemoNotice, NetworkMark, ReceiptModal } from '../../components/common/BrandAndNetwork';
import { PinAuthorizeModal } from '../../components/common/PinAuthorizeModal';
import {
  Badge,
  Card,
  DS_ICON_STROKE,
  EmptyState,
  MoneyText,
  StatCard,
} from '../../design-system';
import {
  Button,
  FieldError,
  FieldLabel,
  Input,
  Modal,
  Select,
} from '../../components/ui/primitives';

const RESELLER_TIERS: { level: ResellerLevel; minMonthlyVol: string; apiAccess: string; support: string }[] = [
  { level: 'Standard', minMonthlyVol: '₦0 – ₦250k', apiAccess: 'Web Portal Only', support: 'Standard Ticket Desk' },
  { level: 'Agent', minMonthlyVol: '₦250k – ₦1M', apiAccess: 'Web Portal + Bulk CSV', support: 'Priority Ticket Desk' },
  { level: 'Premium Agent', minMonthlyVol: '₦1M – ₦5M', apiAccess: 'REST API + Webhooks', support: 'Dedicated Account Desk' },
  { level: 'Enterprise', minMonthlyVol: '₦5M+ Monthly', apiAccess: 'High-Throughput API + Custom Routing', support: 'Katsina HQ SLA Support' },
];

interface LiveResellerLedgerRow {
  id: string;
  reference: string;
  direction: string;
  source: string;
  amount_kobo: number;
  status: string;
  description: string | null;
  created_at: string | null;
}

interface LiveResellerReferralOverview {
  commission_percent?: number;
  total_commission_naira?: number;
  total_commission_kobo?: number;
  referrals?: Array<{
    id: string;
    full_name: string;
    status: string;
    created_at: string | null;
  }>;
}

function mapLiveResellerTx(row: LiveResellerLedgerRow, userId: string, fullName: string, role: 'reseller' | 'customer'): Transaction {
  const src = (row.source || '').toLowerCase();
  const service: Transaction['service'] = src.includes('airtime')
    ? 'Airtime'
    : src.includes('bill')
      ? 'Electricity'
      : src.includes('deposit')
        ? 'Wallet Funding'
        : 'Data';
  const st = (row.status || '').toLowerCase();
  const status: Transaction['status'] =
    st === 'successful' ? 'Successful' : st === 'failed' ? 'Failed' : st === 'reversed' ? 'Reversed' : 'Pending';
  const amt = koboToNaira(Number(row.amount_kobo || 0));
  return {
    id: row.id,
    reference: row.reference,
    userId,
    userName: fullName,
    userRole: role,
    service,
    planName: row.description || row.source,
    recipient: '—',
    amount: amt,
    fee: 0,
    totalCost: amt,
    status,
    createdAt: row.created_at || new Date().toISOString(),
    isDemo: false,
  };
}

function mapLiveResellerPlans(payload: unknown): { plans: DataPlan[]; sandboxAvailable: boolean } {
  const root = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const inner = root.data && typeof root.data === 'object' ? (root.data as Record<string, unknown>) : root;
  const sandboxAvailable = inner.sandbox_purchases_available === undefined ? true : Boolean(inner.sandbox_purchases_available);
  const list = Array.isArray(inner.plans)
    ? inner.plans
    : Array.isArray(inner.products)
      ? inner.products
      : Array.isArray(inner.data)
        ? inner.data
        : Array.isArray(inner)
          ? inner
          : [];
  const plans: DataPlan[] = list
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => {
      const customerPrice =
        typeof item.customer_price_kobo === 'number'
          ? koboToNaira(item.customer_price_kobo)
          : typeof item.price_kobo === 'number'
            ? koboToNaira(item.price_kobo)
            : typeof item.total_price_kobo === 'number'
              ? koboToNaira(item.total_price_kobo)
              : Number(item.customer_price_ngn ?? 0);
      const resellerPrice =
        typeof item.reseller_price_kobo === 'number'
          ? koboToNaira(item.reseller_price_kobo)
          : typeof item.price_kobo === 'number'
            ? koboToNaira(item.price_kobo)
            : Number(item.reseller_price_ngn ?? customerPrice);
      const validityDays = Number(item.validity_days ?? 30);
      const validityLabel = String(
        item.validity_label ??
          item.validity ??
          (validityDays > 0 ? `${validityDays} Days` : '30 Days')
      );
      return {
        id: String(item.id ?? item.code ?? ''),
        network: String(item.network ?? 'MTN') as NetworkId,
        name: String(item.name ?? ''),
        category: String(item.category ?? 'SME') as DataPlan['category'],
        allowanceLabel: String(item.allowance_label ?? item.name ?? ''),
        sizeGb: Number(item.size_gb ?? 0),
        validityDays,
        validityLabel,
        description: String(item.description ?? ''),
        customerPrice,
        resellerPrices: {
          Standard: resellerPrice,
          Agent: resellerPrice,
          'Premium Agent': resellerPrice,
          Enterprise: resellerPrice,
        },
        active: item.is_active !== false && item.active !== false,
      };
    });
  return { plans, sandboxAvailable };
}

export function ResellerOverviewPage() {
  const { state, currentUser, isLiveSession, refreshLaravelWalletBalance } = useAppState();
  const [selectedTx, setSelectedTx] = useState<Transaction | null>(null);
  const [hideBalance, setHideBalance] = useState(false);
  const [liveTx, setLiveTx] = useState<Transaction[]>([]);
  const [liveCommissionNaira, setLiveCommissionNaira] = useState<number | null>(null);
  const [liveReferralsCount, setLiveReferralsCount] = useState(0);
  const [liveLoading, setLiveLoading] = useState(false);

  useEffect(() => {
    if (!isLiveSession) return;
    let active = true;
    setLiveLoading(true);
    void (async () => {
      const [ordersRes, refRes] = await Promise.all([
        apiRequest<Record<string, unknown>>(
          `${LARAVEL_API_ROUTES.VTU.ORDERS}?per_page=50`,
          { method: 'GET' }
        ),
        apiRequest<{ success?: boolean; data?: LiveResellerReferralOverview }>(
          LARAVEL_API_ROUTES.REFERRALS.OVERVIEW,
          { method: 'GET' }
        ),
        refreshLaravelWalletBalance(),
      ]);
      if (!active) return;
      setLiveLoading(false);
      if (ordersRes.ok && ordersRes.data) {
        const outer = ordersRes.data.data as Record<string, unknown> | unknown[] | undefined;
        const rawList = Array.isArray(outer)
          ? outer
          : outer && typeof outer === 'object' && Array.isArray((outer as Record<string, unknown>).data)
            ? ((outer as Record<string, unknown>).data as unknown[])
            : outer && typeof outer === 'object' && Array.isArray((outer as Record<string, unknown>).items)
              ? ((outer as Record<string, unknown>).items as unknown[])
              : [];
        const mapped: Transaction[] = rawList
          .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
          .map((r) => {
            const ref = String(r.reference ?? r.id ?? '');
            const statusRaw = String(r.status ?? 'pending').toLowerCase();
            const status: Transaction['status'] =
              statusRaw === 'successful'
                ? 'Successful'
                : statusRaw === 'reversed'
                  ? 'Reversed'
                  : statusRaw === 'failed'
                    ? 'Failed'
                    : 'Pending';
            const totalKobo = Number(r.total_charged_kobo ?? r.amount_kobo ?? 0);
            const marginKobo = Number(r.reseller_margin_kobo ?? 0);
            const svcRaw = String(r.service ?? 'data').toLowerCase();
            const service: Transaction['service'] = svcRaw === 'airtime' ? 'Airtime' : 'Data';
            return {
              id: `res-${ref}`,
              reference: ref,
              userId: currentUser?.id || '',
              userName: currentUser?.fullName || 'Reseller',
              userRole: 'reseller',
              service,
              network: (String(r.network || 'MTN') as NetworkId),
              recipient: String(r.recipient ?? '—'),
              planName: String(r.product_name || `${String(r.network || '')} ${service}`),
              amount: koboToNaira(Number(r.amount_kobo ?? totalKobo)),
              fee: koboToNaira(Number(r.fee_kobo ?? 0)),
              totalCost: koboToNaira(totalKobo),
              profit: marginKobo > 0 ? koboToNaira(marginKobo) : undefined,
              status,
              createdAt: String(r.created_at ?? new Date().toISOString()),
              isDemo: false,
            };
          });
        setLiveTx(mapped);
      }
      if (refRes.ok && refRes.data?.data) {
        const refData = refRes.data.data;
        const comm =
          typeof refData.total_commission_naira === 'number'
            ? refData.total_commission_naira
            : koboToNaira(Number(refData.total_commission_kobo ?? 0));
        setLiveCommissionNaira(comm);
        setLiveReferralsCount(Array.isArray(refData.referrals) ? refData.referrals.length : 0);
      }
    })();
    return () => {
      active = false;
    };
  }, [isLiveSession, currentUser?.id, currentUser?.fullName, refreshLaravelWalletBalance]);

  const myTx = isLiveSession
    ? liveTx
    : state.transactions.filter((t) => t.userId === currentUser?.id);
  const myCustomers = isLiveSession
    ? []
    : state.resellerCustomers.filter((c) => c.resellerId === currentUser?.id);
  const myCommissions = isLiveSession
    ? []
    : state.commissions.filter((c) => c.userId === currentUser?.id);

  const isSeededReseller = !isLiveSession && currentUser?.id === 'usr-res-001';
  const totalSales = isLiveSession
    ? liveTx.reduce((sum, t) => sum + (t.service !== 'Wallet Funding' && t.status === 'Successful' ? t.totalCost : 0), 0)
    : myTx.reduce((sum, t) => sum + (t.service !== 'Wallet Funding' ? t.totalCost : 0), 0) +
      (isSeededReseller ? 665800 : 0);
  const totalProfit = isLiveSession
    ? liveCommissionNaira
    : myTx.reduce((sum, t) => sum + (t.profit ?? 0), 0) + (isSeededReseller ? 53250 : 0);
  const successfulCount = myTx.filter((t) => t.status === 'Successful').length;
  const pendingCount = myTx.filter((t) => t.status === 'Pending').length;
  const navigate = useNavigate();
  const [quickPhone, setQuickPhone] = useState('');
  const [quickNet, setQuickNet] = useState<NetworkId>('MTN');
  const currentTier: ResellerLevel = currentUser?.resellerLevel || 'Standard';

  const salesSummary = useMemo(() => {
    const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    let sevenDaySales = 0;
    let sevenDayOrders = 0;
    const networkTotals = new Map<string, number>();

    for (const tx of myTx) {
      if (tx.status !== 'Successful' || tx.service === 'Wallet Funding') continue;
      const ts = new Date(tx.createdAt).getTime();
      if (!Number.isNaN(ts) && ts >= cutoff) {
        sevenDaySales += tx.totalCost;
        sevenDayOrders += 1;
      }
      if (tx.network) {
        networkTotals.set(tx.network, (networkTotals.get(tx.network) ?? 0) + tx.totalCost);
      }
    }

    let topNetwork = '—';
    let topAmt = 0;
    for (const [net, amt] of networkTotals.entries()) {
      if (amt > topAmt) {
        topAmt = amt;
        topNetwork = net;
      }
    }

    return { sevenDaySales, sevenDayOrders, topNetwork };
  }, [myTx]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-10 w-10 rounded-full bg-[#EAF0FF] border border-[#BFDBFE] text-[#0B3CFF] font-bold text-[15px] flex items-center justify-center shrink-0">
            {(currentUser?.fullName || 'R').charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0">
            <p className="font-sans text-[16px] font-semibold text-[#0A1633] truncate">
              Hi, {currentUser?.fullName?.split(' ')[0] || 'Reseller'}
            </p>
            <span className="inline-flex items-center rounded-full bg-[#EAF0FF] text-[#0B3CFF] px-2 py-0.5 text-[11px] font-semibold mt-0.5">
              {currentTier} Reseller
            </span>
          </div>
        </div>
        <Link
          to="/reseller/buy-services"
          className="inline-flex items-center gap-1.5 rounded-[14px] bg-[#0B3CFF] hover:bg-[#0930CC] text-white text-[14px] font-semibold px-4 h-11 transition-colors shrink-0"
        >
          <Wifi className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
          <span>Quick Vend</span>
        </Link>
      </div>

      {/* 1. Flagship Merchant Float + Inline Quick-Vend Launcher (#071633) */}
      <div className="rounded-[20px] bg-[#071633] text-white p-5 sm:p-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
          <div className="lg:col-span-7 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[12px] text-slate-300 font-medium flex items-center gap-1.5">
                <Wallet className="h-3.5 w-3.5 text-[#00C2FF]" strokeWidth={DS_ICON_STROKE} />
                <span>Reseller Float Balance</span>
              </p>
              <button
                type="button"
                onClick={() => setHideBalance((v) => !v)}
                className="h-8 w-8 rounded-[10px] bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-colors cursor-pointer"
                aria-label={hideBalance ? 'Show reseller wallet balance' : 'Hide reseller wallet balance'}
              >
                {hideBalance ? (
                  <Eye className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
                ) : (
                  <EyeOff className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
                )}
              </button>
            </div>
            <p className="font-sans text-[32px] sm:text-[36px] leading-tight font-bold tabular-nums tracking-tight text-white">
              {hideBalance ? '₦••••' : <MoneyText amountNaira={currentUser?.walletBalance ?? 0} />}
            </p>
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <Link
                to="/reseller/wallet"
                className="inline-flex items-center justify-center gap-1.5 rounded-[14px] bg-[#00C2FF] hover:bg-[#00A8E0] text-[#071633] text-[14px] font-semibold h-11 px-5 transition-colors"
              >
                <Wallet className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
                <span>Fund Wallet</span>
              </Link>
              <Link
                to="/reseller/pricing"
                className="inline-flex items-center justify-center gap-1.5 rounded-[14px] bg-white/10 hover:bg-white/15 text-white text-[14px] font-semibold h-11 px-4 transition-colors"
              >
                <span>Wholesale Tariffs</span>
                <ArrowRight className="h-3.5 w-3.5" strokeWidth={DS_ICON_STROKE} />
              </Link>
            </div>
          </div>

          {/* Inline 1-Tap Quick-Vend Launcher */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (quickPhone.trim()) {
                setOneTimePhonePrefill(quickPhone.trim());
              }
              navigate(`/reseller/buy-services?network=${encodeURIComponent(quickNet)}`);
            }}
            className="lg:col-span-5 lg:border-l lg:border-white/10 lg:pl-5 pt-4 lg:pt-0 border-t border-white/10 lg:border-t-0 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Express Customer Vend
              </p>
              <div className="flex items-center gap-1">
                {(['MTN', 'Airtel', 'Glo', '9mobile'] as NetworkId[]).map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setQuickNet(n)}
                    className={cn(
                      'px-2 py-0.5 rounded-full text-[11px] font-semibold transition-colors cursor-pointer',
                      quickNet === n
                        ? 'bg-[#00C2FF] text-[#071633]'
                        : 'bg-white/10 text-slate-300 hover:bg-white/20'
                    )}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="tel"
                value={quickPhone}
                onChange={(e) => {
                  const val = e.target.value;
                  setQuickPhone(val);
                  const detected = detectNigerianNetwork(val);
                  if (detected) setQuickNet(detected);
                }}
                placeholder="Customer phone (e.g. 0803...)"
                aria-label="Customer phone for quick vend"
                className="flex-1 min-w-0 h-11 rounded-[12px] bg-white/10 border border-white/15 px-3.5 text-[14px] tabular-nums text-white placeholder:text-slate-400 focus:outline-none focus:border-[#00C2FF]"
              />
              <button
                type="submit"
                className="h-11 px-4 rounded-[12px] bg-[#0B3CFF] hover:bg-[#0930CC] text-white text-[13px] font-semibold shrink-0 inline-flex items-center gap-1 transition-colors cursor-pointer"
              >
                <span>Vend</span>
                <ArrowRight className="h-3.5 w-3.5" strokeWidth={DS_ICON_STROKE} />
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* 2. Single Horizontal Performance Strip (replaces 6-card KPI sprawl) */}
      {(totalSales > 0 || (totalProfit ?? 0) > 0 || salesSummary.sevenDayOrders > 0 || (isLiveSession && liveLoading)) && (
        <Card className="p-0 overflow-hidden">
          <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[#E2E8F0]">
            <div className="p-4 sm:p-5">
              <p className="text-[12px] font-medium text-[#64748B]">7-Day Sales</p>
              <p className="mt-1 font-sans text-[20px] font-bold tabular-nums text-[#0A1633]">
                {isLiveSession && liveLoading && liveTx.length === 0 ? 'Loading...' : formatNaira(salesSummary.sevenDaySales)}
              </p>
            </div>
            <div className="p-4 sm:p-5">
              <p className="text-[12px] font-medium text-[#64748B]">
                {isLiveSession ? 'Commissions' : 'Est. Profit'}
              </p>
              <p className="mt-1 font-sans text-[20px] font-bold tabular-nums text-[#16A34A]">
                {isLiveSession
                  ? liveCommissionNaira !== null
                    ? formatNaira(liveCommissionNaira)
                    : '—'
                  : formatNaira(totalProfit ?? 0)}
              </p>
            </div>
            <div className="p-4 sm:p-5">
              <p className="text-[12px] font-medium text-[#64748B]">Orders (7 Days)</p>
              <p className="mt-1 font-sans text-[20px] font-bold tabular-nums text-[#0B3CFF]">
                {salesSummary.sevenDayOrders}
              </p>
            </div>
            <div className="p-4 sm:p-5">
              <p className="text-[12px] font-medium text-[#64748B]">Top Network</p>
              <p className="mt-1 font-sans text-[20px] font-bold text-[#0A1633]">
                {salesSummary.topNetwork}
              </p>
            </div>
          </div>
        </Card>
      )}

      {/* 3. Unified Reseller Shortcuts (consistent rounded-[20px] + Outfit font-sans) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Link
          to="/reseller/buy-services"
          className="bg-white rounded-[20px] border border-[#E2E8F0] p-4 hover:border-[#0B3CFF] transition-colors flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-[14px] bg-[#EAF0FF] text-[#0B3CFF] flex items-center justify-center shrink-0">
              <Wifi className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
            </div>
            <div>
              <p className="font-sans font-semibold text-[14px] text-[#0A1633]">Quick Vend</p>
              <p className="text-[12px] text-[#64748B]">Wholesale data &amp; airtime</p>
            </div>
          </div>
          <ArrowRight className="h-4 w-4 text-[#64748B] shrink-0" strokeWidth={DS_ICON_STROKE} />
        </Link>

        <Link
          to="/reseller/commissions"
          className="bg-white rounded-[20px] border border-[#E2E8F0] p-4 hover:border-[#0B3CFF] transition-colors flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-[14px] bg-[#EAF0FF] text-[#0B3CFF] flex items-center justify-center shrink-0">
              <Award className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
            </div>
            <div>
              <p className="font-sans font-semibold text-[14px] text-[#0A1633]">Commissions</p>
              <p className="text-[12px] text-[#64748B]">Track referral earnings</p>
            </div>
          </div>
          <ArrowRight className="h-4 w-4 text-[#64748B] shrink-0" strokeWidth={DS_ICON_STROKE} />
        </Link>

        <Link
          to="/reseller/customers"
          className="bg-white rounded-[20px] border border-[#E2E8F0] p-4 hover:border-[#0B3CFF] transition-colors flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-[14px] bg-[#EAF0FF] text-[#0B3CFF] flex items-center justify-center shrink-0">
              <Users className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
            </div>
            <div>
              <p className="font-sans font-semibold text-[14px] text-[#0A1633]">Customers</p>
              <p className="text-[12px] text-[#64748B]">Manage sub-customers</p>
            </div>
          </div>
          <ArrowRight className="h-4 w-4 text-[#64748B] shrink-0" strokeWidth={DS_ICON_STROKE} />
        </Link>
      </div>

      {/* 4. Recent Reseller Orders (8 cols) + Account Tier (4 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <Card className="lg:col-span-8 p-0 overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between">
            <h3 className="font-sans font-semibold text-[16px] text-[#0A1633]">Recent Reseller Orders</h3>
            <Link to="/reseller/transactions" className="text-[13px] font-semibold text-[#0B3CFF] hover:underline">
              View All
            </Link>
          </div>
          {myTx.length === 0 ? (
            <EmptyState
              icon={<Wifi className="h-5 w-5" />}
              title="No wholesale orders yet"
              description="Dispatch your first customer bundle using Quick Vend."
            />
          ) : (
            <>
              {/* Mobile Card List */}
              <div className="md:hidden divide-y divide-[#EEF2F7]">
                {myTx.slice(0, 5).map((tx) => (
                  <button
                    key={tx.id}
                    type="button"
                    onClick={() => setSelectedTx(tx)}
                    className="w-full text-left px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-[#F6F8FF] transition-colors cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="font-sans text-[14px] font-semibold text-[#0A1633] truncate">{tx.planName}</p>
                      <p className="text-[12px] tabular-nums text-[#64748B] mt-0.5 truncate">
                        {tx.recipient} · {tx.reference}
                      </p>
                    </div>
                    <div className="text-right shrink-0 space-y-1">
                      <p className="tabular-nums text-[14px] font-bold text-[#0A1633]">{formatNaira(tx.totalCost)}</p>
                      <Badge status={tx.status} />
                    </div>
                  </button>
                ))}
              </div>
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-[13px]">
                  <thead className="sticky top-0 z-10 bg-[#F6F8FF]">
                    <tr className="border-b border-[#E2E8F0] text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                      <th className="py-3 px-4">Service</th>
                      <th className="py-3 px-4">Recipient</th>
                      <th className="py-3 px-4 text-right">Wholesale</th>
                      <th className="py-3 px-4 text-right">Profit</th>
                      <th className="py-3 px-4">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF2F7]">
                    {myTx.slice(0, 5).map((tx) => (
                      <tr
                        key={tx.id}
                        onClick={() => setSelectedTx(tx)}
                        className="hover:bg-[#F6F8FF] cursor-pointer transition-colors"
                      >
                        <td className="py-3 px-4">
                          <p className="font-semibold text-[#0A1633]">{tx.planName}</p>
                          <p className="text-[11px] tabular-nums text-[#64748B]">{tx.reference}</p>
                        </td>
                        <td className="py-3 px-4 tabular-nums text-[#64748B]">{tx.recipient}</td>
                        <td className="py-3 px-4 text-right tabular-nums font-semibold text-[#0A1633]">
                          {formatNaira(tx.totalCost)}
                        </td>
                        <td className="py-3 px-4 text-right tabular-nums text-[#16A34A] font-semibold">
                          {tx.profit ? `+${formatNaira(tx.profit)}` : '—'}
                        </td>
                        <td className="py-3 px-4">
                          <Badge status={tx.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>

        <Card className="lg:col-span-4 p-5 flex flex-col justify-between space-y-4">
          <div>
            <div className="flex items-center justify-between">
              <h3 className="font-sans font-semibold text-[16px] text-[#0A1633]">Account Level</h3>
              <Lock className="h-4 w-4 text-[#64748B]" />
            </div>
            <p className="mt-2 font-sans text-[22px] font-bold text-[#0B3CFF]">{currentTier}</p>
            <p className="mt-1 text-[12px] text-[#64748B] leading-relaxed">
              Tier permissions are assigned by SWIFTPAY DATA SUB administrators based on verified
              monthly volume.
            </p>

            <div className="mt-4 space-y-2 text-[12px]">
              {RESELLER_TIERS.map((t) => (
                <div
                  key={t.level}
                  className={cn(
                    'p-2.5 rounded-[12px] border flex items-center justify-between',
                    t.level === currentTier
                      ? 'border-[#0B3CFF] bg-[#EAF0FF] font-semibold text-[#0A1633]'
                      : 'border-[#E2E8F0] text-[#64748B]'
                  )}
                >
                  <span>{t.level}</span>
                  <span className="tabular-nums">{t.minMonthlyVol}</span>
                </div>
              ))}
            </div>
          </div>

          <Link to="/reseller/pricing" className="text-[13px] font-semibold text-[#0B3CFF] hover:underline inline-flex items-center gap-1">
            Compare full wholesale tariffs <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </Card>
      </div>

      <ReceiptModal transaction={selectedTx} open={Boolean(selectedTx)} onClose={() => setSelectedTx(null)} />
    </div>
  );
}

export function ResellerBuyServicesPage() {
  const {
    state,
    currentUser,
    isLiveSession,
    executeSimulatedPurchase,
    refreshLaravelWalletBalance,
    syncLaravelWalletBalanceKobo,
  } = useAppState();
  const [searchParams] = useSearchParams();
  const initialNetParam = searchParams.get('network') as NetworkId | null;
  const tier: ResellerLevel = currentUser?.resellerLevel || 'Premium Agent';
  const [network, setNetwork] = useState<NetworkId>(
    initialNetParam && ['MTN', 'Airtel', 'Glo', '9mobile'].includes(initialNetParam)
      ? initialNetParam
      : 'MTN'
  );
  const [phone, setPhone] = useState(() => consumeOneTimePhonePrefill());
  const [planId, setPlanId] = useState('mtn-sme-2gb');
  const [transactionPin, setTransactionPin] = useState('');
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const [livePlans, setLivePlans] = useState<DataPlan[]>([]);
  const [sandboxAvailable, setSandboxAvailable] = useState(true);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [loading, setLoading] = useState(false);
  const [receiptTx, setReceiptTx] = useState<Transaction | null>(null);

  const loadLivePlans = useCallback(async () => {
    if (!isLiveSession) return;
    setCatalogLoading(true);
    setCatalogError('');
    try {
      const res = await apiRequest<unknown>(LARAVEL_API_ROUTES.VTU.DATA_PLANS, { method: 'GET' });
      if (!res.ok) {
        setCatalogError(res.error || 'Unable to load wholesale data plans.');
        return;
      }
      const parsed = mapLiveResellerPlans(res.data);
      setLivePlans(parsed.plans);
      setSandboxAvailable(parsed.sandboxAvailable);
      if (!parsed.sandboxAvailable) {
        setCatalogError('Data purchases are currently unavailable.');
      }
    } finally {
      setCatalogLoading(false);
    }
  }, [isLiveSession]);

  useEffect(() => {
    if (isLiveSession) {
      void loadLivePlans();
      void refreshLaravelWalletBalance();
    }
  }, [isLiveSession, loadLivePlans, refreshLaravelWalletBalance]);

  const catalogSource = isLiveSession ? livePlans : state.dataPlans;
  const detectedNetwork = useMemo(() => detectNigerianNetwork(phone), [phone]);

  useEffect(() => {
    if (detectedNetwork) {
      setNetwork(detectedNetwork);
    }
  }, [detectedNetwork]);

  const networkPlans = useMemo(
    () => catalogSource.filter((p) => p.active && p.network === network),
    [catalogSource, network]
  );

  const selectedPlan = networkPlans.find((p) => p.id === planId) ?? networkPlans[0];
  const myCustomers = isLiveSession ? [] : state.resellerCustomers.filter((c) => c.resellerId === currentUser?.id);

  const wholesalePrice = selectedPlan ? selectedPlan.resellerPrices[tier] : 0;
  const retailPrice = selectedPlan ? selectedPlan.customerPrice : 0;
  const estMargin = Math.max(0, retailPrice - wholesalePrice);

  const handleConfirmLiveVend = async () => {
    if (loading || !selectedPlan) return;
    const clean = normalizeNigerianPhone(phone);
    const cleanPin = transactionPin.trim();
    if (!/^\d{4}$/.test(cleanPin)) {
      setPinError('Enter your 4-digit transaction PIN.');
      return;
    }
    setPinError(null);
    setLoading(true);
    try {
      const idempotencyKey = `web-reseller-data-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      const res = await apiRequest<{
        success?: boolean;
        message?: string;
        data?: {
          order?: {
            id?: string;
            reference: string;
            recipient?: string;
            total_charged_kobo?: number;
            amount_kobo?: number;
            fee_kobo?: number;
            status?: string;
            created_at?: string;
          };
          wallet?: { available_balance_kobo?: number };
        };
      }>(LARAVEL_API_ROUTES.VTU.BUY_DATA, {
        method: 'POST',
        idempotencyKey,
        body: JSON.stringify({
          plan_id: selectedPlan.id,
          phone: clean,
          transaction_pin: cleanPin,
        }),
      });

      const walletKobo = res.data?.data?.wallet?.available_balance_kobo;
      if (typeof walletKobo === 'number') {
        syncLaravelWalletBalanceKobo(walletKobo);
      } else {
        void refreshLaravelWalletBalance();
      }

      const order = res.data?.data?.order;
      if (!res.ok || !order) {
        const msg = res.error || res.data?.message || 'Unable to complete wholesale order.';
        setPinError(msg);
        toast.error(msg);
        return;
      }

      const statusRaw = String(order.status || 'pending').toLowerCase();
      const mappedStatus: Transaction['status'] =
        statusRaw === 'successful'
          ? 'Successful'
          : statusRaw === 'reversed'
            ? 'Reversed'
            : statusRaw === 'failed'
              ? 'Failed'
              : 'Pending';

      setReceiptTx({
        id: order.id || order.reference,
        reference: order.reference,
        userId: currentUser?.id || '',
        userName: currentUser?.fullName || 'Reseller',
        userRole: 'reseller',
        service: 'Data',
        network,
        recipient: order.recipient || clean,
        planName: `${selectedPlan.name} (${tier})`,
        amount: koboToNaira(Number(order.amount_kobo ?? wholesalePrice * 100)),
        fee: koboToNaira(Number(order.fee_kobo ?? 0)),
        totalCost: koboToNaira(Number(order.total_charged_kobo ?? wholesalePrice * 100)),
        status: mappedStatus,
        createdAt: order.created_at || new Date().toISOString(),
        isDemo: false,
      });
      toast.success(res.data?.message || 'Wholesale data order submitted.');
      setPinModalOpen(false);
      setPhone('');
      setTransactionPin('');
    } finally {
      setLoading(false);
    }
  };

  const handleVend = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = normalizeNigerianPhone(phone);
    if (!isValidNigerianPhone(clean) || !selectedPlan) {
      toast.error('Enter a valid 11-digit Nigerian customer number.');
      return;
    }

    if (isLiveSession) {
      if (!currentUser?.transactionPinSet) {
        toast.error('Set your 4-digit transaction PIN in Settings before making a purchase.');
        return;
      }
      setTransactionPin('');
      setPinError(null);
      setPinModalOpen(true);
      return;
    }

    setLoading(true);
    await new Promise((r) => setTimeout(r, 450));
    const res = executeSimulatedPurchase({
      service: 'Data',
      network,
      recipient: clean,
      planName: `${selectedPlan.name} (${tier} Wholesale)`,
      amount: wholesalePrice,
      fee: 0,
      profit: estMargin,
    });
    setLoading(false);
    if (!res.ok || !res.transaction) {
      toast.error(res.error || 'Unable to complete wholesale order.');
      return;
    }
    setReceiptTx(res.transaction);
    toast.success(`Simulated wholesale order completed! Estimated profit: ${formatNaira(estMargin)}.`);
    setPhone('');
  };

  return (
    <div className="w-full max-w-5xl mx-auto space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs text-[#6B7280] bg-white border border-[#E5E7EB] px-3 py-1.5 rounded-[12px] whitespace-nowrap">
          Balance:{' '}
          <span className="tabular-nums font-bold text-[#111827]">
            {formatNaira(currentUser?.walletBalance ?? 0)}
          </span>
        </div>
        <span className="text-xs font-semibold text-[#0B3CFF] bg-[#EAF0FF] px-3 py-1 rounded-full">
          {tier} Wholesale
        </span>
      </div>

      {isLiveSession && catalogError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 flex items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{catalogError}</span>
          </div>
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadLivePlans()}>
            <RefreshCw className="h-3.5 w-3.5" /> Retry
          </Button>
        </div>
      )}

      {isLiveSession && catalogLoading && livePlans.length === 0 ? (
        <Card className="p-6">
          <div className="py-8 text-center text-sm text-[#64748B]">Loading wholesale data plans...</div>
        </Card>
      ) : (
        <form onSubmit={handleVend} className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <Card className="lg:col-span-8 p-6 space-y-5">
            <div>
              <FieldLabel required>1. Select Network</FieldLabel>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(['MTN', 'Airtel', 'Glo', '9mobile'] as NetworkId[]).map((n) => {
                  const active = network === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      disabled={loading}
                      onClick={() => {
                        setNetwork(n);
                        const first = catalogSource.find((p) => p.network === n && p.active);
                        if (first) setPlanId(first.id);
                      }}
                      className={cn(
                        'relative h-12 px-3 rounded-[14px] border flex items-center justify-between gap-2 cursor-pointer transition-colors disabled:opacity-50',
                        active
                          ? 'border-[#0B3CFF] bg-[#EAF0FF]'
                          : 'border-[#E2E8F0] bg-white hover:bg-[#F6F8FF] hover:border-[#CBD5E1]'
                      )}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <NetworkMark network={n} size="md" />
                        <span
                          className={cn(
                            'font-sans font-semibold text-[13px] truncate',
                            active ? 'text-[#071633]' : 'text-[#475569]'
                          )}
                        >
                          {n}
                        </span>
                      </span>
                      {active && (
                        <span className="h-2 w-2 rounded-full bg-[#00C2FF] shrink-0" aria-hidden="true" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className={cn('grid grid-cols-1 gap-4', !isLiveSession && 'sm:grid-cols-2')}>
              <div>
                <FieldLabel htmlFor="res-phone" required>2. Customer Phone Number</FieldLabel>
                <Input
                  id="res-phone"
                  value={phone}
                  disabled={loading}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="0803 456 7890"
                  className="h-12 rounded-[14px] text-[16px] tabular-nums"
                />
              </div>
              {!isLiveSession && (
                <div>
                  <FieldLabel htmlFor="res-cust">Pick Saved Sub-Customer (Optional)</FieldLabel>
                  <Select
                    id="res-cust"
                    value=""
                    disabled={loading}
                    onChange={(e) => {
                      const chosen = myCustomers.find((c) => c.id === e.target.value);
                      if (chosen) {
                        setPhone(chosen.phone);
                        setNetwork(chosen.preferredNetwork);
                      }
                    }}
                  >
                    <option value="">Select from customer directory...</option>
                    {myCustomers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.fullName} — {c.phone} ({c.preferredNetwork})
                      </option>
                    ))}
                  </Select>
                </div>
              )}
            </div>

            <div>
              <FieldLabel htmlFor="res-plan" required>3. Select Wholesale Plan</FieldLabel>
              <Select
                id="res-plan"
                disabled={loading}
                value={selectedPlan?.id || ''}
                onChange={(e) => setPlanId(e.target.value)}
              >
                {networkPlans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.validityLabel}) — Wholesale {formatNaira(p.resellerPrices[tier])} · Retail {formatNaira(p.customerPrice)}
                  </option>
                ))}
              </Select>
            </div>

            {isLiveSession && !currentUser?.transactionPinSet ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs font-medium text-amber-900 flex flex-wrap items-center justify-between gap-3">
                <span>You must set a 4-digit Transaction PIN in Settings before dispatching orders.</span>
                <Link to="/reseller/settings" className="font-bold underline whitespace-nowrap">
                  Set 4-Digit PIN
                </Link>
              </div>
            ) : null}

            {/* Mobile Sticky Bottom Bar */}
            <div className="lg:hidden sticky bottom-16 z-20 -mx-6 -mb-6 px-4 py-3 bg-white/95 backdrop-blur-xs border-t border-[#E5E7EB] rounded-b-[20px] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[12px] text-[#6B7280] truncate">
                  {selectedPlan ? `${network} · ${selectedPlan.name}` : 'No plan selected'}
                </p>
                <p className="text-[18px] font-bold tabular-nums text-[#071633]">
                  {formatNaira(wholesalePrice)}
                </p>
              </div>
              <Button
                type="submit"
                variant="primary"
                size="lg"
                className="shrink-0 min-w-[148px] h-12 rounded-[14px]"
                isLoading={loading}
                disabled={isLiveSession && (!sandboxAvailable || !selectedPlan)}
              >
                {isLiveSession ? 'Dispatch Order' : 'Dispatch (Demo)'}
              </Button>
            </div>
          </Card>

          {/* Desktop 1/3 Sticky Review Summary */}
          <Card className="hidden lg:block lg:col-span-4 lg:sticky lg:top-20 space-y-4">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] pb-3">
              <h2 className="font-sans text-[16px] font-semibold text-[#0A1633]">Order Summary</h2>
              <NetworkMark network={network} size="sm" />
            </div>

            <div className="space-y-2.5 text-[14px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#64748B]">Network</span>
                <span className="font-semibold text-[#0A1633]">{network}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#64748B]">Customer Phone</span>
                <span className="font-semibold tabular-nums text-[#0A1633]">{phone.trim() || 'Not entered'}</span>
              </div>
              <div className="flex items-start justify-between gap-2">
                <span className="text-[#64748B] shrink-0">Plan</span>
                <span className="font-semibold text-[#0A1633] text-right">{selectedPlan?.name || '—'}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#64748B]">Wholesale Cost</span>
                <span className="font-semibold tabular-nums text-[#0A1633]">{formatNaira(wholesalePrice)}</span>
              </div>
              {estMargin > 0 && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#64748B]">Est. Profit Margin</span>
                  <span className="font-semibold tabular-nums text-[#16A34A]">+{formatNaira(estMargin)}</span>
                </div>
              )}
            </div>

            <div className="border-t border-[#E5E7EB] pt-3 flex items-center justify-between">
              <span className="text-[13px] font-medium text-[#64748B]">Total Payable</span>
              <span className="text-[22px] font-bold tabular-nums text-[#071633]">{formatNaira(wholesalePrice)}</span>
            </div>

            <Button
              type="submit"
              variant="primary"
              size="lg"
              className="w-full h-12 rounded-[14px]"
              isLoading={loading}
              disabled={isLiveSession && (!sandboxAvailable || !selectedPlan)}
            >
              {isLiveSession ? 'Dispatch Wholesale Order' : 'Dispatch Wholesale Order (Demo)'}
            </Button>
          </Card>
        </form>
      )}

      <PinAuthorizeModal
        open={pinModalOpen}
        onClose={() => {
          setPinModalOpen(false);
          setPinError(null);
          setTransactionPin('');
        }}
        title="Confirm Wholesale Order"
        amountLabel={formatNaira(wholesalePrice)}
        summaryText={`${network} · ${selectedPlan?.name || 'Data'} · ${normalizeNigerianPhone(phone)}`}
        pin={transactionPin}
        onChangePin={(next) => {
          setTransactionPin(next);
          if (pinError) setPinError(null);
        }}
        onConfirm={() => void handleConfirmLiveVend()}
        loading={loading}
        error={pinError}
        warning={
          detectedNetwork && detectedNetwork !== network
            ? `⚠️ ${normalizeNigerianPhone(phone)} looks like ${detectedNetwork}, but ${network} is selected. Continue only if ported.`
            : null
        }
      />

      <ReceiptModal transaction={receiptTx} open={Boolean(receiptTx)} onClose={() => setReceiptTx(null)} />
    </div>
  );
}

export function ResellerCustomersPage() {
  const { state, currentUser, isLiveSession, addResellerCustomer } = useAppState();
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<ResellerCustomerFormValues>({
    resolver: zodResolver(resellerCustomerSchema),
    defaultValues: { preferredNetwork: 'MTN' },
  });

  if (isLiveSession) {
    return (
      <div className="space-y-4">
        <Card className="p-6">
          <EmptyState
            icon={<Users className="h-5 w-5" />}
            title="No 7-Day Activity Yet"
            description="Sub-customer directory management is not yet available on the live Laravel API."
          />
        </Card>
      </div>
    );
  }

  const customers = state.resellerCustomers.filter((c) => {
    if (c.resellerId !== currentUser?.id) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return c.fullName.toLowerCase().includes(q) || c.phone.includes(q);
  });

  const onAdd = (values: ResellerCustomerFormValues) => {
    addResellerCustomer({
      fullName: values.fullName,
      phone: values.phone,
      email: values.email || undefined,
      preferredNetwork: values.preferredNetwork,
    });
    toast.success(`${values.fullName} added to your sub-customer directory.`);
    setModalOpen(false);
    reset();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[#6B7280]">
          Store repeat buyers and speed up daily vending.
        </p>
        <Button variant="primary" onClick={() => setModalOpen(true)}>
          <Plus className="h-4 w-4" />
          Add Customer
        </Button>
      </div>

      <Card className="p-4">
        <div className="relative max-w-md">
          <Search className="h-4 w-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by customer name or phone..."
            className="pl-10"
          />
        </div>
      </Card>

      <Card className="overflow-hidden">
        {customers.length === 0 ? (
          <EmptyState
            icon={<Users className="h-5 w-5" />}
            title="No matching customers"
            description="Add frequent customers to save their numbers and preferred network."
            action={<Button onClick={() => setModalOpen(true)}>Add First Customer</Button>}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#E5EAF2] bg-[#F6F8FF] text-xs font-semibold text-[#64748B]">
                  <th className="py-3 px-4">Customer</th>
                  <th className="py-3 px-4">Phone Number</th>
                  <th className="py-3 px-4">Preferred Network</th>
                  <th className="py-3 px-4 text-right">Orders</th>
                  <th className="py-3 px-4 text-right">Cumulative Spend</th>
                  <th className="py-3 px-4">Last Activity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF2]/80">
                {customers.map((c) => (
                  <tr key={c.id} className="hover:bg-[#F6F8FF]/70 transition-colors">
                    <td className="py-3 px-4">
                      <p className="font-semibold text-[#111827]">{c.fullName}</p>
                      {c.email && <p className="text-xs text-[#64748B]">{c.email}</p>}
                    </td>
                    <td className="py-3 px-4 tabular-nums text-xs text-[#111827]">{c.phone}</td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2">
                        <NetworkMark network={c.preferredNetwork} size="sm" />
                        <span className="text-[#172033]">{c.preferredNetwork}</span>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums tabular-nums text-[#172033]">{c.totalOrders}</td>
                    <td className="py-3 px-4 text-right tabular-nums tabular-nums font-semibold text-[#111827]">
                      {formatNaira(c.totalSpent)}
                    </td>
                    <td className="py-3 px-4 tabular-nums text-xs text-[#64748B]">
                      {formatShortDate(c.lastOrderAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Add Sub-Customer">
        <form onSubmit={handleSubmit(onAdd)} className="space-y-4" noValidate>
          <div>
            <FieldLabel htmlFor="rc-name" required>Full Name</FieldLabel>
            <Input id="rc-name" placeholder="e.g. Bala Abdullahi" error={errors.fullName?.message} {...register('fullName')} />
            <FieldError message={errors.fullName?.message} />
          </div>
          <div>
            <FieldLabel htmlFor="rc-phone" required>Phone Number</FieldLabel>
            <Input id="rc-phone" placeholder="0803 111 2222" className="tabular-nums" error={errors.phone?.message} {...register('phone')} />
            <FieldError message={errors.phone?.message} />
          </div>
          <div>
            <FieldLabel htmlFor="rc-email">Email (Optional)</FieldLabel>
            <Input id="rc-email" type="email" placeholder="customer@example.com" error={errors.email?.message} {...register('email')} />
            <FieldError message={errors.email?.message} />
          </div>
          <div>
            <FieldLabel htmlFor="rc-net" required>Preferred Network</FieldLabel>
            <Select id="rc-net" {...register('preferredNetwork')}>
              <option value="MTN">MTN</option>
              <option value="Airtel">Airtel</option>
              <option value="Glo">Glo</option>
              <option value="9mobile">9mobile</option>
            </Select>
          </div>
          <div className="flex justify-end gap-2.5 pt-2">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" isLoading={isSubmitting}>
              Save Customer
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function ResellerCommissionsPage() {
  const { state, currentUser, isLiveSession, claimPendingCommissions } = useAppState();
  const [liveOverview, setLiveOverview] = useState<LiveResellerReferralOverview | null>(null);
  const [liveLoading, setLiveLoading] = useState(false);

  useEffect(() => {
    if (!isLiveSession) return;
    let active = true;
    setLiveLoading(true);
    void (async () => {
      const res = await apiRequest<{ success?: boolean; data?: LiveResellerReferralOverview }>(
        LARAVEL_API_ROUTES.REFERRALS.OVERVIEW,
        { method: 'GET' }
      );
      if (!active) return;
      setLiveLoading(false);
      if (res.ok && res.data?.data) {
        setLiveOverview(res.data.data);
      }
    })();
    return () => {
      active = false;
    };
  }, [isLiveSession]);

  if (isLiveSession) {
    const liveCommission =
      liveOverview !== null
        ? typeof liveOverview.total_commission_naira === 'number'
          ? liveOverview.total_commission_naira
          : koboToNaira(Number(liveOverview.total_commission_kobo ?? 0))
        : 0;
    const liveReferrals = liveOverview?.referrals ?? [];

    return (
      <div className="space-y-4">
        <p className="text-xs text-[#6B7280]">
          Track your referral commission earnings and payouts.
        </p>

        {(liveCommission > 0 || (liveOverview && typeof liveOverview.commission_percent === 'number')) && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {liveCommission > 0 && (
              <StatCard
                label="Total Commissions Earned"
                value={liveLoading && !liveOverview ? 'Loading...' : formatNaira(liveCommission)}
              />
            )}
            {liveOverview && typeof liveOverview.commission_percent === 'number' && (
              <StatCard
                label="Commission Rate"
                value={<span className="text-[#0B3CFF]">{liveOverview.commission_percent}%</span>}
              />
            )}
          </div>
        )}

        <Card className="overflow-hidden">
          {liveLoading && !liveOverview ? (
            <div className="p-8 text-center text-sm text-[#64748B]">Loading commissions...</div>
          ) : liveReferrals.length === 0 ? (
            <EmptyState
              icon={<Award className="h-5 w-5" />}
              title="No Commission Records Yet"
              description="Referral commissions will appear here once referred accounts transact."
            />
          ) : (
            <>
              <div className="md:hidden divide-y divide-[#E5EAF2]/80">
                {liveReferrals.map((r) => (
                  <div key={r.id} className="p-4 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-sans text-[15px] font-semibold text-[#0A1633] truncate">{r.full_name}</p>
                      <p className="text-[12px] tabular-nums text-[#64748B] mt-0.5">
                        {r.created_at ? formatDateTime(r.created_at) : '—'}
                      </p>
                    </div>
                    <Badge status={r.status} />
                  </div>
                ))}
              </div>
              <div className="hidden md:block overflow-x-auto max-h-[540px]">
                <table className="w-full text-left border-collapse text-sm">
                  <thead className="sticky top-0 z-10 bg-[#F6F8FF]">
                    <tr className="border-b border-[#E5EAF2] text-xs font-semibold text-[#64748B]">
                      <th className="py-3 px-4">Referred Account</th>
                      <th className="py-3 px-4">Joined</th>
                      <th className="py-3 px-4">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5EAF2]/80">
                    {liveReferrals.map((r) => (
                      <tr key={r.id} className="hover:bg-[#F6F8FF]/70 transition-colors">
                        <td className="py-3 px-4 font-semibold text-[#111827]">{r.full_name}</td>
                        <td className="py-3 px-4 tabular-nums text-xs text-[#64748B]">
                          {r.created_at ? formatDateTime(r.created_at) : '—'}
                        </td>
                        <td className="py-3 px-4">
                          <Badge status={r.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>
      </div>
    );
  }

  const list = state.commissions.filter((c) => c.userId === currentUser?.id);
  const totalEarned = list.reduce((s, c) => s + c.amount, 0);
  const pending = list.filter((c) => c.status === 'Pending').reduce((s, c) => s + c.amount, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[#6B7280]">
          Track sub-agent overrides and pending commissions.
        </p>
        <Button
          variant="primary"
          disabled={pending <= 0}
          onClick={() => {
            const res = claimPendingCommissions();
            if (res.ok) toast.success(`Credited ${formatNaira(res.amount)} to demo wallet.`);
            else toast.info(res.error || 'Nothing pending.');
          }}
        >
          <Award className="h-4 w-4" />
          Payout {formatNaira(pending)} to Wallet
        </Button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard label="Total Earned (Demo)" value={formatNaira(totalEarned)} />
        <StatCard
          label="Available for Payout"
          value={<span className="text-[#16A34A]">{formatNaira(pending)}</span>}
        />
        <StatCard
          label="Commission Rate"
          value={<span className="text-[#0B3CFF]">{state.settings.referralCommissionPercent}%</span>}
        />
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-[#E5EAF2] bg-[#F6F8FF] text-xs font-semibold text-[#64748B]">
                <th className="py-3 px-4">Commission Source</th>
                <th className="py-3 px-4">Referred Agent</th>
                <th className="py-3 px-4 text-right">Amount</th>
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5EAF2]/80">
              {list.map((c) => (
                <tr key={c.id} className="hover:bg-[#F6F8FF]/70 transition-colors">
                  <td className="py-3 px-4 font-semibold text-[#111827]">{c.source}</td>
                  <td className="py-3 px-4 text-[#64748B]">{c.referredUser}</td>
                  <td className="py-3 px-4 text-right tabular-nums font-semibold text-[#16A34A]">
                    +{formatNaira(c.amount)}
                  </td>
                  <td className="py-3 px-4 tabular-nums text-xs text-[#64748B]">{formatDateTime(c.createdAt)}</td>
                  <td className="py-3 px-4">
                    <Badge status={c.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

export function ResellerPricingPage() {
  const { state, currentUser, isLiveSession } = useAppState();
  const [netFilter, setNetFilter] = useState<'ALL' | NetworkId>('ALL');
  const [livePlans, setLivePlans] = useState<DataPlan[]>([]);
  const [liveLoading, setLiveLoading] = useState(false);
  const activeTier: ResellerLevel = currentUser?.resellerLevel || 'Premium Agent';

  useEffect(() => {
    if (!isLiveSession) return;
    let active = true;
    setLiveLoading(true);
    void (async () => {
      const res = await apiRequest<unknown>(LARAVEL_API_ROUTES.VTU.DATA_PLANS, { method: 'GET' });
      if (!active) return;
      setLiveLoading(false);
      if (res.ok) {
        setLivePlans(mapLiveResellerPlans(res.data).plans);
      }
    })();
    return () => {
      active = false;
    };
  }, [isLiveSession]);

  const sourcePlans = isLiveSession ? livePlans : state.dataPlans;
  const plans = sourcePlans.filter(
    (p) => p.active && (netFilter === 'ALL' || p.network === netFilter)
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[#6B7280]">
          {isLiveSession
            ? `Active tier: ${activeTier}. Compare retail, wholesale, and margin.`
            : `Active tier: ${activeTier}. Compare margins across reseller levels.`}
        </p>
        <div className="inline-flex flex-wrap max-w-full p-1 bg-white border border-[#E5E7EB] rounded-[12px] gap-0.5">
          {(['ALL', 'MTN', 'Airtel', 'Glo', '9mobile'] as const).map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setNetFilter(n)}
              className={cn(
                'px-3 py-1.5 text-xs font-semibold rounded-[8px] cursor-pointer transition-colors',
                netFilter === n
                  ? 'bg-[#0B3CFF] text-white'
                  : 'text-[#6B7280] hover:text-[#111827] hover:bg-[#F6F8FF]'
              )}
            >
              {n === 'ALL' ? 'All' : n}
            </button>
          ))}
        </div>
      </div>

      <Card className="overflow-hidden">
        {isLiveSession && liveLoading && plans.length === 0 ? (
          <div className="p-8 text-center text-sm text-[#64748B]">Loading wholesale tariffs...</div>
        ) : plans.length === 0 ? (
          <EmptyState title="No Plans Available" description="No active data plans match this network filter." />
        ) : (
        <>
        <div className="md:hidden divide-y divide-[#E5EAF2]/80">
          {plans.map((p) => {
            const margin = p.customerPrice - p.resellerPrices[activeTier];
            return (
              <div key={p.id} className="p-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-sans text-[15px] font-semibold text-[#0A1633] truncate">{p.name}</p>
                  <p className="text-[12px] text-[#64748B] mt-0.5">
                    {p.category} · {p.validityLabel} · Retail {formatNaira(p.customerPrice)}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="tabular-nums text-[15px] font-bold text-[#0B3CFF]">
                    {formatNaira(p.resellerPrices[activeTier])}
                  </p>
                  {margin > 0 && (
                    <p className="tabular-nums text-[12px] font-semibold text-[#16A34A]">
                      +{formatNaira(margin)}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <div className="hidden md:block overflow-x-auto max-h-[600px]">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 z-10 bg-[#F6F8FF]">
              <tr className="border-b border-[#E5EAF2] text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                <th className="py-2.5 px-3">Plan</th>
                <th className="py-2.5 px-3 text-right">Retail</th>
                {isLiveSession ? (
                  <th className="py-2.5 px-3 text-right">Your Wholesale ({activeTier})</th>
                ) : (
                  <>
                    <th className="py-2.5 px-3 text-right">Standard</th>
                    <th className="py-2.5 px-3 text-right">Agent</th>
                    <th className="py-2.5 px-3 text-right">Premium Agent</th>
                    <th className="py-2.5 px-3 text-right">Enterprise</th>
                  </>
                )}
                <th className="py-2.5 px-3 text-right">Your Margin</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5EAF2]/80">
              {plans.map((p) => {
                const margin = p.customerPrice - p.resellerPrices[activeTier];
                return (
                  <tr key={p.id} className="hover:bg-[#F6F8FF]/70 transition-colors">
                    <td className="py-3 px-4">
                      <p className="font-semibold text-[#111827]">{p.name}</p>
                      <p className="text-xs text-[#64748B]">{p.category} · {p.validityLabel}</p>
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums text-[#64748B]">
                      {formatNaira(p.customerPrice)}
                    </td>
                    {isLiveSession ? (
                      <td className="py-3 px-4 text-right tabular-nums font-semibold text-[#0B3CFF]">
                        {formatNaira(p.resellerPrices[activeTier])}
                      </td>
                    ) : (
                      <>
                        <td className="py-3 px-4 text-right tabular-nums text-[#172033]">
                          {formatNaira(p.resellerPrices.Standard)}
                        </td>
                        <td className="py-3 px-4 text-right tabular-nums text-[#172033]">
                          {formatNaira(p.resellerPrices.Agent)}
                        </td>
                        <td className="py-3 px-4 text-right tabular-nums font-semibold text-[#0B3CFF]">
                          {formatNaira(p.resellerPrices['Premium Agent'])}
                        </td>
                        <td className="py-3 px-4 text-right tabular-nums font-semibold text-[#111827]">
                          {formatNaira(p.resellerPrices.Enterprise)}
                        </td>
                      </>
                    )}
                    <td className="py-3 px-4 text-right tabular-nums font-bold text-[#16A34A]">
                      +{formatNaira(margin)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        </>
        )}
      </Card>
    </div>
  );
}

export function ResellerApiDocsPage() {
  const samplePayload = JSON.stringify(
    {
      network: 'MTN',
      plan_code: 'mtn-sme-1gb',
      recipient_phone: '08034567891',
      idempotency_key: 'dds_ord_90418274',
      webhook_url: 'https://partner.example.ng/webhooks/vtu',
    },
    null,
    2
  );

  const sampleResponse = JSON.stringify(
    {
      status: 'pending_provider_confirmation',
      reference: 'SP-9K2L1M-4410',
      charged_amount_ngn: 275,
      currency: 'NGN',
      environment: 'sandbox',
    },
    null,
    2
  );

  const copySnippet = (text: string, label: string) => {
    navigator.clipboard?.writeText(text);
    toast.success(`${label} copied.`);
  };

  return (
    <div className="max-w-4xl space-y-4">
      <p className="text-xs text-[#6B7280]">
        Reference specification for Premium Agent and Enterprise partners preparing server-to-server VTU integrations.
      </p>

      <DemoNotice
        title="API Key Issuance — Coming Soon"
        message="Partner REST API keys are not yet issued from this portal. Endpoints shown below are planned v1 specifications."
      />

      <Card className="p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Code2 className="h-5 w-5 text-[#0B3CFF]" />
          <h3 className="font-display text-base font-bold text-[#111827]">Core Endpoints (Planned v1)</h3>
        </div>
        <div className="divide-y divide-[#E5EAF2] text-sm tabular-nums">
          {[
            ['GET', '/v1/wallet/balance', 'Fetch server-authoritative wallet balance'],
            ['GET', '/v1/catalog/data-plans', 'List active MTN, Airtel, Glo, and 9mobile bundles & tier tariffs'],
            ['POST', '/v1/orders/data', 'Submit idempotent data bundle purchase'],
            ['POST', '/v1/orders/airtime', 'Submit VTU airtime recharge order'],
            ['GET', '/v1/orders/:reference', 'Query verified provider fulfillment status'],
          ].map(([method, path, desc]) => (
            <div key={path} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <span className={cn('text-xs font-bold', method === 'POST' ? 'text-[#0B3CFF]' : 'text-[#16A34A]')}>
                  {method}
                </span>
                <span className="text-[#111827]">{path}</span>
              </div>
              <span className="font-sans text-xs text-[#64748B]">{desc}</span>
            </div>
          ))}
        </div>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="font-display font-bold text-sm text-[#111827]">Sample Request Payload</h4>
            <button
              type="button"
              onClick={() => copySnippet(samplePayload, 'Request JSON')}
              className="text-xs font-semibold text-[#0B3CFF] inline-flex items-center gap-1 cursor-pointer hover:underline"
            >
              <Copy className="h-3.5 w-3.5" /> Copy
            </button>
          </div>
          <pre className="p-4 rounded-xl bg-[#111827] text-slate-100 text-xs font-mono overflow-x-auto leading-relaxed">
            {samplePayload}
          </pre>
        </Card>

        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="font-display font-bold text-sm text-[#111827]">Sample Response</h4>
            <button
              type="button"
              onClick={() => copySnippet(sampleResponse, 'Response JSON')}
              className="text-xs font-semibold text-[#0B3CFF] inline-flex items-center gap-1 cursor-pointer hover:underline"
            >
              <Copy className="h-3.5 w-3.5" /> Copy
            </button>
          </div>
          <pre className="p-4 rounded-[12px] bg-[#071633] text-slate-100 text-xs font-mono overflow-x-auto leading-relaxed">
            {sampleResponse}
          </pre>
        </Card>
      </div>

      <Card className="p-5 flex items-start gap-3 text-xs text-[#64748B]">
        <ShieldCheck className="h-5 w-5 text-[#16A34A] shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          <strong className="text-[#111827]">Production Verification Standard:</strong> Orders are never reported as permanently
          successful until the upstream Nigerian VTU provider returns a verified delivery receipt or
          webhook callback. Failed orders automatically trigger atomic ledger reversals.
        </p>
      </Card>
    </div>
  );
}
