import React, { useCallback, useMemo, useState } from 'react';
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
import { formatKobo } from '../../../shared/constants/vtu';
import {
  canAccessResellerPortal,
  computeResellerDemoSummary,
  getTransactionTypeLabel,
  useMobileAuth,
} from '../contexts/AuthContext';
import type { MainStackParamList } from '../navigation/AppNavigator';
import { LoadingSpinner, StatusBadge } from '../components/FintechUI';
import { useAppTheme } from '../contexts/ThemeContext';
import { THEME } from '../theme/tokens';

export function ResellerPortalScreen() {
  const { user, wallet, transactions, isDemoMode, authSource, refreshLaravelWalletData } =
    useMobileAuth();
  const { colors } = useAppTheme();
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>();
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState('');

  const isAuthorizedReseller = canAccessResellerPortal(user);
  const isLiveSession = !isDemoMode && authSource === 'laravel';
  const summary = useMemo(
    () => computeResellerDemoSummary(user, wallet, transactions),
    [user, wallet, transactions]
  );

  const handleRefresh = useCallback(async () => {
    setRefreshError('');
    if (!isLiveSession) return;
    setRefreshing(true);
    try {
      const res = await refreshLaravelWalletData();
      if (!res.ok) {
        setRefreshError(res.error || 'Could not refresh reseller wallet data.');
      }
    } finally {
      setRefreshing(false);
    }
  }, [isLiveSession, refreshLaravelWalletData]);

  if (!isAuthorizedReseller || !summary) {
    return (
      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        <View style={styles.restrictedCard}>
          <View style={styles.restrictedBadge}>
            <Text style={styles.restrictedBadgeText}>ACCESS RESTRICTED</Text>
          </View>
          <Text style={styles.restrictedTitle}>Reseller Account Required</Text>
          <Text style={styles.restrictedText}>
            This section is available to reseller accounts only.
          </Text>
          <Pressable
            style={styles.primaryBtn}
            onPress={() => navigation.navigate('Support')}
          >
            <Text style={styles.primaryBtnText}>Contact Support About Reseller Onboarding</Text>
          </Pressable>
        </View>
      </ScrollView>
    );
  }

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
      {!isLiveSession ? (
        <View style={styles.demoNoticeCard}>
          <Text style={styles.demoNoticeTitle}>DEMO RESELLER PREVIEW</Text>
          <Text style={styles.demoNoticeBody}>
            Demo preview mode. Manage your reseller tools and commissions from your live account.
          </Text>
        </View>
      ) : null}

      {refreshError ? (
        <View style={styles.errorBanner} accessibilityRole="alert">
          <Text style={styles.errorText}>{refreshError}</Text>
          <Pressable onPress={() => void handleRefresh()} hitSlop={8}>
            <Text style={styles.retryLink}>Retry</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={[styles.heroCard, { backgroundColor: '#071633', borderRadius: 20 }]}>
        <View style={styles.heroTopRow}>
          <Text style={styles.heroEyebrow}>Reseller Portal · {summary.resellerLevel} Tier</Text>
          <StatusBadge status={user.status} />
        </View>
        <Text style={styles.heroBusiness}>{summary.businessName}</Text>
        <Text style={styles.heroMeta}>
          {summary.businessName.trim().toLowerCase() !== user.fullName.trim().toLowerCase()
            ? `${user.fullName} · `
            : ''}
          {user.state}, Nigeria · Ref: {user.referralCode}
        </Text>

        <View style={styles.balanceSplit}>
          <View style={styles.balanceBox}>
            <Text style={styles.balanceLabel}>
              {isLiveSession ? 'Available Wallet Balance' : 'Demo Wallet Balance'}
            </Text>
            <Text style={styles.balanceVal}>
              {wallet ? formatKobo(summary.availableBalanceKobo) : 'Unavailable'}
            </Text>
          </View>
          {summary.demoCommissionKobo > 0 ? (
            <View style={styles.balanceBox}>
              <Text style={styles.balanceLabel}>
                {isLiveSession ? 'Recorded Commissions' : 'Commission (Demo)'}
              </Text>
              <Text style={styles.commissionVal}>{formatKobo(summary.demoCommissionKobo)}</Text>
            </View>
          ) : null}
        </View>

        <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
          <Pressable
            style={({ pressed }) => [
              {
                flex: 1,
                height: 44,
                borderRadius: 14,
                backgroundColor: '#00C2FF',
                alignItems: 'center',
                justifyContent: 'center',
              },
              pressed && styles.pressed,
            ]}
            onPress={() => navigation.navigate('MainTabs', { screen: 'Wallet' })}
          >
            <Text style={{ fontFamily: THEME.fonts.semibold, fontSize: 14, fontWeight: '600', color: '#071633' }}>
              Fund Wallet
            </Text>
          </Pressable>
          <Pressable
            style={({ pressed }) => [
              {
                flex: 1,
                height: 44,
                borderRadius: 14,
                backgroundColor: '#0B3CFF',
                alignItems: 'center',
                justifyContent: 'center',
              },
              pressed && styles.pressed,
            ]}
            onPress={() => navigation.navigate('BuyData')}
          >
            <Text style={{ fontFamily: THEME.fonts.semibold, fontSize: 14, fontWeight: '600', color: '#FFFFFF' }}>
              Quick Vend
            </Text>
          </Pressable>
        </View>
      </View>

      <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>Reseller Service Shortcuts</Text>
      <View style={styles.shortcutGrid}>
        <Pressable
          style={({ pressed }) => [
            styles.shortcutBtn,
            { backgroundColor: colors.surface, borderColor: colors.border },
            pressed && styles.pressed,
          ]}
          onPress={() => navigation.navigate('BuyData')}
        >
          <Text style={[styles.shortcutTitle, { color: colors.textPrimary }]}>Vend Data</Text>
          <Text style={[styles.shortcutDesc, { color: colors.textSecondary }]}>MTN, Airtel, Glo, 9mobile</Text>
        </Pressable>
        <Pressable
          style={({ pressed }) => [
            styles.shortcutBtn,
            { backgroundColor: colors.surface, borderColor: colors.border },
            pressed && styles.pressed,
          ]}
          onPress={() => navigation.navigate('BuyAirtime')}
        >
          <Text style={[styles.shortcutTitle, { color: colors.textPrimary }]}>Vend Airtime</Text>
          <Text style={[styles.shortcutDesc, { color: colors.textSecondary }]}>All 4 networks</Text>
        </Pressable>
        <Pressable
          style={({ pressed }) => [
            styles.shortcutBtn,
            { backgroundColor: colors.surface, borderColor: colors.border },
            pressed && styles.pressed,
          ]}
          onPress={() => navigation.navigate('BuyElectricity')}
        >
          <Text style={[styles.shortcutTitle, { color: colors.textPrimary }]}>Electricity</Text>
          <Text style={[styles.shortcutDesc, { color: colors.textSecondary }]}>DisCo bill payments</Text>
        </Pressable>
        <Pressable
          style={({ pressed }) => [
            styles.shortcutBtn,
            { backgroundColor: colors.surface, borderColor: colors.border },
            pressed && styles.pressed,
          ]}
          onPress={() => navigation.navigate('BuyCableTv')}
        >
          <Text style={[styles.shortcutTitle, { color: colors.textPrimary }]}>Cable TV</Text>
          <Text style={[styles.shortcutDesc, { color: colors.textSecondary }]}>DStv, GOtv, StarTimes</Text>
        </Pressable>
      </View>

      {(summary.totalOrdersCount > 0 || summary.totalSalesVolumeKobo > 0 || summary.totalFundingKobo > 0) ? (
        <>
          <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
            {isLiveSession ? 'Account Performance Overview' : 'Demo Performance Overview'}
          </Text>
          <View style={styles.statsGrid}>
            {summary.totalOrdersCount > 0 ? (
              <View style={[styles.statCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Text style={[styles.statLabel, { color: colors.textSecondary }]}>Orders Recorded</Text>
                <Text style={[styles.statVal, { color: colors.textPrimary }]}>{summary.totalOrdersCount}</Text>
                <Text style={[styles.statHint, { color: colors.textSecondary }]}>Data, airtime &amp; bills</Text>
              </View>
            ) : null}
            {summary.totalSalesVolumeKobo > 0 ? (
              <View style={[styles.statCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Text style={[styles.statLabel, { color: colors.textSecondary }]}>Order Volume</Text>
                <Text style={[styles.statVal, { color: colors.textPrimary, fontVariant: ['tabular-nums'] }]}>{formatKobo(summary.totalSalesVolumeKobo)}</Text>
                <Text style={[styles.statHint, { color: colors.textSecondary }]}>
                  {isLiveSession ? 'Recent volume' : 'Demo session total'}
                </Text>
              </View>
            ) : null}
            {summary.totalFundingKobo > 0 ? (
              <View style={[styles.statCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Text style={[styles.statLabel, { color: colors.textSecondary }]}>Wallet Funded</Text>
                <Text style={[styles.statValMono, { color: colors.textPrimary }]}>{formatKobo(summary.totalFundingKobo)}</Text>
                <Text style={[styles.statHint, { color: colors.textSecondary }]}>
                  {isLiveSession ? 'Verified deposits' : 'Simulated deposits'}
                </Text>
              </View>
            ) : null}
            <View style={[styles.statCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <Text style={[styles.statLabel, { color: colors.textSecondary }]}>Reseller Tier</Text>
              <Text style={[styles.statVal, { color: colors.textPrimary }]}>
                {summary.resellerLevel}
              </Text>
              <Text style={[styles.statHint, { color: colors.textSecondary }]}>Wholesale rates</Text>
            </View>
          </View>
        </>
      ) : null}

      <View style={styles.sectionHeaderRow}>
        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>Recent Reseller Activity</Text>
        <Pressable
          onPress={() => navigation.navigate('MainTabs', { screen: 'Transactions' })}
          hitSlop={8}
        >
          <Text style={[styles.viewAllLink, { color: colors.primary }]}>View All ›</Text>
        </Pressable>
      </View>

      {refreshing && transactions.length === 0 ? (
        <View style={[styles.emptyCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <LoadingSpinner size="inline" color={colors.primary} label="Loading..." />
          <Text style={[styles.emptyText, { color: colors.textSecondary }]}>Loading...</Text>
        </View>
      ) : transactions.length === 0 ? (
        <View style={[styles.emptyCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>No reseller transactions yet</Text>
          <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
            Completed wallet deposits, VTU orders, and commissions will appear here.
          </Text>
        </View>
      ) : (
        transactions.slice(0, 6).map((tx) => (
          <Pressable
            key={tx.id}
            style={({ pressed }) => [
              styles.txCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
              pressed && styles.pressed,
            ]}
            onPress={() => navigation.navigate('MainTabs', { screen: 'Transactions' })}
          >
            <View style={styles.txLeft}>
              <Text style={[styles.txType, { color: colors.primary }]}>{getTransactionTypeLabel(tx.source)}</Text>
              <Text style={[styles.txDesc, { color: colors.textPrimary }]} numberOfLines={2}>
                {tx.description || tx.reference}
              </Text>
              <View style={styles.txMetaRow}>
                <Text style={[styles.txRef, { color: colors.textSecondary }]}>{tx.reference}</Text>
                <StatusBadge status={tx.status} />
              </View>
            </View>
            <Text
              style={[
                styles.txAmt,
                {
                  color: tx.direction === 'credit' ? THEME.colors.tealDark : colors.textPrimary,
                },
              ]}
            >
              {tx.direction === 'credit' ? '+' : '-'}
              {formatKobo(tx.amountKobo)}
            </Text>
          </Pressable>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.colors.background },
  content: { padding: THEME.spacing.md, paddingBottom: 32 },
  pressed: { opacity: 0.88 },
  restrictedCard: {
    backgroundColor: THEME.colors.white,
    borderRadius: THEME.radius.lg,
    borderWidth: 1,
    borderColor: '#FECACA',
    padding: 20,
    ...THEME.shadows.card,
  },
  restrictedBadge: {
    alignSelf: 'flex-start',
    backgroundColor: THEME.colors.dangerSoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    marginBottom: 10,
  },
  restrictedBadgeText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 10,
    fontWeight: '700',
    color: THEME.colors.danger,
  },
  restrictedTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 18,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
  },
  restrictedText: {
    fontFamily: THEME.fonts.regular,
    fontSize: 13,
    color: THEME.colors.secondaryText,
    marginTop: 8,
    lineHeight: 19,
  },
  primaryBtn: {
    backgroundColor: THEME.colors.electricBlue,
    paddingVertical: 13,
    borderRadius: THEME.radius.md,
    alignItems: 'center',
    marginTop: 16,
  },
  primaryBtnText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.white,
  },
  demoNoticeCard: {
    backgroundColor: THEME.colors.softLavender,
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: THEME.radius.md,
    padding: 12,
    marginBottom: 14,
  },
  demoNoticeTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 11,
    fontWeight: '700',
    color: THEME.colors.violet,
  },
  demoNoticeBody: {
    fontFamily: THEME.fonts.regular,
    fontSize: 11,
    color: THEME.colors.deepNavy,
    marginTop: 4,
    lineHeight: 16,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: THEME.colors.dangerSoft,
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: THEME.radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 14,
  },
  errorText: {
    flex: 1,
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
    color: THEME.colors.danger,
    lineHeight: 17,
  },
  retryLink: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.electricBlue,
  },
  heroCard: {
    position: 'relative',
    overflow: 'hidden',
    backgroundColor: THEME.colors.heroBg,
    borderWidth: 1,
    borderColor: THEME.colors.heroBorder,
    borderRadius: 20,
    padding: 16,
    marginBottom: 14,
    ...THEME.shadows.hero,
  },
  heroGlowBlue: {
    position: 'absolute',
    top: -36,
    right: -24,
    width: 140,
    height: 140,
    borderRadius: 70,
    backgroundColor: THEME.colors.primary,
    opacity: 0.22,
  },
  heroGlowViolet: {
    position: 'absolute',
    bottom: -48,
    right: 36,
    width: 130,
    height: 130,
    borderRadius: 65,
    backgroundColor: THEME.colors.heroBgAlt,
    opacity: 0.35,
  },
  heroTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  heroEyebrow: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    color: THEME.colors.teal,
  },
  heroBusiness: {
    fontFamily: THEME.fonts.extrabold,
    fontSize: 20,
    fontWeight: '800',
    color: THEME.colors.white,
    marginTop: 8,
  },
  heroMeta: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
    color: '#CBD5E1',
    marginTop: 4,
  },
  balanceSplit: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 16,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.14)',
  },
  balanceBox: {
    flex: 1,
  },
  balanceLabel: {
    fontFamily: THEME.fonts.medium,
    fontSize: 10,
    color: '#CBD5E1',
  },
  balanceVal: {
    fontFamily: THEME.fonts.mono,
    fontSize: 16,
    fontWeight: '700',
    color: THEME.colors.white,
    marginTop: 4,
  },
  commissionVal: {
    fontFamily: THEME.fonts.mono,
    fontSize: 16,
    fontWeight: '700',
    color: THEME.colors.teal,
    marginTop: 4,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  viewAllLink: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    fontWeight: '600',
    color: THEME.colors.electricBlue,
    marginBottom: 10,
  },
  sectionTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 15,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
    marginBottom: 10,
  },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 14,
  },
  statCard: {
    width: '48%',
    backgroundColor: THEME.colors.white,
    borderRadius: THEME.radius.lg,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    padding: 11,
    ...THEME.shadows.card,
  },
  statLabel: {
    fontFamily: THEME.fonts.medium,
    fontSize: 11,
    color: THEME.colors.secondaryText,
  },
  statVal: {
    fontFamily: THEME.fonts.extrabold,
    fontSize: 17,
    fontWeight: '800',
    color: THEME.colors.deepNavy,
    marginTop: 3,
  },
  statValMono: {
    fontFamily: THEME.fonts.mono,
    fontSize: 14.5,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
    marginTop: 3,
  },
  statHint: {
    fontFamily: THEME.fonts.regular,
    fontSize: 10,
    color: THEME.colors.secondaryText,
    marginTop: 3,
  },
  shortcutGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 18,
  },
  shortcutBtn: {
    width: '48%',
    backgroundColor: THEME.colors.white,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    padding: 14,
    ...THEME.shadows.card,
  },
  shortcutTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
    fontWeight: '700',
    color: THEME.colors.electricBlue,
  },
  shortcutDesc: {
    fontFamily: THEME.fonts.regular,
    fontSize: 11,
    color: THEME.colors.secondaryText,
    marginTop: 3,
  },
  placeholderBox: {
    backgroundColor: THEME.colors.white,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: THEME.colors.border,
    padding: 14,
    marginBottom: 20,
  },
  placeholderTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
  },
  placeholderText: {
    fontFamily: THEME.fonts.regular,
    fontSize: 11,
    color: THEME.colors.secondaryText,
    marginTop: 6,
    lineHeight: 17,
  },
  emptyCard: {
    backgroundColor: THEME.colors.white,
    borderRadius: THEME.radius.lg,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    padding: 20,
    alignItems: 'center',
    gap: 6,
    ...THEME.shadows.card,
  },
  emptyTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
  },
  emptyText: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
    color: THEME.colors.secondaryText,
    textAlign: 'center',
    lineHeight: 18,
  },
  txCard: {
    backgroundColor: THEME.colors.white,
    borderRadius: THEME.radius.lg,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    padding: 14,
    marginBottom: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    ...THEME.shadows.card,
  },
  txLeft: { flex: 1, paddingRight: 10 },
  txType: {
    fontFamily: THEME.fonts.bold,
    fontSize: 10,
    fontWeight: '700',
    color: THEME.colors.electricBlue,
    textTransform: 'uppercase',
  },
  txDesc: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13,
    fontWeight: '600',
    color: THEME.colors.deepNavy,
    marginTop: 3,
  },
  txMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 6,
  },
  txRef: {
    fontFamily: THEME.fonts.mono,
    fontSize: 11,
    color: THEME.colors.secondaryText,
  },
  txAmt: {
    fontFamily: THEME.fonts.mono,
    fontSize: 14,
    fontWeight: '700',
  },
});
