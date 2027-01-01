import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { LARAVEL_API_ROUTES } from '../../../../shared/constants/api';
import { formatKobo } from '../../../../shared/constants/vtu';
import type { TransactionStatus, WalletLedgerSource } from '../../../../shared/types';
import {
  canAccessAdminPortal,
  canAccessSuperAdminPortal,
  getTransactionTypeLabel,
  useMobileAuth,
} from '../../contexts/AuthContext';
import { useAppTheme } from '../../contexts/ThemeContext';
import { mobileApiRequest } from '../../services/mobileApiClient';
import { mobileNotify } from '../../services/notify';
import { ButtonLoadingContent, FintechInput, InlineLoading, StatusBadge } from '../../components/FintechUI';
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

interface ApiTxCustomer {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  role: string;
  status: string;
}

interface ApiTxRelatedOrder {
  id: string;
  reference: string;
  service: string;
  network: string | null;
  recipient: string | null;
  status: string;
  provider_status?: string | null;
  pending_reason?: string | null;
  completed_at: string | null;
}

interface ApiTxWallet {
  id: string;
  currency: string;
  status: string;
  available_balance_kobo: number;
  ledger_balance_kobo: number;
}

interface ApiAdminTransaction {
  id: string;
  wallet_id: string;
  user_id: string;
  reference: string;
  direction: 'credit' | 'debit';
  source: string;
  amount_kobo: number;
  balance_before_kobo: number;
  balance_after_kobo: number;
  status: string;
  description: string | null;
  related_order_id: string | null;
  created_at: string | null;
  customer: ApiTxCustomer | null;
  related_order: ApiTxRelatedOrder | null;
  wallet?: ApiTxWallet | null;
}

interface ApiTxSummary {
  total: number;
  successful: number;
  pending: number;
  failed: number;
  reversed: number;
  total_volume_kobo: number;
  credit_volume_kobo: number;
  debit_volume_kobo: number;
}

interface ApiTxPagination {
  current_page: number;
  per_page: number;
  total: number;
  last_page: number;
  from: number | null;
  to: number | null;
}

interface ApiTxListPayload {
  items: ApiAdminTransaction[];
  summary: ApiTxSummary;
  pagination: ApiTxPagination;
}

interface ApiTxDetailPayload {
  transaction: ApiAdminTransaction;
}

const STATUS_OPTIONS = ['All', 'Successful', 'Pending', 'Failed', 'Reversed'] as const;
type TxStatusOption = (typeof STATUS_OPTIONS)[number];

const TYPE_OPTIONS = [
  'All',
  'Data',
  'Airtime',
  'Bills',
  'Funding',
  'Withdrawal',
  'Commission',
  'Reversal',
  'Adjustment',
] as const;
type TxTypeOption = (typeof TYPE_OPTIONS)[number];

const DATE_PRESETS = ['All Dates', 'Today', 'Last 7 Days', 'Last 30 Days', 'Custom'] as const;
type DatePresetOption = (typeof DATE_PRESETS)[number];

function toIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isValidIsoDate(val: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(val);
}

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(t);
  }, [value, delayMs]);
  return debounced;
}

function buildQuery(params: Record<string, string | number | null>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(params)) {
    if (v === null || v === '') continue;
    parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  }
  return parts.length > 0 ? `?${parts.join('&')}` : '';
}

function formatSourceLabel(source: string): string {
  const known = getTransactionTypeLabel(source as WalletLedgerSource);
  return known || source;
}

export function AdminTransactionsScreen() {
  const { user, isDemoMode, authSource, signOut } = useMobileAuth();
  const { colors } = useAppTheme();

  const enabled = !isDemoMode && authSource === 'laravel' && canAccessAdminPortal(user);
  const isSuperAdmin = enabled && canAccessSuperAdminPortal(user);

  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, SEARCH_DEBOUNCE_MS);
  const [statusFilter, setStatusFilter] = useState<TxStatusOption>('All');
  const [typeFilter, setTypeFilter] = useState<TxTypeOption>('All');
  const [datePreset, setDatePreset] = useState<DatePresetOption>('All Dates');
  const [fromDateInput, setFromDateInput] = useState('');
  const [toDateInput, setToDateInput] = useState('');

  const [items, setItems] = useState<ApiAdminTransaction[]>([]);
  const [summary, setSummary] = useState<ApiTxSummary | null>(null);
  const [pagination, setPagination] = useState<ApiTxPagination | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState<{
    kind: 'unauthenticated' | 'forbidden' | 'network' | 'validation' | 'server';
    message: string;
    page: number;
  } | null>(null);

  const [selectedTx, setSelectedTx] = useState<ApiAdminTransaction | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [reverseReason, setReverseReason] = useState('');
  const [reverseError, setReverseError] = useState('');
  const [reversing, setReversing] = useState(false);

  const requestSeq = useRef(0);
  const detailSeq = useRef(0);

  const resolvedDates = React.useMemo(() => {
    const now = new Date();
    if (datePreset === 'Today') {
      const today = toIsoDate(now);
      return { from: today, to: today, invalid: false };
    }
    if (datePreset === 'Last 7 Days') {
      const start = new Date(now);
      start.setDate(start.getDate() - 6);
      return { from: toIsoDate(start), to: toIsoDate(now), invalid: false };
    }
    if (datePreset === 'Last 30 Days') {
      const start = new Date(now);
      start.setDate(start.getDate() - 29);
      return { from: toIsoDate(start), to: toIsoDate(now), invalid: false };
    }
    if (datePreset === 'Custom') {
      const fromTrim = fromDateInput.trim();
      const toTrim = toDateInput.trim();
      const fromBad = fromTrim !== '' && !isValidIsoDate(fromTrim);
      const toBad = toTrim !== '' && !isValidIsoDate(toTrim);
      const inverted = fromTrim !== '' && toTrim !== '' && fromTrim > toTrim;
      return {
        from: fromTrim || null,
        to: toTrim || null,
        invalid: fromBad || toBad || inverted,
      };
    }
    return { from: null, to: null, invalid: false };
  }, [datePreset, fromDateInput, toDateInput]);

  const fetchPage = useCallback(
    async (page: number, mode: 'replace' | 'append' | 'refresh') => {
      if (!enabled) return;
      if (resolvedDates.invalid) {
        setError({
          kind: 'validation',
          page,
          message: 'Enter valid YYYY-MM-DD dates where the start date is not after the end date.',
        });
        return;
      }

      const seq = ++requestSeq.current;
      if (mode === 'append') setLoadingMore(true);
      else if (mode === 'refresh') setRefreshing(true);
      else setLoading(true);
      setError(null);

      try {
        const query = buildQuery({
          per_page: PAGE_SIZE,
          page,
          search: debouncedSearch.trim(),
          status: statusFilter === 'All' ? null : statusFilter,
          type: typeFilter === 'All' ? null : typeFilter.toLowerCase(),
          from_date: resolvedDates.from,
          to_date: resolvedDates.to,
        });

        const res = await mobileApiRequest<ApiTxListPayload>(
          `${LARAVEL_API_ROUTES.ADMIN.TRANSACTIONS}${query}`,
          { method: 'GET' }
        );

        if (seq !== requestSeq.current) return;

        if (!res.success || !res.data || !Array.isArray(res.data.items)) {
          const kind =
            res.statusCode === 401
              ? 'unauthenticated'
              : res.statusCode === 403
              ? 'forbidden'
              : res.statusCode === 422
              ? 'validation'
              : res.statusCode === undefined
              ? 'network'
              : 'server';
          setError({
            kind,
            page,
            message: res.message || 'Could not load platform transactions.',
          });
          return;
        }

        setItems((prev) => (mode === 'append' ? [...prev, ...res.data!.items] : res.data!.items));
        setSummary(res.data.summary);
        setPagination(res.data.pagination);
        setHasLoaded(true);
      } finally {
        if (seq === requestSeq.current) {
          setLoading(false);
          setLoadingMore(false);
          setRefreshing(false);
        }
      }
    },
    [enabled, debouncedSearch, statusFilter, typeFilter, resolvedDates]
  );

  useEffect(() => {
    if (!enabled) return;
    setItems([]);
    setPagination(null);
    void fetchPage(1, 'replace');
  }, [enabled, fetchPage]);

  const hasMore = pagination ? pagination.current_page < pagination.last_page : false;

  const openTransactionDetail = async (row: ApiAdminTransaction) => {
    setSelectedTx(row);
    setDetailError('');
    setReverseReason('');
    setReverseError('');
    if (!enabled) return;

    const seq = ++detailSeq.current;
    setDetailLoading(true);
    try {
      const res = await mobileApiRequest<ApiTxDetailPayload>(
        `${LARAVEL_API_ROUTES.ADMIN.TRANSACTIONS}/${encodeURIComponent(row.id)}`,
        { method: 'GET' }
      );
      if (seq !== detailSeq.current) return;
      if (res.success && res.data?.transaction) {
        setSelectedTx(res.data.transaction);
      } else {
        setDetailError(res.message || 'Could not refresh full transaction details.');
      }
    } finally {
      if (seq === detailSeq.current) {
        setDetailLoading(false);
      }
    }
  };

  const handleReverseTransaction = async () => {
    if (!selectedTx || !isSuperAdmin) return;
    const reason = reverseReason.trim();
    if (reason.length < 4) {
      setReverseError('Provide an audit reason (at least 4 characters).');
      return;
    }
    setReversing(true);
    setReverseError('');
    try {
      const res = await mobileApiRequest<{ message?: string }>(
        LARAVEL_API_ROUTES.ADMIN.TRANSACTION_REVERSE(selectedTx.id),
        {
          method: 'POST',
          idempotencyKey: `rev-${selectedTx.id}-${Date.now()}`,
          body: JSON.stringify({ reason }),
        }
      );
      if (!res.success) {
        setReverseError(res.message || 'Unable to reverse transaction.');
        return;
      }
      mobileNotify.success(
        res.message || `Transaction ${selectedTx.reference} reversed and customer wallet refunded.`
      );
      setSelectedTx(null);
      void fetchPage(1, 'refresh');
    } finally {
      setReversing(false);
    }
  };

  const filtersActive =
    search.trim() !== '' ||
    statusFilter !== 'All' ||
    typeFilter !== 'All' ||
    datePreset !== 'All Dates';

  return (
    <AdminSectionShell
      eyebrow="Ledger & Order Monitoring"
      title="Transactions"
      subtitle="Platform-wide transaction monitoring with search, filters, and audited reversals."
      refreshing={refreshing}
      onRefresh={enabled ? () => void fetchPage(1, 'refresh') : undefined}
    >

      <AdminKpiGrid
        items={[
          {
            label: 'Matching Entries',
            value: summary ? String(summary.total) : loading ? '…' : 'Unavailable',
            hint: filtersActive ? 'Filtered total' : 'All platform ledger rows',
          },
          {
            label: 'Total Volume',
            value: summary ? formatKobo(summary.total_volume_kobo) : loading ? '…' : 'Unavailable',
            accent: THEME.colors.electricBlue,
          },
          {
            label: 'Successful',
            value: summary ? String(summary.successful) : loading ? '…' : 'Unavailable',
            accent: THEME.colors.tealDark,
          },
          {
            label: 'Pending / Failed',
            value: summary
              ? `${summary.pending} / ${summary.failed}`
              : loading
              ? '…'
              : 'Unavailable',
            accent: THEME.colors.warning,
          },
        ]}
      />

      <AdminSearchBar
        value={search}
        onChangeText={setSearch}
        placeholder="Search reference, customer name, email, or phone..."
      />

      <AdminFilterChips
        options={TYPE_OPTIONS}
        selected={typeFilter}
        onSelect={setTypeFilter}
      />

      <AdminFilterChips
        options={STATUS_OPTIONS}
        selected={statusFilter}
        onSelect={setStatusFilter}
      />

      <AdminFilterChips
        options={DATE_PRESETS}
        selected={datePreset}
        onSelect={setDatePreset}
      />

      {datePreset === 'Custom' ? (
        <View style={[styles.dateRow, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <View style={styles.dateCol}>
            <Text style={[styles.dateLabel, { color: colors.textSecondary }]}>From (YYYY-MM-DD)</Text>
            <FintechInput
              value={fromDateInput}
              onChangeText={setFromDateInput}
              placeholder="2026-12-01"
              autoCapitalize="none"
              style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
            />
          </View>
          <View style={styles.dateCol}>
            <Text style={[styles.dateLabel, { color: colors.textSecondary }]}>To (YYYY-MM-DD)</Text>
            <FintechInput
              value={toDateInput}
              onChangeText={setToDateInput}
              placeholder="2026-12-31"
              autoCapitalize="none"
              style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
            />
          </View>
        </View>
      ) : null}

      {error ? (
        <View style={styles.errorCard} accessibilityRole="alert">
          <Text style={styles.errorTitle}>Transaction Query Error</Text>
          <Text style={styles.errorMessage}>{error.message}</Text>
          <View style={styles.errorBtnRow}>
            <Pressable
              style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
              onPress={() => void fetchPage(error.page, error.page > 1 ? 'append' : 'replace')}
            >
              <Text style={styles.retryBtnText}>Retry</Text>
            </Pressable>
            {error.kind === 'unauthenticated' ? (
              <Pressable
                style={({ pressed }) => [styles.signOutBtn, pressed && styles.pressed]}
                onPress={() => void signOut()}
              >
                <Text style={styles.signOutBtnText}>Sign Out</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      {enabled && loading && items.length === 0 ? (
        <View style={styles.loader}>
          <InlineLoading size="page" label="Loading..." />
        </View>
      ) : null}

      {enabled && !loading && !error && hasLoaded && items.length === 0 ? (
        <AdminEmptyState
          title={filtersActive ? 'No transactions match your filters' : 'No platform transactions yet'}
          description={
            filtersActive
              ? 'Try clearing your search term, type, status, or date range filter.'
              : 'The live Laravel database currently has no recorded wallet transactions.'
          }
        />
      ) : null}

      {items.map((tx) => (
        <Pressable
          key={tx.id}
          onPress={() => void openTransactionDetail(tx)}
          style={({ pressed }) => [
            styles.itemCard,
            { backgroundColor: colors.surface, borderColor: colors.border },
            pressed && styles.pressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel={`Inspect transaction ${tx.reference}`}
        >
          <View style={styles.itemTopRow}>
            <View style={styles.itemTitleCol}>
              <Text style={[styles.itemRef, { color: colors.primary }]} numberOfLines={1}>
                {tx.reference}
              </Text>
              <Text style={[styles.itemTitle, { color: colors.textPrimary }]} numberOfLines={1}>
                {formatSourceLabel(tx.source)}
              </Text>
            </View>
            <StatusBadge status={tx.status as TransactionStatus} />
          </View>
          <Text style={[styles.itemSub, { color: colors.textSecondary }]} numberOfLines={1}>
            {tx.customer ? `${tx.customer.full_name} (${tx.customer.email})` : tx.user_id}
          </Text>
          {tx.description ? (
            <Text style={[styles.itemSub, { color: colors.textSecondary }]} numberOfLines={1}>
              {tx.description}
            </Text>
          ) : null}
          <View style={styles.itemMetaRow}>
            <Text style={[styles.itemMetaMono, { color: colors.textSecondary }]} numberOfLines={1}>
              {formatAdminDate(tx.created_at)}
            </Text>
            <Text
              style={[
                styles.itemAmount,
                { color: tx.direction === 'credit' ? THEME.colors.tealDark : THEME.colors.danger },
              ]}
            >
              {tx.direction === 'credit' ? '+' : '-'}
              {formatKobo(tx.amount_kobo)}
            </Text>
          </View>
        </Pressable>
      ))}

      {pagination && items.length > 0 ? (
        <View style={styles.footerWrap}>
          <Text style={[styles.footerText, { color: colors.textSecondary }]}>
            Showing {items.length} of {pagination.total} transaction{pagination.total === 1 ? '' : 's'}
          </Text>
          {hasMore ? (
            <Pressable
              style={({ pressed }) => [
                styles.loadMoreBtn,
                { borderColor: colors.border, backgroundColor: colors.surface },
                pressed && styles.pressed,
              ]}
              disabled={loadingMore}
              onPress={() => void fetchPage(pagination.current_page + 1, 'append')}
            >
              {loadingMore ? (
                <ButtonLoadingContent label="Loading..." color={colors.primary} />
              ) : (
                <Text style={[styles.loadMoreText, { color: colors.primary }]}>Load more</Text>
              )}
            </Pressable>
          ) : (
            <Text style={[styles.footerText, { color: colors.textSecondary }]}>End of results</Text>
          )}
        </View>
      ) : null}

      <AdminDetailModal
        visible={Boolean(selectedTx)}
        title={selectedTx?.reference || 'Transaction Detail'}
        subtitle={selectedTx ? formatSourceLabel(selectedTx.source) : undefined}
        onClose={() => {
          setSelectedTx(null);
          setDetailError('');
        }}
      >
        {selectedTx ? (
          <>
            {detailLoading ? (
              <InlineLoading size="inline" label="Loading..." />
            ) : null}
            {detailError ? (
              <View style={styles.errorCard}>
                <Text style={styles.errorMessage}>{detailError}</Text>
              </View>
            ) : null}
            <AdminDetailRow label="Transaction ID" value={selectedTx.id} mono />
            <AdminDetailRow label="Reference" value={selectedTx.reference} mono />
            <AdminDetailRow label="Type / Source" value={formatSourceLabel(selectedTx.source)} />
            <AdminDetailRow label="Status" value={selectedTx.status} />
            <AdminDetailRow label="Direction" value={selectedTx.direction.toUpperCase()} />
            <AdminDetailRow label="Amount" value={formatKobo(selectedTx.amount_kobo)} mono />
            <AdminDetailRow
              label="Balance Before"
              value={formatKobo(selectedTx.balance_before_kobo)}
              mono
            />
            <AdminDetailRow
              label="Balance After"
              value={formatKobo(selectedTx.balance_after_kobo)}
              mono
            />
            <AdminDetailRow label="Description" value={selectedTx.description || '—'} />
            <AdminDetailRow label="Timestamp" value={formatAdminDate(selectedTx.created_at)} />

            {selectedTx.customer ? (
              <>
                <AdminDetailRow label="Account Holder" value={selectedTx.customer.full_name} />
                <AdminDetailRow label="Customer Email" value={selectedTx.customer.email} />
                <AdminDetailRow
                  label="Customer Phone"
                  value={selectedTx.customer.phone || 'Not provided'}
                  mono
                />
                <AdminDetailRow
                  label="Account Role / Status"
                  value={`${selectedTx.customer.role} · ${selectedTx.customer.status}`}
                />
              </>
            ) : null}

            {selectedTx.wallet ? (
              <>
                <AdminDetailRow
                  label="Wallet Status"
                  value={`${selectedTx.wallet.currency} · ${selectedTx.wallet.status}`}
                />
                <AdminDetailRow
                  label="Current Wallet Available"
                  value={formatKobo(selectedTx.wallet.available_balance_kobo)}
                  mono
                />
              </>
            ) : null}

            {selectedTx.related_order ? (
              <>
                <AdminDetailRow
                  label="Linked Order Ref"
                  value={selectedTx.related_order.reference}
                  mono
                />
                <AdminDetailRow
                  label="Order Service"
                  value={`${selectedTx.related_order.service}${
                    selectedTx.related_order.network ? ` · ${selectedTx.related_order.network}` : ''
                  }`}
                />
                <AdminDetailRow
                  label="Order Recipient"
                  value={selectedTx.related_order.recipient || '—'}
                  mono
                />
                <AdminDetailRow
                  label="Order Status"
                  value={selectedTx.related_order.status}
                  last
                />
              </>
            ) : null}

            {(selectedTx.status === 'pending' || selectedTx.status === 'failed' || selectedTx.related_order?.pending_reason) ? (
              <View style={styles.diagnosticBox}>
                <Text style={styles.diagnosticTitle}>PENDING / PROVIDER DIAGNOSTIC</Text>
                <Text style={styles.diagnosticBody}>
                  {selectedTx.related_order?.pending_reason ||
                    'No provider error message was recorded (awaiting provider callback or manual verification).'}
                </Text>
                {selectedTx.related_order?.provider_status ? (
                  <Text style={styles.diagnosticMeta}>
                    Provider Status: {selectedTx.related_order.provider_status}
                  </Text>
                ) : null}
              </View>
            ) : null}

            {isSuperAdmin &&
            selectedTx.direction === 'debit' &&
            (selectedTx.status === 'pending' || selectedTx.status === 'failed') ? (
              <View style={styles.reverseBox}>
                <Text style={[styles.reverseLabel, { color: colors.textSecondary }]}>
                  Reversal Audit Reason (refunds {formatKobo(selectedTx.amount_kobo)} to customer)
                </Text>
                <FintechInput
                  value={reverseReason}
                  onChangeText={(text) => {
                    setReverseReason(text);
                    setReverseError('');
                  }}
                  placeholder="e.g. Provider confirmed failure or timeout"
                  style={{
                    backgroundColor: colors.background,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                  }}
                />
                {reverseError ? (
                  <Text style={styles.reverseError}>{reverseError}</Text>
                ) : null}
                <Pressable
                  disabled={reversing}
                  onPress={() => void handleReverseTransaction()}
                  style={({ pressed }) => [
                    styles.reverseBtn,
                    reversing && { opacity: 0.65 },
                    pressed && styles.pressed,
                  ]}
                >
                  {reversing ? (
                    <ButtonLoadingContent label="Reversing..." color="#FFFFFF" />
                  ) : (
                    <Text style={styles.reverseBtnText}>Reverse &amp; Refund Customer Wallet</Text>
                  )}
                </Pressable>
              </View>
            ) : null}
          </>
        ) : null}
      </AdminDetailModal>
    </AdminSectionShell>
  );
}

const styles = StyleSheet.create({
  loader: {
    marginVertical: 24,
  },
  dateRow: {
    flexDirection: 'row',
    gap: 10,
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
  },
  dateCol: {
    flex: 1,
    gap: 4,
  },
  dateLabel: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 11,
    fontWeight: '600',
  },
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
  errorCard: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    gap: 6,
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
  errorBtnRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  retryBtn: {
    backgroundColor: THEME.colors.electricBlue,
    borderRadius: 10,
    paddingVertical: 9,
    paddingHorizontal: 18,
  },
  retryBtnText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  signOutBtn: {
    borderColor: '#FCA5A5',
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 9,
    paddingHorizontal: 18,
    backgroundColor: '#FFFFFF',
  },
  signOutBtnText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
    color: '#B91C1C',
  },
  footerWrap: {
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
  },
  footerText: {
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
  },
  loadMoreBtn: {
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
  pressed: {
    opacity: 0.84,
  },
  diagnosticBox: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 4,
    marginTop: 4,
  },
  diagnosticTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 10,
    fontWeight: '700',
    color: '#B45309',
  },
  diagnosticBody: {
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
    color: '#78350F',
    lineHeight: 17,
  },
  diagnosticMeta: {
    fontFamily: THEME.fonts.mono,
    fontSize: 11,
    color: '#92400E',
  },
  reverseBox: {
    gap: 8,
    paddingTop: 6,
  },
  reverseLabel: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    fontWeight: '600',
  },
  reverseError: {
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
    color: '#B91C1C',
  },
  reverseBtn: {
    backgroundColor: '#DC2626',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  reverseBtnText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
