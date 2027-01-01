import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { LARAVEL_API_ROUTES } from '../../../../shared/constants/api';
import { createIdempotencyKey, formatKobo } from '../../../../shared/constants/vtu';
import { canAccessAdminPortal, canAccessSuperAdminPortal, useMobileAuth } from '../../contexts/AuthContext';
import { useAppTheme } from '../../contexts/ThemeContext';
import { ButtonLoadingContent, FintechInput, InlineLoading } from '../../components/FintechUI';
import { mobileApiRequest } from '../../services/mobileApiClient';
import { showConfirmDialog } from '../../services/confirmDialog';
import { mobileNotify } from '../../services/notify';
import { THEME } from '../../theme/tokens';
import {
  AdminDetailModal,
  AdminDetailRow,
  AdminEmptyState,
  AdminFilterChips,
  AdminKpiGrid,
  AdminSearchBar,
  AdminSectionShell,
  formatAdminDate,
} from './AdminSharedUI';

const PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 350;

interface AdminFinancePagination {
  current_page: number;
  per_page: number;
  total: number;
  last_page: number;
  from: number | null;
  to: number | null;
}

interface AdminCustomerSummary {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  role: string;
  status: string;
}

interface AdminDeposit {
  id: string;
  reference: string;
  user_id: string;
  wallet_id: string;
  amount_kobo: number;
  fee_kobo: number;
  net_amount_kobo: number;
  channel: string;
  status: string;
  reconciliation_state: string;
  can_reconcile: boolean;
  gateway_reference: string | null;
  note: string | null;
  verified_at: string | null;
  created_at: string | null;
  customer: AdminCustomerSummary | null;
  payment: {
    id: string;
    reference: string;
    gateway: string;
    currency: string;
    channel: string | null;
    status: string;
    paid_at: string | null;
  } | null;
  wallet?: {
    id: string;
    currency: string;
    status: string;
    available_balance_kobo: number;
    ledger_balance_kobo: number;
  } | null;
  wallet_transaction?: {
    id: string;
    reference: string;
    direction: string;
    source: string;
    amount_kobo: number;
    balance_before_kobo: number;
    balance_after_kobo: number;
    status: string;
    created_at: string | null;
  } | null;
}

interface AdminDepositSummary {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
  expired: number;
  reconciliation_required: number;
  approved_volume_kobo: number;
  pending_volume_kobo: number;
}

interface AdminWithdrawal {
  id: string;
  reference: string;
  user_id: string;
  wallet_id: string;
  amount_kobo: number;
  fee_kobo: number;
  bank_name: string | null;
  account_number_masked: string | null;
  account_name: string | null;
  status: string;
  review_reason: string | null;
  reviewed_by: {
    id: string;
    full_name: string;
    email: string;
  } | null;
  processed_at: string | null;
  created_at: string | null;
  customer: AdminCustomerSummary | null;
  wallet: {
    id: string;
    currency: string;
    status: string;
    available_balance_kobo: number;
    ledger_balance_kobo: number;
    locked_balance_kobo: number;
  } | null;
}

interface AdminWithdrawalSummary {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
  pending_volume_kobo: number;
  approved_volume_kobo: number;
}

interface AdminQueuePayload<T, TSummary> {
  items: T[];
  summary: TSummary;
  pagination: AdminFinancePagination;
}

interface AdminWithdrawalListPayload extends AdminQueuePayload<AdminWithdrawal, AdminWithdrawalSummary> {
  payout_workflow: {
    enabled: boolean;
    mode: string;
    blocker: string;
  };
}

interface AdminWithdrawalDetailPayload {
  withdrawal: AdminWithdrawal;
  payout_workflow: {
    enabled: boolean;
    mode: string;
    blocker: string;
  };
}

interface AdminDepositDetailPayload {
  deposit: AdminDeposit;
}

interface AdminReconcilePayload {
  deposit_id: string;
  deposit_reference: string;
  deposit_status: string;
  payment_reference: string;
  payment_status: string;
  transaction_reference: string;
  already_settled: boolean;
}

type AdminQueueError = {
  message: string;
  page: number;
  statusCode?: number;
};

const DEPOSIT_STATUS_OPTIONS = [
  'All',
  'Pending',
  'Reconciliation Required',
  'Approved',
  'Failed',
] as const;
type DepositStatusOption = (typeof DEPOSIT_STATUS_OPTIONS)[number];

const DEPOSIT_CHANNEL_OPTIONS = ['All', 'Paystack', 'Bank Transfer'] as const;
type DepositChannelOption = (typeof DEPOSIT_CHANNEL_OPTIONS)[number];

const WITHDRAWAL_STATUS_OPTIONS = ['All', 'Pending', 'Approved', 'Rejected'] as const;
type WithdrawalStatusOption = (typeof WITHDRAWAL_STATUS_OPTIONS)[number];

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

function buildAdminQuery(params: Record<string, string | number | null>): string {
  const query = Object.entries(params)
    .filter(([, value]) => value !== null && value !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join('&');
  return query ? `?${query}` : '';
}

function humanizeFinanceStatus(status: string): string {
  return status.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function AdminQueueError({
  title,
  error,
  onRetry,
  onSignOut,
}: {
  title: string;
  error: AdminQueueError;
  onRetry: () => void;
  onSignOut: (() => void) | null;
}) {
  return (
    <View style={styles.errorCard} accessibilityRole="alert">
      <Text style={styles.errorTitle}>{title}</Text>
      <Text style={styles.errorMessage}>{error.message}</Text>
      <View style={styles.errorActions}>
        <Pressable
          style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}
          onPress={onRetry}
        >
          <Text style={styles.retryButtonText}>Retry</Text>
        </Pressable>
        {error.statusCode === 401 && onSignOut ? (
          <Pressable
            style={({ pressed }) => [styles.signOutButton, pressed && styles.pressed]}
            onPress={onSignOut}
          >
            <Text style={styles.signOutButtonText}>Sign Out</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// 5. WALLET MANAGEMENT (Partially Live: GET /api/v1/wallet)
// ---------------------------------------------------------------------------

interface LivePlatformWalletUser {
  id: string;
  full_name: string;
  email: string;
  role: string;
  wallet: {
    available_balance_kobo: number;
    ledger_balance_kobo: number;
    locked_balance_kobo: number;
    status: string;
  } | null;
}

export function AdminWalletManagementScreen() {
  const { user, wallet, isDemoMode, authSource, refreshLaravelWalletData } = useMobileAuth();
  const { colors } = useAppTheme();
  const [refreshing, setRefreshing] = useState(false);
  const [targetAccount, setTargetAccount] = useState('');
  const [operation, setOperation] = useState<'Credit' | 'Debit'>('Credit');
  const [amountInput, setAmountInput] = useState('');
  const [auditReason, setAuditReason] = useState('');
  const [validationMessage, setValidationMessage] = useState('');
  const [platformFloatKobo, setPlatformFloatKobo] = useState<number | null>(null);
  const [totalWalletsCount, setTotalWalletsCount] = useState<number | null>(null);
  const [customerWallets, setCustomerWallets] = useState<LivePlatformWalletUser[]>([]);
  const [platformLoading, setPlatformLoading] = useState(false);
  const [submittingAdjustment, setSubmittingAdjustment] = useState(false);

  const isLive = !isDemoMode && authSource === 'laravel';
  const isSuperAdmin = canAccessSuperAdminPortal(user);

  const loadPlatformWallets = useCallback(async () => {
    if (!isLive) return;
    setPlatformLoading(true);
    try {
      const [overviewRes, usersRes] = await Promise.all([
        mobileApiRequest<{
          wallets?: { total_float_kobo?: number; total_wallets?: number };
        }>(LARAVEL_API_ROUTES.ADMIN.METRICS, { method: 'GET' }),
        mobileApiRequest<{ items?: LivePlatformWalletUser[] }>(
          `${LARAVEL_API_ROUTES.ADMIN.USERS}?per_page=25`,
          { method: 'GET' }
        ),
      ]);
      if (overviewRes.success && overviewRes.data?.wallets) {
        if (typeof overviewRes.data.wallets.total_float_kobo === 'number') {
          setPlatformFloatKobo(overviewRes.data.wallets.total_float_kobo);
        }
        if (typeof overviewRes.data.wallets.total_wallets === 'number') {
          setTotalWalletsCount(overviewRes.data.wallets.total_wallets);
        }
      }
      if (usersRes.success && Array.isArray(usersRes.data?.items)) {
        const sorted = [...usersRes.data.items].sort(
          (a, b) =>
            (b.wallet?.available_balance_kobo ?? 0) - (a.wallet?.available_balance_kobo ?? 0)
        );
        setCustomerWallets(sorted);
      }
    } finally {
      setPlatformLoading(false);
    }
  }, [isLive]);

  useEffect(() => {
    if (isLive) {
      void loadPlatformWallets();
    }
  }, [isLive, loadPlatformWallets]);

  const handleRefresh = useCallback(async () => {
    if (!isLive) return;
    setRefreshing(true);
    try {
      await Promise.all([refreshLaravelWalletData(), loadPlatformWallets()]);
    } finally {
      setRefreshing(false);
    }
  }, [isLive, refreshLaravelWalletData, loadPlatformWallets]);

  const handleExecuteAdjustment = () => {
    if (!isLive || !isSuperAdmin || submittingAdjustment) return;
    const parsedAmount = Number(amountInput);
    if (!targetAccount.trim()) {
      setValidationMessage('Enter a target customer/reseller email or user ID.');
      return;
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount < 1 || parsedAmount > 5000000) {
      setValidationMessage('Enter a valid NGN amount between ₦1 and ₦5,000,000.');
      return;
    }
    if (auditReason.trim().length < 8) {
      setValidationMessage('Mandatory audit reason must be at least 8 characters.');
      return;
    }

    const direction = operation === 'Debit' ? 'debit' : 'credit';
    const amountKobo = Math.round(parsedAmount * 100);
    showConfirmDialog({
      title: `Confirm Live ${operation}`,
      description: `Apply ${operation.toUpperCase()} of ₦${parsedAmount.toLocaleString('en-NG')} to ${targetAccount.trim()}? Reason: "${auditReason.trim()}"`,
      confirmLabel: `Execute ${operation}`,
      variant: operation === 'Debit' ? 'danger' : 'primary',
      onConfirm: () => {
        void (async () => {
          setSubmittingAdjustment(true);
          try {
            const idempotencyKey = `mob-adj-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
            const res = await mobileApiRequest<{
              transaction?: { reference?: string };
            }>(LARAVEL_API_ROUTES.ADMIN.WALLET_ADJUST, {
              method: 'POST',
              headers: {
                'Idempotency-Key': idempotencyKey,
              },
              body: JSON.stringify({
                target: targetAccount.trim(),
                direction,
                amount_kobo: amountKobo,
                reason: auditReason.trim(),
              }),
              timeoutMs: 12000,
            });

            if (!res.success) {
              const msg = res.message || 'Manual wallet adjustment failed.';
              setValidationMessage(msg);
              mobileNotify.error(msg, { title: 'Adjustment Failed' });
              return;
            }

            const ref = res.data?.transaction?.reference;
            setValidationMessage(
              ref
                ? `Audited ${direction} applied (${ref}).`
                : `Audited ${direction} applied successfully.`
            );
            setAuditReason('');
            mobileNotify.success(`Wallet ${direction} applied.`, { title: 'Adjustment Complete' });
            await Promise.all([refreshLaravelWalletData(), loadPlatformWallets()]);
          } finally {
            setSubmittingAdjustment(false);
          }
        })();
      },
    });
  };

  return (
    <AdminSectionShell
      eyebrow="Treasury & Float"
      title="Wallet Management"
      subtitle="Inspect platform wallet float, customer balances, and execute audited credit or debit adjustments."
      refreshing={refreshing}
      onRefresh={() => void handleRefresh()}
    >

      {isLive ? (
        <View style={styles.heroCard}>
          <Text style={styles.heroLabel}>Total Platform Wallet Float (Live)</Text>
          <Text style={styles.heroAmount}>
            {platformLoading && platformFloatKobo === null
              ? 'Loading...'
              : platformFloatKobo !== null
                ? formatKobo(platformFloatKobo)
                : 'Unavailable'}
          </Text>
          <Text style={styles.heroSub}>
            {totalWalletsCount !== null
              ? `Across ${totalWalletsCount} platform wallets`
              : 'Synced with wallet ledger'}
          </Text>
        </View>
      ) : null}

      <View style={styles.heroCard}>
        <Text style={styles.heroLabel}>Authenticated Admin Wallet Balance</Text>
        <Text style={styles.heroAmount}>
          {wallet ? formatKobo(wallet.availableBalanceKobo) : 'Unavailable'}
        </Text>
        <Text style={styles.heroSub}>
          Ledger: {wallet ? formatKobo(wallet.ledgerBalanceKobo) : 'Unavailable'} · Locked:{' '}
          {wallet ? formatKobo(wallet.lockedBalanceKobo) : 'Unavailable'}
        </Text>
        <Text style={styles.heroSub}>
          Account: {user?.email || 'admin'} · Status: {wallet ? wallet.status : 'Unavailable'}
        </Text>
      </View>

      <View
        style={[
          styles.formCard,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <Text style={[styles.formTitle, { color: colors.textPrimary }]}>
          Audited Manual Wallet Adjustment
        </Text>
        <Text style={[styles.itemSub, { color: colors.textSecondary }]}>
          All manual wallet credits and debits require an explicit audit reason and server-side
          row-locked ledger transactions.
        </Text>

        <AdminFilterChips
          options={['Credit', 'Debit'] as const}
          selected={operation}
          onSelect={setOperation}
        />

        <FintechInput
          value={targetAccount}
          onChangeText={(v) => {
            setTargetAccount(v);
            setValidationMessage('');
          }}
          placeholder="Target user email or ID"
          autoCapitalize="none"
          style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
        />

        <FintechInput
          value={amountInput}
          onChangeText={(v) => {
            setAmountInput(v);
            setValidationMessage('');
          }}
          placeholder="Amount in NGN (e.g. 5000)"
          keyboardType="numeric"
          style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
        />

        <FintechInput
          value={auditReason}
          onChangeText={(v) => {
            setAuditReason(v);
            setValidationMessage('');
          }}
          placeholder="Mandatory audit reason / ticket reference"
          multiline
          style={[
            styles.multilineInput,
            { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary },
          ]}
        />

        {validationMessage ? (
          <View style={styles.noticeBox}>
            <Text style={styles.noticeText}>{validationMessage}</Text>
          </View>
        ) : null}

        {isLive && isSuperAdmin ? (
          <Pressable
            disabled={submittingAdjustment}
            style={({ pressed }) => [
              styles.secondaryBtn,
              submittingAdjustment && { opacity: 0.5 },
              pressed && styles.pressed,
            ]}
            onPress={handleExecuteAdjustment}
          >
            <Text style={styles.secondaryBtnText}>
              {submittingAdjustment ? 'Executing Adjustment...' : `Execute ${operation} Adjustment`}
            </Text>
          </Pressable>
        ) : (
          <View style={styles.noticeBox}>
            <Text style={styles.noticeText}>
              Manual wallet adjustments require a live Super Admin session.
            </Text>
          </View>
        )}
      </View>

      {isLive ? (
        <View
          style={[
            styles.formCard,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <Text style={[styles.formTitle, { color: colors.textPrimary }]}>
            Customer Wallet Balances ({customerWallets.length})
          </Text>
          {platformLoading && customerWallets.length === 0 ? (
            <InlineLoading label="Loading customer wallets..." />
          ) : customerWallets.length === 0 ? (
            <Text style={[styles.itemSub, { color: colors.textSecondary }]}>
              No customer wallet records found.
            </Text>
          ) : (
            customerWallets.map((cw) => (
              <View
                key={cw.id}
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  paddingVertical: 10,
                  borderTopWidth: 1,
                  borderTopColor: colors.border,
                }}
              >
                <View style={{ flex: 1, paddingRight: 10 }}>
                  <Text
                    style={{ fontFamily: THEME.fonts.semibold, fontSize: 13, color: colors.textPrimary }}
                    numberOfLines={1}
                  >
                    {cw.full_name}
                  </Text>
                  <Text
                    style={{ fontFamily: THEME.fonts.regular, fontSize: 11, color: colors.textSecondary }}
                    numberOfLines={1}
                  >
                    {cw.email}
                  </Text>
                </View>
                <Text
                  style={{
                    fontFamily: THEME.fonts.mono,
                    fontSize: 13,
                    fontWeight: '700',
                    color: THEME.colors.tealDark,
                  }}
                >
                  {formatKobo(cw.wallet?.available_balance_kobo ?? 0)}
                </Text>
              </View>
            ))
          )}
        </View>
      ) : null}
    </AdminSectionShell>
  );
}

// ---------------------------------------------------------------------------
// 6. DEPOSITS
// ---------------------------------------------------------------------------

export function AdminDepositsScreen() {
  const { user, isDemoMode, authSource, signOut } = useMobileAuth();
  const { colors } = useAppTheme();
  const enabled = !isDemoMode && authSource === 'laravel' && canAccessAdminPortal(user);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, SEARCH_DEBOUNCE_MS);
  const [statusFilter, setStatusFilter] = useState<DepositStatusOption>('All');
  const [channelFilter, setChannelFilter] = useState<DepositChannelOption>('All');
  const [items, setItems] = useState<AdminDeposit[]>([]);
  const [summary, setSummary] = useState<AdminDepositSummary | null>(null);
  const [pagination, setPagination] = useState<AdminFinancePagination | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState<AdminQueueError | null>(null);
  const [selected, setSelected] = useState<AdminDeposit | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [reconciling, setReconciling] = useState(false);
  const [reconcileError, setReconcileError] = useState('');
  const requestSeq = useRef(0);
  const detailSeq = useRef(0);

  const fetchPage = useCallback(async (page: number, mode: 'replace' | 'append' | 'refresh') => {
    if (!enabled) return;
    const seq = ++requestSeq.current;
    if (mode === 'append') setLoadingMore(true);
    else if (mode === 'refresh') setRefreshing(true);
    else setLoading(true);
    setError(null);

    try {
      const status = statusFilter === 'All'
        ? null
        : statusFilter === 'Reconciliation Required'
        ? 'reconciliation_required'
        : statusFilter === 'Failed'
        ? 'failed'
        : statusFilter.toLowerCase();
      const channel = channelFilter === 'All'
        ? null
        : channelFilter === 'Bank Transfer'
        ? 'bank_transfer'
        : 'paystack';
      const query = buildAdminQuery({
        per_page: PAGE_SIZE,
        page,
        search: debouncedSearch.trim(),
        status,
        channel,
      });
      const response = await mobileApiRequest<AdminQueuePayload<AdminDeposit, AdminDepositSummary>>(
        `${LARAVEL_API_ROUTES.ADMIN.DEPOSITS}${query}`,
        { method: 'GET' }
      );

      if (seq !== requestSeq.current) return;
      if (
        !response.success ||
        !response.data ||
        !Array.isArray(response.data.items) ||
        !response.data.summary ||
        !response.data.pagination
      ) {
        const message = response.message || 'Could not load deposits.';
        setError({ message, page, statusCode: response.statusCode });
        if (mode !== 'append') {
          setItems([]);
          setSummary(null);
          setPagination(null);
          setHasLoaded(false);
        }
        return;
      }

      setItems((previous) => mode === 'append' ? [...previous, ...response.data!.items] : response.data!.items);
      setSummary(response.data.summary);
      setPagination(response.data.pagination);
      setHasLoaded(true);
    } finally {
      if (seq === requestSeq.current) {
        setLoading(false);
        setLoadingMore(false);
        setRefreshing(false);
      }
    }
  }, [enabled, debouncedSearch, statusFilter, channelFilter]);

  useEffect(() => {
    if (!enabled) {
      requestSeq.current += 1;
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
    void fetchPage(1, 'replace');
  }, [enabled, fetchPage]);

  const loadDepositDetail = useCallback(async (id: string) => {
    if (!enabled) return;
    const seq = ++detailSeq.current;
    setDetailLoading(true);
    setDetailError('');
    try {
      const response = await mobileApiRequest<AdminDepositDetailPayload>(
        LARAVEL_API_ROUTES.ADMIN.DEPOSIT_DETAIL(encodeURIComponent(id)),
        { method: 'GET' }
      );
      if (seq !== detailSeq.current) return;
      if (response.success && response.data?.deposit) {
        setSelected(response.data.deposit);
      } else {
        setDetailError(response.message || 'Could not load full deposit details.');
      }
    } finally {
      if (seq === detailSeq.current) setDetailLoading(false);
    }
  }, [enabled]);

  const openDepositDetail = (deposit: AdminDeposit) => {
    setSelected(deposit);
    setDetailError('');
    setReconcileError('');
    void loadDepositDetail(deposit.id);
  };

  const submitReconciliation = async (deposit: AdminDeposit) => {
    if (!enabled || !deposit.can_reconcile || deposit.channel !== 'paystack' || reconciling) return;
    setReconciling(true);
    setReconcileError('');
    try {
      const response = await mobileApiRequest<AdminReconcilePayload>(
        LARAVEL_API_ROUTES.ADMIN.DEPOSIT_RECONCILE(encodeURIComponent(deposit.id)),
        {
          method: 'POST',
          idempotencyKey: createIdempotencyKey('admin_dep'),
          body: JSON.stringify({}),
        }
      );
      if (!response.success || !response.data?.deposit_id) {
        setReconcileError(response.message || 'Paystack verification did not complete.');
        return;
      }

      mobileNotify.success(response.message || 'Deposit verified.', {
        title: 'Deposit Reconciliation Complete',
      });
      await fetchPage(1, 'refresh');
      await loadDepositDetail(deposit.id);
    } finally {
      setReconciling(false);
    }
  };

  const confirmReconciliation = () => {
    if (!selected?.can_reconcile || selected.channel !== 'paystack') return;
    showConfirmDialog({
      title: 'Verify Paystack deposit?',
      description:
        'This verifies the payment directly with Paystack before crediting the wallet.',
      confirmLabel: 'Verify & Reconcile',
      onConfirm: () => void submitReconciliation(selected),
    });
  };

  const filtersActive = search.trim() !== '' || statusFilter !== 'All' || channelFilter !== 'All';
  const hasMore = pagination ? pagination.current_page < pagination.last_page : false;

  return (
    <AdminSectionShell
      eyebrow="Settlement & Reconciliation"
      title="Deposits"
      subtitle="Inspect live deposit records and reconcile Paystack payments through server-side verification."
      refreshing={refreshing}
      onRefresh={enabled ? () => void fetchPage(1, 'refresh') : undefined}
    >

      <AdminKpiGrid
        items={[
          { label: 'Matching Deposits', value: summary ? String(summary.total) : loading ? '…' : 'Unavailable' },
          { label: 'Pending Volume', value: summary ? formatKobo(summary.pending_volume_kobo) : loading ? '…' : 'Unavailable', accent: THEME.colors.warning },
          { label: 'Needs Reconciliation', value: summary ? String(summary.reconciliation_required) : loading ? '…' : 'Unavailable', accent: THEME.colors.violet },
          { label: 'Approved Volume', value: summary ? formatKobo(summary.approved_volume_kobo) : loading ? '…' : 'Unavailable', accent: THEME.colors.tealDark },
        ]}
      />

      <AdminSearchBar
        value={search}
        onChangeText={setSearch}
        placeholder="Search reference, customer name, email, or phone..."
      />

      <AdminFilterChips
        options={DEPOSIT_STATUS_OPTIONS}
        selected={statusFilter}
        onSelect={setStatusFilter}
      />

      <AdminFilterChips
        options={DEPOSIT_CHANNEL_OPTIONS}
        selected={channelFilter}
        onSelect={setChannelFilter}
      />

      {error ? (
        <AdminQueueError
          title="Deposit Query Error"
          error={error}
          onRetry={() => void fetchPage(error.page, error.page > 1 ? 'append' : 'replace')}
          onSignOut={() => void signOut()}
        />
      ) : null}

      {enabled && loading && items.length === 0 ? (
        <View style={styles.loader}>
          <InlineLoading size="page" label="Loading..." />
        </View>
      ) : null}

      {!enabled ? (
        <AdminEmptyState
          title="Deposit Records Unavailable"
          description="Sign in as an administrator to view deposit records."
        />
      ) : null}

      {enabled && !loading && !error && hasLoaded && items.length === 0 ? (
        <AdminEmptyState
          title={filtersActive ? 'No deposits match these filters' : 'No deposit records found'}
          description={filtersActive ? 'Adjust your filters and try again.' : 'No deposit records found.'}
        />
      ) : null}

      {items.map((item) => (
          <Pressable
            key={item.id}
            onPress={() => openDepositDetail(item)}
            style={({ pressed }) => [
              styles.itemCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={`View deposit ${item.reference}`}
          >
            <View style={styles.itemTopRow}>
              <View style={styles.itemTitleCol}>
                <Text style={[styles.itemRef, { color: colors.primary }]} numberOfLines={1}>{item.reference}</Text>
                <Text style={[styles.itemTitle, { color: colors.textPrimary }]}>{item.channel.replace(/_/g, ' ')}</Text>
              </View>
              <Text style={[styles.statusPill, { color: item.reconciliation_state === 'reconciliation_required' ? THEME.colors.warning : colors.textSecondary, borderColor: item.reconciliation_state === 'reconciliation_required' ? THEME.colors.warning : colors.border }]}>
                {humanizeFinanceStatus(item.reconciliation_state)}
              </Text>
            </View>
            <Text style={[styles.itemSub, { color: colors.textSecondary }]} numberOfLines={1}>
              {item.customer ? `${item.customer.full_name} (${item.customer.email})` : item.user_id}
            </Text>
            <View style={styles.itemMetaRow}>
              <Text style={[styles.itemMetaMono, { color: colors.textSecondary }]}>{formatAdminDate(item.created_at)}</Text>
              <Text style={[styles.itemAmount, { color: colors.textPrimary }]}>{formatKobo(item.amount_kobo)}</Text>
            </View>
          </Pressable>
      ))}

      {pagination && items.length > 0 ? (
        <View style={styles.pagination}>
          <Text style={[styles.paginationText, { color: colors.textSecondary }]}>
            Showing {items.length} of {pagination.total} deposit{pagination.total === 1 ? '' : 's'}
          </Text>
          {hasMore ? (
            <Pressable
              style={({ pressed }) => [
                styles.loadMoreButton,
                { borderColor: colors.border, backgroundColor: colors.surface },
                pressed && styles.pressed,
              ]}
              disabled={loadingMore}
              onPress={() => void fetchPage(pagination.current_page + 1, 'append')}
            >
              {loadingMore ? <ButtonLoadingContent label="Loading..." color={colors.primary} /> : (
                <Text style={[styles.loadMoreText, { color: colors.primary }]}>Load more</Text>
              )}
            </Pressable>
          ) : (
            <Text style={[styles.paginationText, { color: colors.textSecondary }]}>End of results</Text>
          )}
        </View>
      ) : null}

      <AdminDetailModal
        visible={Boolean(selected)}
        title={selected?.reference || 'Deposit Details'}
        subtitle={selected ? `${selected.channel.replace(/_/g, ' ')} · ${humanizeFinanceStatus(selected.reconciliation_state)}` : undefined}
        onClose={() => {
          detailSeq.current += 1;
          setSelected(null);
          setDetailError('');
          setReconcileError('');
        }}
      >
        {selected ? (
          <>
            {detailLoading ? <InlineLoading size="inline" label="Loading..." /> : null}
            {detailError ? <Text style={styles.detailError}>{detailError} List data remains visible.</Text> : null}
            <AdminDetailRow label="Deposit ID" value={selected.id} mono />
            <AdminDetailRow label="Status" value={humanizeFinanceStatus(selected.status)} />
            <AdminDetailRow label="Reconciliation" value={humanizeFinanceStatus(selected.reconciliation_state)} />
            <AdminDetailRow label="Channel" value={selected.channel.replace(/_/g, ' ')} />
            <AdminDetailRow label="Amount" value={formatKobo(selected.amount_kobo)} mono />
            <AdminDetailRow label="Fee / Net Amount" value={`${formatKobo(selected.fee_kobo)} / ${formatKobo(selected.net_amount_kobo)}`} mono />
            <AdminDetailRow label="Customer" value={selected.customer?.full_name || 'Unavailable'} />
            <AdminDetailRow label="Customer Email" value={selected.customer?.email || 'Unavailable'} />
            <AdminDetailRow label="Customer Phone" value={selected.customer?.phone || 'Not provided'} mono />
            <AdminDetailRow label="Gateway Reference" value={selected.gateway_reference || '—'} mono />
            <AdminDetailRow label="Created" value={formatAdminDate(selected.created_at)} />
            <AdminDetailRow label="Verified" value={formatAdminDate(selected.verified_at)} />
            <AdminDetailRow label="Note" value={selected.note || '—'} />
            {selected.payment ? (
              <>
                <AdminDetailRow label="Payment Reference" value={selected.payment.reference} mono />
                <AdminDetailRow label="Payment Gateway / Status" value={`${selected.payment.gateway} · ${humanizeFinanceStatus(selected.payment.status)}`} />
                <AdminDetailRow label="Payment Channel / Currency" value={`${selected.payment.channel || '—'} · ${selected.payment.currency}`} />
                <AdminDetailRow label="Payment Paid At" value={formatAdminDate(selected.payment.paid_at)} />
              </>
            ) : null}
            {selected.wallet ? (
              <>
                <AdminDetailRow label="Wallet Status" value={`${selected.wallet.currency} · ${selected.wallet.status}`} />
                <AdminDetailRow label="Wallet Available" value={formatKobo(selected.wallet.available_balance_kobo)} mono />
                <AdminDetailRow label="Wallet Ledger" value={formatKobo(selected.wallet.ledger_balance_kobo)} mono />
              </>
            ) : null}
            {selected.wallet_transaction ? (
              <>
                <AdminDetailRow label="Settlement Transaction" value={selected.wallet_transaction.reference} mono />
                <AdminDetailRow label="Settlement Amount" value={formatKobo(selected.wallet_transaction.amount_kobo)} mono />
                <AdminDetailRow label="Settlement Status" value={humanizeFinanceStatus(selected.wallet_transaction.status)} last />
              </>
            ) : null}
            {reconcileError ? <Text style={styles.detailError}>{reconcileError}</Text> : null}
            {selected.can_reconcile && selected.channel === 'paystack' ? (
              <Pressable
                style={({ pressed }) => [styles.reconcileButton, pressed && styles.pressed, reconciling && styles.disabledButton]}
                disabled={reconciling}
                onPress={confirmReconciliation}
                accessibilityRole="button"
              >
                {reconciling ? <ButtonLoadingContent label="Verifying..." /> : (
                  <Text style={styles.reconcileButtonText}>Verify with Paystack & Reconcile</Text>
                )}
              </Pressable>
            ) : null}
          </>
        ) : null}
      </AdminDetailModal>
    </AdminSectionShell>
  );
}

// ---------------------------------------------------------------------------
// 7. WITHDRAWALS
// ---------------------------------------------------------------------------

export function AdminWithdrawalsScreen() {
  const { user, isDemoMode, authSource, signOut } = useMobileAuth();
  const { colors } = useAppTheme();
  const enabled = !isDemoMode && authSource === 'laravel' && canAccessAdminPortal(user);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, SEARCH_DEBOUNCE_MS);
  const [statusFilter, setStatusFilter] = useState<WithdrawalStatusOption>('All');
  const [items, setItems] = useState<AdminWithdrawal[]>([]);
  const [summary, setSummary] = useState<AdminWithdrawalSummary | null>(null);
  const [pagination, setPagination] = useState<AdminFinancePagination | null>(null);
  const [payoutBlocker, setPayoutBlocker] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState<AdminQueueError | null>(null);
  const [selected, setSelected] = useState<AdminWithdrawal | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const requestSeq = useRef(0);
  const detailSeq = useRef(0);

  const fetchPage = useCallback(async (page: number, mode: 'replace' | 'append' | 'refresh') => {
    if (!enabled) return;
    const seq = ++requestSeq.current;
    if (mode === 'append') setLoadingMore(true);
    else if (mode === 'refresh') setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const query = buildAdminQuery({
        per_page: PAGE_SIZE,
        page,
        search: debouncedSearch.trim(),
        status: statusFilter === 'All' ? null : statusFilter.toLowerCase(),
      });
      const response = await mobileApiRequest<AdminWithdrawalListPayload>(
        `${LARAVEL_API_ROUTES.ADMIN.WITHDRAWALS}${query}`,
        { method: 'GET' }
      );
      if (seq !== requestSeq.current) return;
      if (
        !response.success ||
        !response.data ||
        !Array.isArray(response.data.items) ||
        !response.data.summary ||
        !response.data.pagination
      ) {
        const message = response.message || 'Could not load withdrawals from Laravel.';
        setError({ message, page, statusCode: response.statusCode });
        if (mode !== 'append') {
          setItems([]);
          setSummary(null);
          setPagination(null);
          setPayoutBlocker('');
          setHasLoaded(false);
        }
        return;
      }
      setItems((previous) => mode === 'append' ? [...previous, ...response.data!.items] : response.data!.items);
      setSummary(response.data.summary);
      setPagination(response.data.pagination);
      setPayoutBlocker(response.data.payout_workflow?.blocker || 'Withdrawal processing is disabled until a safe wallet reservation, release, and payout workflow exists.');
      setHasLoaded(true);
    } finally {
      if (seq === requestSeq.current) {
        setLoading(false);
        setLoadingMore(false);
        setRefreshing(false);
      }
    }
  }, [enabled, debouncedSearch, statusFilter]);

  useEffect(() => {
    if (!enabled) {
      requestSeq.current += 1;
      setItems([]);
      setSummary(null);
      setPagination(null);
      setPayoutBlocker('');
      setHasLoaded(false);
      return;
    }
    setItems([]);
    setSummary(null);
    setPagination(null);
    setHasLoaded(false);
    void fetchPage(1, 'replace');
  }, [enabled, fetchPage]);

  const loadWithdrawalDetail = useCallback(async (id: string) => {
    if (!enabled) return;
    const seq = ++detailSeq.current;
    setDetailLoading(true);
    setDetailError('');
    try {
      const response = await mobileApiRequest<AdminWithdrawalDetailPayload>(
        LARAVEL_API_ROUTES.ADMIN.WITHDRAWAL_DETAIL(encodeURIComponent(id)),
        { method: 'GET' }
      );
      if (seq !== detailSeq.current) return;
      if (response.success && response.data?.withdrawal) {
        setSelected(response.data.withdrawal);
      } else {
        setDetailError(response.message || 'Could not load full withdrawal details.');
      }
    } finally {
      if (seq === detailSeq.current) setDetailLoading(false);
    }
  }, [enabled]);

  const openWithdrawalDetail = (withdrawal: AdminWithdrawal) => {
    setSelected(withdrawal);
    setDetailError('');
    void loadWithdrawalDetail(withdrawal.id);
  };

  const filtersActive = search.trim() !== '' || statusFilter !== 'All';
  const hasMore = pagination ? pagination.current_page < pagination.last_page : false;

  return (
    <AdminSectionShell
      eyebrow="Payout Governance"
      title="Withdrawals"
      subtitle="Monitor withdrawal requests and masked payout destination details."
      refreshing={refreshing}
      onRefresh={enabled ? () => void fetchPage(1, 'refresh') : undefined}
    >

      <AdminKpiGrid
        items={[
          { label: 'Matching Requests', value: summary ? String(summary.total) : loading ? '…' : 'Unavailable' },
          { label: 'Pending Requests', value: summary ? String(summary.pending) : loading ? '…' : 'Unavailable', accent: THEME.colors.warning },
          { label: 'Pending Volume', value: summary ? formatKobo(summary.pending_volume_kobo) : loading ? '…' : 'Unavailable', accent: THEME.colors.violet },
          { label: 'Approved Volume', value: summary ? formatKobo(summary.approved_volume_kobo) : loading ? '…' : 'Unavailable', accent: THEME.colors.tealDark },
        ]}
      />

      <AdminSearchBar
        value={search}
        onChangeText={setSearch}
        placeholder="Search reference, customer, email, phone, or bank..."
      />

      <AdminFilterChips
        options={WITHDRAWAL_STATUS_OPTIONS}
        selected={statusFilter}
        onSelect={setStatusFilter}
      />

      {error ? (
        <AdminQueueError
          title="Withdrawal Query Error"
          error={error}
          onRetry={() => void fetchPage(error.page, error.page > 1 ? 'append' : 'replace')}
          onSignOut={() => void signOut()}
        />
      ) : null}

      {enabled && loading && items.length === 0 ? (
        <View style={styles.loader}>
          <InlineLoading size="page" label="Loading..." />
        </View>
      ) : null}

      {!enabled ? (
        <AdminEmptyState
          title="Withdrawal Records Unavailable"
          description="Sign in as an administrator to view withdrawal requests."
        />
      ) : null}

      {enabled && !loading && !error && hasLoaded && items.length === 0 ? (
        <AdminEmptyState
          title={filtersActive ? 'No withdrawals match these filters' : 'No withdrawal requests found'}
          description={filtersActive ? 'Adjust your filters and try again.' : 'No withdrawal requests found.'}
        />
      ) : null}

      {items.map((item) => (
        <Pressable
          key={item.id}
          onPress={() => openWithdrawalDetail(item)}
          style={({ pressed }) => [
            styles.itemCard,
            { backgroundColor: colors.surface, borderColor: colors.border },
            pressed && styles.pressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel={`View withdrawal ${item.reference}`}
        >
          <View style={styles.itemTopRow}>
            <View style={styles.itemTitleCol}>
              <Text style={[styles.itemRef, { color: colors.primary }]} numberOfLines={1}>{item.reference}</Text>
              <Text style={[styles.itemTitle, { color: colors.textPrimary }]}>{humanizeFinanceStatus(item.status)}</Text>
            </View>
            <Text style={[styles.statusPill, { color: colors.textSecondary, borderColor: colors.border }]}>
              Monitoring only
            </Text>
          </View>
          <Text style={[styles.itemSub, { color: colors.textSecondary }]} numberOfLines={1}>
            {item.customer ? `${item.customer.full_name} (${item.customer.email})` : item.user_id}
          </Text>
          <Text style={[styles.itemSub, { color: colors.textSecondary }]} numberOfLines={1}>
            {item.bank_name || 'Bank unavailable'} · {item.account_number_masked || 'Account masked'}
          </Text>
          <View style={styles.itemMetaRow}>
            <Text style={[styles.itemMetaMono, { color: colors.textSecondary }]}>{formatAdminDate(item.created_at)}</Text>
            <Text style={[styles.itemAmount, { color: colors.textPrimary }]}>{formatKobo(item.amount_kobo)}</Text>
          </View>
        </Pressable>
      ))}

      {pagination && items.length > 0 ? (
        <View style={styles.pagination}>
          <Text style={[styles.paginationText, { color: colors.textSecondary }]}>
            Showing {items.length} of {pagination.total} withdrawal{pagination.total === 1 ? '' : 's'}
          </Text>
          {hasMore ? (
            <Pressable
              style={({ pressed }) => [
                styles.loadMoreButton,
                { borderColor: colors.border, backgroundColor: colors.surface },
                pressed && styles.pressed,
              ]}
              disabled={loadingMore}
              onPress={() => void fetchPage(pagination.current_page + 1, 'append')}
            >
              {loadingMore ? <ButtonLoadingContent label="Loading..." color={colors.primary} /> : (
                <Text style={[styles.loadMoreText, { color: colors.primary }]}>Load more</Text>
              )}
            </Pressable>
          ) : (
            <Text style={[styles.paginationText, { color: colors.textSecondary }]}>End of results</Text>
          )}
        </View>
      ) : null}

      <AdminDetailModal
        visible={Boolean(selected)}
        title={selected?.reference || 'Withdrawal Details'}
        subtitle={selected ? humanizeFinanceStatus(selected.status) : undefined}
        onClose={() => {
          detailSeq.current += 1;
          setSelected(null);
          setDetailError('');
        }}
      >
        {selected ? (
          <>
            {detailLoading ? <InlineLoading size="inline" label="Loading..." /> : null}
            {detailError ? <Text style={styles.detailError}>{detailError} List data remains visible.</Text> : null}
            <AdminDetailRow label="Withdrawal ID" value={selected.id} mono />
            <AdminDetailRow label="Status" value={humanizeFinanceStatus(selected.status)} />
            <AdminDetailRow label="Amount / Fee" value={`${formatKobo(selected.amount_kobo)} / ${formatKobo(selected.fee_kobo)}`} mono />
            <AdminDetailRow label="Customer" value={selected.customer?.full_name || 'Unavailable'} />
            <AdminDetailRow label="Customer Email" value={selected.customer?.email || 'Unavailable'} />
            <AdminDetailRow label="Customer Phone" value={selected.customer?.phone || 'Not provided'} mono />
            <AdminDetailRow label="Bank" value={selected.bank_name || 'Unavailable'} />
            <AdminDetailRow label="Account Name" value={selected.account_name || 'Unavailable'} />
            <AdminDetailRow label="Account Number" value={selected.account_number_masked || 'Masked by server'} mono />
            <AdminDetailRow label="Created" value={formatAdminDate(selected.created_at)} />
            <AdminDetailRow label="Processed" value={formatAdminDate(selected.processed_at)} />
            <AdminDetailRow label="Review Reason" value={selected.review_reason || '—'} />
            <AdminDetailRow label="Reviewed By" value={selected.reviewed_by?.full_name || '—'} />
            {selected.wallet ? (
              <>
                <AdminDetailRow label="Wallet Status" value={`${selected.wallet.currency} · ${selected.wallet.status}`} />
                <AdminDetailRow label="Available / Ledger / Locked" value={`${formatKobo(selected.wallet.available_balance_kobo)} / ${formatKobo(selected.wallet.ledger_balance_kobo)} / ${formatKobo(selected.wallet.locked_balance_kobo)}`} mono last />
              </>
            ) : null}
            <Text style={styles.monitoringOnlyNote}>
              Approval and rejection are disabled. {payoutBlocker || 'A safe wallet reservation, release, and payout workflow is not available.'}
            </Text>
          </>
        ) : null}
      </AdminDetailModal>
    </AdminSectionShell>
  );
}

const styles = StyleSheet.create({
  itemCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 6,
  },
  itemTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 10,
  },
  itemTitleCol: {
    flex: 1,
    gap: 2,
  },
  itemRef: {
    fontFamily: THEME.fonts.mono,
    fontSize: 11,
    fontWeight: '700',
  },
  itemTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
    fontWeight: '700',
  },
  itemSub: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
    lineHeight: 17,
  },
  itemMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 2,
    gap: 8,
  },
  itemMetaMono: {
    fontFamily: THEME.fonts.mono,
    fontSize: 11,
    flex: 1,
  },
  itemAmount: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
    fontWeight: '700',
  },
  statusPill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 4,
    fontFamily: THEME.fonts.semibold,
    fontSize: 10,
    fontWeight: '600',
    overflow: 'hidden',
  },
  loader: {
    marginVertical: 24,
  },
  errorCard: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    gap: 7,
  },
  errorTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
    fontWeight: '700',
    color: '#991B1B',
  },
  errorMessage: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
    lineHeight: 17,
    color: '#B91C1C',
  },
  errorActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  retryButton: {
    backgroundColor: THEME.colors.electricBlue,
    borderRadius: 10,
    paddingVertical: 9,
    paddingHorizontal: 18,
  },
  retryButtonText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  signOutButton: {
    borderColor: '#FCA5A5',
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 9,
    paddingHorizontal: 18,
    backgroundColor: '#FFFFFF',
  },
  signOutButtonText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
    color: '#B91C1C',
  },
  detailError: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    color: '#991B1B',
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
  },
  reconcileButton: {
    backgroundColor: THEME.colors.electricBlue,
    borderRadius: 12,
    minHeight: 44,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reconcileButtonText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  disabledButton: {
    opacity: 0.6,
  },
  monitoringOnlyNote: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
    borderWidth: 1,
    borderRadius: 12,
    padding: 11,
    color: '#92400E',
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
    lineHeight: 17,
  },
  pagination: {
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
  },
  paginationText: {
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
  },
  loadMoreButton: {
    minWidth: 140,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 11,
    paddingHorizontal: 20,
    alignItems: 'center',
  },
  loadMoreText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
  },
  heroCard: {
    backgroundColor: THEME.colors.deepNavy,
    borderRadius: 20,
    padding: 18,
    gap: 6,
  },
  heroLabel: {
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
    color: '#CBD5E1',
  },
  heroAmount: {
    fontFamily: THEME.fonts.extrabold,
    fontSize: 26,
    fontWeight: '800',
    color: THEME.colors.white,
  },
  heroSub: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
    color: '#94A3B8',
  },
  formCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  formTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 15,
    fontWeight: '700',
  },
  multilineInput: {
    minHeight: 74,
    textAlignVertical: 'top',
    paddingTop: 12,
  },
  noticeBox: {
    backgroundColor: '#EFF6FF',
    borderColor: '#BFDBFE',
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
  },
  noticeText: {
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
    color: '#1E3A8A',
    lineHeight: 17,
  },
  secondaryBtn: {
    backgroundColor: THEME.colors.electricBlue,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  secondaryBtnText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  pressed: {
    opacity: 0.84,
  },
});
