import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Bell,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  GraduationCap,
  HelpCircle,
  Plus,
  Receipt,
  Smartphone,
  TrendingUp,
  Tv,
  Wallet,
  Wifi,
  Zap,
} from 'lucide-react';
import { useAppState } from '../../contexts/AppStateContext';
import { apiRequest, getStoredWebAuthToken, LARAVEL_API_ROUTES } from '../../services/apiClient';
import { toast } from '../../services/notify';
import type { DataPlan, DataPlanCategory, NetworkId, Transaction, TransactionStatus } from '../../types';
import { formatDateTime, formatNaira, koboToNaira } from '../../utils/formatters';
import {
  extractLastRepeatableTx,
  readFavoritePlans,
  removeFavoritePlanRef,
  toggleFavoritePlanRef,
  type FavoritePlanRef,
} from '../../utils/smartBuy';
import { DemoNotice, NetworkMark, ReceiptModal } from '../../components/common/BrandAndNetwork';
import {
  FavoritePlansStrip,
  PlanFinderCard,
  RepeatLastPurchaseCard,
} from '../../components/common/SmartBuyWidgets';
import {
  EmptyState as SmartEmptyState,
  ErrorState,
  PageSkeleton,
} from '../../components/common/StateFeedback';
import {
  Card,
  DS_ICON_STROKE,
  EmptyState,
  MoneyText,
  TransactionRow,
} from '../../design-system';
import {
  Button,
  FieldLabel,
  Input,
  Modal,
} from '../../components/ui/primitives';

interface LiveWalletTxRow {
  id: string;
  reference: string;
  direction: string;
  source: string;
  amount_kobo: number;
  status: string;
  description?: string | null;
  created_at: string;
}

function normalizeLiveTxStatus(raw: string): TransactionStatus {
  const lower = raw.trim().toLowerCase();
  if (lower === 'successful' || lower === 'approved' || lower === 'success') return 'Successful';
  if (lower === 'pending' || lower === 'processing') return 'Pending';
  if (lower === 'reversed') return 'Reversed';
  return 'Failed';
}

function classifyLiveService(direction: string, source: string): Transaction['service'] {
  if (direction.trim().toLowerCase() === 'credit') {
    return 'Wallet Funding';
  }
  const src = source.trim().toLowerCase();
  if (src.includes('data')) return 'Data';
  if (src.includes('airtime')) return 'Airtime';
  if (src.includes('electricity')) return 'Electricity';
  if (src.includes('cable')) return 'Cable TV';
  if (src.includes('education') || src.includes('pin')) return 'Education PIN';
  return 'Wallet Funding';
}

function mapLiveLedgerRowToTransaction(
  row: LiveWalletTxRow,
  userId: string,
  userName: string,
  userRole: Transaction['userRole']
): Transaction {
  const direction = String(row.direction || '').toLowerCase();
  const source = String(row.source || '');
  const service = classifyLiveService(direction, source);
  const amountNaira = koboToNaira(Number(row.amount_kobo ?? 0));
  const isCredit = direction === 'credit';

  return {
    id: String(row.id || row.reference),
    reference: String(row.reference || ''),
    userId,
    userName,
    userRole,
    service,
    provider: isCredit ? 'Wallet Deposit' : service,
    recipient: isCredit ? 'Wallet Credit' : 'Purchase',
    planName:
      (row.description && row.description.trim()) ||
      (isCredit ? 'Wallet Deposit' : `${service} Purchase`),
    amount: amountNaira,
    fee: 0,
    totalCost: amountNaira,
    status: normalizeLiveTxStatus(String(row.status || '')),
    createdAt: row.created_at || new Date().toISOString(),
    isDemo: false,
    metadata: {
      paymentMethod: isCredit ? 'Credit' : 'Debit',
    },
  };
}

export function CustomerOverviewPage() {
  const { state, currentUser, isLiveSession, refreshLaravelWalletBalance, updateUserProfile } = useAppState();
  const [selectedTx, setSelectedTx] = useState<Transaction | null>(null);
  const [hideBalance, setHideBalance] = useState(false);
  const [depositAccount, setDepositAccount] = useState<{
    account_number?: string;
    bank_name?: string;
  } | null>(null);
  const [dvaConfigured, setDvaConfigured] = useState(false);
  const [dvaRequiresIdentity, setDvaRequiresIdentity] = useState(false);
  const [dvaAssignmentStatus, setDvaAssignmentStatus] = useState<string>('not_requested');
  const [setupModalOpen, setSetupModalOpen] = useState(false);
  const [setupDismissed, setSetupDismissed] = useState(false);
  const [setupPin, setSetupPin] = useState('');
  const [setupPinConfirm, setSetupPinConfirm] = useState('');
  const [setupPinSaving, setSetupPinSaving] = useState(false);
  const [setupPinError, setSetupPinError] = useState('');
  const [dvaBvn, setDvaBvn] = useState('');
  const [dvaBankCode, setDvaBankCode] = useState('');
  const [dvaAccountNumber, setDvaAccountNumber] = useState('');
  const [dvaAssigning, setDvaAssigning] = useState(false);
  const [dvaError, setDvaError] = useState('');
  const [savedBeneficiaries, setSavedBeneficiaries] = useState<
    Array<{ id: string; label?: string; service_type?: string; recipient?: string; network?: string | null }>
  >([]);
  const [liveLedgerRows, setLiveLedgerRows] = useState<LiveWalletTxRow[]>([]);
  const [liveTxLoading, setLiveTxLoading] = useState(false);
  const [liveTxError, setLiveTxError] = useState<string | null>(null);
  const [liveDataPlans, setLiveDataPlans] = useState<DataPlan[]>([]);
  const [favoritePlans, setFavoritePlans] = useState<FavoritePlanRef[]>(() => readFavoritePlans());
  const [reloadTick, setReloadTick] = useState(0);

  const hasLiveToken = Boolean(isLiveSession && getStoredWebAuthToken());

  useEffect(() => {
    if (!hasLiveToken) return;
    let active = true;
    setLiveTxLoading(true);
    setLiveTxError(null);
    void (async () => {
      try {
        const [acctRes, benRes, txRes, plansRes] = await Promise.all([
          apiRequest<{
            data?: {
              configured?: boolean;
              requires_identity?: boolean;
              assignment_status?: string;
              virtual_account?: {
                account_number?: string;
                bank_name?: string;
                status?: string;
              } | null;
            };
            account?: { account_number?: string; bank_name?: string } | null;
          }>(LARAVEL_API_ROUTES.WALLET.DEPOSIT_ACCOUNT, { method: 'GET', cacheTtlMs: 45_000 }),
          apiRequest<{
            items?: Array<{
              id: string;
              label?: string;
              service_type?: string;
              recipient?: string;
              network?: string | null;
            }>;
          }>(LARAVEL_API_ROUTES.BENEFICIARIES.LIST, { method: 'GET', cacheTtlMs: 45_000 }),
          apiRequest<{
            data?: { data?: LiveWalletTxRow[] } | LiveWalletTxRow[];
          }>(`${LARAVEL_API_ROUTES.WALLET.TRANSACTIONS}?per_page=50`, { method: 'GET', cacheTtlMs: 15_000 }),
          apiRequest<unknown>(LARAVEL_API_ROUTES.VTU.DATA_PLANS, { method: 'GET', cacheTtlMs: 45_000 }),
          refreshLaravelWalletBalance(),
        ]);
        if (!active) return;
        if (plansRes.ok && plansRes.data && typeof plansRes.data === 'object') {
          const root = plansRes.data as Record<string, unknown>;
          const inner = root.data && typeof root.data === 'object' ? (root.data as Record<string, unknown>) : root;
          const rawList = Array.isArray(inner.data_plans)
            ? inner.data_plans
            : Array.isArray(inner.plans)
              ? inner.plans
              : Array.isArray(inner.products)
                ? inner.products
                : Array.isArray(inner.data)
                  ? inner.data
                  : [];
          const mapped: DataPlan[] = [];
          for (const raw of rawList) {
            if (!raw || typeof raw !== 'object') continue;
            const r = raw as Record<string, unknown>;
            const netRaw = String(r.network || '').toUpperCase();
            const network: NetworkId =
              netRaw === 'AIRTEL' ? 'Airtel' : netRaw === 'GLO' ? 'Glo' : netRaw === '9MOBILE' ? '9mobile' : 'MTN';
            const priceKobo = Number(r.total_price_kobo ?? r.price_kobo ?? 0);
            const priceNaira = priceKobo > 0 ? koboToNaira(priceKobo) : Number(r.price ?? 0);
            if (!r.id || priceNaira <= 0 || r.active === false) continue;
            const name = String(r.name || '');
            const allowanceLabel = String(r.allowance_label || name);
            const validityDays = Number(r.validity_days ?? 0);
            const validityLabel =
              validityDays > 0 ? `${validityDays} ${validityDays === 1 ? 'Day' : 'Days'}` : String(r.validity_label || '30 Days');
            mapped.push({
              id: String(r.id),
              network,
              category: (String(r.category || 'SME') as DataPlanCategory),
              name,
              allowanceLabel,
              sizeGb: 0,
              validityDays: Number.isFinite(validityDays) ? validityDays : 0,
              validityLabel,
              customerPrice: priceNaira,
              resellerPrices: {
                Standard: priceNaira,
                Agent: priceNaira,
                'Premium Agent': priceNaira,
                Enterprise: priceNaira,
              },
              active: true,
              description: String(r.description || ''),
            });
          }
          setLiveDataPlans(mapped);
        }
        const liveAcct = acctRes.data?.data?.virtual_account ?? acctRes.data?.account ?? null;
        const isActiveAcct =
          acctRes.ok &&
          liveAcct !== null &&
          Boolean(liveAcct.account_number) &&
          (!('status' in liveAcct) || !liveAcct.status || liveAcct.status === 'active');
        if (isActiveAcct && liveAcct) {
          setDepositAccount(liveAcct);
          setDvaAssignmentStatus('active');
        } else {
          setDepositAccount(null);
          setDvaAssignmentStatus(acctRes.data?.data?.assignment_status || 'not_requested');
        }
        const canDva = acctRes.ok && acctRes.data?.data?.configured === true;
        setDvaConfigured(canDva);
        setDvaRequiresIdentity(acctRes.data?.data?.requires_identity === true);

        const needsPin = currentUser ? !currentUser.transactionPinSet : false;
        const needsDva =
          canDva &&
          !isActiveAcct &&
          acctRes.data?.data?.assignment_status !== 'pending';
        if (!setupDismissed && (needsPin || needsDva)) {
          setSetupModalOpen(true);
        }
        if (benRes.ok && Array.isArray(benRes.data?.items)) {
          setSavedBeneficiaries(benRes.data.items.slice(0, 6));
        }
        if (txRes.ok) {
          const payloadData = txRes.data?.data;
          const rows = Array.isArray(payloadData)
            ? payloadData
            : Array.isArray(payloadData?.data)
            ? payloadData.data
            : [];
          setLiveLedgerRows(rows);
        } else {
          setLiveTxError(txRes.error || 'Unable to load wallet activity.');
        }
      } finally {
        if (active) setLiveTxLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [hasLiveToken, reloadTick]);

  const copyText = (value: string, label: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(value).then(() => {
        toast.success(`${label} copied to clipboard.`);
      });
    }
  };

  const handleSetupSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSetupPinError('');
    const cleanPin = setupPin.trim();
    const cleanConfirm = setupPinConfirm.trim();
    if (!/^\d{4}$/.test(cleanPin)) {
      setSetupPinError('Enter a 4-digit numeric PIN.');
      return;
    }
    if (cleanPin !== cleanConfirm) {
      setSetupPinError('PIN confirmation does not match.');
      return;
    }
    setSetupPinSaving(true);
    try {
      const res = await apiRequest<{ success?: boolean; message?: string }>(
        LARAVEL_API_ROUTES.AUTH.TRANSACTION_PIN,
        {
          method: 'POST',
          body: JSON.stringify({
            pin: cleanPin,
            pin_confirmation: cleanConfirm,
          }),
        }
      );
      if (!res.ok) {
        setSetupPinError(res.error || 'Unable to save Transaction PIN.');
        return;
      }
      updateUserProfile({ transactionPinSet: true });
      setSetupPin('');
      setSetupPinConfirm('');
      toast.success('4-digit Transaction PIN saved.');
    } finally {
      setSetupPinSaving(false);
    }
  };

  const handleSetupGenerateDva = async () => {
    if (dvaAssigning) return;
    setDvaError('');
    if (dvaRequiresIdentity) {
      if (!/^\d{11}$/.test(dvaBvn.trim())) {
        setDvaError('Enter a valid 11-digit BVN.');
        return;
      }
      if (!dvaBankCode.trim() || !/^\d{10}$/.test(dvaAccountNumber.trim())) {
        setDvaError('Enter a valid bank code and 10-digit account number.');
        return;
      }
    }
    setDvaAssigning(true);
    try {
      const res = await apiRequest<{
        data?: {
          assignment_status?: string;
          virtual_account?: { account_number?: string; bank_name?: string; status?: string } | null;
        };
      }>(LARAVEL_API_ROUTES.WALLET.DEPOSIT_ACCOUNT, {
        method: 'POST',
        body: JSON.stringify(
          dvaRequiresIdentity
            ? {
                bvn: dvaBvn.trim(),
                bank_code: dvaBankCode.trim(),
                account_number: dvaAccountNumber.trim(),
              }
            : {}
        ),
      });
      if (!res.ok) {
        setDvaError(res.error || 'Unable to generate bank account.');
        return;
      }
      const acct = res.data?.data?.virtual_account ?? null;
      if (acct?.account_number) {
        setDepositAccount(acct);
        setDvaAssignmentStatus('active');
        toast.success('Dedicated bank account generated!');
      } else {
        setDvaAssignmentStatus(res.data?.data?.assignment_status || 'pending');
        toast.info('Your dedicated bank account is being provisioned.');
      }
    } finally {
      setDvaAssigning(false);
    }
  };

  const userTransactions = isLiveSession
    ? liveLedgerRows.map((row) =>
        mapLiveLedgerRowToTransaction(
          row,
          currentUser?.id || '',
          currentUser?.fullName || 'Customer',
          currentUser?.role || 'customer'
        )
      )
    : state.transactions.filter((t) => t.userId === currentUser?.id);
  const liveTotalSpending = liveLedgerRows.reduce((sum, row) => {
    if (
      String(row.direction || '').toLowerCase() === 'debit' &&
      normalizeLiveTxStatus(String(row.status || '')) === 'Successful'
    ) {
      return sum + koboToNaira(Number(row.amount_kobo ?? 0));
    }
    return sum;
  }, 0);
  const totalSpendingDisplay = isLiveSession ? liveTotalSpending : (currentUser?.totalSpending ?? 0);
  const spendingSummary = userTransactions.reduce(
    (acc, tx) => {
      if (tx.status !== 'Successful' || tx.service === 'Wallet Funding') return acc;
      acc.orders += 1;
      const svc = tx.service.toLowerCase();
      if (svc.includes('data')) {
        acc.data += tx.totalCost;
      } else if (svc.includes('airtime')) {
        acc.airtime += tx.totalCost;
      } else {
        acc.bills += tx.totalCost;
      }
      return acc;
    },
    { data: 0, airtime: 0, bills: 0, orders: 0 },
  );
  const userTickets = isLiveSession ? [] : state.tickets.filter((t) => t.userId === currentUser?.id);
  const openTickets = isLiveSession
    ? null
    : userTickets.filter((t) => t.status === 'Open' || t.status === 'In Progress').length;
  const successfulCount = userTransactions.filter((t) => t.status === 'Successful').length;
  const pendingCount = userTransactions.filter((t) => t.status === 'Pending').length;
  const recentTransactions = userTransactions.slice(0, 5);

  const smartBuyPlans = isLiveSession ? liveDataPlans : state.dataPlans;
  const smartBuyNetworks = useMemo<NetworkId[]>(() => {
    const active = new Set<NetworkId>();
    for (const p of smartBuyPlans) {
      if (p.active) active.add(p.network);
    }
    const ordered = (['MTN', 'Airtel', 'Glo', '9mobile'] as NetworkId[]).filter((n) => active.has(n));
    return ordered.length > 0 ? ordered : ['MTN', 'Airtel', 'Glo', '9mobile'];
  }, [smartBuyPlans]);
  const lastRepeatable = useMemo(
    () => extractLastRepeatableTx(userTransactions),
    [userTransactions]
  );
  const firstName = currentUser?.fullName.split(' ')[0] || 'Customer';

  return (
    <div className="w-full space-y-5">
      {!isLiveSession && (
        <DemoNotice
          compact
          message="Demo mode: wallet balances and purchases are simulated locally."
        />
      )}

      {isLiveSession && currentUser && !currentUser.emailVerified && (
        <div className="rounded-[12px] border border-[#BFDBFE] bg-[#EAF0FF] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#111827]">
          <span>Verify your email with your 6-digit OTP code.</span>
          <Link
            to="/verify-email"
            className="inline-flex items-center rounded-[8px] bg-[#0B3CFF] hover:bg-[#0930CC] text-white font-semibold px-3 py-1.5 transition-colors shrink-0"
          >
            Verify Email
          </Link>
        </div>
      )}

      {/* 1. Header: Avatar/Initial + Hi, {firstName} + Notification Bell */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-10 w-10 rounded-full bg-[#EAF0FF] border border-[#BFDBFE] text-[#0B3CFF] font-bold text-[15px] flex items-center justify-center shrink-0">
            {firstName.charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0">
            <p className="font-sans text-[16px] font-semibold text-[#071633] truncate">
              Hi, {firstName}
            </p>
          </div>
        </div>
        <Link
          to="/dashboard/notifications"
          className="h-10 w-10 rounded-[14px] bg-white border border-[#E5E7EB] hover:bg-[#F6F8FF] flex items-center justify-center text-[#071633] transition-colors shrink-0"
          aria-label="Notifications"
        >
          <Bell className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
        </Link>
      </div>

      {/* 2. Flagship Unified Wallet + Dedicated Bank Account Card (#071633) */}
      <div className="rounded-[20px] bg-[#071633] text-white p-5 sm:p-6">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-center">
          <div className="md:col-span-7 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[12px] text-slate-300 font-medium flex items-center gap-1.5">
                <Wallet className="h-3.5 w-3.5 text-[#00C2FF]" strokeWidth={DS_ICON_STROKE} />
                <span>Wallet Balance</span>
              </p>
              <button
                type="button"
                onClick={() => setHideBalance((v) => !v)}
                className="h-8 w-8 rounded-[10px] bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer transition-colors"
                aria-label={hideBalance ? 'Show wallet balance' : 'Hide wallet balance'}
              >
                {hideBalance ? (
                  <Eye className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
                ) : (
                  <EyeOff className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
                )}
              </button>
            </div>

            <p className="font-sans font-bold text-[32px] sm:text-[36px] leading-tight tabular-nums tracking-tight text-white">
              {hideBalance ? '₦••••' : <MoneyText amountNaira={currentUser?.walletBalance ?? 0} />}
            </p>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <Link
                to="/dashboard/wallet"
                className="inline-flex items-center justify-center gap-2 rounded-[14px] bg-[#00C2FF] hover:bg-[#00A8E0] text-[#071633] font-semibold text-[14px] h-11 px-5 transition-colors"
              >
                <Plus className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
                <span>Fund Wallet</span>
              </Link>
              <Link
                to="/dashboard/transactions"
                className="inline-flex items-center justify-center gap-1.5 rounded-[14px] bg-white/10 hover:bg-white/15 text-white font-semibold text-[14px] h-11 px-4 transition-colors"
              >
                <span>History</span>
                <ArrowRight className="h-3.5 w-3.5" strokeWidth={DS_ICON_STROKE} />
              </Link>
            </div>
          </div>

          {/* Integrated Virtual Account Panel */}
          <div className="md:col-span-5 md:border-l md:border-white/10 md:pl-5 pt-4 md:pt-0 border-t border-white/10 md:border-t-0">
            {depositAccount?.account_number ? (
              <div className="space-y-2.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Instant Bank Transfer
                </p>
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[12px] text-slate-300 truncate">
                      {depositAccount.bank_name || 'Dedicated Bank Account'}
                    </p>
                    <p className="text-[20px] font-bold tabular-nums tracking-wide text-white mt-0.5">
                      {depositAccount.account_number}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText(depositAccount.account_number!, 'Account number')}
                    className="h-9 px-3 rounded-[12px] bg-white/10 hover:bg-white/20 text-[#00C2FF] text-[12px] font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
                  >
                    <Copy className="h-3.5 w-3.5" strokeWidth={DS_ICON_STROKE} />
                    <span>Copy</span>
                  </button>
                </div>
                <p className="text-[11px] text-slate-400">
                  Transfer any amount — credits your wallet automatically.
                </p>
              </div>
            ) : isLiveSession && dvaConfigured ? (
              <div className="space-y-2.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Dedicated Account
                </p>
                <p className="text-[13px] text-slate-300 leading-snug">
                  Generate a dedicated bank account number for instant automatic deposits.
                </p>
                <button
                  type="button"
                  onClick={() => setSetupModalOpen(true)}
                  className="inline-flex items-center justify-center rounded-[12px] bg-white/10 hover:bg-white/20 text-[#00C2FF] text-[13px] font-semibold h-10 px-4 transition-colors cursor-pointer"
                >
                  Generate Account Number
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Wallet Funding
                </p>
                <p className="text-[13px] text-slate-300 leading-snug">
                  Fund instantly via bank transfer or card from your Wallet page.
                </p>
                <Link
                  to="/dashboard/wallet"
                  className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#00C2FF] hover:underline"
                >
                  <span>Open Wallet</span>
                  <ArrowRight className="h-3.5 w-3.5" strokeWidth={DS_ICON_STROKE} />
                </Link>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 3. Single Unified Service Rail (Zero Duplication) */}
      <Card className="p-3 sm:p-4">
        <div className="grid grid-cols-4 sm:grid-cols-6 gap-1.5 sm:gap-2">
          {[
            { to: '/dashboard/buy-data', label: 'Data', icon: Wifi },
            { to: '/dashboard/buy-airtime', label: 'Airtime', icon: Smartphone },
            { to: '/dashboard/pay-bills?tab=electricity', label: 'Electricity', icon: Zap },
            { to: '/dashboard/pay-bills?tab=cable', label: 'Cable TV', icon: Tv },
            { to: '/dashboard/pay-bills?tab=education', label: 'Exam PINs', icon: GraduationCap },
            { to: '/dashboard/support', label: 'Support', icon: HelpCircle },
          ].map((svc) => {
            const Icon = svc.icon;
            return (
              <Link
                key={svc.label}
                to={svc.to}
                className="flex flex-col items-center justify-center gap-1.5 py-2.5 px-1 sm:px-2 rounded-[14px] hover:bg-[#F6F8FF] transition-colors group"
              >
                <div className="h-11 w-11 rounded-[14px] bg-[#EAF0FF] group-hover:bg-[#0B3CFF] text-[#0B3CFF] group-hover:text-white flex items-center justify-center transition-colors shrink-0">
                  <Icon className="h-5 w-5" strokeWidth={DS_ICON_STROKE} />
                </div>
                <span className="text-[12px] sm:text-[13px] font-semibold text-[#0A1633] text-center leading-tight line-clamp-2 w-full">
                  {svc.label}
                </span>
              </Link>
            );
          })}
        </div>
      </Card>

      {/* 4. Main Workspace Grid: Left 7/12 Smart Buy & Saved | Right 5/12 Buy Again & Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-7 space-y-4">
          {smartBuyPlans.length > 0 && (
            <PlanFinderCard
              plans={smartBuyPlans}
              availableNetworks={smartBuyNetworks}
              favorites={favoritePlans}
              onToggleFavorite={(planId, network) =>
                setFavoritePlans((prev) => toggleFavoritePlanRef(prev, planId, network))
              }
            />
          )}

          <FavoritePlansStrip
            favorites={favoritePlans}
            plans={smartBuyPlans}
            onRemove={(planId) =>
              setFavoritePlans((prev) => removeFavoritePlanRef(prev, planId))
            }
          />

          {savedBeneficiaries.length > 0 ? (
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {savedBeneficiaries.map((b) => {
                const targetUrl =
                  b.service_type === 'airtime'
                    ? '/dashboard/buy-airtime'
                    : b.service_type === 'electricity'
                      ? '/dashboard/pay-bills?tab=electricity'
                      : b.service_type === 'cable'
                        ? '/dashboard/pay-bills?tab=cable'
                        : '/dashboard/buy-data';
                return (
                  <Link
                    key={b.id}
                    to={targetUrl}
                    className="shrink-0 bg-white rounded-[14px] border border-[#E2E8F0] px-3 py-2 hover:border-[#0B3CFF]/50 transition-colors flex items-center gap-2 text-[12px]"
                  >
                    <span className="font-semibold text-[#0A1633]">{b.label || b.recipient || 'Saved'}</span>
                    <span className="tabular-nums text-[#0B3CFF]">{b.recipient || ''}</span>
                  </Link>
                );
              })}
            </div>
          ) : null}

          {currentUser?.referralCode && (
            <button
              type="button"
              onClick={() => copyText(currentUser.referralCode, 'Referral code')}
              className="w-full rounded-[16px] bg-white border border-[#E2E8F0] hover:border-[#0B3CFF]/40 px-4 py-3 flex items-center justify-between text-[13px] cursor-pointer transition-colors"
            >
              <span className="text-[#64748B]">
                Referral Code:{' '}
                <span className="font-semibold text-[#0A1633]">{currentUser.referralCode}</span>
              </span>
              <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#0B3CFF]">
                <Copy className="h-3.5 w-3.5" strokeWidth={DS_ICON_STROKE} />
                <span>Copy</span>
              </span>
            </button>
          )}
        </div>

        <div className="lg:col-span-5 space-y-4">
          <RepeatLastPurchaseCard item={lastRepeatable} basePrefix="/dashboard" />

          {/* Recent Transactions (max 5, with NetworkMark brand identity) */}
          <Card className="p-0 overflow-hidden">
            <div className="px-4 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between gap-2">
              <h3 className="font-sans font-semibold text-[16px] text-[#0A1633]">Recent Transactions</h3>
              <Link
                to="/dashboard/transactions"
                className="text-[13px] font-semibold text-[#0B3CFF] hover:underline inline-flex items-center gap-1 whitespace-nowrap"
              >
                <span>View All</span>
                <ArrowRight className="h-3.5 w-3.5" strokeWidth={DS_ICON_STROKE} />
              </Link>
            </div>

            {isLiveSession && liveTxLoading && recentTransactions.length === 0 ? (
              <PageSkeleton variant="list" rows={4} />
            ) : isLiveSession && liveTxError ? (
              <ErrorState
                message={liveTxError}
                retrying={liveTxLoading}
                onRetry={() => setReloadTick((t) => t + 1)}
              />
            ) : recentTransactions.length === 0 ? (
              <SmartEmptyState
                icon={<Receipt className="h-5 w-5" strokeWidth={DS_ICON_STROKE} />}
                title="No transactions yet"
                subtitle="Your wallet deposits and VTU purchases will appear here."
                actionLabel="Buy Data"
                actionTo="/dashboard/buy-data"
              />
            ) : (
              <div className="divide-y divide-[#EEF2F7]">
                {recentTransactions.map((tx) => {
                  const isCredit = tx.service === 'Wallet Funding' && tx.metadata?.paymentMethod === 'Credit';
                  const netMatch = (tx.network || tx.planName || '').match(/\b(MTN|Airtel|Glo|9mobile)\b/i);
                  const detectedNet = netMatch
                    ? ((netMatch[1].toLowerCase() === 'mtn'
                        ? 'MTN'
                        : netMatch[1].toLowerCase() === 'airtel'
                          ? 'Airtel'
                          : netMatch[1].toLowerCase() === 'glo'
                            ? 'Glo'
                            : '9mobile') as NetworkId)
                    : null;
                  return (
                    <TransactionRow
                      key={tx.id}
                      icon={detectedNet ? <NetworkMark network={detectedNet} size="sm" /> : undefined}
                      title={isCredit ? 'Wallet Topup' : tx.service}
                      subtitle={`${tx.planName} · ${formatDateTime(tx.createdAt)}`}
                      amountNaira={tx.totalCost}
                      isCredit={isCredit}
                      status={tx.status}
                      onClick={() => setSelectedTx(tx)}
                    />
                  );
                })}
              </div>
            )}
          </Card>

      {/* Spending Summary (shown only when completed orders > 0) */}
      {spendingSummary.orders > 0 && (
      <Card className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-sans font-semibold text-[15px] text-[#0A1633]">Spending Summary</h3>
          <span className="text-[12px] font-medium text-[#64748B]">
            {spendingSummary.orders} completed {spendingSummary.orders === 1 ? 'order' : 'orders'}
          </span>
        </div>
        <div className="space-y-2">
          {[
            { label: 'Data Bundles', value: spendingSummary.data },
            { label: 'Airtime Top-ups', value: spendingSummary.airtime },
            { label: 'Bills & Exams', value: spendingSummary.bills },
          ]
            .filter((item) => item.value > 0)
            .map((item) => (
            <div
              key={item.label}
              className="flex items-center justify-between rounded-[12px] border border-[#E2E8F0] bg-[#F6F8FF] px-3 py-2.5"
            >
              <span className="text-[13px] font-medium text-[#0A1633]">{item.label}</span>
              <MoneyText amountNaira={item.value} className="text-[13px] font-bold text-[#0A1633]" />
            </div>
          ))}
        </div>
      </Card>
      )}
        </div>
      </div>

      <ReceiptModal
        transaction={selectedTx}
        open={Boolean(selectedTx)}
        onClose={() => setSelectedTx(null)}
      />

      <Modal
        open={setupModalOpen}
        onClose={() => {
          setSetupDismissed(true);
          setSetupModalOpen(false);
        }}
        title="Finish Setting Up Your Account"
        subtitle="Set your 4-digit PIN and generate your dedicated bank account for instant funding."
        maxWidth="max-w-md"
      >
        <div className="space-y-4">
          {/* Step 1: Transaction PIN */}
          <div className="rounded-xl border border-[#E5EAF2] bg-[#F6F8FF] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="font-sans text-xs font-bold text-[#111827]">
                1. 4-Digit Transaction PIN
              </p>
              {currentUser?.transactionPinSet ? (
                <span className="inline-flex items-center gap-1 rounded-[8px] bg-[#DCFCE7] px-2 py-0.5 text-[11px] font-semibold text-[#16A34A]">
                  <CheckCircle2 className="h-3 w-3" strokeWidth={DS_ICON_STROKE} />
                  Ready
                </span>
              ) : null}
            </div>

            {!currentUser?.transactionPinSet && (
              <form onSubmit={(e) => void handleSetupSavePin(e)} className="space-y-2.5">
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <FieldLabel htmlFor="setup-pin">New PIN</FieldLabel>
                    <Input
                      id="setup-pin"
                      type="password"
                      inputMode="numeric"
                      maxLength={4}
                      value={setupPin}
                      onChange={(e) => setSetupPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      placeholder="••••"
                      className="font-mono tracking-[0.35em]"
                      disabled={setupPinSaving}
                    />
                  </div>
                  <div>
                    <FieldLabel htmlFor="setup-pin-confirm">Confirm PIN</FieldLabel>
                    <Input
                      id="setup-pin-confirm"
                      type="password"
                      inputMode="numeric"
                      maxLength={4}
                      value={setupPinConfirm}
                      onChange={(e) =>
                        setSetupPinConfirm(e.target.value.replace(/\D/g, '').slice(0, 4))
                      }
                      placeholder="••••"
                      className="font-mono tracking-[0.35em]"
                      disabled={setupPinSaving}
                    />
                  </div>
                </div>
                {setupPinError && (
                  <p className="text-xs font-medium text-[#DC2626]">{setupPinError}</p>
                )}
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  className="w-full"
                  isLoading={setupPinSaving}
                  loadingText="Saving..."
                >
                  Save 4-Digit PIN
                </Button>
              </form>
            )}
          </div>

          {/* Step 2: Dedicated Virtual Account */}
          <div className="rounded-xl border border-[#E5EAF2] bg-[#F6F8FF] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="font-sans text-xs font-bold text-[#111827]">
                2. Dedicated Bank Account (DVA)
              </p>
              {depositAccount?.account_number ? (
                <span className="inline-flex items-center gap-1 rounded-[8px] bg-[#DCFCE7] px-2 py-0.5 text-[11px] font-semibold text-[#16A34A]">
                  <CheckCircle2 className="h-3 w-3" strokeWidth={DS_ICON_STROKE} />
                  Ready
                </span>
              ) : null}
            </div>

            {depositAccount?.account_number ? (
              <div className="rounded-[12px] border border-[#E5E7EB] bg-white px-3 py-2 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <p className="font-semibold text-[#111827] truncate">
                    {depositAccount.bank_name || 'Bank Account'}
                  </p>
                  <p className="tabular-nums font-bold text-[#0B3CFF]">
                    {depositAccount.account_number}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => copyText(depositAccount.account_number!, 'Account number')}
                  className="text-xs font-semibold text-[#0B3CFF] hover:underline cursor-pointer"
                >
                  Copy
                </button>
              </div>
            ) : dvaAssignmentStatus === 'pending' ? (
              <p className="text-xs text-[#64748B]">
                Your dedicated bank account is being provisioned. Check your Wallet in a moment.
              </p>
            ) : dvaConfigured ? (
              <div className="space-y-2.5">
                <p className="text-xs text-[#64748B]">
                  Generate your personal bank account number for instant bank-transfer wallet funding.
                </p>
                {dvaRequiresIdentity && (
                  <div className="space-y-2">
                    <Input
                      type="password"
                      inputMode="numeric"
                      maxLength={11}
                      placeholder="11-digit BVN"
                      value={dvaBvn}
                      onChange={(e) => setDvaBvn(e.target.value.replace(/\D/g, ''))}
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <Input
                        placeholder="Bank code (e.g. 058)"
                        value={dvaBankCode}
                        onChange={(e) => setDvaBankCode(e.target.value)}
                      />
                      <Input
                        inputMode="numeric"
                        maxLength={10}
                        placeholder="10-digit account"
                        value={dvaAccountNumber}
                        onChange={(e) => setDvaAccountNumber(e.target.value.replace(/\D/g, ''))}
                      />
                    </div>
                  </div>
                )}
                {dvaError && <p className="text-xs font-medium text-[#DC2626]">{dvaError}</p>}
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  className="w-full"
                  isLoading={dvaAssigning}
                  loadingText="Generating..."
                  onClick={() => void handleSetupGenerateDva()}
                >
                  Generate My Bank Account
                </Button>
              </div>
            ) : (
              <p className="text-xs text-[#64748B]">
                Bank transfer account generation is not enabled yet. You can fund with Paystack Card/USSD.
              </p>
            )}
          </div>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="w-full"
            onClick={() => {
              setSetupDismissed(true);
              setSetupModalOpen(false);
            }}
          >
            {currentUser?.transactionPinSet && depositAccount?.account_number
              ? 'Done'
              : "I'll do this later"}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
