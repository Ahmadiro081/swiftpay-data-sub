import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Building,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Download,
  RefreshCw,
  Search,
  ShieldCheck,
  Smartphone,
  Wallet,
  Wifi,
  Zap,
} from 'lucide-react';
import { toast } from '../../services/notify';
import { LARAVEL_API_ROUTES } from '../../../../shared/constants/api';
import { BUSINESS_IDENTITY, createIdempotencyKey, formatKobo, koboToNaira } from '../../../../shared/constants/vtu';
import { useAppState } from '../../contexts/AppStateContext';
import { useGlobalLoading } from '../../contexts/LoadingContext';
import { apiRequest } from '../../services/apiClient';
import type { NetworkId, ServiceType, Transaction, TransactionStatus, UserRole } from '../../types';
import { cn } from '../../utils/cn';
import { exportTransactionsCsv, formatDateTime, formatNaira } from '../../utils/formatters';
import { walletFundingSchema, type WalletFundingFormValues } from '../../utils/validation';
import { DemoNotice, ReceiptModal } from '../../components/common/BrandAndNetwork';
import {
  EmptyState as SmartEmptyState,
  ErrorState,
  PageSkeleton,
} from '../../components/common/StateFeedback';
import { ListSearchInput, PaginationBar } from '../../components/common/ListControls';
import { Badge, Card, DS_ICON_STROKE } from '../../design-system';
import {
  Button,
  EmptyState,
  FieldError,
  FieldLabel,
  InlineLoading,
  Input,
  Modal,
  PageHeader,
  Select,
  StatCard,
  SurfaceCard,
} from '../../components/ui/primitives';

interface LiveVirtualAccount {
  id: string;
  provider: string;
  environment: string;
  account_reference: string;
  account_name: string;
  account_number: string;
  bank_name: string;
  bank_code: string | null;
  currency: string;
  status: string;
  assigned_at: string | null;
}

interface LiveDepositItem {
  id: string;
  reference: string;
  gateway_reference: string | null;
  channel: string;
  gateway: string | null;
  amount_kobo: number;
  fee_kobo: number;
  net_amount_kobo: number;
  status: string;
  payment_status: string | null;
  currency: string;
  note: string | null;
  verified_at: string | null;
  paid_at: string | null;
  created_at: string | null;
  receipt?: {
    account_reference?: string | null;
    bank_name?: string | null;
    account_number?: string | null;
    payment_method?: string | null;
  };
}

interface LiveWalletActivityRow {
  id: string;
  reference: string;
  direction: string;
  source: string;
  amount_kobo: number;
  balance_after_kobo: number;
  status: string;
  description: string | null;
  created_at: string;
}

function mapDepositStatus(status: string): TransactionStatus {
  const lower = status.trim().toLowerCase();
  if (lower === 'approved' || lower === 'successful' || lower === 'success') return 'Successful';
  if (lower === 'pending' || lower === 'processing') return 'Pending';
  if (lower === 'reversed') return 'Reversed';
  return 'Failed';
}

function LiveWalletPage() {
  const { currentUser, refreshLaravelWalletBalance, syncLaravelWalletBalanceKobo } = useAppState();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [provider, setProvider] = useState<'paystack' | 'monnify' | null>(null);
  const [configured, setConfigured] = useState(false);
  const [environment, setEnvironment] = useState('sandbox');
  const [assignmentStatus, setAssignmentStatus] = useState<
    'not_requested' | 'pending' | 'active' | 'failed' | 'identification_failed'
  >('not_requested');
  const [assignmentNote, setAssignmentNote] = useState<string | null>(null);
  const [requiresIdentity, setRequiresIdentity] = useState(false);
  const [preferredBank, setPreferredBank] = useState<string | null>(null);
  const [identityBvn, setIdentityBvn] = useState('');
  const [identityBankCode, setIdentityBankCode] = useState('');
  const [identityAccountNumber, setIdentityAccountNumber] = useState('');
  const [virtualAccount, setVirtualAccount] = useState<LiveVirtualAccount | null>(null);
  const [deposits, setDeposits] = useState<LiveDepositItem[]>([]);
  const [activities, setActivities] = useState<LiveWalletActivityRow[]>([]);
  const [assigningAccount, setAssigningAccount] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [verifyingRef, setVerifyingRef] = useState<string | null>(null);
  const [selectedDeposit, setSelectedDeposit] = useState<LiveDepositItem | null>(null);
  const [paystackSession, setPaystackSession] = useState<{
    depositReference: string;
    paymentReference: string;
    authorizationUrl: string;
    amountKobo: number;
  } | null>(null);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
  } = useForm<WalletFundingFormValues>({
    resolver: zodResolver(walletFundingSchema),
    defaultValues: {
      amount: 5000,
      method: 'Bank Transfer',
    },
  });

  const method = watch('method');

  const loadWalletOverview = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setAccountError(null);
    try {
      const [accountRes, depositsRes, txRes] = await Promise.all([
        apiRequest<{
          success?: boolean;
          data?: {
            provider?: string;
            configured?: boolean;
            environment?: string;
            missing_configuration?: string[];
            preferred_bank?: string;
            requires_identity?: boolean;
            assignment_status?: string;
            assignment_note?: string | null;
            virtual_account?: LiveVirtualAccount | null;
          };
        }>(LARAVEL_API_ROUTES.WALLET.DEPOSIT_ACCOUNT, { method: 'GET', cacheTtlMs: 45_000 }),
        apiRequest<Record<string, unknown>>(`${LARAVEL_API_ROUTES.WALLET.DEPOSITS}?per_page=15`, {
          method: 'GET',
          cacheTtlMs: 15_000,
        }),
        apiRequest<Record<string, unknown>>(
          `${LARAVEL_API_ROUTES.WALLET.TRANSACTIONS}?per_page=15`,
          { method: 'GET', cacheTtlMs: 15_000 }
        ),
        refreshLaravelWalletBalance(),
      ]);

      if (!accountRes.ok && !depositsRes.ok && !txRes.ok) {
        setLoadError(accountRes.error || depositsRes.error || 'Unable to load wallet details.');
        return;
      }

      if (!accountRes.ok || !accountRes.data?.data) {
        setProvider(null);
        setConfigured(false);
        setVirtualAccount(null);
        setAccountError(
          accountRes.error || 'Unable to load dedicated virtual account status from the server.'
        );
      } else if (accountRes.ok && accountRes.data?.data) {
        const d = accountRes.data.data;
        const resolvedProvider = d.provider === 'paystack' ? 'paystack' : 'monnify';
        setProvider(resolvedProvider);
        if (resolvedProvider === 'paystack') {
          setValue('method', 'Paystack');
        }
        setConfigured(d.configured === true);
        setEnvironment(typeof d.environment === 'string' ? d.environment : 'sandbox');
        setPreferredBank(typeof d.preferred_bank === 'string' ? d.preferred_bank : null);
        setRequiresIdentity(d.requires_identity === true);
        setAssignmentNote(typeof d.assignment_note === 'string' ? d.assignment_note : null);

        const rawAcct = d.virtual_account ?? null;
        const isActiveAccount =
          rawAcct !== null &&
          (rawAcct.status === 'active' || d.assignment_status === 'active');

        if (isActiveAccount) {
          setVirtualAccount(rawAcct);
          setAssignmentStatus('active');
        } else {
          setVirtualAccount(null);
          if (
            d.assignment_status === 'pending' ||
            d.assignment_status === 'failed' ||
            d.assignment_status === 'identification_failed'
          ) {
            setAssignmentStatus(d.assignment_status);
          } else {
            setAssignmentStatus('not_requested');
          }
        }
      }

      if (depositsRes.ok) {
        const rows = extractPaginatedRows(depositsRes.data?.data ?? depositsRes.data);
        setDeposits(rows as unknown as LiveDepositItem[]);
      }

      if (txRes.ok) {
        const rows = extractPaginatedRows(txRes.data?.data ?? txRes.data);
        setActivities(rows as unknown as LiveWalletActivityRow[]);
      }
    } finally {
      setLoading(false);
    }
  }, [refreshLaravelWalletBalance]);

  useEffect(() => {
    void loadWalletOverview();
  }, [loadWalletOverview]);

  const handleAssignVirtualAccount = async () => {
    if (assigningAccount) return;

    const bvn = identityBvn.trim();
    const bankCode = identityBankCode.trim();
    const accountNumber = identityAccountNumber.trim();

    if (requiresIdentity) {
      if (!/^\d{11}$/.test(bvn)) {
        toast.error('Please enter a valid 11-digit BVN.');
        return;
      }
      if (!bankCode || !/^\d{10}$/.test(accountNumber)) {
        toast.error('Please enter a valid bank code and 10-digit account number.');
        return;
      }
    }

    setAssigningAccount(true);
    try {
      const requestBody =
        requiresIdentity || bvn !== '' || bankCode !== '' || accountNumber !== ''
          ? JSON.stringify({
              bvn: bvn || undefined,
              bank_code: bankCode || undefined,
              account_number: accountNumber || undefined,
            })
          : undefined;

      const res = await apiRequest<{
        success?: boolean;
        message?: string;
        data?: {
          provider?: string;
          assignment_status?: string;
          virtual_account?: LiveVirtualAccount | null;
        };
      }>(LARAVEL_API_ROUTES.WALLET.DEPOSIT_ACCOUNT, {
        method: 'POST',
        body: requestBody,
      });

      // Immediately clear sensitive identity inputs from memory after submission.
      setIdentityBvn('');
      setIdentityBankCode('');
      setIdentityAccountNumber('');

      if (!res.ok) {
        toast.error(res.error || 'Could not set up bank account.');
        return;
      }

      const d = res.data?.data;
      const acct = d?.virtual_account ?? null;
      if (acct && (acct.status === 'active' || d?.assignment_status === 'active')) {
        setVirtualAccount(acct);
        setAssignmentStatus('active');
        setAssignmentNote(null);
        toast.success('Bank account is ready.');
      } else if (d?.assignment_status === 'pending') {
        setVirtualAccount(null);
        setAssignmentStatus('pending');
        setAssignmentNote(res.data?.message || 'Bank account setup is in progress.');
        toast.info(res.data?.message || 'Bank account setup is in progress.');
      } else {
        void loadWalletOverview();
      }
    } finally {
      setIdentityBvn('');
      setIdentityBankCode('');
      setIdentityAccountNumber('');
      setAssigningAccount(false);
    }
  };

  const handleStartFunding = async (values: WalletFundingFormValues) => {
    if (submitting) return;
    setSubmitting(true);
    try {
      if (provider !== 'paystack' && values.method === 'Bank Transfer') {
        const res = await apiRequest<{
          success?: boolean;
          message?: string;
          data?: {
            deposit_reference?: string;
            virtual_account?: LiveVirtualAccount;
          };
        }>(LARAVEL_API_ROUTES.WALLET.FUND_BANK_TRANSFER, {
          method: 'POST',
          idempotencyKey: createIdempotencyKey('web-bank'),
          body: JSON.stringify({ amount: values.amount }),
        });

        if (!res.ok) {
          toast.error(res.error || 'Unable to initiate bank transfer deposit.');
          return;
        }

        if (res.data?.data?.virtual_account) {
          setVirtualAccount(res.data.data.virtual_account);
        }
        toast.success(
          `Bank transfer deposit initialized (${res.data?.data?.deposit_reference || 'Pending'}). Transfer to your dedicated account to credit your wallet.`
        );
        void loadWalletOverview();
        return;
      }

      const res = await apiRequest<{
        success?: boolean;
        message?: string;
        data?: {
          deposit_reference?: string;
          payment_reference?: string;
          authorization_url?: string;
          amount_kobo?: number;
        };
      }>(LARAVEL_API_ROUTES.WALLET.FUND_PAYSTACK_INIT, {
        method: 'POST',
        idempotencyKey: createIdempotencyKey('web-paystack'),
        body: JSON.stringify({ amount: values.amount }),
      });

      if (!res.ok || !res.data?.data?.authorization_url || !res.data.data.payment_reference) {
        toast.error(res.error || 'Unable to initialize Paystack checkout.');
        return;
      }

      setPaystackSession({
        depositReference: res.data.data.deposit_reference || '',
        paymentReference: res.data.data.payment_reference,
        authorizationUrl: res.data.data.authorization_url,
        amountKobo: res.data.data.amount_kobo ?? Math.round(values.amount * 100),
      });
      toast.success('Paystack checkout initialized. Complete payment and verify below.');
      void loadWalletOverview();
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyDeposit = async (reference: string) => {
    if (verifyingRef) return;
    setVerifyingRef(reference);
    try {
      const res = await apiRequest<{
        success?: boolean;
        message?: string;
        data?: {
          settled?: boolean;
          already_settled?: boolean;
          deposit?: LiveDepositItem;
          wallet?: { available_balance_kobo?: number };
        };
      }>(LARAVEL_API_ROUTES.WALLET.DEPOSIT_VERIFY(encodeURIComponent(reference)), {
        method: 'POST',
      });

      if (!res.ok) {
        toast.error(res.error || 'Could not verify deposit.');
        return;
      }

      const avail = res.data?.data?.wallet?.available_balance_kobo;
      if (typeof avail === 'number' && Number.isSafeInteger(avail)) {
        syncLaravelWalletBalanceKobo(avail);
      }

      if (res.data?.data?.settled) {
        toast.success('Deposit verified and wallet credited.');
        setPaystackSession(null);
      } else {
        toast.info(res.data?.message || 'Deposit status refreshed.');
      }

      void loadWalletOverview();
    } finally {
      setVerifyingRef(null);
    }
  };

  const handleInspectDeposit = async (reference: string) => {
    const res = await apiRequest<{ success?: boolean; data?: LiveDepositItem }>(
      LARAVEL_API_ROUTES.WALLET.DEPOSIT_DETAIL(encodeURIComponent(reference)),
      { method: 'GET' }
    );
    if (!res.ok || !res.data?.data) {
      toast.error(res.error || 'Unable to load deposit receipt.');
      return;
    }
    setSelectedDeposit(res.data.data);
  };

  const approvedDepositsCount = deposits.filter((d) => d.status === 'approved').length;
  const pendingDepositsCount = deposits.filter((d) => d.status === 'pending').length;
  const historyRoute = currentUser?.role === 'reseller' ? '/reseller/transactions' : '/dashboard/transactions';

  return (
    <div className="w-full space-y-5">
      {loadError && deposits.length === 0 && !loading && (
        <Card className="p-0">
          <ErrorState
            message={loadError}
            retrying={loading}
            onRetry={() => void loadWalletOverview()}
          />
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-8 space-y-4">
      {/* Flat Deep Navy Wallet Balance Card */}
      <div className="rounded-[20px] bg-[#071633] text-white p-5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[12px] text-slate-300 font-medium">Wallet Balance</p>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadWalletOverview()}
            aria-label="Refresh wallet balance"
            className="h-8 w-8 rounded-[10px] flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />
          </button>
        </div>

        <p className="font-sans text-[32px] leading-tight font-bold tabular-nums tracking-tight text-white">
          {formatNaira(currentUser?.walletBalance ?? 0)}
        </p>

        {(approvedDepositsCount > 0 || pendingDepositsCount > 0) && (
          <div className="flex items-center gap-2 pt-1 text-xs">
            {approvedDepositsCount > 0 && (
              <span className="rounded-full bg-white/10 px-2.5 py-1 text-emerald-300 font-semibold">
                {approvedDepositsCount} Approved
              </span>
            )}
            {pendingDepositsCount > 0 && (
              <span className="rounded-full bg-white/10 px-2.5 py-1 text-amber-200 font-semibold">
                {pendingDepositsCount} Pending
              </span>
            )}
          </div>
        )}
      </div>

      <div className="rounded-[20px] border border-[#E5EAF2] bg-white overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E5EAF2] flex items-center justify-between">
          <h3 className="font-sans font-semibold text-[16px] text-[#0A1633]">Recent Deposits</h3>
          <Link to={historyRoute} className="text-xs font-semibold text-[#0B3CFF] hover:underline">
            View All
          </Link>
        </div>
        {loading && deposits.length === 0 ? (
          <PageSkeleton variant="list" rows={4} />
        ) : deposits.length === 0 ? (
          <SmartEmptyState
            icon={<Wallet className="h-5 w-5" />}
            title="No deposits yet"
            subtitle="Your bank transfer and Paystack deposits will appear here."
          />
        ) : (
          <div className="divide-y divide-[#E5EAF2]/80">
            {deposits.slice(0, 5).map((dep) => (
              <div key={dep.id} className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-[#F6F8FF]">
                <div className="min-w-0">
                  <p className="font-sans font-semibold text-[14px] text-[#111827] capitalize truncate">
                    {dep.channel.replace(/_/g, ' ')}
                  </p>
                  <p className="text-[12px] tabular-nums text-[#6B7280] truncate">
                    {dep.reference} · {dep.created_at ? formatDateTime(dep.created_at) : '—'}
                  </p>
                </div>
                <div className="text-right shrink-0 space-y-1">
                  <p className="tabular-nums text-[14px] font-bold text-[#111827]">
                    {formatKobo(dep.amount_kobo)}
                  </p>
                  <div className="flex items-center justify-end gap-1.5">
                    <Badge status={mapDepositStatus(dep.status)} />
                    {dep.status === 'pending' && (
                      <button
                        type="button"
                        disabled={verifyingRef === dep.reference}
                        onClick={() => void handleVerifyDeposit(dep.reference)}
                        className="text-[11px] font-semibold text-[#0B3CFF] hover:underline cursor-pointer"
                      >
                        {verifyingRef === dep.reference ? 'Checking...' : 'Check'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleInspectDeposit(dep.reference)}
                      className="text-[11px] font-semibold text-[#6B7280] hover:text-[#111827] cursor-pointer"
                    >
                      Receipt
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <Card className="p-0 overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E5E7EB] flex items-center justify-between">
          <h3 className="font-sans font-semibold text-[16px] text-[#0A1633]">Recent Wallet Transactions</h3>
          <Link to={historyRoute} className="text-xs font-semibold text-[#0B3CFF] hover:underline">
            View All
          </Link>
        </div>
        {loading && activities.length === 0 ? (
          <PageSkeleton variant="list" rows={4} />
        ) : activities.length === 0 ? (
          <SmartEmptyState
            icon={<Wallet className="h-5 w-5" strokeWidth={DS_ICON_STROKE} />}
            title="No wallet activity yet"
            subtitle="Verified deposits and VTU purchases will appear in this ledger."
          />
        ) : (
          <div className="divide-y divide-[#E5E7EB]">
            {activities.slice(0, 5).map((act) => {
              const isCredit = act.direction === 'credit';
              return (
                <div key={act.id} className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-[#F6F8FF]">
                  <div className="min-w-0">
                    <p className="font-sans font-semibold text-[14px] text-[#111827] truncate">
                      {act.description || act.source.replace(/_/g, ' ')}
                    </p>
                    <p className="text-[12px] tabular-nums text-[#6B7280] truncate">
                      {act.reference} · {formatDateTime(act.created_at)}
                    </p>
                  </div>
                  <div className="text-right shrink-0 space-y-0.5">
                    <p
                      className={cn(
                        'tabular-nums text-[14px] font-bold',
                        isCredit ? 'text-[#16A34A]' : 'text-[#111827]'
                      )}
                    >
                      {isCredit ? '+' : '-'}
                      {formatKobo(act.amount_kobo)}
                    </p>
                    <div className="flex items-center justify-end gap-1.5">
                      <span className="tabular-nums text-[11px] text-[#6B7280]">
                        Bal: {formatKobo(act.balance_after_kobo)}
                      </span>
                      <Badge status={mapDepositStatus(act.status)} />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>
        </div>

        {/* Desktop 1/3 Sticky Account Details / Virtual Account */}
        <div className="lg:col-span-4 lg:sticky lg:top-20 space-y-4">
      {/* Dedicated Bank Account Card */}
      <div className="rounded-[20px] border border-[#E5EAF2] bg-white p-4 space-y-3">
        <div>
          <h2 className="font-sans text-[16px] font-semibold text-[#0A1633]">
            Transfer to your dedicated account
          </h2>
          <p className="text-xs text-[#64748B] mt-1">
            Automatic credit, no confirmation needed.
          </p>
        </div>

        {loading ? (
          <div className="py-6 flex justify-center">
            <InlineLoading size="inline" label="Loading account..." />
          </div>
        ) : virtualAccount && assignmentStatus === 'active' ? (
          <div className="rounded-[14px] border border-[#E5EAF2] bg-[#F6F8FF] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[12px] font-medium text-[#64748B]">Account Number</p>
                <p className="mt-0.5 font-sans text-xl font-bold tabular-nums tracking-wide text-[#0F172A]">
                  {virtualAccount.account_number}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(virtualAccount.account_number);
                  toast.success('Account number copied.');
                }}
                className="shrink-0 inline-flex items-center gap-1.5 rounded-[12px] bg-[#0B3CFF] hover:bg-[#0930CC] active:bg-[#1E40AF] text-white px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer"
              >
                <Copy className="h-3.5 w-3.5" />
                <span>Copy</span>
              </button>
            </div>

            <div className="border-t border-[#E5EAF2] pt-2.5 space-y-2">
              <div className="space-y-0.5">
                <p className="text-[12px] font-medium text-[#64748B]">Bank Name</p>
                <p className="text-xs font-semibold text-[#0F172A]">{virtualAccount.bank_name}</p>
              </div>
              <div className="space-y-0.5">
                <p className="text-[12px] font-medium text-[#64748B]">Account Name</p>
                <p className="text-xs font-semibold text-[#0F172A] break-words">
                  {virtualAccount.account_name}
                </p>
              </div>
            </div>
          </div>
        ) : assignmentStatus === 'pending' ? (
          <div className="rounded-[12px] border border-[#BFDBFE] bg-[#EAF0FF] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-[#0F172A]">Assignment in Progress</p>
              <Badge status="Pending" />
            </div>
            <p className="text-xs text-[#475569]">
              {assignmentNote ||
                'Your bank account is being prepared. Click Refresh Status to check once confirmed.'}
            </p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="rounded-[10px]"
              disabled={loading}
              onClick={() => void loadWalletOverview()}
            >
              <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
              Refresh Status
            </Button>
          </div>
        ) : configured ? (
          <div className="rounded-[12px] border border-[#E5EAF2] bg-[#F6F8FF] p-3.5 space-y-3">
            {(assignmentStatus === 'failed' || assignmentStatus === 'identification_failed') && (
              <div className="rounded-[12px] border border-red-200 bg-red-50 p-3 text-xs text-[#DC2626]">
                <p className="font-semibold">
                  {assignmentStatus === 'identification_failed'
                    ? 'Identity Validation Failed'
                    : 'Bank Account Setup Failed'}
                </p>
                <p className="mt-0.5">
                  {assignmentNote || 'Please verify your details and try again.'}
                </p>
              </div>
            )}
            <p className="text-xs text-[#64748B]">
              {provider === 'paystack'
                ? `Get your ${preferredBank ? `(${preferredBank}) ` : ''}bank account for instant wallet transfers.`
                : 'Get your bank account number for instant wallet transfers.'}
            </p>
            {requiresIdentity && (
              <div className="space-y-2 pt-1">
                <div>
                  <FieldLabel htmlFor="dva-bvn" required>BVN (11 digits)</FieldLabel>
                  <Input
                    id="dva-bvn"
                    type="password"
                    inputMode="numeric"
                    maxLength={11}
                    autoComplete="off"
                    placeholder="Enter 11-digit BVN"
                    value={identityBvn}
                    disabled={assigningAccount}
                    onChange={(e) => setIdentityBvn(e.target.value.replace(/\D/g, ''))}
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <FieldLabel htmlFor="dva-bank-code" required>Bank Code</FieldLabel>
                    <Input
                      id="dva-bank-code"
                      type="text"
                      maxLength={24}
                      autoComplete="off"
                      placeholder="e.g. 058"
                      value={identityBankCode}
                      disabled={assigningAccount}
                      onChange={(e) => setIdentityBankCode(e.target.value)}
                    />
                  </div>
                  <div>
                    <FieldLabel htmlFor="dva-acct-num" required>Account Number</FieldLabel>
                    <Input
                      id="dva-acct-num"
                      type="text"
                      inputMode="numeric"
                      maxLength={10}
                      autoComplete="off"
                      placeholder="10-digit account"
                      value={identityAccountNumber}
                      disabled={assigningAccount}
                      onChange={(e) => setIdentityAccountNumber(e.target.value.replace(/\D/g, ''))}
                    />
                  </div>
                </div>
              </div>
            )}
            <Button
              type="button"
              variant="primary"
              size="sm"
              className="rounded-[10px]"
              isLoading={assigningAccount}
              loadingText="Assigning..."
              onClick={() => void handleAssignVirtualAccount()}
            >
              {assignmentStatus === 'failed' || assignmentStatus === 'identification_failed'
                ? 'Retry Bank Account Setup'
                : 'Get Bank Account'}
            </Button>
          </div>
        ) : loading && provider === null ? (
          <div className="rounded-[12px] border border-[#E5EAF2] bg-[#F6F8FF] p-3.5 text-xs text-[#64748B]">
            Checking bank account status...
          </div>
        ) : accountError || provider === null ? (
          <div className="rounded-[12px] border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 space-y-2">
            <p className="font-semibold">Bank Account Status Unavailable</p>
            <p>
              {accountError ||
                'Could not confirm your bank account right now. Please retry or contact support.'}
            </p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="rounded-[10px]"
              onClick={() => void loadWalletOverview()}
            >
              Retry
            </Button>
          </div>
        ) : (
          <div className="rounded-[12px] border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 space-y-1.5">
            <p className="font-semibold">Bank Account Unavailable</p>
            <p>
              Bank account setup is currently unavailable. Please try again later or contact support.
            </p>
          </div>
        )}

        <div className="pt-2 border-t border-[#E5EAF2] flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[#475569]">
          <span className="inline-flex items-center gap-1.5">
            <Check className="h-3.5 w-3.5 text-[#16A34A] shrink-0" strokeWidth={2} />
            <span>
              Charges: <strong className="font-semibold text-[#0F172A]">FREE</strong>
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Check className="h-3.5 w-3.5 text-[#16A34A] shrink-0" strokeWidth={2} />
            <span>Instant Credit</span>
          </span>
        </div>
      </div>

      <p className="text-center text-xs text-[#64748B]">
        Need help?{' '}
        <a
          href={`${BUSINESS_IDENTITY.whatsappUrl}?text=${encodeURIComponent(
            'Hello SwiftPay Support, I need help funding my wallet.'
          )}`}
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold text-[#0B3CFF] hover:underline"
        >
          Chat on WhatsApp
        </a>
      </p>
        </div>
      </div>

      <Modal
        open={selectedDeposit !== null}
        onClose={() => setSelectedDeposit(null)}
        title="Deposit Receipt"
        subtitle={selectedDeposit ? `Reference: ${selectedDeposit.reference}` : undefined}
        maxWidth="max-w-md"
      >
        {selectedDeposit && (
          <dl className="divide-y divide-[#E5E7EB] text-sm">
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-[#6B7280]">Status</dt>
              <dd><Badge status={mapDepositStatus(selectedDeposit.status)} /></dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-[#6B7280]">Amount</dt>
              <dd className="tabular-nums font-bold text-[#111827]">{formatKobo(selectedDeposit.amount_kobo)}</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-[#6B7280]">Net Credited</dt>
              <dd className="tabular-nums font-semibold text-[#16A34A]">{formatKobo(selectedDeposit.net_amount_kobo)}</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-[#6B7280]">Channel</dt>
              <dd className="capitalize text-[#111827]">{selectedDeposit.channel.replace(/_/g, ' ')}</dd>
            </div>
            {selectedDeposit.gateway_reference && (
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-[#6B7280]">Gateway Ref</dt>
                <dd className="text-xs text-[#111827]">{selectedDeposit.gateway_reference}</dd>
              </div>
            )}
            {selectedDeposit.receipt?.bank_name && (
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-[#6B7280]">Bank</dt>
                <dd className="text-[#111827]">{selectedDeposit.receipt.bank_name}</dd>
              </div>
            )}
            {selectedDeposit.receipt?.account_number && (
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-[#6B7280]">Account Number</dt>
                <dd className="tabular-nums text-[#111827]">{selectedDeposit.receipt.account_number}</dd>
              </div>
            )}
            {selectedDeposit.note && (
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-[#6B7280]">Note</dt>
                <dd className="text-xs text-[#6B7280] text-right">{selectedDeposit.note}</dd>
              </div>
            )}
          </dl>
        )}
      </Modal>
    </div>
  );
}

export function WalletPage() {
  const { state, currentUser, isLiveSession, simulateWalletFunding } = useAppState();
  if (isLiveSession) {
    return <LiveWalletPage />;
  }
  const { withLoading } = useGlobalLoading();
  const [paystackModalOpen, setPaystackModalOpen] = useState(false);
  const [pendingFundingAmt, setPendingFundingAmt] = useState(0);
  const [processingFunding, setProcessingFunding] = useState(false);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
  } = useForm<WalletFundingFormValues>({
    resolver: zodResolver(walletFundingSchema),
    defaultValues: {
      amount: 10000,
      method: 'Paystack',
    },
  });

  const method = watch('method');
  const activities = state.walletActivities.filter((a) => a.userId === currentUser?.id);

  const virtualAccountNumber = `90${(currentUser?.phone || '8034567891').slice(-8)}`;

  const handleCopyAccount = () => {
    navigator.clipboard?.writeText(virtualAccountNumber);
    toast.success('Simulated demo account number copied.');
  };

  const onStartFunding = (values: WalletFundingFormValues) => {
    setPendingFundingAmt(values.amount);
    if (values.method === 'Paystack') {
      setPaystackModalOpen(true);
    } else {
      handleExecuteSimulatedFunding(values.amount, 'Bank Transfer');
    }
  };

  const handleExecuteSimulatedFunding = async (amt: number, fundingMethod: 'Bank Transfer' | 'Paystack') => {
    if (processingFunding) return;
    setProcessingFunding(true);
    try {
      const res = await withLoading('Initializing wallet funding...', async () => {
        await new Promise((r) => setTimeout(r, 450));
        return simulateWalletFunding(amt, fundingMethod);
      });
      setPaystackModalOpen(false);
      if (res.ok) {
        toast.success(`Simulated ${formatNaira(amt)} wallet credit logged (Ref: ${res.reference}).`);
      }
    } finally {
      setProcessingFunding(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Wallet & Funding"
        title="Wallet & Funding"
        description="View your simulated balance, add demo funds via Bank Transfer or Paystack, and audit wallet movements."
      />

      <DemoNotice
        title="Simulated Wallet Ledger"
        message="Funding actions below simulate wallet credits for testing only and do not represent actual money received."
      />

      {/* Top Wallet KPIs */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-[16px] bg-[#071633] text-white p-5">
          <div>
            <p className="text-xs text-slate-300 font-medium">Available Demo Balance</p>
            <p className="mt-2 font-sans text-3xl font-bold tabular-nums text-white">
              {formatNaira(currentUser?.walletBalance ?? 0)}
            </p>
          </div>
          <p className="mt-3 text-xs text-[#4ADE80] font-semibold">Frontend demo ledger</p>
        </div>

        <StatCard
          label="Total Simulated Deposits"
          value={formatNaira(currentUser?.totalDeposits ?? 0)}
          sublabel="Cumulative demo credits"
          icon={<ArrowDownLeft className="h-4 w-4" />}
          iconTone="green"
          valueClassName="text-[#16A34A] sm:text-3xl"
        />

        <StatCard
          label="Total Simulated Spending"
          value={formatNaira(currentUser?.totalSpending ?? 0)}
          sublabel="Data, airtime & utility orders"
          icon={<ArrowUpRight className="h-4 w-4" />}
          iconTone="violet"
          valueClassName="sm:text-3xl"
        />
      </div>

      {/* Funding Interface + Bank Transfer Details */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <SurfaceCard className="lg:col-span-7 p-6">
          <h3 className="font-display text-lg font-bold text-[#101D35]">Fund Wallet (Simulated)</h3>
          <p className="text-xs text-[#64748B] mt-1">
            Select a payment method and amount to test wallet funding flows.
          </p>

          <form onSubmit={handleSubmit(onStartFunding)} className="mt-5 space-y-5" noValidate>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                disabled={processingFunding}
                onClick={() => setValue('method', 'Paystack')}
                className={cn(
                  'p-4 rounded-2xl border text-left transition-all cursor-pointer',
                  method === 'Paystack'
                    ? 'border-[#0B3CFF] bg-[#EAF0FF]'
                    : 'border-[#E5E7EB] hover:bg-[#F6F8FF]'
                )}
              >
                <CreditCard className="h-5 w-5 text-[#0B3CFF] mb-2" />
                <p className="font-sans font-bold text-sm text-[#111827]">Paystack Checkout</p>
                <p className="text-xs text-[#6B7280] mt-0.5">Card, USSD, or Bank (Demo)</p>
              </button>

              <button
                type="button"
                disabled={processingFunding}
                onClick={() => setValue('method', 'Bank Transfer')}
                className={cn(
                  'p-4 rounded-[12px] border text-left transition-colors cursor-pointer',
                  method === 'Bank Transfer'
                    ? 'border-[#0B3CFF] bg-[#EAF0FF]'
                    : 'border-[#E5E7EB] hover:bg-[#F6F8FF]'
                )}
              >
                <Building className="h-5 w-5 text-[#0B3CFF] mb-2" />
                <p className="font-sans font-bold text-sm text-[#111827]">Bank Transfer</p>
                <p className="text-xs text-[#6B7280] mt-0.5">Dedicated demo virtual account</p>
              </button>
            </div>

            <div>
              <FieldLabel htmlFor="fund-amount" required>Funding Amount (NGN)</FieldLabel>
              <Input
                id="fund-amount"
                type="number"
                min={200}
                max={2000000}
                disabled={processingFunding}
                className="tabular-nums text-base"
                error={errors.amount?.message}
                {...register('amount', { valueAsNumber: true })}
              />
              <FieldError message={errors.amount?.message} />
              <div className="mt-3 flex flex-wrap gap-2">
                {[2000, 5000, 10000, 25000, 50000].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    disabled={processingFunding}
                    onClick={() => setValue('amount', preset, { shouldValidate: true })}
                    className="px-3.5 py-1.5 rounded-[8px] text-xs tabular-nums font-semibold bg-[#F6F8FF] border border-[#E5E7EB] text-[#111827] hover:border-[#0B3CFF] hover:bg-[#EAF0FF] hover:text-[#0B3CFF] transition-colors cursor-pointer"
                  >
                    +₦{preset.toLocaleString()}
                  </button>
                ))}
              </div>
            </div>

            <Button
              type="submit"
              variant="primary"
              size="lg"
              isLoading={processingFunding}
              loadingText="Loading..."
            >
              {method === 'Paystack'
                ? 'Launch Simulated Paystack Checkout'
                : 'Simulate Bank Transfer Credit'}
            </Button>
          </form>
        </SurfaceCard>

        <SurfaceCard className="lg:col-span-6 order-1 p-4 sm:p-5 flex flex-col justify-between space-y-4">
          <div>
            <h3 className="font-display text-base font-bold text-[#101D35]">
              Bank Transfer Instructions (Demo)
            </h3>
            <p className="text-xs text-[#64748B] mt-1">
              In production, each verified customer receives a unique virtual account via Paystack DVA.
            </p>

            <div className="mt-4 rounded-2xl bg-[#F6F8FF] border border-[#E5EAF2] p-4 space-y-3 text-sm">
              <div className="flex justify-between gap-3">
                <span className="text-[#64748B] shrink-0">Bank Name</span>
                <span className="font-semibold text-[#101D35] text-right">Wema / Providus (Demo)</span>
              </div>
              <div className="flex justify-between items-center gap-3">
                <span className="text-[#64748B] shrink-0">Account Number</span>
                <button
                  type="button"
                  onClick={handleCopyAccount}
                  className="inline-flex items-center gap-1.5 tabular-nums font-bold text-[#0B3CFF] hover:underline cursor-pointer shrink-0"
                >
                  <span>{virtualAccountNumber}</span>
                  <Copy className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-[#64748B] shrink-0">Account Name</span>
                <span className="font-semibold text-[#101D35] text-right">
                  SWIFTPAY DATA SUB / {currentUser?.fullName.split(' ')[0]}
                </span>
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-[#E5EAF2] flex items-start gap-2.5 text-xs text-[#64748B]">
            <ShieldCheck className="h-4 w-4 text-[#16A34A] shrink-0 mt-0.5" />
            <span>
              Demo mode only — no live payment or bank settlement is processed.
            </span>
          </div>
        </SurfaceCard>
      </div>

      {/* Funding & Wallet Activity History */}
      <SurfaceCard className="overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[#E5EAF2]">
          <h3 className="font-display font-bold text-sm text-[#101D35]">
            Wallet Activity Ledger (Demo)
          </h3>
        </div>
        {activities.length === 0 ? (
          <EmptyState
            icon={<Wallet className="h-5 w-5" />}
            title="No wallet activity yet"
            description="Simulated deposits and purchases will appear in this chronological ledger."
          />
        ) : (
          <div className="divide-y divide-[#E5EAF2]/80">
            {activities.map((act) => (
              <div key={act.id} className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-[#F6F8FF]">
                <div className="min-w-0 flex items-center gap-2.5">
                  {act.type === 'Credit' ? (
                    <ArrowDownLeft className="h-4 w-4 text-[#16A34A] shrink-0" />
                  ) : (
                    <ArrowUpRight className="h-4 w-4 text-[#6B7280] shrink-0" />
                  )}
                  <div className="min-w-0">
                    <p className="font-sans font-semibold text-xs text-[#111827] truncate">
                      {act.description}
                    </p>
                    <p className="tabular-nums text-[11px] text-[#6B7280] truncate">
                      {act.reference} · {act.method} · {formatDateTime(act.createdAt)}
                    </p>
                  </div>
                </div>
                <div className="text-right shrink-0 space-y-0.5">
                  <p
                    className={cn(
                      'tabular-nums text-xs font-bold',
                      act.type === 'Credit' ? 'text-[#16A34A]' : 'text-[#111827]'
                    )}
                  >
                    {act.type === 'Credit' ? '+' : '-'}
                    {formatNaira(act.amount)}
                  </p>
                  <div className="flex items-center justify-end gap-1.5">
                    <span className="tabular-nums text-[10px] text-[#6B7280]">
                      Bal: {formatNaira(act.balanceAfter)}
                    </span>
                    <Badge status={act.status} />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </SurfaceCard>

      {/* Simulated Paystack Checkout Modal */}
      <Modal
        open={paystackModalOpen}
        onClose={() => setPaystackModalOpen(false)}
        title="Simulated Paystack Checkout"
        subtitle="Frontend Demonstration Only — Do not enter real bank card details"
        maxWidth="max-w-md"
      >
        <div className="space-y-5">
          <div className="p-4 rounded-[12px] bg-[#071633] text-white flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs text-white/85 font-semibold">SWIFTPAY DATA SUB</p>
              <p className="text-xs text-white/70 mt-0.5 truncate">{currentUser?.email}</p>
            </div>
            <p className="text-xl font-bold tabular-nums text-[#4ADE80] shrink-0">
              {formatNaira(pendingFundingAmt)}
            </p>
          </div>

          <div className="rounded-xl border border-[#F4B942]/45 bg-[#FFF9EB] p-3 text-xs text-[#78350F]">
            This modal simulates Paystack&apos;s inline payment sheet. Clicking the button below
            credits your local browser demo wallet without charging any card.
          </div>

          <div className="flex flex-col gap-2.5">
            <Button
              type="button"
              variant="success"
              size="lg"
              className="w-full"
              isLoading={processingFunding}
              onClick={() => handleExecuteSimulatedFunding(pendingFundingAmt, 'Paystack')}
            >
              <CheckCircle2 className="h-4 w-4" />
              Simulate Successful Paystack Payment
            </Button>
            <Button
              type="button"
              variant="secondary"
              className="w-full"
              disabled={processingFunding}
              onClick={() => setPaystackModalOpen(false)}
            >
              Cancel Simulation
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function normalizeLiveTxStatus(status: unknown, refunded = false): TransactionStatus {
  const lower = typeof status === 'string' ? status.trim().toLowerCase() : '';
  if (lower === 'successful' || lower === 'success' || lower === 'completed') return 'Successful';
  if (lower === 'pending' || lower === 'processing') return 'Pending';
  if (lower === 'reversed' || refunded) return 'Reversed';
  return 'Failed';
}

function normalizeLiveService(value: unknown, source?: unknown): ServiceType {
  const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
  const src = typeof source === 'string' ? source.trim().toLowerCase() : '';
  if (raw === 'airtime' || src === 'vtu_airtime') return 'Airtime';
  if (raw === 'data' || src === 'vtu_data') return 'Data';
  if (raw === 'electricity' || src === 'vtu_electricity') return 'Electricity';
  if (raw === 'cable' || raw === 'cable_tv' || src === 'vtu_cable') return 'Cable TV';
  if (raw === 'education' || src === 'vtu_education') return 'Education PIN';
  if (src === 'commission') return 'Commission Payout';
  return 'Wallet Funding';
}

function toNetworkId(value: unknown): NetworkId | undefined {
  return value === 'MTN' || value === 'Airtel' || value === 'Glo' || value === '9mobile'
    ? value
    : undefined;
}

function extractPaginatedRows(payload: unknown): Record<string, unknown>[] {
  if (!payload || typeof payload !== 'object') return [];
  const obj = payload as Record<string, unknown>;
  if (Array.isArray(obj.data)) return obj.data.filter((item): item is Record<string, unknown> => !!item && typeof item === 'object');
  if (obj.data && typeof obj.data === 'object' && Array.isArray((obj.data as Record<string, unknown>).data)) {
    return ((obj.data as Record<string, unknown>).data as unknown[]).filter(
      (item): item is Record<string, unknown> => !!item && typeof item === 'object'
    );
  }
  return [];
}

export function TransactionsPage({ scope = 'user' }: { scope?: 'user' | 'reseller' }) {
  const { state, currentUser, isLiveSession, refreshLaravelWalletBalance } = useAppState();
  const [search, setSearch] = useState('');
  const [serviceFilter, setServiceFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'amount_desc' | 'amount_asc'>('newest');
  const [page, setPage] = useState(1);
  const [selectedTx, setSelectedTx] = useState<Transaction | null>(null);
  const [liveTransactions, setLiveTransactions] = useState<Transaction[]>([]);
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const pageSize = 15;

  const loadLiveTransactions = useCallback(async () => {
    if (!isLiveSession) return;
    setLiveLoading(true);
    setLiveError(null);
    try {
      const [ordersRes, walletTxRes] = await Promise.all([
        apiRequest<Record<string, unknown>>(`${LARAVEL_API_ROUTES.VTU.ORDERS}?per_page=50`, {
          method: 'GET',
        }),
        apiRequest<Record<string, unknown>>(
          `${LARAVEL_API_ROUTES.WALLET.TRANSACTIONS}?per_page=50`,
          { method: 'GET' }
        ),
        refreshLaravelWalletBalance(),
      ]);

      if (!ordersRes.ok && !walletTxRes.ok) {
        setLiveError(ordersRes.error || walletTxRes.error || 'Could not load transactions.');
        return;
      }

      const orderRows = ordersRes.ok ? extractPaginatedRows(ordersRes.data?.data ?? ordersRes.data) : [];
      const walletRows = walletTxRes.ok
        ? extractPaginatedRows(walletTxRes.data?.data ?? walletTxRes.data)
        : [];

      const byReference = new Map<string, Transaction>();
      const userId = currentUser?.id || 'live-user';
      const userName = currentUser?.fullName || 'Customer';
      const userRole: UserRole = currentUser?.role || 'customer';

      for (const row of orderRows) {
        const reference = typeof row.reference === 'string' ? row.reference : String(row.id ?? '');
        if (!reference) continue;
        const refunded = row.refunded === true;
        const amountKobo = typeof row.amount_kobo === 'number' ? row.amount_kobo : 0;
        const feeKobo = typeof row.fee_kobo === 'number' ? row.fee_kobo : 0;
        const totalKobo =
          typeof row.total_charged_kobo === 'number' ? row.total_charged_kobo : amountKobo + feeKobo;
        const reversalRef = typeof row.reversal_reference === 'string' ? row.reversal_reference : null;

        byReference.set(reference, {
          id: `vtu-${reference}`,
          reference,
          userId,
          userName,
          userRole,
          service: normalizeLiveService(row.service),
          network: toNetworkId(row.network),
          provider: 'VTU.ng Sandbox',
          recipient: typeof row.recipient === 'string' ? row.recipient : '—',
          planName:
            typeof row.product_name === 'string' && row.product_name
              ? row.product_name
              : `${String(row.network || '')} ${String(row.service || 'VTU')}`.trim(),
          amount: koboToNaira(amountKobo),
          fee: koboToNaira(feeKobo),
          totalCost: koboToNaira(totalKobo),
          status: normalizeLiveTxStatus(row.status, refunded),
          createdAt: typeof row.created_at === 'string' ? row.created_at : new Date().toISOString(),
          isDemo: false,
          metadata: refunded
            ? {
                adminNote: reversalRef
                  ? `Refunded to wallet (${reversalRef})`
                  : 'Refunded to wallet',
              }
            : undefined,
        });
      }

      for (const row of walletRows) {
        const reference = typeof row.reference === 'string' ? row.reference : String(row.id ?? '');
        const orderRef = typeof row.order_reference === 'string' ? row.order_reference : '';
        const direction = typeof row.direction === 'string' ? row.direction : '';
        if (!reference || byReference.has(reference)) continue;
        if (direction === 'debit' && orderRef && byReference.has(orderRef)) continue;
        const amountKobo = typeof row.amount_kobo === 'number' ? row.amount_kobo : 0;
        const source = typeof row.source === 'string' ? row.source : '';

        byReference.set(reference, {
          id: `wallet-${reference}`,
          reference,
          userId,
          userName,
          userRole,
          service: normalizeLiveService(undefined, source),
          provider: direction === 'credit' ? 'Wallet Credit' : 'Wallet Debit',
          recipient: currentUser?.phone || currentUser?.email || 'Wallet',
          planName:
            typeof row.description === 'string' && row.description
              ? row.description
              : source.replace(/_/g, ' ') || 'Wallet Transaction',
          amount: koboToNaira(amountKobo),
          fee: 0,
          totalCost: koboToNaira(amountKobo),
          status: normalizeLiveTxStatus(row.status),
          createdAt: typeof row.created_at === 'string' ? row.created_at : new Date().toISOString(),
          isDemo: false,
        });
      }

      setLiveTransactions(Array.from(byReference.values()));
    } finally {
      setLiveLoading(false);
    }
  }, [currentUser?.email, currentUser?.fullName, currentUser?.id, currentUser?.phone, currentUser?.role, isLiveSession, refreshLaravelWalletBalance]);

  useEffect(() => {
    if (isLiveSession) {
      void loadLiveTransactions();
    } else {
      setLiveTransactions([]);
      setLiveError(null);
    }
  }, [isLiveSession, loadLiveTransactions]);

  const filtered = useMemo(() => {
    const base = isLiveSession
      ? liveTransactions
      : state.transactions.filter((t) => t.userId === currentUser?.id);
    const q = search.trim().toLowerCase();
    const list = base.filter((t) => {
      if (serviceFilter !== 'ALL' && t.service !== serviceFilter) return false;
      if (statusFilter !== 'ALL' && t.status !== statusFilter) return false;
      if (!q) return true;
      return (
        t.reference.toLowerCase().includes(q) ||
        t.recipient.toLowerCase().includes(q) ||
        t.planName.toLowerCase().includes(q) ||
        (t.network || t.provider || '').toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'newest') return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      if (sortBy === 'oldest') return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      if (sortBy === 'amount_desc') return b.totalCost - a.totalCost;
      return a.totalCost - b.totalCost;
    });
  }, [isLiveSession, liveTransactions, state.transactions, currentUser?.id, search, serviceFilter, statusFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paginated = filtered.slice((page - 1) * pageSize, page * pageSize);

  const inOutSummary = useMemo(() => {
    let moneyIn = 0;
    let moneyOut = 0;
    for (const tx of filtered) {
      if (tx.status !== 'Successful') continue;
      const isCredit = tx.service === 'Wallet Funding' && tx.metadata?.paymentMethod === 'Credit';
      if (isCredit) moneyIn += tx.totalCost;
      else moneyOut += tx.totalCost;
    }
    return { moneyIn, moneyOut };
  }, [filtered]);

  const groupedPaginated = useMemo(() => {
    const groups: Array<{ label: string; items: Transaction[] }> = [];
    const now = new Date();
    const todayStr = now.toDateString();
    const yest = new Date(now);
    yest.setDate(now.getDate() - 1);
    const yestStr = yest.toDateString();

    for (const tx of paginated) {
      const d = new Date(tx.createdAt);
      const label = Number.isNaN(d.getTime())
        ? 'Earlier'
        : d.toDateString() === todayStr
          ? 'Today'
          : d.toDateString() === yestStr
            ? 'Yesterday'
            : d.toLocaleDateString('en-NG', { day: '2-digit', month: 'short', year: 'numeric' });
      const last = groups[groups.length - 1];
      if (last && last.label === label) {
        last.items.push(tx);
      } else {
        groups.push({ label, items: [tx] });
      }
    }
    return groups;
  }, [paginated]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <h1 className="font-display text-lg font-extrabold text-[#101D35]">
            {scope === 'reseller' ? 'Reseller Transactions' : 'Transactions'}
          </h1>
          <p className="text-xs text-[#64748B]">Tap any transaction to view or share its receipt.</p>
        </div>
        <div className="flex items-center gap-2">
          {isLiveSession && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={liveLoading}
              onClick={() => void loadLiveTransactions()}
            >
              <RefreshCw className={cn('h-3.5 w-3.5', liveLoading && 'animate-spin')} />
              Refresh
            </Button>
          )}
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              exportTransactionsCsv(filtered);
              toast.success(
                isLiveSession
                  ? 'Exported transactions to CSV.'
                  : 'Exported demo transactions to CSV.'
              );
            }}
          >
            <Download className="h-3.5 w-3.5" />
            CSV
          </Button>
        </div>
      </div>

      {isLiveSession && liveError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 flex items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{liveError}</span>
          </div>
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadLiveTransactions()}>
            Retry
          </Button>
        </div>
      )}

      {/* Filters + In/Out Strip */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center gap-2.5">
          <ListSearchInput
            value={search}
            onChange={(next) => {
              setSearch(next);
              setPage(1);
            }}
            placeholder="Search reference, phone, network"
            ariaLabel="Search transactions"
          />

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 lg:w-auto shrink-0">
            <Select
              value={serviceFilter}
              onChange={(e) => {
                setServiceFilter(e.target.value);
                setPage(1);
              }}
              className="h-10 rounded-[12px]"
            >
              <option value="ALL">All Services</option>
              <option value="Data">Data</option>
              <option value="Airtime">Airtime</option>
              <option value="Electricity">Electricity</option>
              <option value="Cable TV">Cable TV</option>
              <option value="Education PIN">Education PIN</option>
              <option value="Wallet Funding">Wallet Funding</option>
            </Select>

            <Select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="h-10 rounded-[12px]"
            >
              <option value="ALL">All Statuses</option>
              <option value="Successful">Successful</option>
              <option value="Pending">Pending</option>
              <option value="Failed">Failed</option>
              <option value="Reversed">Reversed</option>
            </Select>

            <Select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
              className="h-10 rounded-[12px] col-span-2 sm:col-span-1"
            >
              <option value="newest">Newest First</option>
              <option value="oldest">Oldest First</option>
              <option value="amount_desc">Highest Amount</option>
              <option value="amount_asc">Lowest Amount</option>
            </Select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E2E8F0] text-[13px] text-[#64748B]">
          <div className="flex items-center gap-4">
            <span>
              In: <strong className="tabular-nums text-[#16A34A]">+{formatNaira(inOutSummary.moneyIn)}</strong>
            </span>
            <span>
              Out: <strong className="tabular-nums text-[#0A1633]">-{formatNaira(inOutSummary.moneyOut)}</strong>
            </span>
          </div>
          <div className="flex items-center gap-3">
            {(search || serviceFilter !== 'ALL' || statusFilter !== 'ALL') && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setServiceFilter('ALL');
                  setStatusFilter('ALL');
                  setPage(1);
                }}
                className="font-semibold text-[#0B3CFF] hover:underline cursor-pointer"
              >
                Clear all
              </button>
            )}
            <span className="tabular-nums">
              {filtered.length} {isLiveSession ? 'loaded ' : ''}
              {filtered.length === 1 ? 'transaction' : 'transactions'}
            </span>
          </div>
        </div>
      </Card>

      <Card className="p-0 overflow-hidden">
        {isLiveSession && liveLoading && paginated.length === 0 ? (
          <PageSkeleton variant="list" rows={6} />
        ) : isLiveSession && liveError && paginated.length === 0 ? (
          <ErrorState
            message={liveError}
            retrying={liveLoading}
            onRetry={() => void loadLiveTransactions()}
          />
        ) : paginated.length === 0 ? (
          search || serviceFilter !== 'ALL' || statusFilter !== 'ALL' ? (
            <SmartEmptyState
              title="No matching transactions"
              subtitle="Try clearing your search or status filter to view your history."
              actionLabel="Clear filter"
              variant="secondary"
              onAction={() => {
                setSearch('');
                setServiceFilter('ALL');
                setStatusFilter('ALL');
              }}
            />
          ) : (
            <SmartEmptyState
              title="No transactions yet"
              subtitle="Your data, airtime, bill payments, and wallet funding will appear here."
              actionLabel="Buy Data"
              actionTo={scope === 'reseller' ? '/reseller/buy-data' : '/dashboard/buy-data'}
            />
          )
        ) : (
          <>
            <div>
              {groupedPaginated.map((group) => (
                <div key={group.label}>
                  <div className="px-4 py-1.5 bg-[#F6F8FF] border-y border-[#E5EAF2]/80 text-[11px] font-bold text-[#64748B]">
                    {group.label}
                  </div>
                  <div className="divide-y divide-[#E5EAF2]/70">
                    {group.items.map((tx) => {
                      const isCredit = tx.service === 'Wallet Funding' && tx.metadata?.paymentMethod === 'Credit';
                      const timeStr = new Date(tx.createdAt).toLocaleTimeString('en-NG', {
                        hour: '2-digit',
                        minute: '2-digit',
                      });
                      const IconComp = isCredit
                        ? ArrowDownLeft
                        : tx.service === 'Data'
                          ? Wifi
                          : tx.service === 'Airtime'
                            ? Smartphone
                            : Zap;
                      const iconBg = isCredit
                        ? 'bg-[#DCFCE7] text-[#16A34A]'
                        : tx.service === 'Data'
                          ? 'bg-[#EAF0FF] text-[#0B3CFF]'
                          : tx.service === 'Airtime'
                            ? 'bg-[#EAF0FF] text-[#0B3CFF]'
                            : 'bg-[#FFEDD5] text-[#EA580C]';
                      const statusCls =
                        tx.status === 'Successful'
                          ? 'text-[#16A34A]'
                          : tx.status === 'Pending'
                            ? 'text-[#EA580C]'
                            : tx.status === 'Failed'
                              ? 'text-[#DC2626]'
                              : 'text-[#6B7280]';

                      return (
                        <button
                          key={tx.id}
                          type="button"
                          onClick={() => setSelectedTx(tx)}
                          className="w-full text-left px-4 py-2.5 hover:bg-[#F6F8FF] transition-colors flex items-center justify-between gap-3 cursor-pointer"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span className={cn('h-9 w-9 rounded-[12px] flex items-center justify-center shrink-0', iconBg)}>
                              <IconComp className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
                            </span>
                            <div className="min-w-0">
                              <p className="font-sans font-semibold text-xs text-[#111827] truncate">
                                {isCredit ? 'Wallet Deposit' : tx.planName}
                              </p>
                              <p className="text-[11px] text-[#6B7280] break-words">
                                {tx.recipient} · {timeStr}
                              </p>
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <p
                              className={cn(
                                'tabular-nums text-xs font-bold',
                                isCredit ? 'text-[#16A34A]' : 'text-[#111827]'
                              )}
                            >
                              {isCredit ? `+${formatNaira(tx.totalCost)}` : `-${formatNaira(tx.totalCost)}`}
                            </p>
                            <p className={cn('text-[11px] font-semibold', statusCls)}>
                              {tx.status}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <PaginationBar
              page={page}
              totalPages={totalPages}
              totalLabel={`Showing ${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, filtered.length)} of ${filtered.length} ${isLiveSession ? 'loaded ' : ''}transactions`}
              onPageChange={(next) => setPage(next)}
            />
          </>
        )}
      </Card>

      <ReceiptModal transaction={selectedTx} open={Boolean(selectedTx)} onClose={() => setSelectedTx(null)} />
    </div>
  );
}
