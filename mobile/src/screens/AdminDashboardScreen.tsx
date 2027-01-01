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
import { InlineLoading, LoadingSpinner, StatusBadge } from '../components/FintechUI';
import { THEME } from '../theme/tokens';
import { ADMIN_SECTIONS, type AdminSectionMeta } from './admin/AdminSharedUI';

const ADMIN_SECTION_ICONS: Record<string, keyof typeof Ionicons.glyphMap> = {
  customers: 'people-outline',
  resellers: 'storefront-outline',
  transactions: 'swap-horizontal-outline',
  'wallet-management': 'wallet-outline',
  deposits: 'arrow-down-circle-outline',
  withdrawals: 'arrow-up-circle-outline',
  'data-plans': 'wifi-outline',
  'service-providers': 'server-outline',
  'pricing-margins': 'trending-up-outline',
  referrals: 'gift-outline',
  'support-tickets': 'chatbubbles-outline',
  'notification-centre': 'notifications-outline',
  reports: 'bar-chart-outline',
  'audit-logs': 'shield-checkmark-outline',
  'staff-management': 'id-card-outline',
  'platform-settings': 'settings-outline',
  'security-monitoring': 'shield-checkmark-outline',
};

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

  const openSection = (section: AdminSectionMeta) => {
    if (section.route === 'Admin') return;
    navigation.navigate(section.route);
  };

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

      <View style={styles.heroCard}>
        <View style={styles.heroGlowBlue} />
        <View style={styles.heroGlowViolet} />

        <View style={styles.heroTopRow}>
          <View style={styles.rolePill}>
            <Text style={styles.rolePillText}>ADMIN CONSOLE</Text>
          </View>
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
            <StatusBadge status={user.status} />
          </View>
        </View>

        <Text style={styles.heroWelcome}>Welcome back,</Text>
        <Text style={styles.heroName}>{adminDisplayName}</Text>
        <Text style={styles.heroMeta}>{user.email}</Text>
        <Text style={styles.heroSub}>
          {canAccessSuperAdminPortal(user) ? 'Super Admin' : 'Admin'} ·{' '}
          {user.state || 'Katsina'}, Nigeria
        </Text>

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

      <View style={styles.sectionHeaderRow}>
        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
          Needs Attention Now
        </Text>
      </View>

      <View style={styles.attentionRow}>
        <Pressable
          onPress={() => navigation.navigate('AdminSupportTickets')}
          style={({ pressed }) => [
            styles.attentionCard,
            { backgroundColor: colors.surface, borderColor: colors.border },
            pressed && styles.pressed,
          ]}
        >
          <Text style={[styles.attentionCount, { color: THEME.colors.warning }]}>
            {ticketSummary
              ? String((ticketSummary.open ?? 0) + (ticketSummary.in_progress ?? 0))
              : overview?.support_tickets
                ? String((overview.support_tickets.open ?? 0) + (overview.support_tickets.in_progress ?? 0))
                : '—'}
          </Text>
          <Text style={[styles.attentionLabel, { color: colors.textSecondary }]} numberOfLines={1}>
            Open Tickets
          </Text>
        </Pressable>

        <Pressable
          onPress={() => navigation.navigate('AdminDeposits')}
          style={({ pressed }) => [
            styles.attentionCard,
            { backgroundColor: colors.surface, borderColor: colors.border },
            pressed && styles.pressed,
          ]}
        >
          <Text style={[styles.attentionCount, { color: THEME.colors.electricBlue }]}>
            {overview ? String(overview.deposits.pending) : '—'}
          </Text>
          <Text style={[styles.attentionLabel, { color: colors.textSecondary }]} numberOfLines={1} adjustsFontSizeToFit>
            Deposits
          </Text>
        </Pressable>

        <Pressable
          onPress={() => navigation.navigate('AdminTransactions')}
          style={({ pressed }) => [
            styles.attentionCard,
            { backgroundColor: colors.surface, borderColor: colors.border },
            pressed && styles.pressed,
          ]}
        >
          <Text style={[styles.attentionCount, { color: THEME.colors.danger }]}>
            {overview ? String(overview.transactions.failed) : '—'}
          </Text>
          <Text style={[styles.attentionLabel, { color: colors.textSecondary }]} numberOfLines={1}>
            Failed Orders
          </Text>
        </Pressable>
      </View>

      <View style={styles.sectionHeaderRow}>
        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
          Pinned Daily Shortcuts
        </Text>
      </View>

      <View style={styles.shortcutRow}>
        {(
          [
            { label: 'Customers', route: 'AdminCustomers' },
            { label: 'Transactions', route: 'AdminTransactions' },
            { label: 'Data Plans', route: 'AdminDataPlans' },
            { label: 'Send Notice', route: 'AdminNotificationCentre' },
          ] as const
        ).map((item) => (
          <Pressable
            key={item.route}
            onPress={() => navigation.navigate(item.route)}
            style={({ pressed }) => [
              styles.shortcutPill,
              { backgroundColor: colors.surface, borderColor: colors.border },
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.shortcutText, { color: colors.primary }]}>{item.label}</Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.sectionHeaderRow}>
        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
          Platform Operations Overview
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
          <Text style={[styles.kpiLabel, { color: colors.textSecondary }]}>Total Users</Text>
          <Text
            style={[
              styles.kpiValue,
              { color: platformUnavailable && overviewError ? THEME.colors.danger : THEME.colors.electricBlue },
            ]}
            adjustsFontSizeToFit
            numberOfLines={1}
          >
            {renderPlatformValue((d) => d.users.total.toLocaleString())}
          </Text>
          <Text style={[styles.kpiHint, { color: colors.textSecondary }]}>
            {overview
              ? `Active: ${overview.users.active} · Pending: ${overview.users.pending_verification}`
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
              ? `${overview.transactions.total.toLocaleString()} platform ledger rows`
              : 'Platform wallet ledger'}
          </Text>
        </View>

        <View style={[styles.kpiCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={[styles.kpiLabel, { color: colors.textSecondary }]}>Tx (Success / Pend / Fail)</Text>
          <Text
            style={[
              styles.kpiValue,
              { color: platformUnavailable && overviewError ? THEME.colors.danger : THEME.colors.tealDark },
            ]}
            adjustsFontSizeToFit
            numberOfLines={1}
          >
            {renderPlatformValue(
              (d) =>
                `${d.transactions.successful} / ${d.transactions.pending} / ${d.transactions.failed}`
            )}
          </Text>
          <Text style={[styles.kpiHint, { color: colors.textSecondary }]}>
            {overview ? `Reversed: ${overview.transactions.reversed}` : 'Platform status breakdown'}
          </Text>
        </View>

        <View style={[styles.kpiCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={[styles.kpiLabel, { color: colors.textSecondary }]}>Pending Deposits</Text>
          <Text
            style={[
              styles.kpiValue,
              { color: platformUnavailable && overviewError ? THEME.colors.danger : THEME.colors.warning },
            ]}
            adjustsFontSizeToFit
            numberOfLines={1}
          >
            {renderPlatformValue((d) => formatKobo(d.deposits.pending_volume_kobo))}
          </Text>
          <Text style={[styles.kpiHint, { color: colors.textSecondary }]}>
            {overview
              ? `${overview.deposits.pending} queued · ${overview.deposits.reconciliation_required} review`
              : 'Awaiting funding queue'}
          </Text>
        </View>

        <View style={[styles.kpiCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={[styles.kpiLabel, { color: colors.textSecondary }]}>Pending Withdrawals</Text>
          <Text
            style={[
              styles.kpiValue,
              { color: platformUnavailable && overviewError ? THEME.colors.danger : '#7027D9' },
            ]}
            adjustsFontSizeToFit
            numberOfLines={1}
          >
            {renderPlatformValue((d) => formatKobo(d.withdrawals.pending_volume_kobo))}
          </Text>
          <Text style={[styles.kpiHint, { color: colors.textSecondary }]}>
            {overview ? `${overview.withdrawals.pending} pending review` : 'Payout monitoring queue'}
          </Text>
        </View>

        <View style={[styles.kpiCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={[styles.kpiLabel, { color: colors.textSecondary }]}>Total Wallet Float</Text>
          <Text
            style={[
              styles.kpiValue,
              {
                color:
                  typeof overview?.wallets?.total_float_kobo === 'number'
                    ? THEME.colors.tealDark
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
              : 'Platform-wide wallet float'}
          </Text>
        </View>

        <View style={[styles.kpiCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={[styles.kpiLabel, { color: colors.textSecondary }]}>Open Support Tickets</Text>
          <Text
            style={[
              styles.kpiValue,
              {
                color: ticketSummary || overview?.support_tickets
                  ? THEME.colors.electricBlue
                  : THEME.colors.warning,
              },
            ]}
            adjustsFontSizeToFit
            numberOfLines={1}
          >
            {overviewLoading
              ? 'Loading...'
              : ticketSummary
                ? String((ticketSummary.open ?? 0) + (ticketSummary.in_progress ?? 0))
                : overview?.support_tickets
                  ? String((overview.support_tickets.open ?? 0) + (overview.support_tickets.in_progress ?? 0))
                  : isLiveSession
                    ? 'Unavailable'
                    : 'Demo'}
          </Text>
          <Text style={[styles.kpiHint, { color: colors.textSecondary }]}>
            {ticketSummary?.total !== undefined
              ? `${ticketSummary.total} total · Audit logs: ${overview?.audit_logs.total.toLocaleString() ?? '0'}`
              : overview
                ? `Audit logs: ${overview.audit_logs.total.toLocaleString()}`
                : 'Support ticket queue'}
          </Text>
        </View>
      </View>

      <Pressable
        onPress={() => navigation.navigate('MainTabs', { screen: 'AdminConsole' })}
        style={({ pressed }) => [
          {
            backgroundColor: colors.surface,
            borderColor: colors.border,
            borderWidth: 1,
            borderRadius: 16,
            paddingVertical: 14,
            paddingHorizontal: 16,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
          },
          pressed && styles.pressed,
        ]}
      >
        <View style={{ gap: 2 }}>
          <Text style={[styles.sectionTitle, { color: colors.textPrimary, fontSize: 14 }]}>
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
  heroGlowBlue: {
    position: 'absolute',
    top: -40,
    right: -30,
    width: 150,
    height: 150,
    borderRadius: 75,
    backgroundColor: 'rgba(22, 119, 255, 0.22)',
  },
  heroGlowViolet: {
    position: 'absolute',
    bottom: -50,
    left: -20,
    width: 140,
    height: 140,
    borderRadius: 70,
    backgroundColor: 'rgba(124, 58, 237, 0.22)',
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
  rolePill: {
    backgroundColor: 'rgba(34, 211, 238, 0.16)',
    borderColor: 'rgba(34, 211, 238, 0.35)',
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  rolePillText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 11,
    fontWeight: '700',
    color: '#22D3EE',
    letterSpacing: 0.6,
  },
  heroWelcome: {
    fontFamily: THEME.fonts.medium,
    fontSize: 13,
    color: '#CBD5E1',
    marginTop: 6,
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
  heroSub: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
    color: '#94A3B8',
    lineHeight: 17,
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
  },
  loader: {
    alignSelf: 'flex-start',
    marginTop: 2,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  sectionTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 16,
    fontWeight: '700',
  },
  viewAllLink: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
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
    borderRadius: 16,
    borderWidth: 1,
    padding: 13,
    gap: 4,
  },
  kpiLabel: {
    fontFamily: THEME.fonts.medium,
    fontSize: 11,
  },
  kpiValue: {
    fontFamily: THEME.fonts.extrabold,
    fontSize: 17,
    fontWeight: '800',
  },
  kpiHint: {
    fontFamily: THEME.fonts.regular,
    fontSize: 11,
    lineHeight: 15,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  actionTile: {
    flexBasis: '47%',
    flexGrow: 1,
    minWidth: 140,
    borderRadius: 14,
    borderWidth: 1,
    padding: 10,
    gap: 3,
  },
  tileTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 2,
  },
  tileIconBadge: {
    width: 26,
    height: 26,
    borderRadius: 8,
    backgroundColor: THEME.colors.softBlue,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileCode: {
    fontFamily: THEME.fonts.mono,
    fontSize: 11,
    fontWeight: '700',
  },
  tileStatus: {
    fontFamily: THEME.fonts.bold,
    fontSize: 10,
    fontWeight: '700',
  },
  actionTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
  },
  actionDesc: {
    fontFamily: THEME.fonts.regular,
    fontSize: 10.5,
    lineHeight: 14,
  },
  pressed: {
    opacity: 0.82,
  },
  attentionRow: {
    flexDirection: 'row',
    gap: 8,
  },
  attentionCard: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 11,
    paddingHorizontal: 10,
    gap: 2,
  },
  attentionCount: {
    fontFamily: THEME.fonts.extrabold,
    fontSize: 18,
    fontWeight: '800',
  },
  attentionLabel: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 11,
    fontWeight: '600',
  },
  shortcutRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  shortcutPill: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  shortcutText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
  },
});
