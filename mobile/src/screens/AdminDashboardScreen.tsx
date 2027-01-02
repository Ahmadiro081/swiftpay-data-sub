import React, { useCallback, useEffect, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { LARAVEL_API_ROUTES } from '../../../shared/constants/api';
import { formatKobo } from '../../../shared/constants/vtu';
import type { AdminOverviewData } from '../../../shared/types';
import {
  canAccessAdminPortal,
  canAccessSuperAdminPortal,
  useMobileAuth,
} from '../contexts/AuthContext';
import { useAppTheme } from '../contexts/ThemeContext';
import type { MainStackParamList } from '../navigation/AppNavigator';
import { mobileApiRequest } from '../services/mobileApiClient';
import { InlineLoading, LoadingSpinner } from '../components/FintechUI';
import { THEME } from '../theme/tokens';
import { ADMIN_SECTIONS } from './admin/AdminSharedUI';

interface AdminTicketSummary {
  total?: number;
  open?: number;
  in_progress?: number;
  resolved?: number;
  closed?: number;
}

type MobileAdminOverview = AdminOverviewData & {
  wallets?: {
    total_float_kobo?: number;
    total_available_kobo?: number;
    total_locked_kobo?: number;
    active_wallets?: number;
  };
};

export function AdminDashboardScreen() {
  const {
    user,
    wallet,
    isDemoMode,
    authSource,
    localPreferences,
    updateLocalPreference,
    refreshLaravelWalletData,
    signOut,
  } = useMobileAuth();
  const { colors } = useAppTheme();
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>();
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState('');
  const [overview, setOverview] = useState<MobileAdminOverview | null>(null);
  const [ticketSummary, setTicketSummary] = useState<AdminTicketSummary | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState('');

  const isAuthorizedAdmin = canAccessAdminPortal(user);
  const isLiveSession = !isDemoMode && authSource === 'laravel';
  const hideBalance = localPreferences.hideBalanceOnHome;

  const fetchOverview = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    if (!isAuthorizedAdmin || !isLiveSession) {
      return { ok: false, error: 'Live administrator session is not active.' };
    }
    const [response, ticketsRes] = await Promise.all([
      mobileApiRequest<MobileAdminOverview>(LARAVEL_API_ROUTES.ADMIN.METRICS, {
        method: 'GET',
        timeoutMs: 10_000,
      }),
      mobileApiRequest<{ summary?: AdminTicketSummary }>(
        `${LARAVEL_API_ROUTES.ADMIN.TICKETS}?per_page=1`,
        {
          method: 'GET',
          timeoutMs: 10_000,
        }
      ),
    ]);
    if (response.statusCode === 401 || ticketsRes.statusCode === 401) {
      await signOut();
      return { ok: false, error: 'Session expired. Please sign in again.' };
    }
    if (ticketsRes.success && ticketsRes.data?.summary) {
      setTicketSummary(ticketsRes.data.summary);
    } else if (response.data?.support_tickets) {
      setTicketSummary(response.data.support_tickets);
    }
    if (!response.success || !response.data?.users || !response.data?.transactions) {
      const msg =
        response.message || 'Could not load dashboard overview.';
      setOverviewError(msg);
      return { ok: false, error: msg };
    }
    setOverview(response.data);
    setOverviewError('');
    return { ok: true };
  }, [isAuthorizedAdmin, isLiveSession, signOut]);

  useEffect(() => {
    if (!isAuthorizedAdmin || !isLiveSession) {
      setOverview(null);
      setOverviewError('');
      setOverviewLoading(false);
      return;
    }
    let active = true;
    setOverviewLoading(true);
    setOverviewError('');
    void fetchOverview().finally(() => {
      if (active) {
        setOverviewLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, [isAuthorizedAdmin, isLiveSession, fetchOverview]);

  const handleRefresh = useCallback(async () => {
    setRefreshError('');
    setOverviewError('');
    if (!isLiveSession) return;
    setRefreshing(true);
    try {
      const [overviewRes, walletRes] = await Promise.all([
        fetchOverview(),
        refreshLaravelWalletData(),
      ]);
      if (!walletRes.ok) {
        setRefreshError(walletRes.error || 'Could not refresh personal admin wallet.');
      }
      if (!overviewRes.ok && overviewRes.error) {
        setOverviewError(overviewRes.error);
      }
    } finally {
      setRefreshing(false);
    }
  }, [isLiveSession, fetchOverview, refreshLaravelWalletData]);

  const isSuperAdmin = canAccessSuperAdminPortal(user);

  if (!isAuthorizedAdmin || !user) {
    return (
      <ScrollView
        style={[styles.container, { backgroundColor: colors.background }]}
        contentContainerStyle={styles.content}
      >
        <View
          style={[
            styles.restrictedCard,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <View style={styles.restrictedBadge}>
            <Text style={styles.restrictedBadgeText}>ACCESS RESTRICTED</Text>
          </View>
          <Text style={[styles.restrictedTitle, { color: colors.textPrimary }]}>
            Administrator Account Required
          </Text>
          <Text style={[styles.restrictedText, { color: colors.textSecondary }]}>
            This dashboard is restricted to admin accounts.
          </Text>
        </View>
      </ScrollView>
    );
  }

  const adminDisplayName = user.fullName?.trim() || 'Platform Administrator';
  const apiFailedWithoutWallet = Boolean(refreshError && !wallet);
  const combinedError = overviewError || refreshError;
  const platformUnavailable = !isLiveSession || (!overview && !overviewLoading);

  const availableDisplay = hideBalance
    ? '₦••••••'
    : apiFailedWithoutWallet || !wallet
    ? 'Unavailable'
    : formatKobo(wallet.availableBalanceKobo);

  const ledgerDisplay = hideBalance
    ? '₦••••••'
    : apiFailedWithoutWallet || !wallet
    ? 'Unavailable'
    : formatKobo(wallet.ledgerBalanceKobo);

  const consoleSections = ADMIN_SECTIONS.filter(
    (s) =>
      s.route !== 'Admin' &&
      (canAccessSuperAdminPortal(user) || !['staff-management', 'platform-settings', 'security-monitoring'].includes(s.id))
  );

  const renderPlatformValue = (formatter: (data: AdminOverviewData) => string) => {
    if (!isLiveSession) return 'Unavailable';
    if (overviewLoading && !overview) return 'Loading...';
    if (!overview) return 'Unavailable';
    return formatter(overview);
  };

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void handleRefresh()}
          tintColor={colors.primary}
          colors={[colors.primary]}
        />
      }
    >
      {combinedError ? (
        <View style={styles.errorBanner} accessibilityRole="alert">
          <Text style={styles.errorText}>{combinedError}</Text>
          <Pressable onPress={() => void handleRefresh()} hitSlop={8}>
            <Text style={styles.retryLink}>Retry</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={[styles.heroCard, { backgroundColor: '#071633', borderRadius: 20 }]}>
        <View style={styles.heroTopRow}>
          <Text style={[styles.heroWelcome, { fontSize: 12, color: '#CBD5E1' }]}>
            {canAccessSuperAdminPortal(user) ? 'Super Admin' : 'Admin'}
          </Text>
          <View style={styles.heroRightControls}>
            <Pressable
              style={styles.hideTogglePill}
              onPress={() => updateLocalPreference('hideBalanceOnHome', !hideBalance)}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={hideBalance ? 'Show wallet balance' : 'Hide wallet balance'}
            >
              <Text style={styles.hideToggleText}>{hideBalance ? 'Show' : 'Hide'}</Text>
            </Pressable>
          </View>
        </View>

        <Text style={styles.heroName}>Hi, {adminDisplayName}</Text>
        <Text style={styles.heroMeta}>{user.email}</Text>

        <View style={styles.metricsRow}>
          <View style={styles.metricBox}>
            <Text style={styles.metricLabel}>Personal Wallet · Available</Text>
            {refreshing ? (
              <View style={styles.loader}>
                <LoadingSpinner size="button" color={THEME.colors.white} label="Loading..." />
              </View>
            ) : (
              <Text style={styles.metricValue} adjustsFontSizeToFit numberOfLines={1}>
                {availableDisplay}
              </Text>
            )}
          </View>
          <View style={styles.metricBox}>
            <Text style={styles.metricLabel}>Personal Wallet · Ledger</Text>
            {refreshing ? (
              <View style={styles.loader}>
                <LoadingSpinner size="button" color={THEME.colors.white} label="Loading..." />
              </View>
            ) : (
              <Text style={styles.metricValue} adjustsFontSizeToFit numberOfLines={1}>
                {ledgerDisplay}
              </Text>
            )}
          </View>
        </View>
      </View>

      {(() => {
        const openTicketsCount = ticketSummary
          ? (ticketSummary.open ?? 0) + (ticketSummary.in_progress ?? 0)
          : overview?.support_tickets
            ? (overview.support_tickets.open ?? 0) + (overview.support_tickets.in_progress ?? 0)
            : 0;
        const pendingDepositsCount = overview?.deposits.pending ?? 0;
        const pendingWithdrawalsCount = overview?.withdrawals.pending ?? 0;
        const failedOrdersCount = overview?.transactions.failed ?? 0;

        const attentionItems = [
          pendingDepositsCount > 0
            ? {
                id: 'deposits',
                label: 'Pending Deposits',
                meta: overview ? formatKobo(overview.deposits.pending_volume_kobo) : 'Review queue',
                count: pendingDepositsCount,
                route: 'AdminDeposits' as const,
                icon: 'arrow-down-circle-outline' as const,
                tint: '#B45309',
                bg: '#FEF3C7',
              }
            : null,
          pendingWithdrawalsCount > 0
            ? {
                id: 'withdrawals',
                label: 'Pending Withdrawals',
                meta: overview ? formatKobo(overview.withdrawals.pending_volume_kobo) : 'Review payouts',
                count: pendingWithdrawalsCount,
                route: 'AdminWithdrawals' as const,
                icon: 'arrow-up-circle-outline' as const,
                tint: '#0B3CFF',
                bg: '#EAF0FF',
              }
            : null,
          openTicketsCount > 0
            ? {
                id: 'tickets',
                label: 'Open Support Tickets',
                meta: 'Customer desk',
                count: openTicketsCount,
                route: 'AdminSupportTickets' as const,
                icon: 'chatbubbles-outline' as const,
                tint: '#B45309',
                bg: '#FEF3C7',
              }
            : null,
          failedOrdersCount > 0
            ? {
                id: 'failed',
                label: 'Failed Orders',
                meta: 'Inspect ledger',
                count: failedOrdersCount,
                route: 'AdminTransactions' as const,
                icon: 'alert-circle-outline' as const,
                tint: '#DC2626',
                bg: '#FEE2E2',
              }
            : null,
        ].filter((item): item is NonNullable<typeof item> => Boolean(item));

        const shortcutItems: Array<{
          label: string;
          route:
            | 'AdminCustomers'
            | 'AdminTransactions'
            | 'AdminWalletManagement'
            | 'AdminDataPlans'
            | 'AdminNotificationCentre'
            | 'AdminReports'
            | 'AdminSecurityMonitoring';
          icon: keyof typeof Ionicons.glyphMap;
        }> = [
          { label: 'Customers', route: 'AdminCustomers', icon: 'people-outline' },
          { label: 'Transactions', route: 'AdminTransactions', icon: 'swap-horizontal-outline' },
          { label: 'Wallets', route: 'AdminWalletManagement', icon: 'wallet-outline' },
          { label: 'Data Plans', route: 'AdminDataPlans', icon: 'wifi-outline' },
          { label: 'Send Notice', route: 'AdminNotificationCentre', icon: 'notifications-outline' },
          { label: 'Reports', route: 'AdminReports', icon: 'bar-chart-outline' },
          ...(isSuperAdmin
            ? [{ label: 'Security', route: 'AdminSecurityMonitoring' as const, icon: 'shield-checkmark-outline' as const }]
            : []),
        ];

        return (
          <>
            {/* 2. 2x2 Core Pulse Grid */}
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
                Platform Pulse
              </Text>
              {isLiveSession ? (
                <Pressable
                  onPress={() => void handleRefresh()}
                  disabled={refreshing || overviewLoading}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="Refresh platform metrics"
                >
                  <Text style={styles.viewAllLink}>{refreshing ? 'Refreshing...' : 'Refresh'}</Text>
                </Pressable>
              ) : null}
            </View>

            {overviewLoading && !overview && isLiveSession ? (
              <View style={[styles.kpiCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <InlineLoading size="inline" label="Loading platform metrics..." />
              </View>
            ) : null}

            <View style={styles.kpiGrid}>
              <View style={[styles.kpiCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Text style={[styles.kpiLabel, { color: colors.textSecondary }]}>Total Wallet Float</Text>
                <Text
                  style={[
                    styles.kpiValue,
                    {
                      color:
                        typeof overview?.wallets?.total_float_kobo === 'number'
                          ? colors.textPrimary
                          : THEME.colors.warning,
                    },
                  ]}
                  adjustsFontSizeToFit
                  numberOfLines={1}
                >
                  {overviewLoading
                    ? 'Loading...'
                    : typeof overview?.wallets?.total_float_kobo === 'number'
                      ? formatKobo(overview.wallets.total_float_kobo)
                      : isLiveSession
                        ? 'Unavailable'
                        : 'Demo'}
                </Text>
                <Text style={[styles.kpiHint, { color: colors.textSecondary }]}>
                  {overview?.wallets?.active_wallets !== undefined
                    ? `${overview.wallets.active_wallets} active wallets`
                    : 'Platform wallet float'}
                </Text>
              </View>

              <View style={[styles.kpiCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Text style={[styles.kpiLabel, { color: colors.textSecondary }]}>Transaction Volume</Text>
                <Text
                  style={[
                    styles.kpiValue,
                    { color: platformUnavailable && overviewError ? THEME.colors.danger : THEME.colors.electricBlue },
                  ]}
                  adjustsFontSizeToFit
                  numberOfLines={1}
                >
                  {renderPlatformValue((d) => formatKobo(d.transactions.total_volume_kobo))}
                </Text>
                <Text style={[styles.kpiHint, { color: colors.textSecondary }]}>
                  {overview
                    ? `${overview.transactions.total.toLocaleString()} ledger rows`
                    : 'Platform wallet ledger'}
                </Text>
              </View>

              <View style={[styles.kpiCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Text style={[styles.kpiLabel, { color: colors.textSecondary }]}>Total Users</Text>
                <Text
                  style={[
                    styles.kpiValue,
                    { color: platformUnavailable && overviewError ? THEME.colors.danger : colors.textPrimary },
                  ]}
                  adjustsFontSizeToFit
                  numberOfLines={1}
                >
                  {renderPlatformValue((d) => d.users.total.toLocaleString())}
                </Text>
                <Text style={[styles.kpiHint, { color: colors.textSecondary }]}>
                  {overview
                    ? `${overview.users.active} active · ${overview.users.pending_verification} pending`
                    : overviewError
                      ? 'API request failed'
                      : 'Verified users table'}
                </Text>
              </View>

              <View style={[styles.kpiCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Text style={[styles.kpiLabel, { color: colors.textSecondary }]}>Customers / Resellers</Text>
                <Text
                  style={[
                    styles.kpiValue,
                    { color: platformUnavailable && overviewError ? THEME.colors.danger : colors.textPrimary },
                  ]}
                  adjustsFontSizeToFit
                  numberOfLines={1}
                >
                  {renderPlatformValue(
                    (d) => `${d.users.customers.toLocaleString()} / ${d.users.resellers.toLocaleString()}`
                  )}
                </Text>
                <Text style={[styles.kpiHint, { color: colors.textSecondary }]}>
                  {overview
                    ? `Staff: ${overview.users.staff} · Suspended: ${overview.users.suspended}`
                    : 'Retail & partner accounts'}
                </Text>
              </View>
            </View>

            {/* 3. Conditional Needs Attention Action List */}
            {attentionItems.length > 0 ? (
              <View style={styles.attentionSection}>
                <View style={styles.sectionHeaderRow}>
                  <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
                    Action Required
                  </Text>
                  <Text style={[styles.kpiHint, { color: colors.textSecondary }]}>
                    {attentionItems.length} {attentionItems.length === 1 ? 'queue' : 'queues'}
                  </Text>
                </View>

                <View
                  style={[
                    styles.attentionListCard,
                    { backgroundColor: colors.surface, borderColor: colors.border },
                  ]}
                >
                  {attentionItems.map((item, idx) => (
                    <Pressable
                      key={item.id}
                      onPress={() => navigation.navigate(item.route)}
                      style={({ pressed }) => [
                        styles.attentionListRow,
                        idx > 0 && { borderTopWidth: 1, borderTopColor: colors.border },
                        pressed && styles.pressed,
                      ]}
                    >
                      <View style={[styles.attentionIconCircle, { backgroundColor: item.bg }]}>
                        <Ionicons name={item.icon} size={18} color={item.tint} />
                      </View>
                      <View style={styles.attentionRowText}>
                        <Text style={[styles.attentionRowTitle, { color: colors.textPrimary }]}>
                          {item.label}
                        </Text>
                        <Text style={[styles.kpiHint, { color: colors.textSecondary }]}>
                          {item.meta}
                        </Text>
                      </View>
                      <View style={[styles.attentionCountPill, { backgroundColor: item.bg }]}>
                        <Text style={[styles.attentionCountPillText, { color: item.tint }]}>
                          {item.count.toLocaleString()}
                        </Text>
                      </View>
                      <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : overview ? (
              <View
                style={[
                  styles.clearBanner,
                  { backgroundColor: colors.surface, borderColor: colors.border },
                ]}
              >
                <View style={styles.clearIconCircle}>
                  <Ionicons name="checkmark-circle" size={18} color="#16A34A" />
                </View>
                <Text style={[styles.clearBannerText, { color: colors.textPrimary }]}>
                  All operational queues clear
                </Text>
              </View>
            ) : null}

            {/* 4. Horizontal Shortcut Rail */}
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
                Quick Operations
              </Text>
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.shortcutRail}
            >
              {shortcutItems.map((item) => (
                <Pressable
                  key={item.route}
                  onPress={() => navigation.navigate(item.route)}
                  style={({ pressed }) => [
                    styles.shortcutPill,
                    { backgroundColor: colors.surface, borderColor: colors.border },
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons name={item.icon} size={15} color={colors.primary} />
                  <Text style={[styles.shortcutText, { color: colors.textPrimary }]}>
                    {item.label}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          </>
        );
      })()}

      <Pressable
        onPress={() => navigation.navigate('MainTabs', { screen: 'AdminConsole' })}
        style={({ pressed }) => [
          styles.consoleLauncherCard,
          { backgroundColor: colors.surface, borderColor: colors.border },
          pressed && styles.pressed,
        ]}
      >
        <View style={{ gap: 2 }}>
          <Text style={[styles.sectionTitle, { color: colors.textPrimary, fontSize: 15 }]}>
            Open All Console Modules ({consoleSections.length})
          </Text>
          <Text style={[styles.kpiHint, { color: colors.textSecondary }]}>
            Customers, Wallets, Pricing, Reports, Settings &amp; more
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.primary} />
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    padding: 16,
    paddingBottom: 36,
    gap: 14,
  },
  restrictedCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 20,
    gap: 10,
  },
  restrictedBadge: {
    alignSelf: 'flex-start',
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  restrictedBadgeText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 11,
    fontWeight: '700',
    color: '#B91C1C',
  },
  restrictedTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 18,
    fontWeight: '700',
  },
  restrictedText: {
    fontFamily: THEME.fonts.regular,
    fontSize: 14,
    lineHeight: 20,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  errorText: {
    flex: 1,
    fontFamily: THEME.fonts.medium,
    fontSize: 13,
    color: '#B91C1C',
  },
  retryLink: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.electricBlue,
  },
  heroCard: {
    backgroundColor: THEME.colors.heroBg,
    borderWidth: 1,
    borderColor: THEME.colors.heroBorder,
    borderRadius: 20,
    padding: 18,
    overflow: 'hidden',
    gap: 6,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  heroRightControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  hideTogglePill: {
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  hideToggleText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 11,
    fontWeight: '600',
    color: THEME.colors.white,
  },
  heroWelcome: {
    fontFamily: THEME.fonts.medium,
    fontSize: 13,
    color: '#CBD5E1',
    marginTop: 2,
  },
  heroName: {
    fontFamily: THEME.fonts.extrabold,
    fontSize: 21,
    fontWeight: '800',
    color: THEME.colors.white,
    lineHeight: 26,
    flexShrink: 1,
  },
  heroMeta: {
    fontFamily: THEME.fonts.medium,
    fontSize: 13,
    color: '#CBD5E1',
    flexShrink: 1,
  },
  metricsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 8,
  },
  metricBox: {
    flex: 1,
    minWidth: 0,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 14,
    padding: 12,
    gap: 4,
  },
  metricLabel: {
    fontFamily: THEME.fonts.medium,
    fontSize: 11,
    color: '#CBD5E1',
  },
  metricValue: {
    fontFamily: THEME.fonts.bold,
    fontSize: 16,
    fontWeight: '700',
    color: THEME.colors.white,
    fontVariant: ['tabular-nums'],
  },
  loader: {
    alignSelf: 'flex-start',
    marginTop: 2,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  sectionTitle: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 16,
    fontWeight: '600',
  },
  viewAllLink: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13,
    fontWeight: '600',
    color: THEME.colors.electricBlue,
  },
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  kpiCard: {
    flexBasis: '47%',
    flexGrow: 1,
    minWidth: 140,
    borderRadius: 20,
    borderWidth: 1,
    padding: 14,
    gap: 4,
  },
  kpiLabel: {
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
  },
  kpiValue: {
    fontFamily: THEME.fonts.bold,
    fontSize: 18,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  kpiHint: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
    lineHeight: 16,
  },
  attentionSection: {
    gap: 10,
  },
  attentionListCard: {
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
  },
  attentionListRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
    minHeight: 58,
  },
  attentionIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  attentionRowText: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  attentionRowTitle: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 14,
    fontWeight: '600',
  },
  attentionCountPill: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  attentionCountPillText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  clearBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  clearIconCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearBannerText: {
    fontFamily: THEME.fonts.medium,
    fontSize: 14,
  },
  shortcutRail: {
    gap: 8,
    paddingRight: 8,
  },
  shortcutPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  shortcutText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13,
    fontWeight: '600',
  },
  consoleLauncherCard: {
    borderWidth: 1,
    borderRadius: 20,
    paddingVertical: 14,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  pressed: {
    opacity: 0.82,
    transform: [{ scale: 0.98 }],
  },
});
