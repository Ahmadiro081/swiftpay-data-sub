import { useEffect, useState } from 'react';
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
import type { Transaction, TransactionStatus } from '../../types';
import { formatDateTime, formatNaira, koboToNaira } from '../../utils/formatters';
import { DemoNotice, ReceiptModal } from '../../components/common/BrandAndNetwork';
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

  const hasLiveToken = Boolean(isLiveSession && getStoredWebAuthToken());

  useEffect(() => {
    if (!hasLiveToken) return;
    let active = true;
    setLiveTxLoading(true);
    setLiveTxError(null);
    void (async () => {
      try {
        const [acctRes, benRes, txRes] = await Promise.all([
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
          refreshLaravelWalletBalance(),
        ]);
        if (!active) return;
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
  }, [hasLiveToken]);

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
        <div className="rounded-[12px] border border-[#BFDBFE] bg-[#ECFDF5] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#111827]">
          <span>Verify your email with your 6-digit OTP code.</span>
          <Link
            to="/verify-email"
            className="inline-flex items-center rounded-[8px] bg-[#059669] hover:bg-[#047857] text-white font-semibold px-3 py-1.5 transition-colors shrink-0"
          >
            Verify Email
          </Link>
        </div>
      )}

      {/* Responsive 2-column desktop layout, 1-column mobile/tablet */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-5 space-y-4">
      {/* Flat Deep Navy Balance Card */}
      <div className="rounded-[16px] bg-[#0C1F1A] text-white p-4 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-slate-300">Welcome back,</p>
            <p className="font-sans font-bold text-lg text-white truncate mt-0.5">
              {firstName}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setHideBalance((v) => !v)}
              className="h-8 w-8 rounded-[8px] bg-white/10 hover:bg-white/20 flex items-center justify-center text-white cursor-pointer transition-colors"
              aria-label={hideBalance ? 'Show wallet balance' : 'Hide wallet balance'}
            >
              {hideBalance ? (
                <Eye className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
              ) : (
                <EyeOff className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
              )}
            </button>
            <Link
              to="/dashboard/notifications"
              className="h-8 w-8 rounded-[8px] bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-colors"
              aria-label="Notifications"
            >
              <Bell className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
            </Link>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 pt-2 border-t border-white/15">
          <div>
            <p className="text-[11px] text-slate-300 flex items-center gap-1">
              <Wallet className="h-3 w-3" strokeWidth={DS_ICON_STROKE} />
              <span>Wallet Balance</span>
            </p>
            <p className="font-sans font-bold text-xl tabular-nums text-white mt-0.5">
              {hideBalance ? '₦••••' : <MoneyText amountNaira={currentUser?.walletBalance ?? 0} />}
            </p>
          </div>
          <div className="border-l border-white/15 pl-3">
            <p className="text-[11px] text-slate-300 flex items-center gap-1">
              <TrendingUp className="h-3 w-3" strokeWidth={DS_ICON_STROKE} />
              <span>Total Spend</span>
            </p>
            <p className="font-sans font-bold text-xl tabular-nums text-white mt-0.5">
              {hideBalance ? '₦••••' : <MoneyText amountNaira={totalSpendingDisplay} />}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <Link
            to="/dashboard/wallet"
            className="inline-flex items-center justify-center gap-1.5 rounded-[12px] bg-white hover:bg-slate-100 text-[#0C1F1A] font-semibold text-xs h-10 px-3 transition-colors"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={DS_ICON_STROKE} />
            <span>Fund Wallet</span>
          </Link>
          <Link
            to="/dashboard/buy-data"
            className="inline-flex items-center justify-center gap-1.5 rounded-[12px] bg-[#059669] hover:bg-[#047857] text-white font-semibold text-xs h-10 px-3 transition-colors"
          >
            <Wifi className="h-3.5 w-3.5" strokeWidth={DS_ICON_STROKE} />
            <span>Buy Data</span>
          </Link>
        </div>
      </div>

      {depositAccount?.account_number ? (
        <button
          type="button"
          onClick={() => copyText(depositAccount.account_number!, 'Account number')}
          className="w-full text-left rounded-[16px] bg-white border border-[#E5E7EB] px-4 py-3 flex items-center justify-between gap-2 hover:bg-[#F7F8F7] transition-colors cursor-pointer"
        >
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-[#6B7280] truncate">
              {depositAccount.bank_name || 'Dedicated Bank Account'}
            </p>
            <p className="text-sm font-bold tabular-nums text-[#111827] mt-0.5">
              {depositAccount.account_number}
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#ECFDF5] text-[#059669] px-2.5 py-1.5 text-xs font-semibold shrink-0">
            <Copy className="h-3.5 w-3.5" strokeWidth={DS_ICON_STROKE} />
            <span>Copy</span>
          </span>
        </button>
      ) : isLiveSession && dvaConfigured ? (
        <button
          type="button"
          onClick={() => setSetupModalOpen(true)}
          className="w-full rounded-[12px] bg-[#ECFDF5] border border-[#BFDBFE] hover:bg-[#DBEAFE] text-[#059669] text-xs font-semibold text-center py-2.5 px-3 transition-colors cursor-pointer"
        >
          Get Your Dedicated Bank Account Number
        </button>
      ) : null}

        </div>
        <div className="lg:col-span-7 space-y-4">
      {/* Quick Services Grid */}
      <Card className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-sans font-semibold text-sm text-[#111827]">Quick Services</h2>
          {(successfulCount > 0 || pendingCount > 0) && (
            <div className="flex items-center gap-2 text-[11px] tabular-nums text-[#6B7280]">
              {successfulCount > 0 && (
                <span className="text-[#16A34A] font-semibold">{successfulCount} ok</span>
              )}
              {pendingCount > 0 && (
                <span className="text-[#EA580C] font-semibold">{pendingCount} pending</span>
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-4 gap-2">
          {[
            { to: '/dashboard/buy-data', label: 'Data', icon: Wifi },
            { to: '/dashboard/buy-airtime', label: 'Airtime', icon: Smartphone },
            { to: '/dashboard/pay-bills?tab=electricity', label: 'Bills', icon: Zap },
            { to: '/dashboard/wallet', label: 'Wallet', icon: Wallet },
            { to: '/dashboard/pay-bills?tab=cable', label: 'Cable', icon: Tv },
            { to: '/dashboard/pay-bills?tab=education', label: 'Exams', icon: GraduationCap },
            { to: '/dashboard/transactions', label: 'History', icon: Receipt },
            { to: '/dashboard/support', label: 'Support', icon: HelpCircle },
          ].map((action) => {
            const Icon = action.icon;
            return (
              <Link
                key={action.label}
                to={action.to}
                className="flex flex-col items-center justify-center gap-1.5 py-2 px-1 rounded-[12px] hover:bg-[#F7F8F7] transition-colors"
              >
                <div className="h-10 w-10 rounded-[12px] bg-[#ECFDF5] text-[#059669] flex items-center justify-center">
                  <Icon className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
                </div>
                <span className="text-[11px] font-medium text-[#111827] text-center truncate w-full">
                  {action.label}
                </span>
              </Link>
            );
          })}
        </div>

        {currentUser?.referralCode && (
          <button
            type="button"
            onClick={() => copyText(currentUser.referralCode, 'Referral code')}
            className="w-full rounded-[12px] bg-[#F7F8F7] border border-[#E5E7EB] hover:border-[#059669]/40 px-3 py-2 flex items-center justify-between text-xs cursor-pointer transition-colors"
          >
            <span className="text-[#6B7280]">
              Referral Code:{' '}
              <span className="font-semibold text-[#111827]">{currentUser.referralCode}</span>
            </span>
            <Copy className="h-3.5 w-3.5 text-[#059669]" strokeWidth={DS_ICON_STROKE} />
          </button>
        )}
      </Card>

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
                className="shrink-0 bg-white rounded-[12px] border border-[#E5E7EB] px-3 py-2 hover:border-[#059669]/50 transition-colors flex items-center gap-2 text-xs"
              >
                <span className="font-semibold text-[#111827]">{b.label || b.recipient || 'Saved'}</span>
                <span className="tabular-nums text-[#059669]">{b.recipient || ''}</span>
              </Link>
            );
          })}
        </div>
      ) : null}

      {/* Recent Transactions */}
      <Card className="p-0 overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E5E7EB] flex items-center justify-between gap-2">
          <h3 className="font-sans font-semibold text-sm text-[#111827]">Recent Transactions</h3>
          <Link
            to="/dashboard/transactions"
            className="text-xs font-semibold text-[#059669] hover:underline inline-flex items-center gap-1 whitespace-nowrap"
          >
            <span>See All</span>
            <ArrowRight className="h-3.5 w-3.5" strokeWidth={DS_ICON_STROKE} />
          </Link>
        </div>

        {isLiveSession && liveTxError ? (
          <div className="p-4 text-xs text-[#DC2626] font-medium" role="alert">
            {liveTxError}
          </div>
        ) : isLiveSession && liveTxLoading && recentTransactions.length === 0 ? (
          <div className="p-4 text-xs text-[#6B7280]">Loading recent transactions...</div>
        ) : recentTransactions.length === 0 ? (
          <EmptyState
            icon={<Receipt className="h-5 w-5" strokeWidth={DS_ICON_STROKE} />}
            title="No transactions yet"
            description="Your wallet deposits and VTU purchases will appear here."
            action={
              <Link
                to="/dashboard/buy-data"
                className="inline-flex items-center justify-center rounded-[12px] bg-[#059669] hover:bg-[#047857] text-white text-xs font-semibold px-4 py-2"
              >
                Buy Data
              </Link>
            }
          />
        ) : (
          <div className="divide-y divide-[#E5E7EB]">
            {recentTransactions.map((tx) => {
              const isCredit = tx.service === 'Wallet Funding' && tx.metadata?.paymentMethod === 'Credit';
              return (
                <TransactionRow
                  key={tx.id}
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

      {/* Spending Summary */}
      <Card className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-sans font-semibold text-sm text-[#111827]">Spending Summary</h3>
          <span className="text-[11px] font-medium text-[#6B7280]">
            {spendingSummary.orders} completed {spendingSummary.orders === 1 ? 'order' : 'orders'}
          </span>
        </div>
        <div className="space-y-2">
          {[
            { label: 'Data Bundles', value: spendingSummary.data },
            { label: 'Airtime Top-ups', value: spendingSummary.airtime },
            { label: 'Bills & Exams', value: spendingSummary.bills },
          ].map((item) => (
            <div
              key={item.label}
              className="flex items-center justify-between rounded-[12px] border border-[#E5E7EB] bg-[#F7F8F7] px-3 py-2.5"
            >
              <span className="text-xs font-medium text-[#111827]">{item.label}</span>
              <MoneyText amountNaira={item.value} className="text-xs font-bold text-[#111827]" />
            </div>
          ))}
        </div>
      </Card>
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
          <div className="rounded-xl border border-[#E5EAF2] bg-[#F7F8F7] p-3.5 space-y-2.5">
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
          <div className="rounded-xl border border-[#E5EAF2] bg-[#F7F8F7] p-3.5 space-y-2.5">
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
                  <p className="tabular-nums font-bold text-[#059669]">
                    {depositAccount.account_number}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => copyText(depositAccount.account_number!, 'Account number')}
                  className="text-xs font-semibold text-[#059669] hover:underline cursor-pointer"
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
