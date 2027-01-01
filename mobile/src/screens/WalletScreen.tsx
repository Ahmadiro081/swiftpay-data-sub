import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { LARAVEL_API_ROUTES } from '../../../shared/constants/api';
import { createIdempotencyKey, formatKobo } from '../../../shared/constants/vtu';
import { walletFundingSchema } from '../../../shared/validation';
import {
  type DemoFundingChannel,
  canAccessAdminPortal,
  getTransactionTypeLabel,
  useMobileAuth,
} from '../contexts/AuthContext';
import { useGlobalLoading } from '../contexts/LoadingContext';
import { useAppTheme } from '../contexts/ThemeContext';
import type { MainStackParamList } from '../navigation/AppNavigator';
import { ButtonLoadingContent, FintechInput, LoadingSpinner, StatusBadge } from '../components/FintechUI';
import { mobileApiRequest } from '../services/mobileApiClient';
import { getCachedDepositAccount, setCachedDepositAccount } from '../services/depositAccountCache';
import { mobileNotify } from '../services/notify';
import { THEME } from '../theme/tokens';
import { formatAdminDate } from './admin/AdminSharedUI';

interface DemoFundingReceipt {
  channel: DemoFundingChannel;
  amountKobo: number;
  reference: string;
  status: string;
  updatedBalanceKobo: number;
}

const QUICK_FUNDING_AMOUNTS = [1000, 2000, 5000, 10000, 25000, 50000] as const;

function AdminReadOnlyWalletView() {
  const {
    user,
    wallet,
    transactions,
    isDemoMode,
    authSource,
    localPreferences,
    updateLocalPreference,
    refreshLaravelWalletData,
  } = useMobileAuth();
  const { colors } = useAppTheme();
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>();
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState('');

  const isLiveSession = !isDemoMode && authSource === 'laravel';
  const hideBalance = localPreferences.hideBalanceOnHome;

  const handleRefresh = useCallback(async () => {
    setRefreshError('');
    if (!isLiveSession) return;
    setRefreshing(true);
    try {
      const res = await refreshLaravelWalletData();
      if (!res.ok) {
        setRefreshError(res.error || 'Unable to load wallet right now. Pull to refresh.');
      }
    } finally {
      setRefreshing(false);
    }
  }, [isLiveSession, refreshLaravelWalletData]);

  const formatBalanceValue = (kobo: number | undefined) => {
    if (hideBalance) return '₦••••••';
    if (refreshError && !wallet) return 'Unavailable';
    if (kobo === undefined) return 'Unavailable';
    return formatKobo(kobo);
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
      {refreshError ? (
        <View style={styles.adminErrorBanner} accessibilityRole="alert">
          <Text style={styles.adminErrorText}>{refreshError}</Text>
          <Pressable onPress={() => void handleRefresh()} hitSlop={8}>
            <Text style={styles.adminRetryLink}>Retry</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.balanceCard}>
        <View style={styles.adminWalletHeaderRow}>
          <Text style={styles.label}>Admin Wallet (Read-Only)</Text>
          <Pressable
            style={styles.adminHidePill}
            onPress={() => updateLocalPreference('hideBalanceOnHome', !hideBalance)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={hideBalance ? 'Show wallet balance' : 'Hide wallet balance'}
          >
            <Text style={styles.adminHidePillText}>{hideBalance ? 'Show' : 'Hide'}</Text>
          </Pressable>
        </View>

        {refreshing ? (
          <View style={styles.adminLoadingRow}>
            <LoadingSpinner size="button" color={THEME.colors.white} label="Loading..." />
            <Text style={styles.balanceSub}>Loading...</Text>
          </View>
        ) : (
          <Text style={styles.balance}>{formatBalanceValue(wallet?.availableBalanceKobo)}</Text>
        )}

        <Text style={styles.balanceSub}>
          Ledger: {formatBalanceValue(wallet?.ledgerBalanceKobo)} · Locked:{' '}
          {formatBalanceValue(wallet?.lockedBalanceKobo)}
        </Text>
        <Text style={styles.balanceSub}>
          {user?.email || 'Administrator'} · {wallet?.currency || 'NGN'} · Status:{' '}
          {wallet ? wallet.status : refreshError ? 'API Error' : 'Unavailable'}
        </Text>
      </View>

      <View
        style={[
          styles.adminActionCard,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
          Treasury &amp; Ledger Modules
        </Text>
        <Text style={[styles.adminSubText, { color: colors.textSecondary }]}>
          Use the Admin Console treasury modules to review audited adjustment requirements,
          deposit/withdrawal queues, and synced ledger records.
        </Text>
        <View style={styles.adminBtnRow}>
          <Pressable
            style={({ pressed }) => [styles.adminPrimaryBtn, pressed && styles.adminPressed]}
            onPress={() => navigation.navigate('AdminWalletManagement')}
          >
            <Text style={styles.adminPrimaryBtnText}>Wallet Management</Text>
          </Pressable>
          <Pressable
            style={({ pressed }) => [
              styles.adminSecondaryBtn,
              { borderColor: colors.border, backgroundColor: colors.background },
              pressed && styles.adminPressed,
            ]}
            onPress={() => navigation.navigate('AdminTransactions')}
          >
            <Text style={[styles.adminSecondaryBtnText, { color: colors.textPrimary }]}>
              Ledger History
            </Text>
          </Pressable>
        </View>
      </View>

      <View
        style={[
          styles.adminActionCard,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <View style={styles.cardHeaderRow}>
          <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
            Recent Ledger Activity
          </Text>
          <Text style={[styles.adminCountText, { color: colors.textSecondary }]}>
            {refreshError && transactions.length === 0
              ? 'Unavailable'
              : `${transactions.length} record${transactions.length === 1 ? '' : 's'}`}
          </Text>
        </View>

        {refreshError && transactions.length === 0 ? (
          <Text style={[styles.adminSubText, { color: THEME.colors.danger }]}>
            Could not load ledger records from GET /api/v1/wallet/transactions. Pull down to retry.
          </Text>
        ) : transactions.length === 0 ? (
          <Text style={[styles.adminSubText, { color: colors.textSecondary }]}>
            No transactions recorded on this admin wallet yet.
          </Text>
        ) : (
          transactions.slice(0, 6).map((tx) => (
            <View
              key={tx.id}
              style={[styles.adminTxRow, { borderTopColor: colors.border }]}
            >
              <View style={styles.adminTxCol}>
                <Text style={[styles.adminTxTitle, { color: colors.textPrimary }]} numberOfLines={1}>
                  {getTransactionTypeLabel(tx.source)}
                </Text>
                <Text style={[styles.adminTxMeta, { color: colors.textSecondary }]} numberOfLines={1}>
                  {tx.reference} · {formatAdminDate(tx.createdAt)}
                </Text>
              </View>
              <View style={styles.adminTxRight}>
                <Text
                  style={[
                    styles.adminTxAmount,
                    {
                      color:
                        tx.direction === 'credit' ? THEME.colors.tealDark : THEME.colors.danger,
                    },
                  ]}
                >
                  {tx.direction === 'credit' ? '+' : '-'}
                  {formatKobo(tx.amountKobo)}
                </Text>
                <StatusBadge status={tx.status} />
              </View>
            </View>
          ))
        )}
      </View>
    </ScrollView>
  );
}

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
  note: string | null;
  created_at: string | null;
}

function LiveCustomerWalletView() {
  const {
    user,
    wallet,
    transactions,
    walletDataError,
    walletTransactionPagination,
    localPreferences,
    updateLocalPreference,
    refreshLaravelWalletData,
    loadMoreLaravelWalletTransactions,
  } = useMobileAuth();
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState('');
  const [provider, setProvider] = useState<'paystack' | 'monnify'>('paystack');
  const [configured, setConfigured] = useState(false);
  const [dvaLoaded, setDvaLoaded] = useState(false);
  const [environment, setEnvironment] = useState('live');
  const [missingConfig, setMissingConfig] = useState<string[]>([]);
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
  const [amountInput, setAmountInput] = useState('5000');
  const [method, setMethod] = useState<DemoFundingChannel>('Bank Transfer');
  const [assigningAccount, setAssigningAccount] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [verifyingRef, setVerifyingRef] = useState<string | null>(null);
  const [fundingFeedback, setFundingFeedback] = useState('');
  const [fundingIsError, setFundingIsError] = useState(false);
  const [paystackCheckout, setPaystackCheckout] = useState<{
    depositReference: string;
    paymentReference: string;
    authorizationUrl: string;
  } | null>(null);
  const [showInstantFunding, setShowInstantFunding] = useState(false);
  const initialRefreshStarted = useRef(false);
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>();
  const { colors } = useAppTheme();
  const hideBalance = localPreferences.hideBalanceOnHome;
  const error = refreshError || walletDataError;

  const loadFundingState = useCallback(async () => {
    const cachedAcct = await getCachedDepositAccount(user?.id);
    if (cachedAcct) {
      setVirtualAccount((prev) =>
        prev ?? {
          id: 'cached',
          provider: 'monnify',
          environment: 'production',
          account_reference: 'cached',
          account_name: cachedAcct.account_name || user?.fullName || 'SwiftPay Wallet',
          account_number: cachedAcct.account_number,
          bank_name: cachedAcct.bank_name || 'Bank',
          bank_code: null,
          currency: 'NGN',
          status: 'active',
        }
      );
      setAssignmentStatus('active');
      setDvaLoaded(true);
    }

    const [accountRes, depositsRes] = await Promise.all([
      mobileApiRequest<{
        provider?: string;
        configured?: boolean;
        environment?: string;
        missing_configuration?: string[];
        preferred_bank?: string;
        requires_identity?: boolean;
        assignment_status?: string;
        assignment_note?: string | null;
        virtual_account?: (LiveVirtualAccount & { status?: string }) | null;
      }>(LARAVEL_API_ROUTES.WALLET.DEPOSIT_ACCOUNT, { method: 'GET', cacheTtlMs: 45000 }),
      mobileApiRequest<{ data?: LiveDepositItem[] }>(
        `${LARAVEL_API_ROUTES.WALLET.DEPOSITS}?per_page=10`,
        { method: 'GET', cacheTtlMs: 15000 }
      ),
    ]);

    if (accountRes.success && accountRes.data) {
      const d = accountRes.data;
      const resolvedProvider = d.provider === 'paystack' ? 'paystack' : 'monnify';
      setProvider(resolvedProvider);
      if (resolvedProvider === 'paystack') {
        setMethod('Paystack');
      }
      setConfigured(d.configured === true);
      setEnvironment(typeof d.environment === 'string' ? d.environment : 'sandbox');
      setMissingConfig(Array.isArray(d.missing_configuration) ? d.missing_configuration : []);
      setPreferredBank(typeof d.preferred_bank === 'string' ? d.preferred_bank : null);
      setRequiresIdentity(d.requires_identity === true);
      setAssignmentNote(typeof d.assignment_note === 'string' ? d.assignment_note : null);

      const rawAcct = d.virtual_account ?? null;
      const isActiveAccount =
        rawAcct !== null &&
        (rawAcct.status === 'active' || d.assignment_status === 'active' || !rawAcct.status);

      if (isActiveAccount && rawAcct) {
        setVirtualAccount(rawAcct);
        setAssignmentStatus('active');
        void setCachedDepositAccount(user?.id, rawAcct);
      } else {
        setVirtualAccount(null);
        void setCachedDepositAccount(user?.id, null);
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
    setDvaLoaded(true);

    if (depositsRes.success && depositsRes.data) {
      const list = Array.isArray(depositsRes.data.data) ? depositsRes.data.data : [];
      setDeposits(list);
    }
  }, []);

  const isInitialLoadRef = useRef(true);
  const handleRefresh = useCallback(async () => {
    setRefreshError('');
    setLoadMoreError('');
    const silentInitial = isInitialLoadRef.current;
    isInitialLoadRef.current = false;
    if (!silentInitial) {
      setRefreshing(true);
    }
    try {
      const [result] = await Promise.all([refreshLaravelWalletData(), loadFundingState()]);
      if (!result.ok) {
        setRefreshError(result.error || 'Unable to load wallet right now. Pull to refresh.');
      }
    } finally {
      if (!silentInitial) {
        setRefreshing(false);
      }
    }
  }, [loadFundingState, refreshLaravelWalletData]);

  const handleAssignVirtualAccount = async () => {
    if (assigningAccount) return;

    const bvn = identityBvn.trim();
    const bankCode = identityBankCode.trim();
    const accountNumber = identityAccountNumber.trim();

    if (requiresIdentity) {
      if (!/^\d{11}$/.test(bvn)) {
        const msg = 'Please enter a valid 11-digit BVN.';
        setFundingIsError(true);
        setFundingFeedback(msg);
        mobileNotify.error(msg);
        return;
      }
      if (!bankCode || !/^\d{10}$/.test(accountNumber)) {
        const msg = 'Please enter a valid bank code and 10-digit account number.';
        setFundingIsError(true);
        setFundingFeedback(msg);
        mobileNotify.error(msg);
        return;
      }
    }

    setAssigningAccount(true);
    setFundingFeedback('');
    setFundingIsError(false);
    try {
      const endpoint =
        provider === 'paystack'
          ? LARAVEL_API_ROUTES.WALLET.DEPOSIT_ACCOUNT_PAYSTACK
          : LARAVEL_API_ROUTES.WALLET.DEPOSIT_ACCOUNT;

      const requestBody =
        requiresIdentity || bvn !== '' || bankCode !== '' || accountNumber !== ''
          ? JSON.stringify({
              bvn: bvn || undefined,
              bank_code: bankCode || undefined,
              account_number: accountNumber || undefined,
            })
          : undefined;

      const res = await mobileApiRequest<{
        provider?: string;
        assignment_status?: string;
        virtual_account?: (LiveVirtualAccount & { status?: string }) | null;
      }>(endpoint, {
        method: 'POST',
        body: requestBody,
      });

      // Immediately clear sensitive identity inputs after submission.
      setIdentityBvn('');
      setIdentityBankCode('');
      setIdentityAccountNumber('');

      if (!res.success) {
        const msg = res.message || 'Unable to set up your bank account.';
        setFundingIsError(true);
        setFundingFeedback(msg);
        mobileNotify.error(msg);
        return;
      }

      const acct = res.data?.virtual_account ?? null;
      const status = res.data?.assignment_status;
      if (acct && (acct.status === 'active' || status === 'active' || !acct.status)) {
        setVirtualAccount(acct);
        setAssignmentStatus('active');
        setAssignmentNote(null);
        setFundingFeedback('Bank account is ready.');
        mobileNotify.success('Bank account is ready.');
      } else if (status === 'pending') {
        setVirtualAccount(null);
        setAssignmentStatus('pending');
        const pendingMsg = res.message || 'Bank account setup is in progress.';
        setAssignmentNote(pendingMsg);
        setFundingFeedback(pendingMsg);
        mobileNotify.info(pendingMsg, { title: 'Setup in Progress' });
      } else {
        void handleRefresh();
      }
    } finally {
      setIdentityBvn('');
      setIdentityBankCode('');
      setIdentityAccountNumber('');
      setAssigningAccount(false);
    }
  };

  const handleInitiateFunding = async () => {
    if (submitting) return;
    setFundingFeedback('');
    setFundingIsError(false);

    const parsedAmount = amountInput.trim() === '' ? Number.NaN : Number(amountInput);
    const parsed = walletFundingSchema.safeParse({
      amount: parsedAmount,
      method,
    });
    if (!parsed.success) {
      setFundingIsError(true);
      setFundingFeedback(parsed.error.issues[0]?.message || 'Enter a valid funding amount.');
      return;
    }

    setSubmitting(true);
    try {
      if (provider !== 'paystack' && parsed.data.method === 'Bank Transfer') {
        const res = await mobileApiRequest<{
          deposit_reference?: string;
          virtual_account?: LiveVirtualAccount;
        }>(LARAVEL_API_ROUTES.WALLET.FUND_BANK_TRANSFER, {
          method: 'POST',
          idempotencyKey: createIdempotencyKey('mob-bank'),
          body: JSON.stringify({ amount: parsed.data.amount }),
        });
        if (!res.success) {
          const msg = res.message || 'Unable to initiate bank transfer deposit.';
          setFundingIsError(true);
          setFundingFeedback(msg);
          mobileNotify.error(msg);
          return;
        }
        if (res.data?.virtual_account) {
          setVirtualAccount(res.data.virtual_account);
        }
        const okMsg = `Deposit ${res.data?.deposit_reference || ''} created. Transfer to your dedicated account to credit your wallet.`;
        setFundingFeedback(okMsg);
        mobileNotify.info(okMsg, { title: 'Pending Transaction' });
        void handleRefresh();
        return;
      }

      const res = await mobileApiRequest<{
        deposit_reference?: string;
        payment_reference?: string;
        authorization_url?: string;
      }>(LARAVEL_API_ROUTES.WALLET.FUND_PAYSTACK_INIT, {
        method: 'POST',
        idempotencyKey: createIdempotencyKey('mob-paystack'),
        body: JSON.stringify({ amount: parsed.data.amount }),
      });

      if (!res.success || !res.data?.authorization_url || !res.data.payment_reference) {
        const msg = res.message || 'Unable to initialize Paystack checkout.';
        setFundingIsError(true);
        setFundingFeedback(msg);
        mobileNotify.error(msg);
        return;
      }

      setPaystackCheckout({
        depositReference: res.data.deposit_reference || '',
        paymentReference: res.data.payment_reference,
        authorizationUrl: res.data.authorization_url,
      });
      setFundingFeedback('Paystack checkout initialized. Complete payment and tap Verify.');
      mobileNotify.info('Paystack checkout initialized. Complete payment and tap Verify.');
      void handleRefresh();
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyDeposit = async (reference: string) => {
    if (verifyingRef) return;
    setVerifyingRef(reference);
    setFundingFeedback('');
    setFundingIsError(false);
    try {
      const res = await mobileApiRequest<{ settled?: boolean; already_settled?: boolean }>(
        LARAVEL_API_ROUTES.WALLET.DEPOSIT_VERIFY(encodeURIComponent(reference)),
        { method: 'POST' }
      );
      if (!res.success) {
        const msg = res.message || 'Could not verify deposit.';
        setFundingIsError(true);
        setFundingFeedback(msg);
        mobileNotify.error(msg);
        return;
      }
      if (res.data?.settled) {
        setPaystackCheckout(null);
        setFundingFeedback('Deposit verified and wallet credited.');
        mobileNotify.success('Deposit verified and wallet credited.');
      } else {
        const msg = res.message || 'Deposit status refreshed.';
        setFundingFeedback(msg);
        mobileNotify.warning(msg);
      }
      void handleRefresh();
    } finally {
      setVerifyingRef(null);
    }
  };

  const handleLoadMore = async () => {
    setLoadMoreError('');
    setLoadingMore(true);
    try {
      const result = await loadMoreLaravelWalletTransactions();
      if (!result.ok) {
        setLoadMoreError(result.error || 'Could not load additional wallet transactions.');
      }
    } finally {
      setLoadingMore(false);
    }
  };

  const hasMoreTransactions = Boolean(
    walletTransactionPagination &&
      walletTransactionPagination.currentPage < walletTransactionPagination.lastPage
  );

  useEffect(() => {
    if (initialRefreshStarted.current) return;
    initialRefreshStarted.current = true;
    void handleRefresh();
  }, [handleRefresh]);

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void handleRefresh()}
          tintColor={colors.primary}
          colors={[colors.primary]}
        />
      }
    >
      {error ? (
        <View style={styles.adminErrorBanner} accessibilityRole="alert">
          <Text style={styles.adminErrorText}>{error}</Text>
          <Pressable onPress={() => void handleRefresh()} hitSlop={8}>
            <Text style={styles.adminRetryLink}>Retry</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.balanceCard}>
        <View style={styles.adminWalletHeaderRow}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="wallet-outline" size={14} color="#FFFFFF" />
            </View>
            <Text style={styles.label}>Total Balance</Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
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
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: 'rgba(15, 23, 42, 0.55)', borderColor: 'rgba(255,255,255,0.14)', borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 }}>
              <View style={{ flexDirection: 'row', width: 14, height: 10, borderRadius: 2, overflow: 'hidden' }}>
                <View style={{ flex: 1, backgroundColor: '#16A34A' }} />
                <View style={{ flex: 1, backgroundColor: '#FFFFFF' }} />
                <View style={{ flex: 1, backgroundColor: '#16A34A' }} />
              </View>
              <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '600' }}>
                {wallet?.currency || 'NGN'}
              </Text>
            </View>
          </View>
        </View>
        <Text style={styles.balance}>
          {hideBalance ? '₦••••••' : wallet ? formatKobo(wallet.availableBalanceKobo) : 'Unavailable'}
        </Text>
      </View>

      <Text style={[styles.dvaLeadText, { color: colors.textSecondary }]}>
        Tap to copy your bank account for instant deposit.
      </Text>

      {!dvaLoaded ? (
        <View style={[styles.feedbackBox, styles.feedbackInfo, { marginBottom: 14 }]}>
          <Text style={styles.feedbackText}>Loading your bank account...</Text>
        </View>
      ) : virtualAccount && assignmentStatus === 'active' ? (
        <View style={styles.dvaNavyCard}>
          <View style={styles.dvaGridRow}>
            <View style={styles.dvaColLeft}>
              <Text style={styles.dvaLabel}>Account Number</Text>
              <Pressable
                onPress={() =>
                  void Share.share({
                    message: `${virtualAccount.bank_name} - ${virtualAccount.account_number} (${virtualAccount.account_name})`,
                  })
                }
                style={({ pressed }) => [styles.dvaAcctRow, pressed && styles.adminPressed]}
                hitSlop={6}
              >
                <Text
                  style={styles.dvaAcctNumber}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.75}
                >
                  {virtualAccount.account_number}
                </Text>
                <Ionicons name="copy-outline" size={18} color="#93C5FD" />
              </Pressable>
            </View>
            <View style={styles.dvaColRight}>
              <Text style={styles.dvaLabel}>Bank Name</Text>
              <Text style={styles.dvaBankName} numberOfLines={1} adjustsFontSizeToFit>
                {virtualAccount.bank_name}
              </Text>
            </View>
          </View>

          <View style={[styles.dvaGridRow, { marginTop: 14 }]}>
            <View style={styles.dvaColLeft}>
              <Text style={styles.dvaLabel}>Account Name</Text>
              <Text style={styles.dvaAccountName} numberOfLines={1}>
                {virtualAccount.account_name}
              </Text>
            </View>
            <View style={styles.dvaColRight}>
              <Text style={styles.dvaLabel}>Charges</Text>
              <Text style={styles.dvaFreeBadge}>FREE</Text>
            </View>
          </View>
        </View>
      ) : (
        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>Bank Account</Text>
          {assignmentStatus === 'pending' ? (
            <View style={styles.receiptCard}>
              <Text style={styles.receiptTitle}>Setup in Progress</Text>
              <Text style={styles.receiptNotice}>
                {assignmentNote ||
                  'Your bank account is being prepared. Tap Refresh Status to check once confirmed.'}
              </Text>
              <Pressable
                disabled={refreshing}
                style={[styles.secondaryBtn, refreshing && styles.disabledButton]}
                onPress={() => void handleRefresh()}
              >
                {refreshing ? (
                  <ButtonLoadingContent label="Refreshing..." color={THEME.colors.electricBlue} />
                ) : (
                  <Text style={styles.secondaryBtnText}>Refresh Status</Text>
                )}
              </Pressable>
            </View>
          ) : configured ? (
            <View>
              {assignmentStatus === 'failed' || assignmentStatus === 'identification_failed' ? (
                <View style={[styles.feedbackBox, styles.feedbackError, { marginBottom: 10 }]}>
                  <Text style={[styles.feedbackText, styles.feedbackErrorText]}>
                    {assignmentStatus === 'identification_failed'
                      ? `Identity validation failed: ${assignmentNote || 'Please verify your details and try again.'}`
                      : assignmentNote || 'Bank account setup failed. Please try again.'}
                  </Text>
                </View>
              ) : null}
              {provider === 'paystack' && preferredBank ? (
                <Text style={[styles.cardNotice, { color: colors.textSecondary, marginBottom: 8 }]}>
                  Preferred bank: {preferredBank}
                </Text>
              ) : null}
              {requiresIdentity ? (
                <View style={{ marginBottom: 10 }}>
                  <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>BVN (11 digits)</Text>
                  <FintechInput
                    value={identityBvn}
                    onChangeText={(text) => setIdentityBvn(text.replace(/\D/g, ''))}
                    keyboardType="numeric"
                    maxLength={11}
                    secureTextEntry
                    placeholder="Enter 11-digit BVN"
                    editable={!assigningAccount}
                  />
                  <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>Bank Code</Text>
                  <FintechInput
                    value={identityBankCode}
                    onChangeText={setIdentityBankCode}
                    maxLength={24}
                    placeholder="e.g. 058"
                    editable={!assigningAccount}
                  />
                  <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>Bank Account Number (10 digits)</Text>
                  <FintechInput
                    value={identityAccountNumber}
                    onChangeText={(text) => setIdentityAccountNumber(text.replace(/\D/g, ''))}
                    keyboardType="numeric"
                    maxLength={10}
                    placeholder="Enter 10-digit account number"
                    editable={!assigningAccount}
                  />
                </View>
              ) : null}
              <Pressable
                disabled={assigningAccount}
                style={[styles.secondaryBtn, assigningAccount && styles.disabledButton]}
                onPress={() => void handleAssignVirtualAccount()}
              >
                {assigningAccount ? (
                  <ButtonLoadingContent label="Assigning..." color={THEME.colors.electricBlue} />
                ) : (
                  <Text style={styles.secondaryBtnText}>
                    {assignmentStatus === 'failed' || assignmentStatus === 'identification_failed'
                      ? 'Retry Bank Account Setup'
                      : 'Get Bank Account'}
                  </Text>
                )}
              </Pressable>
            </View>
          ) : (
            <View style={[styles.feedbackBox, styles.feedbackInfo]}>
              <Text style={styles.feedbackText}>
                Bank account is currently unavailable. Pull down to refresh or contact support.
              </Text>
            </View>
          )}
        </View>
      )}

      {deposits.length > 0 ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Recent Deposits ({deposits.length})</Text>
          {deposits.map((dep) => (
            <View key={dep.id} style={[styles.adminTxRow, { borderTopColor: THEME.colors.border }]}>
              <View style={styles.adminTxCol}>
                <Text style={styles.adminTxTitle}>{dep.reference}</Text>
                <Text style={styles.adminTxMeta}>
                  {dep.channel.replace(/_/g, ' ')} · {dep.created_at ? formatAdminDate(dep.created_at) : '—'}
                </Text>
              </View>
              <View style={styles.adminTxRight}>
                <Text style={styles.adminTxAmount}>{formatKobo(dep.amount_kobo)}</Text>
                <StatusBadge status={dep.status} />
                {dep.status === 'pending' ? (
                  <Pressable
                    disabled={verifyingRef === dep.reference}
                    onPress={() => void handleVerifyDeposit(dep.reference)}
                    hitSlop={8}
                  >
                    <Text style={styles.adminRetryLink}>
                      {verifyingRef === dep.reference ? 'Checking...' : 'Check Status'}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          ))}
        </View>
      ) : null}

      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14, marginBottom: 6 }}>
        <Text style={[styles.sectionTitle, { marginTop: 0, marginBottom: 0 }]}>
          Recent Wallet Transactions
        </Text>
        <Pressable
          onPress={() => navigation.navigate('MainTabs', { screen: 'Transactions' })}
          hitSlop={8}
        >
          <Text style={{ fontSize: 13, fontWeight: '600', color: '#0B3CFF' }}>View All</Text>
        </Pressable>
      </View>
      {refreshing && transactions.length === 0 ? (
        <View style={styles.feedbackBox}>
          <LoadingSpinner size="inline" color={THEME.colors.electricBlue} label="Loading..." />
          <Text style={styles.feedbackText}>Loading...</Text>
        </View>
      ) : error && transactions.length === 0 ? (
        <View style={[styles.feedbackBox, styles.feedbackError]}>
          <Text style={[styles.feedbackText, styles.feedbackErrorText]}>
            Wallet data could not be fully confirmed. Pull down or tap Retry to reload balance and activity.
          </Text>
          <Pressable style={styles.secondaryBtn} onPress={() => void handleRefresh()}>
            <Text style={styles.secondaryBtnText}>Retry</Text>
          </Pressable>
        </View>
      ) : transactions.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>No wallet activity yet</Text>
          <Text style={styles.cardNotice}>
            No transactions recorded yet.
          </Text>
        </View>
      ) : (
        <View style={[styles.compactListCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          {transactions.slice(0, 5).map((transaction, idx, arr) => {
            const statusColor =
              transaction.status === 'Successful'
                ? '#16A34A'
                : transaction.status === 'Pending'
                  ? '#EA580C'
                  : '#DC2626';
            return (
              <View
                key={transaction.id}
                style={[
                  styles.compactTxRow,
                  idx < arr.length - 1 && {
                    borderBottomWidth: StyleSheet.hairlineWidth,
                    borderBottomColor: colors.border,
                  },
                ]}
              >
                <View style={styles.compactTxLeft}>
                  <Text style={[styles.compactTxTitle, { color: colors.textPrimary }]} numberOfLines={1}>
                    {getTransactionTypeLabel(transaction.source)}
                  </Text>
                  <Text style={[styles.compactTxSub, { color: colors.textSecondary }]} numberOfLines={1}>
                    {formatAdminDate(transaction.createdAt)} · {transaction.reference}
                  </Text>
                </View>
                <View style={styles.compactTxRight}>
                  <Text
                    style={[
                      styles.compactTxAmt,
                      {
                        color:
                          transaction.direction === 'credit'
                            ? THEME.colors.tealDark
                            : THEME.colors.danger,
                      },
                    ]}
                  >
                    {transaction.direction === 'credit' ? '+' : '-'}
                    {formatKobo(transaction.amountKobo)}
                  </Text>
                  <View style={styles.compactStatusRow}>
                    <View style={[styles.compactStatusDot, { backgroundColor: statusColor }]} />
                    <Text style={[styles.compactStatusText, { color: statusColor }]}>
                      {transaction.status}
                    </Text>
                  </View>
                </View>
              </View>
            );
          })}
        </View>
      )}
      {loadMoreError ? (
        <View style={styles.adminErrorBanner} accessibilityRole="alert">
          <Text style={styles.adminErrorText}>{loadMoreError}</Text>
          <Pressable onPress={() => void handleLoadMore()} hitSlop={8}>
            <Text style={styles.adminRetryLink}>Retry</Text>
          </Pressable>
        </View>
      ) : null}
      {hasMoreTransactions ? (
        <Pressable
          style={[styles.secondaryBtn, loadingMore && styles.disabledButton]}
          onPress={() => void handleLoadMore()}
          disabled={loadingMore}
        >
          {loadingMore ? (
            <ButtonLoadingContent label="Loading..." color={THEME.colors.electricBlue} />
          ) : (
            <Text style={styles.secondaryBtnText}>Load older transactions</Text>
          )}
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

export function WalletScreen() {
  const {
    user,
    wallet,
    transactions,
    isDemoMode,
    authSource,
    submitDemoWalletFunding,
  } = useMobileAuth();
  const { withLoading, isLoading } = useGlobalLoading();
  const inFlightRef = useRef(false);
  const [amountInput, setAmountInput] = useState('5000');
  const [method, setMethod] = useState<DemoFundingChannel>('Paystack');
  const [orderIdempotencyKey, setOrderIdempotencyKey] = useState(() => createIdempotencyKey('fund'));
  const [receipt, setReceipt] = useState<DemoFundingReceipt | null>(null);
  const [feedback, setFeedback] = useState('');
  const [isError, setIsError] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  if (canAccessAdminPortal(user)) {
    return <AdminReadOnlyWalletView />;
  }
  if (!isDemoMode && authSource === 'laravel') {
    return <LiveCustomerWalletView />;
  }

  const parsedAmountNumber = amountInput.trim() === '' ? Number.NaN : Number(amountInput);

  const resetOrderKey = () => {
    setOrderIdempotencyKey(createIdempotencyKey('fund'));
    setFeedback('');
    setIsError(false);
  };

  const handleFund = async () => {
    if (inFlightRef.current || isLoading) return;
    setFeedback('');
    setIsError(false);

    const parsed = walletFundingSchema.safeParse({
      amount: parsedAmountNumber,
      method,
    });
    if (!parsed.success) {
      setIsError(true);
      setFeedback(parsed.error.issues[0]?.message || 'Enter a valid funding amount.');
      return;
    }

    inFlightRef.current = true;
    setSubmitting(true);
    try {
      const result = await withLoading('Loading...', async () => {
        await new Promise((resolve) => setTimeout(resolve, 180));
        return submitDemoWalletFunding({
          amountNaira: parsed.data.amount,
          channel: parsed.data.method,
          idempotencyKey: orderIdempotencyKey,
        });
      });

      if (!result.ok || !result.transaction || !result.wallet) {
        setIsError(true);
        setFeedback(result.error || 'Could not complete demo wallet funding.');
        return;
      }

      setReceipt({
        channel: parsed.data.method,
        amountKobo: result.transaction.amountKobo,
        reference: result.transaction.reference,
        status: `${result.transaction.status} (DEMO)`,
        updatedBalanceKobo: result.wallet.availableBalanceKobo,
      });
      setFeedback(
        `DEMO wallet funding recorded (${result.transaction.reference}). Simulated only — no Paystack or bank payment was initiated.`
      );
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.balanceCard}>
        <Text style={styles.label}>Demo Wallet Balance (Simulated Local Kobo)</Text>
        <Text style={styles.balance}>{formatKobo(wallet?.availableBalanceKobo ?? 0)}</Text>
        <Text style={styles.balanceSub}>
          Ledger: {formatKobo(wallet?.ledgerBalanceKobo ?? 0)} · NGN Demo Account
        </Text>
      </View>

      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <Text style={styles.cardTitle}>Fund Wallet (Demo)</Text>
          <View style={styles.demoBadge}>
            <Text style={styles.demoBadgeText}>DEMO · SIMULATED</Text>
          </View>
        </View>
        <Text style={styles.cardNotice}>
          Simulated funding for testing only. Does not connect to Paystack or charge any real bank card/account.
        </Text>

        <View style={styles.methodRow}>
          {(['Paystack', 'Bank Transfer'] as const).map((item) => (
            <Pressable
              key={item}
              onPress={() => {
                setMethod(item);
                resetOrderKey();
              }}
              style={[styles.methodBtn, method === item && styles.methodBtnActive]}
            >
              <Text style={[styles.methodText, method === item && styles.methodTextActive]}>
                {item}
              </Text>
            </Pressable>
          ))}
        </View>

        <Text style={styles.inputLabel}>Amount (NGN · Min ₦200)</Text>
        <FintechInput
          value={amountInput}
          onChangeText={(value) => {
            setAmountInput(value);
            resetOrderKey();
          }}
          keyboardType="numeric"
          placeholder="5000"
        />

        <View style={styles.presetRow}>
          {QUICK_FUNDING_AMOUNTS.map((preset) => {
            const active = parsedAmountNumber === preset;
            return (
              <Pressable
                key={preset}
                onPress={() => {
                  setAmountInput(String(preset));
                  resetOrderKey();
                }}
                style={[styles.presetChip, active && styles.presetChipActive]}
              >
                <Text style={[styles.presetChipText, active && styles.presetChipTextActive]}>
                  ₦{preset.toLocaleString('en-NG')}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {feedback ? (
          <View style={[styles.feedbackBox, isError ? styles.feedbackError : styles.feedbackInfo]}>
            <Text style={[styles.feedbackText, isError && styles.feedbackErrorText]}>
              {feedback}
            </Text>
          </View>
        ) : null}

        <Pressable
          style={[styles.primaryBtn, (submitting || isLoading) && styles.disabledButton]}
          disabled={submitting || isLoading}
          onPress={handleFund}
        >
          {submitting || isLoading ? (
            <ButtonLoadingContent label="Loading..." />
          ) : (
            <Text style={styles.primaryBtnText}>Fund via {method} (Demo)</Text>
          )}
        </Pressable>

        {receipt ? (
          <View style={styles.receiptCard}>
            <View style={styles.receiptHeader}>
              <Text style={styles.receiptTitle}>DEMO Funding Receipt</Text>
              <View style={styles.demoBadge}>
                <Text style={styles.demoBadgeText}>DEMO · SIMULATED</Text>
              </View>
            </View>
            <Text style={styles.receiptNotice}>
              Simulated demo credit only. No Paystack gateway call or real bank settlement was executed.
            </Text>

            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Channel</Text>
              <Text style={styles.receiptVal}>{receipt.channel}</Text>
            </View>
            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Amount Credited</Text>
              <Text style={styles.receiptValMono}>+{formatKobo(receipt.amountKobo)}</Text>
            </View>
            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Reference</Text>
              <Text style={styles.receiptValMono}>{receipt.reference}</Text>
            </View>
            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Demo Status</Text>
              <Text style={styles.receiptValSuccess}>{receipt.status}</Text>
            </View>
            <View style={[styles.receiptRow, styles.receiptRowLast]}>
              <Text style={styles.receiptKey}>Updated Demo Balance</Text>
              <Text style={styles.receiptValMono}>{formatKobo(receipt.updatedBalanceKobo)}</Text>
            </View>

            <Pressable
              style={styles.secondaryBtn}
              onPress={() => {
                setReceipt(null);
                resetOrderKey();
              }}
            >
              <Text style={styles.secondaryBtnText}>Start New Demo Funding</Text>
            </Pressable>
          </View>
        ) : null}
      </View>

      <Text style={styles.sectionTitle}>Wallet Ledger ({transactions.length})</Text>
      {transactions.map((t) => (
        <View key={t.id} style={styles.ledgerItem}>
          <View style={styles.ledgerLeft}>
            <Text style={styles.ledgerDesc}>{t.description}</Text>
            <View style={styles.ledgerMetaRow}>
              <Text style={styles.ledgerMeta}>{t.reference}</Text>
              <StatusBadge status={t.status} />
            </View>
          </View>
          <Text
            style={[
              styles.ledgerAmt,
              {
                color:
                  t.direction === 'credit' ? THEME.colors.tealDark : THEME.colors.deepNavy,
              },
            ]}
          >
            {t.direction === 'credit' ? '+' : '-'}
            {formatKobo(t.amountKobo)}
          </Text>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.colors.background },
  compactListCard: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
    marginBottom: 12,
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
  content: { padding: 14, paddingBottom: 32 },
  balanceCard: {
    position: 'relative',
    overflow: 'hidden',
    backgroundColor: THEME.colors.heroBg,
    borderWidth: 1,
    borderColor: THEME.colors.heroBorder,
    padding: 16,
    borderRadius: 18,
    marginBottom: 12,
    ...THEME.shadows.hero,
  },
  heroGlowBlue: {
    position: 'absolute',
    top: -40,
    right: -30,
    width: 150,
    height: 150,
    borderRadius: 75,
    backgroundColor: THEME.colors.primary,
    opacity: 0.2,
  },
  heroGlowViolet: {
    position: 'absolute',
    bottom: -44,
    right: 40,
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: THEME.colors.heroBgAlt,
    opacity: 0.35,
  },
  label: {
    fontFamily: THEME.fonts.medium,
    color: '#CBD5E1',
    fontSize: 12,
  },
  balance: {
    fontFamily: THEME.fonts.extrabold,
    color: THEME.colors.white,
    fontSize: 24,
    fontWeight: '800',
    marginTop: 4,
  },
  balanceSub: {
    fontFamily: THEME.fonts.semibold,
    color: THEME.colors.teal,
    fontSize: 11.5,
    marginTop: 4,
  },
  card: {
    backgroundColor: THEME.colors.white,
    padding: 14,
    borderRadius: THEME.radius.lg,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    marginBottom: 12,
    ...THEME.shadows.card,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  cardTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14.5,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
  },
  cardNotice: {
    fontFamily: THEME.fonts.regular,
    fontSize: 11,
    color: THEME.colors.secondaryText,
    marginTop: 4,
    marginBottom: 10,
    lineHeight: 15,
  },
  demoBadge: {
    backgroundColor: THEME.colors.softBlue,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  demoBadgeText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 10,
    fontWeight: '700',
    color: THEME.colors.electricBlue,
  },
  methodRow: {
    flexDirection: 'row',
    backgroundColor: THEME.colors.background,
    borderRadius: THEME.radius.md,
    padding: 4,
    gap: 6,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  methodBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: THEME.radius.sm,
    alignItems: 'center',
  },
  methodBtnActive: {
    backgroundColor: THEME.colors.white,
    borderWidth: 1,
    borderColor: THEME.colors.electricBlue,
  },
  methodText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13,
    fontWeight: '600',
    color: THEME.colors.secondaryText,
  },
  methodTextActive: {
    color: THEME.colors.electricBlue,
  },
  inputLabel: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    fontWeight: '600',
    color: THEME.colors.deepNavy,
    marginBottom: 6,
  },
  presetRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
  },
  presetChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.background,
  },
  presetChipActive: {
    borderColor: THEME.colors.electricBlue,
    backgroundColor: THEME.colors.softBlue,
  },
  presetChipText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    fontWeight: '600',
    color: THEME.colors.secondaryText,
  },
  presetChipTextActive: {
    color: THEME.colors.electricBlue,
  },
  feedbackBox: {
    marginTop: 12,
    borderRadius: THEME.radius.md,
    padding: 11,
    borderWidth: 1,
  },
  feedbackInfo: {
    backgroundColor: THEME.colors.softLavender,
    borderColor: '#BFDBFE',
  },
  feedbackError: {
    backgroundColor: THEME.colors.dangerSoft,
    borderColor: '#FECACA',
  },
  feedbackText: {
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
    color: THEME.colors.deepNavy,
    lineHeight: 17,
  },
  feedbackErrorText: {
    color: THEME.colors.danger,
  },
  primaryBtn: {
    backgroundColor: THEME.colors.electricBlue,
    paddingVertical: 14,
    borderRadius: THEME.radius.md,
    alignItems: 'center',
    marginTop: 16,
    ...THEME.shadows.primaryButton,
  },
  primaryBtnText: {
    fontFamily: THEME.fonts.bold,
    color: THEME.colors.white,
    fontWeight: '700',
    fontSize: 14,
  },
  receiptCard: {
    marginTop: 18,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.background,
    padding: 14,
  },
  receiptHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  receiptTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
  },
  receiptNotice: {
    fontFamily: THEME.fonts.regular,
    fontSize: 11,
    color: THEME.colors.secondaryText,
    marginTop: 6,
    marginBottom: 10,
    lineHeight: 16,
  },
  receiptRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 7,
    borderTopWidth: 1,
    borderTopColor: THEME.colors.border,
    gap: 12,
  },
  receiptRowLast: {
    paddingBottom: 2,
  },
  receiptKey: {
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
    color: THEME.colors.secondaryText,
  },
  receiptVal: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    fontWeight: '600',
    color: THEME.colors.deepNavy,
    flexShrink: 1,
    textAlign: 'right',
  },
  receiptValMono: {
    fontFamily: THEME.fonts.mono,
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
    flexShrink: 1,
    textAlign: 'right',
  },
  receiptValSuccess: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.tealDark,
  },
  secondaryBtn: {
    marginTop: 12,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.white,
    paddingVertical: 10,
    alignItems: 'center',
  },
  secondaryBtnText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    fontWeight: '600',
    color: THEME.colors.deepNavy,
  },
  disabledButton: {
    opacity: 0.6,
  },
  sectionTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 15,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
    marginBottom: 10,
  },
  ledgerItem: {
    backgroundColor: THEME.colors.white,
    padding: 14,
    borderRadius: THEME.radius.lg,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    marginBottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    ...THEME.shadows.card,
  },
  ledgerLeft: {
    flex: 1,
    paddingRight: 10,
  },
  ledgerDesc: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13,
    fontWeight: '600',
    color: THEME.colors.deepNavy,
  },
  ledgerDescription: {
    fontFamily: THEME.fonts.regular,
    fontSize: 11,
    color: THEME.colors.secondaryText,
    marginTop: 2,
  },
  ledgerMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 6,
  },
  ledgerMeta: {
    fontFamily: THEME.fonts.mono,
    fontSize: 11,
    color: THEME.colors.secondaryText,
  },
  ledgerAmt: {
    fontFamily: THEME.fonts.mono,
    fontSize: 14,
    fontWeight: '700',
  },
  adminWalletHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  adminHidePill: {
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  adminHidePillText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 11,
    fontWeight: '600',
    color: THEME.colors.white,
  },
  adminLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginVertical: 8,
  },
  adminErrorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 12,
  },
  adminErrorText: {
    flex: 1,
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
    color: '#B91C1C',
  },
  adminRetryLink: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.electricBlue,
  },
  adminActionCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
    gap: 10,
    marginTop: 14,
  },
  adminSubText: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
    lineHeight: 18,
  },
  adminBtnRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 2,
  },
  adminPrimaryBtn: {
    flex: 1,
    minWidth: 130,
    backgroundColor: THEME.colors.electricBlue,
    borderRadius: 12,
    paddingVertical: 11,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  adminPrimaryBtnText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.white,
  },
  adminSecondaryBtn: {
    flex: 1,
    minWidth: 130,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 11,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  adminSecondaryBtnText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
  },
  adminCountText: {
    fontFamily: THEME.fonts.mono,
    fontSize: 11,
    fontWeight: '600',
  },
  adminTxRow: {
    borderTopWidth: 1,
    paddingTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  adminTxCol: {
    flex: 1,
    gap: 2,
  },
  adminTxTitle: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13,
    fontWeight: '600',
  },
  adminTxMeta: {
    fontFamily: THEME.fonts.mono,
    fontSize: 11,
  },
  adminTxRight: {
    alignItems: 'flex-end',
    gap: 4,
  },
  adminTxAmount: {
    fontFamily: THEME.fonts.mono,
    fontSize: 13,
    fontWeight: '700',
  },
  adminPressed: {
    opacity: 0.82,
  },
  dvaLeadText: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
    lineHeight: 16,
    marginBottom: 8,
  },
  dvaNavyCard: {
    backgroundColor: THEME.colors.deepNavy,
    borderRadius: 18,
    padding: 15,
    overflow: 'hidden',
    ...THEME.shadows.card,
  },
  dvaGridRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
  },
  dvaColLeft: {
    flex: 1,
    gap: 4,
  },
  dvaColRight: {
    alignItems: 'flex-end',
    gap: 4,
  },
  dvaLabel: {
    fontFamily: THEME.fonts.medium,
    fontSize: 11.5,
    color: '#CBD5E1',
  },
  dvaAcctRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dvaAcctNumber: {
    fontFamily: THEME.fonts.mono,
    fontSize: 20,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 0.5,
  },
  dvaBankName: {
    fontFamily: THEME.fonts.bold,
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  dvaAccountName: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13,
    fontWeight: '600',
    color: '#E2E8F0',
  },
  dvaFreeBadge: {
    fontFamily: THEME.fonts.extrabold,
    fontSize: 14,
    fontWeight: '800',
    color: '#93C5FD',
  },
  orDividerText: {
    fontFamily: THEME.fonts.regular,
    fontSize: 13,
    textAlign: 'center',
    marginVertical: 14,
  },
  dynamicFundingBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: 1.5,
    padding: 14,
    gap: 12,
    marginBottom: 14,
  },
  dynamicFundingIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: THEME.colors.electricBlue,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dynamicFundingCol: {
    flex: 1,
    gap: 2,
  },
  dynamicFundingTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14.5,
    fontWeight: '700',
  },
  dynamicFundingSub: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
  },
});
