import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Image,
  Linking,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import * as SecureStore from 'expo-secure-store';
import { LARAVEL_API_ROUTES } from '../../../shared/constants/api';
import { BUSINESS_IDENTITY, formatKobo } from '../../../shared/constants/vtu';
import type { NetworkId } from '../../../shared/types';
import { mobileApiRequest } from '../services/mobileApiClient';
import { getCachedDepositAccount, setCachedDepositAccount } from '../services/depositAccountCache';
import {
  getMobileFavoritePlans,
  maskMobilePhone,
  saveMobileFavoritePlans,
  type MobileFavoritePlanRef,
} from '../services/favoritePlansCache';
import { mobileNotify } from '../services/notify';
import {
  canAccessAdminPortal,
  canAccessResellerPortal,
  getTransactionTypeLabel,
  useMobileAuth,
} from '../contexts/AuthContext';
import { useAppTheme } from '../contexts/ThemeContext';
import type { MainStackParamList } from '../navigation/AppNavigator';
import { FintechInput, LoadingSpinner, StatusBadge } from '../components/FintechUI';
import { getProfileAvatarSource } from '../utils/avatar';
import { THEME } from '../theme/tokens';
import { AdminDashboardScreen } from './AdminDashboardScreen';

function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-NG', {
    day: '2-digit',
    month: 'short',
  });
}

const DASHBOARD_NETWORK_LOGOS: Record<NetworkId, number> = {
  MTN: require('../../assets/networks/mtn.png'),
  Airtel: require('../../assets/networks/airtel.png'),
  Glo: require('../../assets/networks/glo.png'),
  '9mobile': require('../../assets/networks/9mobile.png'),
};

export function DashboardScreen() {
  const {
    user,
    wallet,
    products,
    transactions,
    walletDataError,
    notifications,
    isDemoMode,
    authSource,
    localPreferences,
    updateLocalPreference,
    refreshLaravelWalletData,
    markTransactionPinSet,
    updateUserGender,
  } = useMobileAuth();
  const { colors, isDark } = useAppTheme();
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>();
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState('');
  const [depositAccount, setDepositAccount] = useState<{
    account_number?: string;
    bank_name?: string;
    account_name?: string;
  } | null>(null);
  const [dvaConfigured, setDvaConfigured] = useState(false);
  const [dvaRequiresIdentity, setDvaRequiresIdentity] = useState(false);
  const [dvaAssignmentStatus, setDvaAssignmentStatus] = useState<string>('not_requested');
  const [setupModalOpen, setSetupModalOpen] = useState(false);
  const [setupDismissed, setSetupDismissed] = useState(false);
  const [genderPromptDismissed, setGenderPromptDismissed] = useState(false);
  const [selectedGender, setSelectedGender] = useState<'male' | 'female'>('male');
  const [genderSaving, setGenderSaving] = useState(false);
  const [popupNotice, setPopupNotice] = useState<{
    id: string;
    title: string;
    message: string;
  } | null>(null);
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
  const [smartPlans, setSmartPlans] = useState<
    Array<{
      id: string;
      network: NetworkId;
      name: string;
      allowanceLabel: string;
      validityDays: number | null;
      priceKobo: number;
    }>
  >([]);
  const [favoritePlans, setFavoritePlans] = useState<MobileFavoritePlanRef[]>([]);
  const [finderExpanded, setFinderExpanded] = useState(false);
  const [finderNetwork, setFinderNetwork] = useState<NetworkId>('MTN');
  const [finderBudgetKobo, setFinderBudgetKobo] = useState<number | null>(100_000);
  const [finderValidity, setFinderValidity] = useState<'all' | 'daily' | 'weekly' | 'monthly'>('all');

  useEffect(() => {
    let active = true;
    void getMobileFavoritePlans().then((favs) => {
      if (active) setFavoritePlans(favs);
    });
    return () => {
      active = false;
    };
  }, []);

  const unreadCount = notifications.filter((n) => !n.read).length;
  const isReseller = canAccessResellerPortal(user);
  const isAdmin = canAccessAdminPortal(user);
  const isLiveSession = !isDemoMode && authSource === 'laravel';
  const hideBalance = localPreferences.hideBalanceOnHome;
  const displayedWalletError = refreshError || walletDataError;

  useEffect(() => {
    if (!isLiveSession || isAdmin) return;
    let active = true;
    void (async () => {
      const cachedAcct = await getCachedDepositAccount(user?.id);
      if (active && cachedAcct) {
        setDepositAccount(cachedAcct);
        setDvaAssignmentStatus('active');
      }

      const [acctRes, benRes, statusRes, plansRes] = await Promise.all([
        mobileApiRequest<{
          configured?: boolean;
          requires_identity?: boolean;
          assignment_status?: string;
          virtual_account?: {
            account_number?: string;
            bank_name?: string;
            account_name?: string;
            status?: string;
          } | null;
          account?: { account_number?: string; bank_name?: string; account_name?: string } | null;
        }>(LARAVEL_API_ROUTES.WALLET.DEPOSIT_ACCOUNT, { method: 'GET', cacheTtlMs: 45000 }),
        mobileApiRequest<{
          items?: Array<{
            id: string;
            label?: string;
            service_type?: string;
            recipient?: string;
            network?: string | null;
          }>;
        }>(LARAVEL_API_ROUTES.BENEFICIARIES.LIST, { method: 'GET', cacheTtlMs: 45000 }),
        mobileApiRequest<{
          popup_notice?: { active?: boolean; id?: string; title?: string; message?: string };
        }>('/api/v1/platform/status', { method: 'GET', cacheTtlMs: 30000 }),
        mobileApiRequest<{ data_plans?: Array<Record<string, unknown>> }>(
          LARAVEL_API_ROUTES.VTU.DATA_PLANS,
          { method: 'GET', cacheTtlMs: 45000 }
        ),
        refreshLaravelWalletData(),
      ]);
      if (!active) return;
      if (plansRes.success && Array.isArray(plansRes.data?.data_plans)) {
        const parsedPlans = plansRes.data.data_plans
          .filter((p) => p && p.service === 'data' && p.active === true && typeof p.id === 'string')
          .map((p) => ({
            id: String(p.id),
            network: (['MTN', 'Airtel', 'Glo', '9mobile'].includes(String(p.network))
              ? String(p.network)
              : 'MTN') as NetworkId,
            name: String(p.name || ''),
            allowanceLabel: String(p.allowance_label || p.name || ''),
            validityDays:
              typeof p.validity_days === 'number' && p.validity_days > 0 ? p.validity_days : null,
            priceKobo: Number(p.total_price_kobo ?? p.price_kobo ?? 0),
          }))
          .filter((p) => p.priceKobo > 0);
        setSmartPlans(parsedPlans);
      }
      const pn = statusRes.success ? statusRes.data?.popup_notice : undefined;
      if (pn?.active && pn.id && pn.title && pn.message) {
        let dismissedId: string | null = null;
        try {
          dismissedId = await SecureStore.getItemAsync('swiftpay_popup_dismissed_id');
        } catch {
          dismissedId = null;
        }
        if (active && dismissedId !== pn.id) {
          setPopupNotice({ id: pn.id, title: pn.title, message: pn.message });
        }
      }
      const liveAcct = acctRes.data?.virtual_account ?? acctRes.data?.account ?? null;
      const isActiveAcct =
        acctRes.success &&
        liveAcct !== null &&
        Boolean(liveAcct.account_number) &&
        (!('status' in liveAcct) || !liveAcct.status || liveAcct.status === 'active');
      if (isActiveAcct && liveAcct) {
        setDepositAccount(liveAcct);
        setDvaAssignmentStatus('active');
        void setCachedDepositAccount(user?.id, liveAcct);
      } else if (acctRes.success) {
        setDepositAccount(null);
        setDvaAssignmentStatus(acctRes.data?.assignment_status || 'not_requested');
        void setCachedDepositAccount(user?.id, null);
      }
      const canDva = acctRes.success && acctRes.data?.configured === true;
      setDvaConfigured(canDva);
      setDvaRequiresIdentity(acctRes.data?.requires_identity === true);

      const needsPin = user ? !user.transactionPinSet : false;
      const needsDva =
        canDva &&
        !isActiveAcct &&
        acctRes.data?.assignment_status !== 'pending';
      if (!setupDismissed && (needsPin || needsDva)) {
        setSetupModalOpen(true);
      }
      if (benRes.success && Array.isArray(benRes.data?.items)) {
        setSavedBeneficiaries(benRes.data.items.slice(0, 6));
      }
    })();
    return () => {
      active = false;
    };
  }, [isLiveSession, isAdmin]);

  const handleSetupSavePin = async () => {
    if (setupPinSaving) return;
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
      const res = await mobileApiRequest<{ message?: string }>(
        LARAVEL_API_ROUTES.AUTH.TRANSACTION_PIN,
        {
          method: 'POST',
          body: JSON.stringify({
            pin: cleanPin,
            pin_confirmation: cleanConfirm,
          }),
        }
      );
      if (!res.success) {
        setSetupPinError(res.message || 'Unable to save Transaction PIN.');
        return;
      }
      markTransactionPinSet();
      setSetupPin('');
      setSetupPinConfirm('');
      mobileNotify.success('4-digit Transaction PIN saved.');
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
      const res = await mobileApiRequest<{
        assignment_status?: string;
        virtual_account?: {
          account_number?: string;
          bank_name?: string;
          account_name?: string;
          status?: string;
        } | null;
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
      if (!res.success) {
        setDvaError(res.message || 'Unable to generate bank account.');
        return;
      }
      const acct = res.data?.virtual_account ?? null;
      if (acct?.account_number) {
        setDepositAccount(acct);
        setDvaAssignmentStatus('active');
        void setCachedDepositAccount(user?.id, acct);
        mobileNotify.success('Dedicated bank account generated!');
      } else {
        setDvaAssignmentStatus(res.data?.assignment_status || 'pending');
        mobileNotify.info('Your dedicated bank account is being provisioned.');
      }
    } finally {
      setDvaAssigning(false);
    }
  };

  // Authenticated administrators receive the dedicated Admin Console landing experience
  // without customer shortcuts (Buy Data, Buy Airtime, Fund Wallet) or duplicate buttons.
  if (isAdmin) {
    return <AdminDashboardScreen />;
  }

  const effectiveSmartPlans = useMemo(() => {
    if (isLiveSession) return smartPlans;
    return products
      .filter((p) => p.service === 'data' && p.network)
      .map((p) => {
        const dayMatch = (p.validityLabel || '').match(/(\d+)/);
        return {
          id: p.id,
          network: p.network as NetworkId,
          name: p.name,
          allowanceLabel: p.name,
          validityDays: dayMatch ? Number(dayMatch[1]) : null,
          priceKobo: p.customerPriceKobo,
        };
      });
  }, [isLiveSession, smartPlans, products]);

  const lastRepeatableMobileTx = useMemo(() => {
    for (const tx of transactions) {
      const st = (tx.status || '').toLowerCase();
      if (st !== 'successful' && st !== 'completed') continue;
      const src = (tx.source || '').toLowerCase();
      const isData = src.includes('data');
      const isAirtime = src.includes('airtime');
      if (!isData && !isAirtime) continue;
      const desc = tx.description || '';
      const netMatch = desc.match(/\b(MTN|Airtel|Glo|9mobile)\b/i);
      const phoneMatch = desc.match(/\b(0[789][01]\d{8})\b/);
      if (!netMatch || !phoneMatch) continue;
      const rawNet = netMatch[1].toLowerCase();
      const network: NetworkId =
        rawNet === 'mtn' ? 'MTN' : rawNet === 'airtel' ? 'Airtel' : rawNet === 'glo' ? 'Glo' : '9mobile';
      return {
        isData,
        network,
        phone: phoneMatch[1],
        maskedPhone: maskMobilePhone(phoneMatch[1]),
        label: desc || (isData ? `${network} Data` : `${network} Airtime`),
        amountKobo: tx.amountKobo,
      };
    }
    return null;
  }, [transactions]);

  const resolvedMobileFavorites = useMemo(() => {
    const map = new Map(effectiveSmartPlans.map((p) => [p.id, p]));
    const out: typeof effectiveSmartPlans = [];
    for (const fav of favoritePlans) {
      const found = map.get(fav.planId);
      if (found) {
        out.push(found);
        if (out.length >= 4) break;
      }
    }
    return out;
  }, [favoritePlans, effectiveSmartPlans]);

  const finderMatches = useMemo(() => {
    const parseSizeMb = (txt: string) => {
      const m = txt.match(/(\d+(?:\.\d+)?)\s*(TB|GB|MB)/i);
      if (!m) return 0;
      const n = Number(m[1]);
      const u = m[2].toUpperCase();
      return u === 'TB' ? n * 1024 * 1024 : u === 'GB' ? n * 1024 : n;
    };
    return effectiveSmartPlans
      .filter((p) => {
        if (p.network !== finderNetwork) return false;
        if (finderBudgetKobo !== null && p.priceKobo > finderBudgetKobo) return false;
        if (finderValidity !== 'all') {
          if (!p.validityDays) return false;
          if (finderValidity === 'daily' && p.validityDays > 2) return false;
          if (finderValidity === 'weekly' && (p.validityDays < 3 || p.validityDays > 14)) return false;
          if (finderValidity === 'monthly' && p.validityDays < 28) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const diff = parseSizeMb(b.allowanceLabel) - parseSizeMb(a.allowanceLabel);
        return diff !== 0 ? diff : a.priceKobo - b.priceKobo;
      })
      .slice(0, 3);
  }, [effectiveSmartPlans, finderNetwork, finderBudgetKobo, finderValidity]);

  const firstName =
    user?.fullName?.trim().split(/\s+/)[0] ||
    (isAdmin ? 'Admin' : isReseller ? 'Reseller' : 'Customer');
  const initials = (user?.fullName || 'D').trim().charAt(0).toUpperCase();

  const availableDisplay = hideBalance
    ? '₦••••••'
    : wallet
    ? formatKobo(wallet.availableBalanceKobo)
    : 'Unavailable';

  const ledgerDisplay = hideBalance
    ? '₦••••••'
    : wallet
    ? formatKobo(wallet.ledgerBalanceKobo)
    : '—';

  const handleRefresh = useCallback(async () => {
    setRefreshError('');
    if (!isLiveSession) {
      return;
    }
    setRefreshing(true);
    try {
      const res = await refreshLaravelWalletData();
      if (!res.ok) {
        setRefreshError(res.error || 'Could not refresh wallet and transactions.');
      }
    } finally {
      setRefreshing(false);
    }
  }, [isLiveSession, refreshLaravelWalletData]);

  return (
    <View style={{ flex: 1 }}>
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
      <View style={styles.bodyPad}>
        {/* 1. Header: Avatar Initial + Hi, {firstName} */}
        <View style={styles.welcomeHeaderRow}>
          <View style={styles.welcomeNameRow}>
            <View
              style={{
                width: 36,
                height: 36,
                borderRadius: 18,
                backgroundColor: '#EAF0FF',
                borderWidth: 1,
                borderColor: '#BFDBFE',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ fontFamily: THEME.fonts.bold, fontSize: 15, fontWeight: '700', color: '#0B3CFF' }}>
                {firstName.charAt(0).toUpperCase()}
              </Text>
            </View>
            <Text style={[styles.greetingTitle, { color: colors.textPrimary, fontSize: 16, fontWeight: '600' }]} numberOfLines={1}>
              Hi, {firstName}
            </Text>
          </View>
        </View>

        {/* 2. Flat Dark Wallet Card (#071633, radius 20px) */}
        <View style={[styles.deepWalletCard, { backgroundColor: '#071633', borderRadius: 20 }]}>
          <View style={styles.deepWalletTopRow}>
            <View style={styles.deepWalletLabelGroup}>
              <View style={styles.deepWalletIconPill}>
                <Ionicons name="wallet-outline" size={16} color="#CBD5E1" />
              </View>
              <Text style={[styles.deepWalletLabel, { fontSize: 12 }]}>
                {isLiveSession ? 'Wallet Balance' : 'Demo Wallet Balance'}
              </Text>
            </View>
            <View style={styles.deepWalletRightGroup}>
              <Pressable
                onPress={() => updateLocalPreference('hideBalanceOnHome', !hideBalance)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={hideBalance ? 'Show wallet balance' : 'Hide wallet balance'}
              >
                <Ionicons
                  name={hideBalance ? 'eye-outline' : 'eye-off-outline'}
                  size={18}
                  color="#CBD5E1"
                />
              </Pressable>
            </View>
          </View>

          {refreshing ? (
            <LoadingSpinner size="button" color="#FFFFFF" label="Refreshing" />
          ) : (
            <Text
              style={[styles.deepWalletAmount, { fontSize: 32, fontWeight: '700', fontVariant: ['tabular-nums'] }]}
              adjustsFontSizeToFit
              numberOfLines={1}
            >
              {availableDisplay}
            </Text>
          )}

          <View style={styles.heroBtnRow}>
            <Pressable
              style={({ pressed }) => [
                styles.deepPrimaryBtn,
                { backgroundColor: '#00C2FF', borderRadius: 14 },
                pressed && styles.pressed,
              ]}
              onPress={() => navigation.navigate('MainTabs', { screen: 'Wallet' })}
            >
              <Ionicons name="add" size={17} color="#071633" />
              <Text style={[styles.deepPrimaryBtnText, { color: '#071633' }]}>Fund Wallet</Text>
            </Pressable>

            <Pressable
              style={({ pressed }) => [
                styles.deepSecondaryBtn,
                { backgroundColor: '#0B3CFF', borderRadius: 14 },
                pressed && styles.pressed,
              ]}
              onPress={() => navigation.navigate(isReseller ? 'ResellerPortal' : 'BuyData')}
            >
              <Ionicons name="wifi" size={15} color="#FFFFFF" />
              <Text style={styles.deepSecondaryBtnText}>
                {isReseller ? 'Reseller Hub' : 'Buy Data'}
              </Text>
            </Pressable>
          </View>

          {/* Integrated Virtual Account Dock inside the same #071633 card */}
          {depositAccount?.account_number ? (
            <Pressable
              onPress={() =>
                void Share.share({
                  message: `Fund my SWIFTPAY DATA SUB wallet:\nBank: ${depositAccount.bank_name || 'Bank'}\nAccount: ${depositAccount.account_number}\nName: ${depositAccount.account_name || user?.fullName || ''}`,
                })
              }
              style={({ pressed }) => [
                {
                  marginTop: 14,
                  paddingTop: 12,
                  borderTopWidth: StyleSheet.hairlineWidth,
                  borderTopColor: 'rgba(255,255,255,0.14)',
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                },
                pressed && { opacity: 0.8 },
              ]}
            >
              <View style={{ flex: 1 }}>
                <Text style={{ fontFamily: THEME.fonts.regular, fontSize: 11, color: '#94A3B8' }} numberOfLines={1}>
                  {depositAccount.bank_name || 'Dedicated Bank Account'}
                </Text>
                <Text style={{ fontFamily: THEME.fonts.bold, fontSize: 15, fontWeight: '700', color: '#FFFFFF', fontVariant: ['tabular-nums'], marginTop: 1 }}>
                  {depositAccount.account_number}
                </Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: 'rgba(255,255,255,0.10)', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10 }}>
                <Ionicons name="copy-outline" size={13} color="#00C2FF" />
                <Text style={{ fontFamily: THEME.fonts.semibold, fontSize: 12, color: '#00C2FF' }}>Copy</Text>
              </View>
            </Pressable>
          ) : (
            <Pressable
              onPress={() => {
                if (isLiveSession && dvaConfigured) {
                  setSetupModalOpen(true);
                } else {
                  navigation.navigate('MainTabs', { screen: 'Wallet' });
                }
              }}
              style={({ pressed }) => [
                {
                  marginTop: 14,
                  paddingTop: 12,
                  borderTopWidth: StyleSheet.hairlineWidth,
                  borderTopColor: 'rgba(255,255,255,0.14)',
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                },
                pressed && { opacity: 0.8 },
              ]}
            >
              <Text style={{ fontFamily: THEME.fonts.medium, fontSize: 12, color: '#CBD5E1' }}>
                Get your instant deposit account number
              </Text>
              <Ionicons name="chevron-forward" size={15} color="#00C2FF" />
            </Pressable>
          )}
        </View>

        {!isLiveSession ? (
          <View
            style={[
              styles.demoBanner,
              { backgroundColor: colors.bannerBg, borderColor: colors.bannerBorder },
            ]}
          >
            <View style={styles.demoAccentBar} />
            <Text style={[styles.demoBannerText, { color: colors.bannerText }]}>
              Demo Preview: Wallet balances &amp; transactions are local simulated kobo records.
            </Text>
          </View>
        ) : null}

        {isLiveSession && displayedWalletError ? (
          <View style={styles.errorBanner} accessibilityRole="alert">
            <Text style={styles.errorText}>{displayedWalletError}</Text>
            <Pressable onPress={() => void handleRefresh()} hitSlop={8}>
              <Text style={styles.retryLink}>Retry</Text>
            </Pressable>
          </View>
        ) : null}

        {/* 3. Single Unified 5-Item Service Strip (Zero Duplication) */}
        <View
          style={[
            styles.servicesCard,
            { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 20, marginTop: 12, marginBottom: 12 },
          ]}
        >
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 4 }}>
            {(
              [
                { route: 'BuyData' as const, icon: 'wifi' as const, label: 'Data' },
                { route: 'BuyAirtime' as const, icon: 'phone-portrait-outline' as const, label: 'Airtime' },
                { route: 'BuyElectricity' as const, icon: 'flash-outline' as const, label: 'Power' },
                { route: 'BuyCableTv' as const, icon: 'tv-outline' as const, label: 'Cable' },
                { route: 'BuyEducationPin' as const, icon: 'school-outline' as const, label: 'Exams' },
              ]
            ).map((item) => (
              <Pressable
                key={item.label}
                style={({ pressed }) => [
                  { flex: 1, alignItems: 'center', gap: 6, paddingVertical: 6 },
                  pressed && { opacity: 0.75, transform: [{ scale: 0.96 }] },
                ]}
                onPress={() => navigation.navigate(item.route)}
              >
                <View
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 14,
                    backgroundColor: isDark ? '#12295E' : '#EAF0FF',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Ionicons name={item.icon} size={20} color="#0B3CFF" />
                </View>
                <Text style={{ fontFamily: THEME.fonts.semibold, fontSize: 12, color: colors.textPrimary }} numberOfLines={1}>
                  {item.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        {/* 4. Compact 1-Line Buy Again Strip */}
        {lastRepeatableMobileTx ? (
          <Pressable
            onPress={() =>
              lastRepeatableMobileTx.isData
                ? navigation.navigate('BuyData', {
                    prefillNetwork: lastRepeatableMobileTx.network,
                    prefillPhone: lastRepeatableMobileTx.phone,
                  })
                : navigation.navigate('BuyAirtime', {
                    prefillNetwork: lastRepeatableMobileTx.network,
                    prefillPhone: lastRepeatableMobileTx.phone,
                    prefillAmountNaira: Math.round(lastRepeatableMobileTx.amountKobo / 100),
                  })
            }
            style={({ pressed }) => [
              styles.servicesCard,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
                borderRadius: 16,
                marginBottom: 12,
                paddingVertical: 12,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
              },
              pressed && { opacity: 0.85, transform: [{ scale: 0.99 }] },
            ]}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
              <View style={{ width: 38, height: 38, borderRadius: 12, backgroundColor: isDark ? '#12295E' : '#EAF0FF', alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name="refresh" size={18} color="#0B3CFF" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontFamily: THEME.fonts.semibold, fontSize: 14, color: colors.textPrimary }} numberOfLines={1}>
                  Buy again · {lastRepeatableMobileTx.network}
                </Text>
                <Text style={{ fontFamily: THEME.fonts.regular, fontSize: 12, color: colors.textSecondary, fontVariant: ['tabular-nums'] }} numberOfLines={1}>
                  {lastRepeatableMobileTx.maskedPhone} · {formatKobo(lastRepeatableMobileTx.amountKobo)}
                </Text>
              </View>
            </View>
            <View style={{ backgroundColor: '#0B3CFF', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 7 }}>
              <Text style={{ fontFamily: THEME.fonts.semibold, fontSize: 12, color: '#FFFFFF' }}>Repeat</Text>
            </View>
          </Pressable>
        ) : null}

        {effectiveSmartPlans.length > 0 ? (
          <View
            style={[
              styles.servicesCard,
              { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 20, marginBottom: 12 },
            ]}
          >
            <Pressable
              onPress={() => setFinderExpanded((v) => !v)}
              style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
            >
              <Text style={{ fontFamily: THEME.fonts.semibold, fontSize: 16, fontWeight: '600', color: colors.textPrimary }}>
                Find your plan
              </Text>
              <Ionicons
                name={finderExpanded ? 'chevron-up' : 'chevron-down'}
                size={18}
                color="#0B3CFF"
              />
            </Pressable>

            {finderExpanded ? (
              <View style={{ marginTop: 12, gap: 10 }}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {(['MTN', 'Airtel', 'Glo', '9mobile'] as NetworkId[]).map((net) => {
                    const active = finderNetwork === net;
                    return (
                      <Pressable
                        key={net}
                        onPress={() => setFinderNetwork(net)}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 6,
                          paddingHorizontal: 10,
                          paddingVertical: 6,
                          borderRadius: 999,
                          borderWidth: 1,
                          borderColor: active ? '#0B3CFF' : colors.border,
                          backgroundColor: active ? (isDark ? '#12295E' : '#EAF0FF') : 'transparent',
                        }}
                      >
                        <Image
                          source={DASHBOARD_NETWORK_LOGOS[net]}
                          style={{
                            width: 18,
                            height: 18,
                            borderRadius: 9,
                            borderWidth: 1,
                            borderColor: 'rgba(15, 23, 42, 0.1)',
                            backgroundColor: net === '9mobile' ? '#FFFFFF' : 'transparent',
                          }}
                          resizeMode={net === '9mobile' ? 'contain' : 'cover'}
                        />
                        <Text style={{ fontFamily: THEME.fonts.semibold, fontSize: 12, color: active ? '#0B3CFF' : colors.textSecondary }}>
                          {net}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {[300, 500, 1000, 2000].map((amt) => {
                    const active = finderBudgetKobo === amt * 100;
                    return (
                      <Pressable
                        key={amt}
                        onPress={() => setFinderBudgetKobo(amt * 100)}
                        style={{
                          paddingHorizontal: 10,
                          paddingVertical: 6,
                          borderRadius: 12,
                          borderWidth: 1,
                          borderColor: active ? '#0B3CFF' : colors.border,
                          backgroundColor: active ? '#0B3CFF' : 'transparent',
                        }}
                      >
                        <Text style={{ fontFamily: THEME.fonts.semibold, fontSize: 12, fontVariant: ['tabular-nums'], color: active ? '#FFFFFF' : colors.textPrimary }}>
                          ₦{amt.toLocaleString()}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                {effectiveSmartPlans.some((p) => p.validityDays !== null && p.validityDays > 0) ? (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    {(
                      [
                        { id: 'all', label: 'All' },
                        { id: 'daily', label: 'Daily' },
                        { id: 'weekly', label: 'Weekly' },
                        { id: 'monthly', label: 'Monthly' },
                      ] as const
                    ).map((v) => {
                      const active = finderValidity === v.id;
                      return (
                        <Pressable
                          key={v.id}
                          onPress={() => setFinderValidity(v.id)}
                          style={{
                            paddingHorizontal: 10,
                            paddingVertical: 5,
                            borderRadius: 999,
                            backgroundColor: active ? '#071633' : (isDark ? '#12295E' : '#F6F8FF'),
                          }}
                        >
                          <Text style={{ fontFamily: THEME.fonts.semibold, fontSize: 12, color: active ? '#FFFFFF' : colors.textSecondary }}>
                            {v.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}

                {finderMatches.length === 0 ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 10, borderRadius: 12, backgroundColor: isDark ? '#0D1F42' : '#F6F8FF' }}>
                    <Text style={{ fontFamily: THEME.fonts.regular, fontSize: 13, color: colors.textSecondary }}>
                      No plan under this budget
                    </Text>
                    <Pressable
                      onPress={() => {
                        setFinderBudgetKobo(null);
                        setFinderValidity('all');
                      }}
                    >
                      <Text style={{ fontFamily: THEME.fonts.semibold, fontSize: 13, color: '#0B3CFF' }}>
                        Clear filter
                      </Text>
                    </Pressable>
                  </View>
                ) : (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
                    {finderMatches.map((plan, idx) => (
                      <Pressable
                        key={plan.id}
                        onPress={() =>
                          navigation.navigate('BuyData', {
                            prefillNetwork: plan.network,
                            prefillPlanId: plan.id,
                          })
                        }
                        style={{
                          width: 152,
                          padding: 12,
                          borderRadius: 16,
                          borderWidth: 1,
                          borderColor: idx === 0 ? '#0B3CFF' : colors.border,
                          backgroundColor: idx === 0 ? (isDark ? '#12295E' : '#EAF0FF') : colors.surface,
                          gap: 4,
                        }}
                      >
                        {idx === 0 ? (
                          <View style={{ alignSelf: 'flex-start', backgroundColor: '#00C2FF', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 }}>
                            <Text style={{ fontFamily: THEME.fonts.bold, fontSize: 10, fontWeight: '700', color: '#071633' }}>
                              Best match
                            </Text>
                          </View>
                        ) : null}
                        <Text style={{ fontFamily: THEME.fonts.bold, fontSize: 16, fontWeight: '700', color: colors.textPrimary }} numberOfLines={1}>
                          {plan.allowanceLabel || plan.name}
                        </Text>
                        <Text style={{ fontFamily: THEME.fonts.regular, fontSize: 12, color: colors.textSecondary }} numberOfLines={1}>
                          {plan.network}{plan.validityDays ? ` · ${plan.validityDays}d` : ''}
                        </Text>
                        <Text style={{ fontFamily: THEME.fonts.semibold, fontSize: 14, fontWeight: '600', color: '#0B3CFF', fontVariant: ['tabular-nums'] }}>
                          {formatKobo(plan.priceKobo)}
                        </Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                )}
              </View>
            ) : null}
          </View>
        ) : null}

        {resolvedMobileFavorites.length > 0 ? (
          <View
            style={[
              styles.servicesCard,
              { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 20, marginBottom: 12 },
            ]}
          >
            <Text style={{ fontFamily: THEME.fonts.semibold, fontSize: 15, fontWeight: '600', color: colors.textPrimary, marginBottom: 8 }}>
              Favorite plans
            </Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {resolvedMobileFavorites.map((plan) => (
                <Pressable
                  key={plan.id}
                  onPress={() =>
                    navigation.navigate('BuyData', {
                      prefillNetwork: plan.network,
                      prefillPlanId: plan.id,
                    })
                  }
                  style={{
                    paddingVertical: 8,
                    paddingHorizontal: 12,
                    borderRadius: 14,
                    borderWidth: 1,
                    borderColor: colors.border,
                    backgroundColor: isDark ? '#12295E' : '#F6F8FF',
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  <View>
                    <Text style={{ fontFamily: THEME.fonts.semibold, fontSize: 13, color: colors.textPrimary }}>
                      {plan.network} · {plan.allowanceLabel || plan.name}
                    </Text>
                    <Text style={{ fontFamily: THEME.fonts.semibold, fontSize: 12, color: '#0B3CFF', fontVariant: ['tabular-nums'] }}>
                      {formatKobo(plan.priceKobo)}
                    </Text>
                  </View>
                  <Pressable
                    hitSlop={8}
                    onPress={() => {
                      const next = favoritePlans.filter((f) => f.planId !== plan.id);
                      setFavoritePlans(next);
                      void saveMobileFavoritePlans(next);
                    }}
                  >
                    <Ionicons name="close" size={14} color={colors.textSecondary} />
                  </Pressable>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        ) : null}

        {savedBeneficiaries.length > 0 ? (
          <>
            <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>Buy Again in 1 Tap</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.buyAgainRow}
            >
              {savedBeneficiaries.map((b) => {
                const targetRoute: keyof MainStackParamList =
                  b.service_type === 'airtime'
                    ? 'BuyAirtime'
                    : b.service_type === 'electricity'
                      ? 'BuyElectricity'
                      : b.service_type === 'cable'
                        ? 'BuyCableTv'
                        : 'BuyData';
                return (
                  <Pressable
                    key={b.id}
                    onPress={() => navigation.navigate(targetRoute)}
                    style={({ pressed }) => [
                      styles.buyAgainChip,
                      { backgroundColor: colors.surface, borderColor: colors.border },
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={[styles.buyAgainLabel, { color: colors.textPrimary }]} numberOfLines={1}>
                      {b.label || b.recipient || 'Saved'}
                    </Text>
                    <Text style={[styles.buyAgainSub, { color: colors.primary }]} numberOfLines={1}>
                      {(b.network || b.service_type || 'VTU').toUpperCase()} · {b.recipient || ''}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </>
        ) : null}

        {user?.referralCode ? (
          <Pressable
            onPress={() =>
              void Share.share({
                message: `Buy cheap MTN, Airtel, Glo & 9mobile data on SWIFTPAY DATA SUB! Use my referral code ${user.referralCode} when signing up.`,
              })
            }
            style={({ pressed }) => [
              styles.referralBanner,
              { backgroundColor: colors.surface, borderColor: colors.border },
              pressed && styles.pressed,
            ]}
          >
            <View style={styles.referralTextCol}>
              <Text style={[styles.referralTitle, { color: colors.textPrimary }]}>
                Invite Friends &amp; Earn Rewards
              </Text>
              <Text style={[styles.referralSub, { color: colors.textSecondary }]}>
                Code: <Text style={{ fontFamily: THEME.fonts.mono, color: colors.primary }}>{user.referralCode}</Text> · Tap to share
              </Text>
            </View>
            <View style={styles.referralShareBtn}>
              <Text style={styles.referralShareText}>Share</Text>
            </View>
          </Pressable>
        ) : null}

      {transactions.length > 0 ? (
        <View
          style={[
            styles.servicesCard,
            { backgroundColor: colors.surface, borderColor: colors.border, marginTop: 14, padding: 14 },
          ]}
        >
          <Text style={[styles.sectionTitle, { color: colors.textPrimary, marginTop: 0, marginBottom: 10 }]}>
            Spending Summary
          </Text>
          {(() => {
            const totals = transactions.reduce(
              (acc, tx) => {
                const st = (tx.status || '').toLowerCase();
                if (tx.direction !== 'debit' || (st !== 'successful' && st !== 'completed')) return acc;
                const src = (tx.source || '').toLowerCase();
                if (src.includes('data')) acc.data += tx.amountKobo;
                else if (src.includes('airtime')) acc.airtime += tx.amountKobo;
                else acc.bills += tx.amountKobo;
                return acc;
              },
              { data: 0, airtime: 0, bills: 0 },
            );
            return (
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {[
                  { label: 'Data', kobo: totals.data, color: '#0B3CFF' },
                  { label: 'Airtime', kobo: totals.airtime, color: '#0891B2' },
                  { label: 'Bills', kobo: totals.bills, color: '#D97706' },
                ].map((item) => (
                  <View
                    key={item.label}
                    style={{
                      flex: 1,
                      borderRadius: 12,
                      borderWidth: 1,
                      borderColor: colors.border,
                      backgroundColor: colors.background,
                      paddingVertical: 10,
                      paddingHorizontal: 8,
                    }}
                  >
                    <Text style={{ fontFamily: THEME.fonts.medium, fontSize: 11, color: colors.textSecondary }}>
                      {item.label}
                    </Text>
                    <Text
                      style={{
                        fontFamily: THEME.fonts.bold,
                        fontSize: 12,
                        fontWeight: '700',
                        color: item.color,
                        marginTop: 2,
                      }}
                      numberOfLines={1}
                    >
                      {formatKobo(item.kobo)}
                    </Text>
                  </View>
                ))}
              </View>
            );
          })()}
        </View>
      ) : null}

      <View style={styles.sectionHeaderRow}>
        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>Recent Activity</Text>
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
      ) : isLiveSession && displayedWalletError && transactions.length === 0 ? (
        <View style={[styles.emptyCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>Wallet data unavailable</Text>
          <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
            Wallet data could not be loaded right now. Tap Retry to check again.
          </Text>
          <Pressable onPress={() => void handleRefresh()} hitSlop={8}>
            <Text style={[styles.retryLink, { marginTop: 10 }]}>Retry</Text>
          </Pressable>
        </View>
      ) : transactions.length === 0 ? (
        <View style={[styles.emptyCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>No transactions yet</Text>
          <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
            {isLiveSession
              ? 'Your real wallet funding and service orders will appear here once recorded.'
              : 'Try a demo data, airtime, bill payment, or wallet funding action to see it here.'}
          </Text>
        </View>
      ) : (
        <View
          style={[
            styles.compactListCard,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          {transactions.slice(0, 5).map((tx, idx) => {
            const statusColor =
              tx.status === 'Successful'
                ? '#16A34A'
                : tx.status === 'Pending'
                  ? '#EA580C'
                  : '#DC2626';
            return (
              <Pressable
                key={tx.id}
                onPress={() => navigation.navigate('MainTabs', { screen: 'Transactions' })}
                style={({ pressed }) => [
                  styles.compactTxRow,
                  idx < Math.min(transactions.length, 5) - 1 && {
                    borderBottomWidth: StyleSheet.hairlineWidth,
                    borderBottomColor: colors.border,
                  },
                  pressed && { opacity: 0.72 },
                ]}
              >
                <View style={styles.compactTxLeft}>
                  <Text style={[styles.compactTxTitle, { color: colors.textPrimary }]} numberOfLines={1}>
                    {getTransactionTypeLabel(tx.source)}
                  </Text>
                  <Text style={[styles.compactTxSub, { color: colors.textSecondary }]} numberOfLines={1}>
                    {formatShortDate(tx.createdAt) || tx.reference}
                  </Text>
                </View>
                <View style={styles.compactTxRight}>
                  <Text
                    style={[
                      styles.compactTxAmt,
                      {
                        color:
                          tx.direction === 'credit'
                            ? isDark
                              ? '#2DD4BF'
                              : THEME.colors.tealDark
                            : colors.textPrimary,
                      },
                    ]}
                  >
                    {tx.direction === 'credit' ? '+' : '-'}
                    {formatKobo(tx.amountKobo)}
                  </Text>
                  <View style={styles.compactStatusRow}>
                    <View style={[styles.compactStatusDot, { backgroundColor: statusColor }]} />
                    <Text style={[styles.compactStatusText, { color: statusColor }]}>
                      {tx.status}
                    </Text>
                  </View>
                </View>
              </Pressable>
            );
          })}
        </View>
      )}
      </View>

      <Modal
        visible={Boolean(
          popupNotice &&
            !isAdmin &&
            !setupModalOpen &&
            !(isLiveSession && user && !user.gender && !genderPromptDismissed)
        )}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (popupNotice) {
            void SecureStore.setItemAsync('swiftpay_popup_dismissed_id', popupNotice.id).catch(() => {});
          }
          setPopupNotice(null);
        }}
      >
        {popupNotice ? (
          <View
            style={{
              flex: 1,
              backgroundColor: 'rgba(15, 23, 42, 0.5)',
              justifyContent: 'center',
              alignItems: 'center',
              padding: 20,
            }}
          >
            <View
              style={{
                width: '100%',
                maxWidth: 360,
                borderRadius: 20,
                padding: 20,
                backgroundColor: colors.surface,
              }}
            >
              <Text style={[styles.setupTitle, { color: colors.textPrimary }]}>
                {popupNotice.title}
              </Text>
              <Text
                style={{
                  fontFamily: THEME.fonts.regular,
                  fontSize: 13.5,
                  color: colors.textSecondary,
                  lineHeight: 20,
                  marginTop: 10,
                }}
              >
                {popupNotice.message}
              </Text>
              <View style={{ flexDirection: 'row', justifyContent: 'flex-end', marginTop: 18 }}>
                <Pressable
                  onPress={() => {
                    void SecureStore.setItemAsync('swiftpay_popup_dismissed_id', popupNotice.id).catch(() => {});
                    setPopupNotice(null);
                  }}
                  style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10 }}
                >
                  <Text style={{ fontFamily: THEME.fonts.bold, fontSize: 14, fontWeight: '700', color: '#0B3CFF' }}>
                    OK
                  </Text>
                </Pressable>
              </View>
            </View>
          </View>
        ) : null}
      </Modal>

      <Modal
        visible={Boolean(
          isLiveSession && !isAdmin && user && !user.gender && !genderPromptDismissed && !setupModalOpen
        )}
        transparent
        animationType="fade"
        onRequestClose={() => setGenderPromptDismissed(true)}
      >
        <View style={styles.setupBackdrop}>
          <View style={[styles.setupSheet, { backgroundColor: colors.surface }]}>
            <Text style={[styles.setupTitle, { color: colors.textPrimary }]}>
              Choose Your Profile Avatar
            </Text>
            <Text style={{ fontFamily: THEME.fonts.regular, fontSize: 12.5, color: colors.textSecondary, marginTop: 4 }}>
              Select Male or Female to personalise your account avatar.
            </Text>
            <View style={{ flexDirection: 'row', gap: 12, marginTop: 16 }}>
              {(['male', 'female'] as const).map((g) => {
                const active = selectedGender === g;
                return (
                  <Pressable
                    key={g}
                    onPress={() => setSelectedGender(g)}
                    style={{
                      flex: 1,
                      alignItems: 'center',
                      paddingVertical: 14,
                      borderRadius: 16,
                      borderWidth: 2,
                      borderColor: active ? '#0B3CFF' : colors.border,
                      backgroundColor: active ? (isDark ? '#162C4E' : '#EAF2FF') : colors.background,
                      gap: 8,
                    }}
                  >
                    <Image
                      source={getProfileAvatarSource(g)}
                      style={{ width: 64, height: 64, borderRadius: 32 }}
                      resizeMode="cover"
                    />
                    <Text
                      style={{
                        fontFamily: THEME.fonts.bold,
                        fontSize: 13,
                        fontWeight: '700',
                        color: active ? '#0B3CFF' : colors.textPrimary,
                      }}
                    >
                      {g === 'female' ? 'Female' : 'Male'}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 18 }}>
              <Pressable
                onPress={() => setGenderPromptDismissed(true)}
                disabled={genderSaving}
                style={{
                  flex: 1,
                  paddingVertical: 12,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: colors.border,
                  alignItems: 'center',
                }}
              >
                <Text style={{ fontFamily: THEME.fonts.bold, fontSize: 13, color: colors.textSecondary }}>
                  Later
                </Text>
              </Pressable>
              <Pressable
                disabled={genderSaving}
                onPress={() => {
                  void (async () => {
                    setGenderSaving(true);
                    try {
                      const res = await updateUserGender(selectedGender);
                      if (res.ok) {
                        mobileNotify.success('Profile avatar saved!');
                      } else if (res.error) {
                        mobileNotify.error(res.error);
                      }
                    } finally {
                      setGenderSaving(false);
                    }
                  })();
                }}
                style={{
                  flex: 1.4,
                  paddingVertical: 12,
                  borderRadius: 12,
                  backgroundColor: '#0B3CFF',
                  alignItems: 'center',
                  opacity: genderSaving ? 0.7 : 1,
                }}
              >
                <Text style={{ fontFamily: THEME.fonts.bold, fontSize: 13, fontWeight: '700', color: '#FFFFFF' }}>
                  {genderSaving ? 'Saving...' : 'Save Avatar'}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={setupModalOpen}
        transparent
        animationType="slide"
        onRequestClose={() => {
          setSetupDismissed(true);
          setSetupModalOpen(false);
        }}
      >
        <View style={styles.setupBackdrop}>
          <View style={styles.setupSheet}>
            <View style={styles.setupHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.setupTitle}>Finish Setting Up Your Account</Text>
                <Text style={styles.setupSub}>
                  Set your 4-digit PIN and generate your dedicated bank account.
                </Text>
              </View>
              <Pressable
                onPress={() => {
                  setSetupDismissed(true);
                  setSetupModalOpen(false);
                }}
                hitSlop={8}
              >
                <Ionicons name="close" size={22} color={THEME.colors.deepNavy} />
              </Pressable>
            </View>

            {/* Step 1: Transaction PIN */}
            <View style={styles.setupBox}>
              <View style={styles.setupBoxHeader}>
                <Text style={styles.setupBoxTitle}>1. 4-Digit Transaction PIN</Text>
                {user?.transactionPinSet ? (
                  <Text style={styles.setupReadyBadge}>Ready ✓</Text>
                ) : null}
              </View>
              {!user?.transactionPinSet ? (
                <>
                  <View style={styles.setupPinRow}>
                    <FintechInput
                      style={{ flex: 1 }}
                      value={setupPin}
                      onChangeText={(t) => setSetupPin(t.replace(/\D/g, '').slice(0, 4))}
                      keyboardType="number-pad"
                      secureTextEntry
                      maxLength={4}
                      placeholder="New PIN"
                      editable={!setupPinSaving}
                    />
                    <FintechInput
                      style={{ flex: 1 }}
                      value={setupPinConfirm}
                      onChangeText={(t) => setSetupPinConfirm(t.replace(/\D/g, '').slice(0, 4))}
                      keyboardType="number-pad"
                      secureTextEntry
                      maxLength={4}
                      placeholder="Confirm PIN"
                      editable={!setupPinSaving}
                    />
                  </View>
                  {setupPinError ? (
                    <Text style={styles.setupErrorText}>{setupPinError}</Text>
                  ) : null}
                  <Pressable
                    disabled={setupPinSaving}
                    onPress={() => void handleSetupSavePin()}
                    style={[styles.setupPrimaryBtn, setupPinSaving && { opacity: 0.6 }]}
                  >
                    <Text style={styles.setupPrimaryBtnText}>
                      {setupPinSaving ? 'Saving...' : 'Save 4-Digit PIN'}
                    </Text>
                  </Pressable>
                </>
              ) : null}
            </View>

            {/* Step 2: Dedicated Bank Account */}
            <View style={styles.setupBox}>
              <View style={styles.setupBoxHeader}>
                <Text style={styles.setupBoxTitle}>2. Dedicated Bank Account (DVA)</Text>
                {depositAccount?.account_number ? (
                  <Text style={styles.setupReadyBadge}>Ready ✓</Text>
                ) : null}
              </View>
              {depositAccount?.account_number ? (
                <View style={styles.setupAcctCard}>
                  <Text style={styles.setupAcctBank}>
                    {depositAccount.bank_name || 'Bank Account'}
                  </Text>
                  <Text style={styles.setupAcctNum}>{depositAccount.account_number}</Text>
                </View>
              ) : dvaAssignmentStatus === 'pending' ? (
                <Text style={styles.setupNote}>
                  Your dedicated bank account is being provisioned. Check Wallet shortly.
                </Text>
              ) : dvaConfigured ? (
                <>
                  <Text style={styles.setupNote}>
                    Generate your personal bank account number for instant bank-transfer funding.
                  </Text>
                  {dvaRequiresIdentity ? (
                    <View style={{ gap: 8, marginTop: 6 }}>
                      <FintechInput
                        value={dvaBvn}
                        onChangeText={(t) => setDvaBvn(t.replace(/\D/g, ''))}
                        keyboardType="numeric"
                        maxLength={11}
                        secureTextEntry
                        placeholder="11-digit BVN"
                      />
                      <View style={styles.setupPinRow}>
                        <FintechInput
                          style={{ flex: 1 }}
                          value={dvaBankCode}
                          onChangeText={setDvaBankCode}
                          placeholder="Bank code (058)"
                        />
                        <FintechInput
                          style={{ flex: 1 }}
                          value={dvaAccountNumber}
                          onChangeText={(t) => setDvaAccountNumber(t.replace(/\D/g, ''))}
                          keyboardType="numeric"
                          maxLength={10}
                          placeholder="10-digit acct"
                        />
                      </View>
                    </View>
                  ) : null}
                  {dvaError ? <Text style={styles.setupErrorText}>{dvaError}</Text> : null}
                  <Pressable
                    disabled={dvaAssigning}
                    onPress={() => void handleSetupGenerateDva()}
                    style={[styles.setupPrimaryBtn, dvaAssigning && { opacity: 0.6 }]}
                  >
                    <Text style={styles.setupPrimaryBtnText}>
                      {dvaAssigning ? 'Generating...' : 'Generate My Bank Account'}
                    </Text>
                  </Pressable>
                </>
              ) : (
                <Text style={styles.setupNote}>
                  Bank transfer account generation is not enabled yet. You can fund via Paystack.
                </Text>
              )}
            </View>

            <Pressable
              onPress={() => {
                setSetupDismissed(true);
                setSetupModalOpen(false);
              }}
              style={styles.setupLaterBtn}
            >
              <Text style={styles.setupLaterText}>
                {user?.transactionPinSet && depositAccount?.account_number
                  ? 'Done'
                  : "I'll do this later"}
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </ScrollView>
    <Pressable
      onPress={() => {
        const url = `${BUSINESS_IDENTITY.whatsappUrl}?text=${encodeURIComponent(
          'Hello SwiftPay Support, I need help with my account.'
        )}`;
        void Linking.openURL(url).catch(() => {
          mobileNotify.error('Could not open WhatsApp on this device.');
        });
      }}
      style={({ pressed }) => [styles.whatsappFab, pressed && { transform: [{ scale: 0.94 }] }]}
      accessibilityRole="button"
      accessibilityLabel="Chat with Support on WhatsApp"
    >
      <Ionicons name="logo-whatsapp" size={26} color="#FFFFFF" />
    </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.colors.background },
  compactListCard: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  compactTxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 10,
  },
  compactTxLeft: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  compactTxTitle: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13.5,
    fontWeight: '600',
  },
  compactTxSub: {
    fontFamily: THEME.fonts.regular,
    fontSize: 11.5,
  },
  compactTxRight: {
    alignItems: 'flex-end',
    gap: 2,
  },
  compactTxAmt: {
    fontFamily: THEME.fonts.extrabold,
    fontSize: 13.5,
    fontWeight: '800',
  },
  compactStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  compactStatusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  compactStatusText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 10.5,
    fontWeight: '600',
  },
  whatsappFab: {
    position: 'absolute',
    right: 16,
    bottom: 16,
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#25D366',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#25D366',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 8,
  },
  content: { paddingBottom: 88 },
  bodyPad: { paddingHorizontal: THEME.spacing.md },
  topBandWrap: {
    position: 'relative',
    paddingHorizontal: THEME.spacing.md,
    paddingTop: 12,
    marginBottom: 14,
  },
  topBlueBand: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 118,
    backgroundColor: THEME.colors.electricBlue,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
  },
  heroSummaryCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
    gap: 14,
    ...THEME.shadows.card,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  bellBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  bellBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 17,
    height: 17,
    borderRadius: 9,
    backgroundColor: THEME.colors.electricBlue,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  bellBadgeText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 9,
    fontWeight: '700',
    color: THEME.colors.white,
  },
  splitBalanceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: 1,
    paddingTop: 12,
  },
  balanceCol: {
    flex: 1,
    gap: 4,
  },
  balanceDivider: {
    width: 1,
    height: 38,
    marginHorizontal: 14,
  },
  balanceColRight: {
    flex: 1,
    gap: 4,
  },
  balanceRightHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  balanceLabel: {
    fontFamily: THEME.fonts.medium,
    fontSize: 11,
  },
  balanceValue: {
    fontFamily: THEME.fonts.extrabold,
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  welcomeHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
    gap: 10,
  },
  welcomeNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  greetingTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  tierPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  tierPillText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 11,
    fontWeight: '600',
  },
  deepWalletCard: {
    position: 'relative',
    overflow: 'hidden',
    backgroundColor: THEME.colors.heroBg,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: THEME.colors.heroBorder,
    padding: 18,
    marginBottom: 16,
    gap: 14,
    ...THEME.shadows.hero,
  },
  deepWalletGlow: {
    position: 'absolute',
    top: -40,
    right: -30,
    width: 150,
    height: 150,
    borderRadius: 75,
    backgroundColor: THEME.colors.primary,
    opacity: 0.2,
  },
  deepWalletTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  deepWalletLabelGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  deepWalletIconPill: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  deepWalletLabel: {
    fontFamily: THEME.fonts.medium,
    fontSize: 13,
    fontWeight: '500',
    color: '#CBD5E1',
  },
  deepWalletRightGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  currencyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    borderColor: 'rgba(255,255,255,0.14)',
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  currencyPillText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    fontWeight: '600',
    color: THEME.colors.white,
  },
  deepWalletAmount: {
    fontFamily: THEME.fonts.extrabold,
    fontSize: 30,
    fontWeight: '800',
    color: THEME.colors.white,
    letterSpacing: -0.5,
  },
  heroBtnRow: {
    flexDirection: 'row',
    gap: 10,
  },
  deepPrimaryBtn: {
    flex: 1,
    backgroundColor: THEME.colors.white,
    borderRadius: 12,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  deepPrimaryBtnText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
    fontWeight: '700',
    color: THEME.colors.heroBg,
  },
  deepSecondaryBtn: {
    flex: 1,
    backgroundColor: '#1E2C44',
    borderRadius: 12,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  deepSecondaryBtnText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
    fontWeight: '700',
    color: THEME.colors.white,
  },
  heroPrimaryBtn: {
    flex: 1,
    backgroundColor: THEME.colors.electricBlue,
    borderRadius: 12,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  heroPrimaryBtnText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.white,
  },
  heroSecondaryBtn: {
    flex: 1,
    backgroundColor: THEME.colors.deepNavy,
    borderRadius: 12,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  heroSecondaryBtnText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.white,
  },
  ctaBanner: {
    backgroundColor: THEME.colors.electricBlue,
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
    marginBottom: 14,
    alignItems: 'center',
  },
  ctaBannerText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.white,
    textAlign: 'center',
  },
  virtualAcctCard: {
    backgroundColor: THEME.colors.deepNavy,
    borderRadius: 16,
    padding: 14,
    marginBottom: 14,
    gap: 12,
  },
  virtualAcctBank: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.white,
    letterSpacing: 0.5,
  },
  virtualAcctBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  virtualAcctOwner: {
    flex: 1,
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
    color: 'rgba(255,255,255,0.82)',
  },
  virtualAcctNumRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  virtualAcctNum: {
    fontFamily: THEME.fonts.mono,
    fontSize: 14,
    fontWeight: '700',
    color: THEME.colors.white,
  },
  servicesCard: {
    borderRadius: 20,
    borderWidth: 1,
    paddingVertical: 16,
    paddingHorizontal: 10,
    marginBottom: 16,
    ...THEME.shadows.card,
  },
  threeColGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  threeColItem: {
    width: '33.333%',
    alignItems: 'center',
    paddingVertical: 10,
    gap: 8,
  },
  threeColIconBox: {
    width: 48,
    height: 48,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fourColGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  fourColItem: {
    width: '25%',
    alignItems: 'center',
    paddingVertical: 8,
    gap: 6,
  },
  fourColIconBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: THEME.colors.electricBlue,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fourColLabel: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 11,
    fontWeight: '600',
    textAlign: 'center',
  },
  pressed: { opacity: 0.88 },
  demoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: THEME.colors.softLavender,
    borderColor: '#BFDBFE',
    borderWidth: 1,
    borderRadius: THEME.radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 14,
  },
  demoAccentBar: {
    width: 4,
    alignSelf: 'stretch',
    borderRadius: 2,
    backgroundColor: THEME.colors.violet,
  },
  demoBannerText: {
    flex: 1,
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
    color: THEME.colors.deepNavy,
    lineHeight: 17,
  },
  welcomeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 14,
  },
  welcomeIdentity: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  avatar: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: THEME.colors.electricBlue,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontFamily: THEME.fonts.extrabold,
    fontSize: 17,
    fontWeight: '800',
    color: THEME.colors.white,
  },
  welcomeTextCol: {
    flex: 1,
  },
  eyebrow: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 11,
    fontWeight: '600',
    color: THEME.colors.violet,
  },
  greeting: {
    fontFamily: THEME.fonts.extrabold,
    fontSize: 19,
    fontWeight: '800',
    color: THEME.colors.deepNavy,
    letterSpacing: -0.3,
  },
  profileSub: {
    fontFamily: THEME.fonts.regular,
    fontSize: 11,
    color: THEME.colors.secondaryText,
    marginTop: 1,
  },
  notifPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: THEME.colors.white,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    borderRadius: THEME.radius.pill,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  notifPillLabel: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    fontWeight: '600',
    color: THEME.colors.deepNavy,
  },
  notifCountBadge: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: THEME.colors.electricBlue,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
  },
  notifCountText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 10,
    fontWeight: '700',
    color: THEME.colors.white,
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
  walletCard: {
    position: 'relative',
    overflow: 'hidden',
    backgroundColor: THEME.colors.deepNavy,
    borderRadius: 22,
    padding: 20,
    marginBottom: 22,
    ...THEME.shadows.hero,
  },
  heroGlowBlue: {
    position: 'absolute',
    top: -36,
    right: -28,
    width: 140,
    height: 140,
    borderRadius: 70,
    backgroundColor: THEME.colors.brightBlue,
    opacity: 0.34,
  },
  heroGlowViolet: {
    position: 'absolute',
    bottom: -48,
    right: 36,
    width: 130,
    height: 130,
    borderRadius: 65,
    backgroundColor: THEME.colors.violet,
    opacity: 0.42,
  },
  walletHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  walletLabel: {
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
    color: '#CBD5E1',
  },
  hideTogglePill: {
    backgroundColor: 'rgba(255,255,255,0.14)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: THEME.radius.pill,
  },
  hideToggleText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 11,
    fontWeight: '600',
    color: THEME.colors.white,
  },
  balanceLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
    marginBottom: 4,
  },
  balanceLoadingText: {
    fontFamily: THEME.fonts.medium,
    fontSize: 14,
    color: '#CBD5E1',
  },
  walletAmount: {
    fontFamily: THEME.fonts.extrabold,
    fontSize: 30,
    fontWeight: '800',
    color: THEME.colors.white,
    marginTop: 6,
    letterSpacing: -0.4,
  },
  walletSub: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    color: THEME.colors.teal,
    marginTop: 6,
  },
  heroActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 16,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.14)',
  },
  heroPrimaryPill: {
    backgroundColor: THEME.colors.white,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: THEME.radius.sm,
  },
  heroPrimaryPillText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
  },
  heroGhostPill: {
    backgroundColor: 'rgba(255,255,255,0.16)',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: THEME.radius.sm,
  },
  heroGhostPillText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    fontWeight: '600',
    color: THEME.colors.white,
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
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 22,
  },
  actionTile: {
    width: '48.2%',
    backgroundColor: THEME.colors.white,
    borderRadius: THEME.radius.md,
    padding: 11,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    ...THEME.shadows.card,
  },
  tileHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  tileBadge: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileTagPill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  tileTagText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  tileBadgeBlue: { backgroundColor: THEME.colors.electricBlue },
  tileBadgeViolet: { backgroundColor: THEME.colors.violet },
  tileBadgeSoftBlue: { backgroundColor: THEME.colors.softBlue },
  tileBadgeTeal: { backgroundColor: THEME.colors.tealSoft },
  tileBadgeGold: { backgroundColor: THEME.colors.warningSoft },
  tileBadgeNavy: { backgroundColor: THEME.colors.deepNavy },
  tileBadgeLetterGold: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
    fontWeight: '700',
    color: THEME.colors.warning,
  },
  tileBadgeLetterWhite: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
    fontWeight: '700',
    color: THEME.colors.white,
  },
  tileBadgeLetterBlue: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.electricBlue,
  },
  tileBadgeLetterTeal: {
    fontFamily: THEME.fonts.bold,
    fontSize: 16,
    fontWeight: '700',
    color: THEME.colors.tealDark,
  },
  actionTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
  },
  actionDesc: {
    fontFamily: THEME.fonts.regular,
    fontSize: 10.5,
    color: THEME.colors.secondaryText,
    marginTop: 2,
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
  txRow: {
    backgroundColor: THEME.colors.white,
    borderRadius: THEME.radius.lg,
    padding: 14,
    marginBottom: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: THEME.colors.border,
    ...THEME.shadows.card,
  },
  txLeft: { flex: 1, paddingRight: 10 },
  txType: {
    fontFamily: THEME.fonts.bold,
    fontSize: 10,
    fontWeight: '700',
    color: THEME.colors.electricBlue,
    textTransform: 'uppercase',
    marginBottom: 2,
  },
  txDesc: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13,
    fontWeight: '600',
    color: THEME.colors.deepNavy,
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
  accountPill: {
    marginTop: 10,
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  accountPillText: {
    fontFamily: THEME.fonts.mono,
    fontSize: 11,
    color: '#FFFFFF',
    fontWeight: '600',
  },
  buyAgainRow: {
    gap: 10,
    paddingBottom: 6,
  },
  buyAgainChip: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minWidth: 145,
    maxWidth: 190,
    gap: 2,
  },
  buyAgainLabel: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
  },
  buyAgainSub: {
    fontFamily: THEME.fonts.mono,
    fontSize: 11,
    fontWeight: '600',
  },
  referralBanner: {
    marginTop: 12,
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  referralTextCol: {
    flex: 1,
    gap: 2,
  },
  referralTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
  },
  referralSub: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
  },
  referralShareBtn: {
    backgroundColor: THEME.colors.electricBlue,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  referralShareText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  txActionRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 16,
    paddingTop: 8,
    borderTopWidth: 1,
  },
  txActionBtn: {
    paddingVertical: 2,
    paddingHorizontal: 4,
  },
  txActionText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
  },
  setupBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'flex-end',
  },
  setupSheet: {
    backgroundColor: THEME.colors.white,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 18,
    gap: 12,
  },
  setupHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  setupTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 16,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
  },
  setupSub: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
    color: THEME.colors.secondaryText,
    marginTop: 2,
  },
  setupBox: {
    borderWidth: 1,
    borderColor: THEME.colors.border,
    borderRadius: 14,
    backgroundColor: '#F8FAFC',
    padding: 12,
    gap: 8,
  },
  setupBoxHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  setupBoxTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
  },
  setupReadyBadge: {
    fontFamily: THEME.fonts.bold,
    fontSize: 11,
    fontWeight: '700',
    color: THEME.colors.tealDark,
    backgroundColor: '#F0FDFA',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  setupPinRow: {
    flexDirection: 'row',
    gap: 8,
  },
  setupNote: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
    color: THEME.colors.secondaryText,
  },
  setupErrorText: {
    fontFamily: THEME.fonts.medium,
    fontSize: 11.5,
    color: THEME.colors.danger,
  },
  setupPrimaryBtn: {
    backgroundColor: THEME.colors.electricBlue,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  setupPrimaryBtnText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.white,
  },
  setupAcctCard: {
    backgroundColor: THEME.colors.white,
    borderWidth: 1,
    borderColor: '#D6E4FF',
    borderRadius: 10,
    padding: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  setupAcctBank: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    fontWeight: '600',
    color: THEME.colors.deepNavy,
  },
  setupAcctNum: {
    fontFamily: THEME.fonts.mono,
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.electricBlue,
  },
  setupLaterBtn: {
    paddingVertical: 10,
    alignItems: 'center',
  },
  setupLaterText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13,
    fontWeight: '600',
    color: THEME.colors.secondaryText,
  },
});
