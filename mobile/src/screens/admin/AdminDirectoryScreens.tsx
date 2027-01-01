import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { LARAVEL_API_ROUTES } from '../../../../shared/constants/api';
import { formatKobo } from '../../../../shared/constants/vtu';
import type { ResellerLevel } from '../../../../shared/types';
import { canAccessAdminPortal, useMobileAuth } from '../../contexts/AuthContext';
import { useAppTheme } from '../../contexts/ThemeContext';
import { mobileApiRequest } from '../../services/mobileApiClient';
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

/**
 * Live Laravel-backed Admin directories & Phase 2 account management.
 *
 *   GET   /api/v1/admin/users               -> customer accounts (role = customer)
 *   PATCH /api/v1/admin/users/{id}/status   -> activate / suspend customer or reseller
 *   GET   /api/v1/admin/resellers           -> reseller accounts (role = reseller)
 *   PATCH /api/v1/admin/resellers/{id}/tier -> update reseller pricing tier
 *
 * Authentication reuses the existing mobile API client, which attaches the stored
 * Sanctum bearer token. Authorization is enforced server-side (auth:sanctum + admin
 * middleware); these screens never send or trust a client-side role.
 */

const CUSTOMERS_ENDPOINT = LARAVEL_API_ROUTES.ADMIN.USERS;
const RESELLERS_ENDPOINT = '/api/v1/admin/resellers';
const PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 350;
const SUPPORTED_RESELLER_TIERS: readonly ResellerLevel[] = [
  'Standard',
  'Agent',
  'Premium Agent',
  'Enterprise',
];

// ---------------------------------------------------------------------------
// API response contracts (mirror AdminUserController serializers)
// ---------------------------------------------------------------------------

interface ApiDirectoryWallet {
  currency: string;
  available_balance_kobo: number;
  ledger_balance_kobo: number;
  locked_balance_kobo: number;
  status: string;
}

interface ApiResellerProfile {
  reseller_level: string;
  business_name: string | null;
  api_access_enabled: boolean;
}

interface ApiDirectoryUser {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  role: string;
  status: string;
  state: string;
  referral_code: string | null;
  email_verified: boolean;
  email_verified_at: string | null;
  kyc_verified: boolean;
  kyc_verified_at: string | null;
  two_factor_enabled: boolean;
  last_login_at: string | null;
  created_at: string | null;
  wallet: ApiDirectoryWallet | null;
  reseller_profile?: ApiResellerProfile | null;
}

interface ApiDirectorySummary {
  total: number;
  active: number;
  pending_verification: number;
  suspended: number;
}

interface ApiDirectoryPagination {
  current_page: number;
  per_page: number;
  total: number;
  last_page: number;
  from: number | null;
  to: number | null;
}

interface ApiDirectoryPayload {
  items: ApiDirectoryUser[];
  summary?: ApiDirectorySummary;
  pagination: ApiDirectoryPagination;
}

interface ApiAccountMutationPayload {
  user: ApiDirectoryUser;
  changed: boolean;
  audit_logged: boolean;
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

type DirectoryErrorKind = 'unauthenticated' | 'forbidden' | 'network' | 'server' | 'format';

interface DirectoryError {
  kind: DirectoryErrorKind;
  message: string;
  page: number;
}

function classifyDirectoryError(
  statusCode: number | undefined,
  message: string | undefined,
  page: number
): DirectoryError {
  const cleanMessage = (message || '').trim();
  if (statusCode === 401) {
    return {
      kind: 'unauthenticated',
      page,
      message:
        'The server rejected your session (HTTP 401). Sign out and sign in again with an administrator account.',
    };
  }
  if (statusCode === 403) {
    return {
      kind: 'forbidden',
      page,
      message:
        cleanMessage ||
        'This account does not have administrator privileges on the server (HTTP 403).',
    };
  }
  if (statusCode === undefined) {
    return {
      kind: 'network',
      page,
      message: `Could not reach the Laravel API. ${cleanMessage}`.trim(),
    };
  }
  return {
    kind: 'server',
    page,
    message: `${cleanMessage || 'Request failed'} (HTTP ${statusCode})`,
  };
}

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const handle = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(handle);
  }, [value, delayMs]);
  return debounced;
}

/** Phone-like queries drop spaces/dashes so "0803 111 2222" matches the stored number. */
function normalizeSearchTerm(raw: string): string {
  const trimmed = raw.trim().slice(0, 100);
  if (trimmed !== '' && /^[\d\s\-()+]+$/.test(trimmed)) {
    return trimmed.replace(/[^\d]/g, '');
  }
  return trimmed;
}

function buildQuery(params: Record<string, string | number | null>): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === '') continue;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  }
  return parts.length > 0 ? `?${parts.join('&')}` : '';
}

interface DirectoryQueryOptions {
  search: string;
  status: string | null;
  tier: string | null;
}

function useAdminDirectory(endpoint: string, options: DirectoryQueryOptions) {
  const { user, isDemoMode, authSource, signOut } = useMobileAuth();
  const enabled = !isDemoMode && authSource === 'laravel' && canAccessAdminPortal(user);

  const debouncedSearch = useDebouncedValue(options.search, SEARCH_DEBOUNCE_MS);
  const normalizedSearch = normalizeSearchTerm(debouncedSearch);
  const { status, tier } = options;

  const [items, setItems] = useState<ApiDirectoryUser[]>([]);
  const [summary, setSummary] = useState<ApiDirectorySummary | null>(null);
  const [pagination, setPagination] = useState<ApiDirectoryPagination | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<DirectoryError | null>(null);
  const [hasLoaded, setHasLoaded] = useState(false);
  const requestSeq = useRef(0);

  const fetchPage = useCallback(
    async (page: number, mode: 'replace' | 'append' | 'refresh') => {
      if (!enabled) return;
      const seq = ++requestSeq.current;

      if (mode === 'append') setLoadingMore(true);
      else if (mode === 'refresh') setRefreshing(true);
      else setLoading(true);
      setError(null);

      try {
        const query = buildQuery({
          per_page: PAGE_SIZE,
          page,
          search: normalizedSearch,
          status,
          tier,
        });
        const res = await mobileApiRequest<ApiDirectoryPayload>(`${endpoint}${query}`, {
          method: 'GET',
        });
        if (seq !== requestSeq.current) return;

        if (!res.success || !res.data) {
          setError(classifyDirectoryError(res.statusCode, res.message, page));
          return;
        }

        const payload = res.data;
        if (!Array.isArray(payload.items) || !payload.pagination) {
          setError({
            kind: 'format',
            page,
            message: 'The server returned an unexpected directory response format.',
          });
          return;
        }

        setItems((prev) => (mode === 'append' ? [...prev, ...payload.items] : payload.items));
        if (payload.summary) setSummary(payload.summary);
        setPagination(payload.pagination);
        setHasLoaded(true);
      } finally {
        if (seq === requestSeq.current) {
          setLoading(false);
          setLoadingMore(false);
          setRefreshing(false);
        }
      }
    },
    [enabled, endpoint, normalizedSearch, status, tier]
  );

  // Reload from page 1 whenever search / status / tier (or auth readiness) change.
  useEffect(() => {
    if (!enabled) return;
    setItems([]);
    setPagination(null);
    void fetchPage(1, 'replace');
  }, [enabled, fetchPage]);

  const hasMore = pagination ? pagination.current_page < pagination.last_page : false;

  const loadMore = useCallback(() => {
    if (!pagination || !hasMore || loading || loadingMore || refreshing) return;
    void fetchPage(pagination.current_page + 1, 'append');
  }, [fetchPage, hasMore, loading, loadingMore, pagination, refreshing]);

  const refresh = useCallback(() => {
    void fetchPage(1, 'refresh');
  }, [fetchPage]);

  const retry = useCallback(() => {
    const failedPage = error?.page ?? 1;
    if (failedPage > 1) void fetchPage(failedPage, 'append');
    else void fetchPage(1, 'replace');
  }, [error, fetchPage]);

  const applyUpdatedUser = useCallback((updatedUser: ApiDirectoryUser) => {
    setItems((prev) => prev.map((row) => (row.id === updatedUser.id ? updatedUser : row)));
  }, []);

  return {
    enabled,
    items,
    summary,
    pagination,
    loading,
    loadingMore,
    refreshing,
    error,
    hasLoaded,
    hasMore,
    loadMore,
    refresh,
    retry,
    applyUpdatedUser,
    signOut,
  };
}

function kpiValue(
  summary: ApiDirectorySummary | null,
  pick: (s: ApiDirectorySummary) => number,
  loading: boolean
): string {
  if (summary) return String(pick(summary));
  return loading ? '…' : 'Unavailable';
}

function walletSummaryLabel(wallet: ApiDirectoryWallet | null): string {
  return wallet ? formatKobo(wallet.available_balance_kobo) : 'No wallet';
}

function DirectoryErrorCard({
  error,
  onRetry,
  onSignOut,
}: {
  error: DirectoryError;
  onRetry: () => void;
  onSignOut: () => void;
}) {
  const title =
    error.kind === 'unauthenticated'
      ? 'Session Not Authenticated'
      : error.kind === 'forbidden'
      ? 'Administrator Access Denied'
      : error.kind === 'network'
      ? 'Network / API Unreachable'
      : error.kind === 'format'
      ? 'Unexpected API Response'
      : 'Directory Request Failed';

  return (
    <View style={styles.errorCard} accessibilityRole="alert">
      <Text style={styles.errorTitle}>{title}</Text>
      <Text style={styles.errorMessage}>{error.message}</Text>
      <View style={styles.errorBtnRow}>
        <Pressable
          style={({ pressed }) => [styles.errorPrimaryBtn, pressed && styles.pressed]}
          onPress={onRetry}
          accessibilityRole="button"
        >
          <Text style={styles.errorPrimaryBtnText}>Retry</Text>
        </Pressable>
        {error.kind === 'unauthenticated' ? (
          <Pressable
            style={({ pressed }) => [styles.errorSecondaryBtn, pressed && styles.pressed]}
            onPress={onSignOut}
            accessibilityRole="button"
          >
            <Text style={styles.errorSecondaryBtnText}>Sign Out</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function DirectoryFooter({
  shown,
  total,
  hasMore,
  loadingMore,
  onLoadMore,
}: {
  shown: number;
  total: number;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
}) {
  const { colors } = useAppTheme();
  return (
    <View style={styles.footerWrap}>
      <Text style={[styles.footerText, { color: colors.textSecondary }]}>
        Showing {shown} of {total} matching account{total === 1 ? '' : 's'}
      </Text>
      {hasMore ? (
        <Pressable
          style={({ pressed }) => [
            styles.loadMoreBtn,
            { borderColor: colors.border, backgroundColor: colors.surface },
            pressed && styles.pressed,
          ]}
          onPress={onLoadMore}
          disabled={loadingMore}
          accessibilityRole="button"
          accessibilityLabel="Load more accounts"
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
  );
}

function WalletDetailRows({ wallet }: { wallet: ApiDirectoryWallet | null }) {
  if (!wallet) {
    return <AdminDetailRow label="Wallet" value="No wallet record on file" />;
  }
  return (
    <>
      <AdminDetailRow label="Wallet Status" value={wallet.status} />
      <AdminDetailRow label="Available Balance" value={formatKobo(wallet.available_balance_kobo)} mono />
      <AdminDetailRow label="Ledger Balance" value={formatKobo(wallet.ledger_balance_kobo)} mono />
      <AdminDetailRow label="Locked Balance" value={formatKobo(wallet.locked_balance_kobo)} mono />
    </>
  );
}

function CommonDetailRows({ item }: { item: ApiDirectoryUser }) {
  return (
    <>
      <AdminDetailRow label="Account ID" value={item.id} mono />
      <AdminDetailRow label="Email" value={item.email} />
      <AdminDetailRow label="Phone" value={item.phone || 'Not provided'} mono />
      <AdminDetailRow label="State" value={item.state || '—'} />
      <AdminDetailRow label="Status" value={item.status} />
      <AdminDetailRow
        label="Email Verified"
        value={
          item.email_verified
            ? `Verified${item.email_verified_at ? ` · ${formatAdminDate(item.email_verified_at)}` : ''}`
            : 'Not verified'
        }
      />
      <AdminDetailRow
        label="KYC"
        value={
          item.kyc_verified
            ? `Verified${item.kyc_verified_at ? ` · ${formatAdminDate(item.kyc_verified_at)}` : ''}`
            : 'Pending'
        }
      />
      <AdminDetailRow label="Two-Factor Flag" value={item.two_factor_enabled ? 'Enabled' : 'Not enabled'} />
      <AdminDetailRow label="Referral Code" value={item.referral_code || '—'} mono />
      <AdminDetailRow label="Last Login" value={item.last_login_at ? formatAdminDate(item.last_login_at) : 'Never'} />
      <AdminDetailRow label="Joined" value={formatAdminDate(item.created_at)} />
      <WalletDetailRows wallet={item.wallet} />
    </>
  );
}

type PendingAccountAction =
  | { kind: 'status'; nextStatus: 'Active' | 'Suspended' }
  | { kind: 'tier'; nextTier: ResellerLevel };

function AccountGovernanceControls({
  item,
  allowTierEdit,
  onSuccess,
}: {
  item: ApiDirectoryUser;
  allowTierEdit: boolean;
  onSuccess: (updatedUser: ApiDirectoryUser, message: string) => void;
}) {
  const { colors } = useAppTheme();
  const currentTier = item.reseller_profile?.reseller_level ?? null;
  const [selectedTier, setSelectedTier] = useState<ResellerLevel>(
    (SUPPORTED_RESELLER_TIERS.includes(currentTier as ResellerLevel)
      ? currentTier
      : 'Standard') as ResellerLevel
  );
  const [pendingAction, setPendingAction] = useState<PendingAccountAction | null>(null);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');
  const inFlightRef = useRef(false);

  useEffect(() => {
    setPendingAction(null);
    setReason('');
    setActionError('');
    setActionSuccess('');
  }, [item.id]);

  useEffect(() => {
    const nextTier = item.reseller_profile?.reseller_level;
    setSelectedTier(
      (SUPPORTED_RESELLER_TIERS.includes(nextTier as ResellerLevel)
        ? nextTier
        : 'Standard') as ResellerLevel
    );
  }, [item.id, item.reseller_profile?.reseller_level]);

  const canActivate = item.status !== 'Active';
  const canSuspend = item.status !== 'Suspended';
  const tierUnchanged = currentTier === selectedTier;

  const executePendingAction = async () => {
    if (!pendingAction || inFlightRef.current || submitting) return;
    inFlightRef.current = true;
    setSubmitting(true);
    setActionError('');
    setActionSuccess('');

    try {
      const cleanReason = reason.trim();
      const endpoint =
        pendingAction.kind === 'status'
          ? LARAVEL_API_ROUTES.ADMIN.USER_STATUS(item.id)
          : LARAVEL_API_ROUTES.ADMIN.RESELLER_TIER(item.id);

      const body =
        pendingAction.kind === 'status'
          ? {
              status: pendingAction.nextStatus,
              ...(cleanReason ? { reason: cleanReason } : {}),
            }
          : {
              reseller_level: pendingAction.nextTier,
              ...(cleanReason ? { reason: cleanReason } : {}),
            };

      const res = await mobileApiRequest<ApiAccountMutationPayload>(endpoint, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });

      if (!res.success || !res.data?.user) {
        setActionError(res.message || 'Could not update account. Please try again.');
        return;
      }

      const fallbackMessage =
        pendingAction.kind === 'status'
          ? `Account status updated to ${res.data.user.status}.`
          : `Reseller tier updated to ${
              res.data.user.reseller_profile?.reseller_level || pendingAction.nextTier
            }.`;
      const msg = res.message || fallbackMessage;

      setPendingAction(null);
      setReason('');
      setActionSuccess(msg);
      onSuccess(res.data.user, msg);
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <View style={[styles.govSection, { borderTopColor: colors.border }]}>
      <Text style={[styles.govHeading, { color: colors.textPrimary }]}>
        Account Governance
      </Text>
      <Text style={[styles.govHint, { color: colors.textSecondary }]}>
        All status and tier changes are validated server-side and recorded in the audit log.
      </Text>

      {actionError ? (
        <View style={styles.govErrorBox} accessibilityRole="alert">
          <Text style={styles.govErrorText}>{actionError}</Text>
        </View>
      ) : null}

      {actionSuccess ? (
        <View style={styles.govSuccessBox} accessibilityRole="alert">
          <Text style={styles.govSuccessText}>{actionSuccess}</Text>
        </View>
      ) : null}

      <View style={styles.govBtnRow}>
        {canActivate ? (
          <Pressable
            style={({ pressed }) => [
              styles.activateBtn,
              submitting && styles.btnDisabled,
              pressed && !submitting && styles.pressed,
            ]}
            disabled={submitting}
            onPress={() => {
              setActionError('');
              setActionSuccess('');
              setPendingAction({ kind: 'status', nextStatus: 'Active' });
            }}
            accessibilityRole="button"
            accessibilityLabel="Activate account"
          >
            <Text style={styles.actionBtnText}>Activate Account</Text>
          </Pressable>
        ) : null}

        {canSuspend ? (
          <Pressable
            style={({ pressed }) => [
              styles.suspendBtn,
              submitting && styles.btnDisabled,
              pressed && !submitting && styles.pressed,
            ]}
            disabled={submitting}
            onPress={() => {
              setActionError('');
              setActionSuccess('');
              setPendingAction({ kind: 'status', nextStatus: 'Suspended' });
            }}
            accessibilityRole="button"
            accessibilityLabel="Suspend account"
          >
            <Text style={styles.actionBtnText}>Suspend Account</Text>
          </Pressable>
        ) : null}
      </View>

      {allowTierEdit ? (
        <View style={[styles.tierEditorBox, { borderTopColor: colors.border }]}>
          <Text style={[styles.govSubHeading, { color: colors.textPrimary }]}>
            Reseller Pricing Tier (Current: {currentTier ?? 'Not set'})
          </Text>
          <View style={styles.tierChipGrid}>
            {SUPPORTED_RESELLER_TIERS.map((tierOpt) => {
              const active = selectedTier === tierOpt;
              return (
                <Pressable
                  key={tierOpt}
                  disabled={submitting}
                  onPress={() => {
                    setSelectedTier(tierOpt);
                    setActionError('');
                    setActionSuccess('');
                  }}
                  style={[
                    styles.tierSelectChip,
                    active
                      ? styles.tierSelectChipActive
                      : { backgroundColor: colors.background, borderColor: colors.border },
                  ]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                >
                  <Text
                    style={[
                      styles.tierSelectText,
                      active ? styles.tierSelectTextActive : { color: colors.textPrimary },
                    ]}
                  >
                    {tierOpt}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Pressable
            style={({ pressed }) => [
              styles.updateTierBtn,
              (tierUnchanged || submitting) && styles.btnDisabled,
              pressed && !tierUnchanged && !submitting && styles.pressed,
            ]}
            disabled={tierUnchanged || submitting}
            onPress={() => {
              setActionError('');
              setActionSuccess('');
              setPendingAction({ kind: 'tier', nextTier: selectedTier });
            }}
            accessibilityRole="button"
            accessibilityLabel="Update reseller tier"
          >
            <Text style={styles.actionBtnText}>
              {tierUnchanged ? `Current Tier: ${selectedTier}` : `Set Tier to ${selectedTier}`}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {pendingAction ? (
        <View
          style={[
            styles.confirmCard,
            { backgroundColor: colors.background, borderColor: colors.border },
          ]}
        >
          <Text style={[styles.confirmTitle, { color: colors.textPrimary }]}>
            {pendingAction.kind === 'status'
              ? pendingAction.nextStatus === 'Suspended'
                ? `Confirm Suspend ${item.full_name}?`
                : `Confirm Activate ${item.full_name}?`
              : `Confirm Reseller Tier Change?`}
          </Text>
          <Text style={[styles.confirmBody, { color: colors.textSecondary }]}>
            {pendingAction.kind === 'status'
              ? pendingAction.nextStatus === 'Suspended'
                ? 'Suspending this account will immediately revoke all active API and mobile sessions and create an audit entry.'
                : 'Activating this account restores login access and writes an audit entry.'
              : `Update ${item.full_name}'s reseller tier from ${
                  currentTier ?? 'Unset'
                } to ${pendingAction.nextTier} and record an audit log entry.`}
          </Text>

          <FintechInput
            value={reason}
            onChangeText={setReason}
            placeholder="Optional audit reason (e.g. Verification passed)"
            editable={!submitting}
            style={{
              backgroundColor: colors.surface,
              borderColor: colors.border,
              color: colors.textPrimary,
            }}
          />

          <View style={styles.govBtnRow}>
            <Pressable
              style={({ pressed }) => [
                styles.cancelBtn,
                { borderColor: colors.border, backgroundColor: colors.surface },
                pressed && !submitting && styles.pressed,
              ]}
              disabled={submitting}
              onPress={() => setPendingAction(null)}
              accessibilityRole="button"
            >
              <Text style={[styles.cancelBtnText, { color: colors.textPrimary }]}>Cancel</Text>
            </Pressable>

            <Pressable
              style={({ pressed }) => [
                pendingAction.kind === 'status' && pendingAction.nextStatus === 'Suspended'
                  ? styles.suspendBtn
                  : styles.activateBtn,
                submitting && styles.btnDisabled,
                pressed && !submitting && styles.pressed,
              ]}
              disabled={submitting}
              onPress={() => void executePendingAction()}
              accessibilityRole="button"
            >
              {submitting ? (
                <ButtonLoadingContent label="Loading..." />
              ) : (
                <Text style={styles.actionBtnText}>Confirm</Text>
              )}
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// 2. CUSTOMERS — GET /api/v1/admin/users
// ---------------------------------------------------------------------------

const CUSTOMER_STATUS_OPTIONS = ['All', 'Active', 'Pending Verification', 'Suspended'] as const;
type CustomerStatusOption = (typeof CUSTOMER_STATUS_OPTIONS)[number];

export function AdminCustomersScreen() {
  const { colors } = useAppTheme();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<CustomerStatusOption>('All');
  const [selected, setSelected] = useState<ApiDirectoryUser | null>(null);

  const dir = useAdminDirectory(CUSTOMERS_ENDPOINT, {
    search,
    status: statusFilter === 'All' ? null : statusFilter,
    tier: null,
  });

  const filtersActive = search.trim() !== '' || statusFilter !== 'All';

  return (
    <AdminSectionShell
      eyebrow="User Directory"
      title="Customers"
      subtitle="Manage retail accounts with search, status filters, and wallet balances."
      refreshing={dir.refreshing}
      onRefresh={dir.enabled ? dir.refresh : undefined}
    >

      <AdminKpiGrid
        items={[
          {
            label: 'Total Customers',
            value: kpiValue(dir.summary, (s) => s.total, dir.loading),
            hint: 'All customer accounts',
          },
          {
            label: 'Active',
            value: kpiValue(dir.summary, (s) => s.active, dir.loading),
            accent: THEME.colors.tealDark,
          },
          {
            label: 'Pending Verification',
            value: kpiValue(dir.summary, (s) => s.pending_verification, dir.loading),
            accent: THEME.colors.warning,
          },
          {
            label: 'Suspended',
            value: kpiValue(dir.summary, (s) => s.suspended, dir.loading),
            accent: THEME.colors.danger,
          },
        ]}
      />

      <AdminSearchBar
        value={search}
        onChangeText={setSearch}
        placeholder="Search by name, email, or phone..."
      />

      <AdminFilterChips
        options={CUSTOMER_STATUS_OPTIONS}
        selected={statusFilter}
        onSelect={setStatusFilter}
      />

      {dir.error ? (
        <DirectoryErrorCard error={dir.error} onRetry={dir.retry} onSignOut={() => void dir.signOut()} />
      ) : null}

      {dir.enabled && dir.loading && dir.items.length === 0 ? (
        <View style={styles.loader}>
          <InlineLoading size="page" label="Loading..." />
        </View>
      ) : null}

      {dir.enabled && !dir.loading && !dir.error && dir.hasLoaded && dir.items.length === 0 ? (
        <AdminEmptyState
          title={filtersActive ? 'No customers match your search' : 'No customer accounts yet'}
          description={
            filtersActive
              ? 'Try a different name, email, phone number, or status filter.'
              : 'No customer accounts found.'
          }
        />
      ) : null}

      {dir.items.map((item) => (
        <Pressable
          key={item.id}
          onPress={() => setSelected(item)}
          style={({ pressed }) => [
            styles.itemCard,
            { backgroundColor: colors.surface, borderColor: colors.border },
            pressed && styles.pressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel={`Open customer ${item.full_name}`}
        >
          <View style={styles.itemTopRow}>
            <View style={styles.itemTitleCol}>
              <Text style={[styles.itemTitle, { color: colors.textPrimary }]} numberOfLines={2}>
                {item.full_name}
              </Text>
              <Text style={[styles.itemSub, { color: colors.textSecondary }]} numberOfLines={1}>
                {item.email}
              </Text>
            </View>
            <StatusBadge status={item.status} />
          </View>
          <View style={styles.itemMetaRow}>
            <Text style={[styles.itemMetaMono, { color: colors.textSecondary }]} numberOfLines={1}>
              {item.phone || 'No phone'} · {item.state || '—'}
            </Text>
            <Text style={[styles.itemAmount, { color: colors.textPrimary }]}>
              {walletSummaryLabel(item.wallet)}
            </Text>
          </View>
          <Text style={[styles.itemFlags, { color: colors.textSecondary }]}>
            {item.email_verified ? 'Email verified' : 'Email unverified'} ·{' '}
            {item.kyc_verified ? 'KYC verified' : 'KYC pending'}
          </Text>
        </Pressable>
      ))}

      {dir.pagination && dir.items.length > 0 ? (
        <DirectoryFooter
          shown={dir.items.length}
          total={dir.pagination.total}
          hasMore={dir.hasMore}
          loadingMore={dir.loadingMore}
          onLoadMore={dir.loadMore}
        />
      ) : null}

      <AdminDetailModal
        visible={Boolean(selected)}
        title={selected?.full_name || 'Customer Profile'}
        subtitle={selected?.email}
        onClose={() => setSelected(null)}
      >
        {selected ? (
          <>
            <CommonDetailRows item={selected} />
            <AccountGovernanceControls
              item={selected}
              allowTierEdit={false}
              onSuccess={(updatedUser) => {
                setSelected(updatedUser);
                dir.applyUpdatedUser(updatedUser);
                dir.refresh();
              }}
            />
          </>
        ) : null}
      </AdminDetailModal>
    </AdminSectionShell>
  );
}

// ---------------------------------------------------------------------------
// 3. RESELLERS — GET /api/v1/admin/resellers
// ---------------------------------------------------------------------------

const RESELLER_STATUS_OPTIONS = ['All', 'Active', 'Pending Verification', 'Suspended'] as const;
type ResellerStatusOption = (typeof RESELLER_STATUS_OPTIONS)[number];

const RESELLER_TIER_OPTIONS = ['All', 'Standard', 'Agent', 'Premium Agent', 'Enterprise'] as const;
type ResellerTierOption = (typeof RESELLER_TIER_OPTIONS)[number];

export function AdminResellersScreen() {
  const { colors } = useAppTheme();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<ResellerStatusOption>('All');
  const [tierFilter, setTierFilter] = useState<ResellerTierOption>('All');
  const [selected, setSelected] = useState<ApiDirectoryUser | null>(null);

  const dir = useAdminDirectory(RESELLERS_ENDPOINT, {
    search,
    status: statusFilter === 'All' ? null : statusFilter,
    tier: tierFilter === 'All' ? null : tierFilter,
  });

  const filtersActive = search.trim() !== '' || statusFilter !== 'All' || tierFilter !== 'All';
  const selectedProfile = selected?.reseller_profile ?? null;

  return (
    <AdminSectionShell
      eyebrow="Partner Network"
      title="Resellers"
      subtitle="Manage reseller accounts, business profiles, tiers, and wallet balances."
      refreshing={dir.refreshing}
      onRefresh={dir.enabled ? dir.refresh : undefined}
    >

      <AdminKpiGrid
        items={[
          {
            label: 'Total Resellers',
            value: kpiValue(dir.summary, (s) => s.total, dir.loading),
            hint: 'All reseller accounts',
          },
          {
            label: 'Active',
            value: kpiValue(dir.summary, (s) => s.active, dir.loading),
            accent: THEME.colors.tealDark,
          },
          {
            label: 'Pending Verification',
            value: kpiValue(dir.summary, (s) => s.pending_verification, dir.loading),
            accent: THEME.colors.warning,
          },
          {
            label: 'Suspended',
            value: kpiValue(dir.summary, (s) => s.suspended, dir.loading),
            accent: THEME.colors.danger,
          },
        ]}
      />

      <AdminSearchBar
        value={search}
        onChangeText={setSearch}
        placeholder="Search business, name, email, or phone..."
      />

      <AdminFilterChips
        options={RESELLER_STATUS_OPTIONS}
        selected={statusFilter}
        onSelect={setStatusFilter}
      />
      <AdminFilterChips
        options={RESELLER_TIER_OPTIONS}
        selected={tierFilter}
        onSelect={setTierFilter}
      />

      {dir.error ? (
        <DirectoryErrorCard error={dir.error} onRetry={dir.retry} onSignOut={() => void dir.signOut()} />
      ) : null}

      {dir.enabled && dir.loading && dir.items.length === 0 ? (
        <View style={styles.loader}>
          <InlineLoading size="page" label="Loading..." />
        </View>
      ) : null}

      {dir.enabled && !dir.loading && !dir.error && dir.hasLoaded && dir.items.length === 0 ? (
        <AdminEmptyState
          title={filtersActive ? 'No resellers match your filters' : 'No reseller accounts yet'}
          description={
            filtersActive
              ? 'Try a different search term, status, or tier filter.'
              : 'No reseller accounts found.'
          }
        />
      ) : null}

      {dir.items.map((item) => {
        const profile = item.reseller_profile ?? null;
        return (
          <Pressable
            key={item.id}
            onPress={() => setSelected(item)}
            style={({ pressed }) => [
              styles.itemCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={`Open reseller ${item.full_name}`}
          >
            <View style={styles.itemTopRow}>
              <View style={styles.itemTitleCol}>
                <Text style={[styles.itemTitle, { color: colors.textPrimary }]} numberOfLines={2}>
                  {profile?.business_name || item.full_name}
                </Text>
                {profile ? (
                  <Text style={[styles.itemSub, { color: colors.textSecondary }]} numberOfLines={1}>
                    {item.full_name} · {profile.reseller_level} Tier
                  </Text>
                ) : (
                  <Text style={[styles.itemSub, styles.missingProfileText]} numberOfLines={2}>
                    No reseller profile on record · {item.email}
                  </Text>
                )}
              </View>
              <StatusBadge status={item.status} />
            </View>
            <View style={styles.itemMetaRow}>
              <Text style={[styles.itemMetaMono, { color: colors.textSecondary }]} numberOfLines={1}>
                {profile
                  ? `API: ${profile.api_access_enabled ? 'Enabled' : 'Disabled'}`
                  : 'Profile: Not created'}{' '}
                · {item.phone || 'No phone'}
              </Text>
              <Text style={[styles.itemAmount, { color: colors.textPrimary }]}>
                {walletSummaryLabel(item.wallet)}
              </Text>
            </View>
          </Pressable>
        );
      })}

      {dir.pagination && dir.items.length > 0 ? (
        <DirectoryFooter
          shown={dir.items.length}
          total={dir.pagination.total}
          hasMore={dir.hasMore}
          loadingMore={dir.loadingMore}
          onLoadMore={dir.loadMore}
        />
      ) : null}

      <AdminDetailModal
        visible={Boolean(selected)}
        title={selectedProfile?.business_name || selected?.full_name || 'Reseller Account'}
        subtitle={selected?.email}
        onClose={() => setSelected(null)}
      >
        {selected ? (
          <>
            <AdminDetailRow label="Account Holder" value={selected.full_name} />
            {selectedProfile ? (
              <>
                <AdminDetailRow
                  label="Business Name"
                  value={selectedProfile.business_name || 'Not provided'}
                />
                <AdminDetailRow label="Reseller Tier" value={selectedProfile.reseller_level} />
                <AdminDetailRow
                  label="API Access"
                  value={selectedProfile.api_access_enabled ? 'Enabled' : 'Disabled'}
                />
              </>
            ) : (
              <AdminDetailRow label="Reseller Profile" value="No reseller profile on record" />
            )}
            <CommonDetailRows item={selected} />
            <AccountGovernanceControls
              item={selected}
              allowTierEdit
              onSuccess={(updatedUser) => {
                setSelected(updatedUser);
                dir.applyUpdatedUser(updatedUser);
                dir.refresh();
              }}
            />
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
  missingProfileText: {
    color: '#B45309',
    fontFamily: THEME.fonts.medium,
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
  itemFlags: {
    fontFamily: THEME.fonts.regular,
    fontSize: 11,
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
  errorPrimaryBtn: {
    backgroundColor: THEME.colors.electricBlue,
    borderRadius: 10,
    paddingVertical: 9,
    paddingHorizontal: 18,
  },
  errorPrimaryBtnText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  errorSecondaryBtn: {
    borderColor: '#FCA5A5',
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 9,
    paddingHorizontal: 18,
    backgroundColor: '#FFFFFF',
  },
  errorSecondaryBtnText: {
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
  btnDisabled: {
    opacity: 0.5,
  },
  govSection: {
    borderTopWidth: 1,
    paddingTop: 14,
    marginTop: 6,
    gap: 10,
  },
  govHeading: {
    fontFamily: THEME.fonts.bold,
    fontSize: 15,
    fontWeight: '700',
  },
  govSubHeading: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
  },
  govHint: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
    lineHeight: 17,
  },
  govErrorBox: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
  },
  govErrorText: {
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
    color: '#B91C1C',
  },
  govSuccessBox: {
    backgroundColor: '#F0FDFA',
    borderColor: '#99F6E4',
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
  },
  govSuccessText: {
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
    color: '#0F766E',
  },
  govBtnRow: {
    flexDirection: 'row',
    gap: 10,
  },
  activateBtn: {
    flex: 1,
    backgroundColor: THEME.colors.tealDark,
    borderRadius: 12,
    paddingVertical: 11,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  suspendBtn: {
    flex: 1,
    backgroundColor: THEME.colors.danger,
    borderRadius: 12,
    paddingVertical: 11,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  updateTierBtn: {
    backgroundColor: THEME.colors.electricBlue,
    borderRadius: 12,
    paddingVertical: 11,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtn: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 11,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtnText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
  },
  actionBtnText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  tierEditorBox: {
    borderTopWidth: 1,
    paddingTop: 12,
    gap: 10,
  },
  tierChipGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  tierSelectChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  tierSelectChipActive: {
    backgroundColor: THEME.colors.violet,
    borderColor: THEME.colors.violet,
  },
  tierSelectText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    fontWeight: '600',
  },
  tierSelectTextActive: {
    color: '#FFFFFF',
  },
  confirmCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 13,
    gap: 10,
  },
  confirmTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
    fontWeight: '700',
  },
  confirmBody: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
    lineHeight: 17,
  },
});
