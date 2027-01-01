import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { type RouteProp, useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { NetworkId } from '../../../shared/types';
import type { MainStackParamList } from '../navigation/AppNavigator';
import { MobilePinAuthorizeModal } from '../components/MobilePinAuthorizeModal';
import { MobileContactPickerButton } from '../components/MobileContactPickerButton';
import { useAppTheme } from '../contexts/ThemeContext';
import { LARAVEL_API_ROUTES } from '../../../shared/constants/api';
import { shareBrandedReceiptPdf } from '../services/pdfReceipt';
import { ReceiptShareModal } from '../components/ReceiptShareModal';
import type { ShareableReceiptInput } from '../../../shared/constants/vtu';
import {
  AIRTIME_QUICK_AMOUNTS,
  SUPPORTED_NETWORKS,
  createIdempotencyKey,
  detectNigerianNetwork,
  formatKobo,
  formatShareableReceiptText,
  koboToNaira,
  nairaToKobo,
  normalizeNigerianPhone,
  parseLaravelAirtimeCatalog,
  parseLaravelVtuPurchaseReceipt,
  type LaravelAirtimeNetwork,
  type LaravelVtuPurchaseReceipt,
} from '../../../shared/constants/vtu';
import { airtimeSchema, dataPurchaseSchema } from '../../../shared/validation';
import { useMobileAuth } from '../contexts/AuthContext';
import { useGlobalLoading } from '../contexts/LoadingContext';
import { ButtonLoadingContent, FintechInput, LoadingSpinner, StatusBadge } from '../components/FintechUI';
import { SavedBeneficiariesBar } from '../components/SavedBeneficiariesBar';
import { mobileApiRequest } from '../services/mobileApiClient';
import {
  getMobileFavoritePlans,
  saveMobileFavoritePlans,
  type MobileFavoritePlanRef,
} from '../services/favoritePlansCache';
import { showConfirmDialog } from '../services/confirmDialog';
import { mobileNotify } from '../services/notify';
import { THEME } from '../theme/tokens';

interface LaravelDataPlan {
  id: string;
  code: string;
  network: NetworkId;
  name: string;
  category: string;
  allowanceLabel: string;
  validityDays: number | null;
  priceKobo: number;
  feeKobo: number;
  totalPriceKobo: number;
}

interface LaravelDataCatalog {
  data_plans?: unknown;
  sandbox_purchases_available?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNetworkId(value: unknown): value is NetworkId {
  return typeof value === 'string' && SUPPORTED_NETWORKS.some((network) => network === value);
}

function readNonNegativeKobo(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function parseLaravelDataCatalog(value: unknown): {
  plans: LaravelDataPlan[];
  sandboxPurchasesAvailable: boolean;
  error?: string;
} {
  if (!isRecord(value) || !Array.isArray(value.data_plans)) {
    return {
      plans: [],
      sandboxPurchasesAvailable: false,
      error: 'The Laravel API returned an invalid data plan catalog.',
    };
  }

  const plans: LaravelDataPlan[] = [];
  let invalidPlanCount = 0;
  for (const rawPlan of value.data_plans) {
    if (!isRecord(rawPlan)) {
      invalidPlanCount += 1;
      continue;
    }

    const priceKobo = readNonNegativeKobo(rawPlan.price_kobo);
    const feeKobo = readNonNegativeKobo(rawPlan.fee_kobo);
    const totalPriceKobo = readNonNegativeKobo(rawPlan.total_price_kobo);
    if (
      rawPlan.service !== 'data' ||
      rawPlan.active !== true ||
      typeof rawPlan.id !== 'string' ||
      rawPlan.id.trim() === '' ||
      typeof rawPlan.code !== 'string' ||
      rawPlan.code.trim() === '' ||
      !isNetworkId(rawPlan.network) ||
      typeof rawPlan.name !== 'string' ||
      rawPlan.name.trim() === '' ||
      priceKobo === null ||
      priceKobo <= 0 ||
      feeKobo === null ||
      totalPriceKobo === null ||
      totalPriceKobo !== priceKobo + feeKobo
    ) {
      invalidPlanCount += 1;
      continue;
    }

    plans.push({
      id: rawPlan.id,
      code: rawPlan.code,
      network: rawPlan.network,
      name: rawPlan.name,
      category: typeof rawPlan.category === 'string' ? rawPlan.category : 'Data',
      allowanceLabel:
        typeof rawPlan.allowance_label === 'string' ? rawPlan.allowance_label : '',
      validityDays:
        typeof rawPlan.validity_days === 'number' &&
        Number.isSafeInteger(rawPlan.validity_days) &&
        rawPlan.validity_days > 0
          ? rawPlan.validity_days
          : null,
      priceKobo,
      feeKobo,
      totalPriceKobo,
    });
  }

  return {
    plans,
    sandboxPurchasesAvailable: value.sandbox_purchases_available === true,
    ...(invalidPlanCount > 0
      ? { error: 'Some data plans had incomplete or invalid price details and were not shown.' }
      : {}),
  };
}

function formatPurchaseDate(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('en-NG', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

interface DemoDataReceipt {
  network: NetworkId;
  phone: string;
  planName: string;
  validityLabel: string;
  amountKobo: number;
  reference: string;
  status: string;
  updatedBalanceKobo: number;
}

function DemoBuyDataScreen() {
  const { colors } = useAppTheme();
  const { products, user, wallet, submitDemoDataOrder } = useMobileAuth();
  const route = useRoute<RouteProp<MainStackParamList, 'BuyData'>>();
  const { withLoading, isLoading } = useGlobalLoading();
  const inFlightRef = useRef(false);
  const [network, setNetwork] = useState<NetworkId>(route.params?.prefillNetwork ?? 'MTN');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [showAllPlans, setShowAllPlans] = useState(false);
  const [phone, setPhone] = useState(route.params?.prefillPhone || user?.phone || '');
  const [selectedProductId, setSelectedProductId] = useState(products[0]?.id || '');
  const [orderIdempotencyKey, setOrderIdempotencyKey] = useState(() => createIdempotencyKey('data'));
  const [receipt, setReceipt] = useState<DemoDataReceipt | null>(null);
  const [message, setMessage] = useState('');
  const [isError, setIsError] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const networkProducts = products.filter((p) => p.network === network && p.service === 'data');
  const detected = detectNigerianNetwork(phone);

  const resetOrderKey = () => {
    setOrderIdempotencyKey(createIdempotencyKey('data'));
    setMessage('');
    setIsError(false);
  };

  const handleSubmit = async () => {
    if (inFlightRef.current || isLoading) return;
    setMessage('');
    setIsError(false);

    const resolvedProductId = selectedProductId || networkProducts[0]?.id || '';
    const parsed = dataPurchaseSchema.safeParse({
      network,
      phone,
      productId: resolvedProductId,
    });
    if (!parsed.success) {
      setIsError(true);
      setMessage(parsed.error.issues[0]?.message || 'Check recipient number and plan.');
      return;
    }

    inFlightRef.current = true;
    setSubmitting(true);
    try {
      const result = await withLoading('Loading...', async () => {
        await new Promise((resolve) => setTimeout(resolve, 180));
        return submitDemoDataOrder({
          network: parsed.data.network,
          phone: parsed.data.phone,
          productId: parsed.data.productId,
          idempotencyKey: orderIdempotencyKey,
        });
      });

      if (!result.ok || !result.transaction || !result.wallet || !result.product) {
        setIsError(true);
        setMessage(result.error || 'Could not complete demo data order.');
        return;
      }

      setReceipt({
        network: result.product.network ?? parsed.data.network,
        phone: parsed.data.phone,
        planName: result.product.name,
        validityLabel: result.product.validityLabel ?? '',
        amountKobo: result.transaction.amountKobo,
        reference: result.transaction.reference,
        status: `${result.transaction.status} (DEMO)`,
        updatedBalanceKobo: result.wallet.availableBalanceKobo,
      });
      setMessage(
        `DEMO order recorded (${result.transaction.reference}). Simulated only — no live VTU request was sent.`
      );
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.walletBanner}>
        <Text style={styles.walletBannerLabel}>Demo Wallet Balance</Text>
        <Text style={styles.walletBannerValue}>{formatKobo(wallet?.availableBalanceKobo ?? 0)}</Text>
      </View>

      <View style={styles.formCard}>
        <Text style={styles.labelFirst}>Select Network</Text>
        <View style={styles.chipRow}>
          {SUPPORTED_NETWORKS.map((net) => (
            <Pressable
              key={net}
              onPress={() => {
                setNetwork(net);
                const firstForNet = products.find((p) => p.network === net && p.service === 'data');
                setSelectedProductId(firstForNet?.id || '');
                resetOrderKey();
              }}
              style={[styles.chip, network === net && styles.chipActive]}
            >
              <Text style={[styles.chipText, network === net && styles.chipTextActive]}>{net}</Text>
            </Pressable>
          ))}
        </View>

        <Text style={styles.label}>Recipient Phone</Text>
        <FintechInput
          value={phone}
          onChangeText={(value) => {
            setPhone(value);
            resetOrderKey();
          }}
          keyboardType="phone-pad"
          placeholder="0803 456 7891"
        />
        {detected ? <Text style={styles.helper}>Detected prefix: {detected}</Text> : null}

        <Text style={styles.label}>Data Plans ({network})</Text>
        {networkProducts.length === 0 ? (
          <View style={styles.emptyPlanBox}>
            <Text style={styles.emptyPlanText}>
              No {network} plans loaded in mobile demo catalog yet. Connect Laravel API to load live plans.
            </Text>
          </View>
        ) : (
          networkProducts.map((plan) => (
            <Pressable
              key={plan.id}
              onPress={() => {
                setSelectedProductId(plan.id);
                resetOrderKey();
              }}
              style={[styles.planCard, selectedProductId === plan.id && styles.planCardActive]}
            >
              <View>
                <Text style={styles.planName}>{plan.name}</Text>
                <Text style={styles.planMeta}>
                  {plan.category} · {plan.validityLabel}
                </Text>
              </View>
              <Text style={styles.planPrice}>{formatKobo(plan.customerPriceKobo)}</Text>
            </Pressable>
          ))
        )}

        {message ? (
          <View style={[styles.feedbackBox, isError ? styles.feedbackError : styles.feedbackInfo]}>
            <Text style={[styles.feedbackText, isError && styles.feedbackErrorText]}>
              {message}
            </Text>
          </View>
        ) : null}

        <Pressable
          style={[styles.primaryBtn, (submitting || isLoading) && styles.disabledControl]}
          disabled={submitting || isLoading}
          onPress={handleSubmit}
        >
          {submitting || isLoading ? (
            <ButtonLoadingContent label="Loading..." />
          ) : (
            <Text style={styles.primaryBtnText}>Submit Data Order (Demo)</Text>
          )}
        </Pressable>

        {receipt ? (
          <View style={styles.receiptCard}>
            <View style={styles.receiptHeader}>
              <Text style={styles.receiptTitle}>DEMO Purchase Receipt</Text>
              <View style={styles.demoBadge}>
                <Text style={styles.demoBadgeText}>DEMO · SIMULATED</Text>
              </View>
            </View>
            <Text style={styles.receiptNotice}>
              Simulated demo record only. No live VTU API request was made and no real mobile data was delivered.
            </Text>

            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Network</Text>
              <Text style={styles.receiptVal}>{receipt.network}</Text>
            </View>
            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Recipient Phone</Text>
              <Text style={styles.receiptValMono}>{receipt.phone}</Text>
            </View>
            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Data Plan</Text>
              <Text style={styles.receiptVal}>
                {receipt.planName} ({receipt.validityLabel})
              </Text>
            </View>
            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Amount</Text>
              <Text style={styles.receiptValMono}>{formatKobo(receipt.amountKobo)}</Text>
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
              <Text style={styles.secondaryBtnText}>Start New Demo Order</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </ScrollView>
  );
}

function extractMobileShortDataSize(name: string, allowanceLabel?: string | null): string {
  const source = allowanceLabel && /\d/.test(allowanceLabel) ? allowanceLabel : name;
  const match = source.match(/(\d+(?:\.\d+)?\s*(?:MB|GB|TB))/i);
  if (match) {
    return match[1].replace(/\s+/g, '').toUpperCase();
  }
  return name.slice(0, 12);
}

const MOBILE_NET_COLORS: Record<NetworkId, string> = {
  MTN: '#FFCC00',
  Airtel: '#E40000',
  Glo: '#00A859',
  '9mobile': '#006B4D',
};

function NetworkLogoBadge({ network }: { network: NetworkId }) {
  if (network === 'MTN') {
    return (
      <View style={[styles.networkBrandBox, { backgroundColor: '#FFCC00' }]}>
        <View style={styles.mtnOval}>
          <Text style={styles.mtnOvalText}>MTN</Text>
        </View>
      </View>
    );
  }
  if (network === 'Airtel') {
    return (
      <View style={[styles.networkBrandBox, { backgroundColor: '#E40000' }]}>
        <Text style={styles.airtelMarkText}>airtel</Text>
      </View>
    );
  }
  if (network === 'Glo') {
    return (
      <View style={[styles.networkBrandBox, { backgroundColor: '#00A859' }]}>
        <View style={styles.gloRing}>
          <Text style={styles.gloMarkText}>glo</Text>
        </View>
      </View>
    );
  }
  return (
    <View style={[styles.networkBrandBox, { backgroundColor: '#006B4D' }]}>
      <View style={styles.nineRing}>
        <Text style={styles.nineNumText}>9</Text>
      </View>
    </View>
  );
}

function LaravelBuyDataScreen() {
  const { colors } = useAppTheme();
  const { user, wallet, refreshLaravelWalletData } = useMobileAuth();
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>();
  const route = useRoute<RouteProp<MainStackParamList, 'BuyData'>>();
  const refreshSessionRef = useRef(refreshLaravelWalletData);
  refreshSessionRef.current = refreshLaravelWalletData;
  const [plans, setPlans] = useState<LaravelDataPlan[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState('');
  const [catalogNotice, setCatalogNotice] = useState('');
  const [sandboxPurchasesAvailable, setSandboxPurchasesAvailable] = useState(false);
  const [network, setNetwork] = useState<NetworkId>(route.params?.prefillNetwork ?? 'MTN');
  const [shareReceiptData, setShareReceiptData] = useState<ShareableReceiptInput | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [showAllPlans, setShowAllPlans] = useState(false);
  const [phone, setPhone] = useState(route.params?.prefillPhone || user?.phone || '');
  const [selectedPlanId, setSelectedPlanId] = useState(route.params?.prefillPlanId || '');
  const [favoritePlans, setFavoritePlans] = useState<MobileFavoritePlanRef[]>([]);

  useEffect(() => {
    let active = true;
    void getMobileFavoritePlans().then((favs) => {
      if (active) setFavoritePlans(favs);
    });
    return () => {
      active = false;
    };
  }, []);

  const toggleMobileFavorite = (planId: string, net: NetworkId) => {
    const exists = favoritePlans.some((f) => f.planId === planId);
    const next = exists
      ? favoritePlans.filter((f) => f.planId !== planId)
      : [{ planId, network: net }, ...favoritePlans].slice(0, 20);
    setFavoritePlans(next);
    void saveMobileFavoritePlans(next);
  };
  const [transactionPin, setTransactionPin] = useState('');
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pendingOrder, setPendingOrder] = useState<{ network: NetworkId; phone: string } | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => createIdempotencyKey('data'));
  const [receipt, setReceipt] = useState<LaravelVtuPurchaseReceipt | null>(null);
  const [receiptIsError, setReceiptIsError] = useState(false);
  const [purchaseMessage, setPurchaseMessage] = useState('');
  const [purchaseIsError, setPurchaseIsError] = useState(false);
  const [purchaseLocked, setPurchaseLocked] = useState(false);
  const [pendingReference, setPendingReference] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const inFlightRef = useRef(false);
  const catalogRequestRef = useRef(0);
  const hasAutoSelectedInitialNetworkRef = useRef(false);

  const availableNetworks = useMemo(
    () => Array.from(new Set(plans.map((plan) => plan.network))),
    [plans]
  );
  const networkPlans = useMemo(
    () => plans.filter((plan) => plan.network === network),
    [network, plans]
  );
  const availableCategories = useMemo(() => {
    const cats = Array.from(
      new Set(networkPlans.map((plan) => (plan.category || 'General').trim()).filter(Boolean))
    );
    return ['All', ...cats];
  }, [networkPlans]);
  const filteredPlans = useMemo(
    () =>
      selectedCategory === 'All'
        ? networkPlans
        : networkPlans.filter(
            (plan) => (plan.category || 'General').trim().toLowerCase() === selectedCategory.toLowerCase()
          ),
    [networkPlans, selectedCategory]
  );
  const selectedPlan = filteredPlans.find((plan) => plan.id === selectedPlanId) ?? filteredPlans[0] ?? null;
  const detectedNetwork = detectNigerianNetwork(phone);

  const loadCatalog = useCallback(async () => {
    const requestId = catalogRequestRef.current + 1;
    catalogRequestRef.current = requestId;
    setCatalogLoading(true);
    setCatalogError('');
    setCatalogNotice('');
    setSandboxPurchasesAvailable(false);

    const response = await mobileApiRequest<LaravelDataCatalog>(
      `${LARAVEL_API_ROUTES.VTU.PRODUCTS}?service=data`,
      { method: 'GET', timeoutMs: 15000, cacheTtlMs: 45000 }
    );
    if (catalogRequestRef.current !== requestId) return;

    if (!response.success || !response.data) {
      setPlans([]);
      setSandboxPurchasesAvailable(false);
      setCatalogError(response.message || 'Unable to load data plans right now.');
      setCatalogLoading(false);
      if (response.statusCode === 401 || response.statusCode === 403) {
        const session = await refreshSessionRef.current();
        if (catalogRequestRef.current === requestId && session.error) {
          setCatalogError(session.error);
        }
      }
      return;
    }

    const catalog = parseLaravelDataCatalog(response.data);
    setPlans(catalog.plans);
    setSandboxPurchasesAvailable(catalog.plans.length > 0);
    setCatalogNotice(catalog.plans.length > 0 ? catalog.error || '' : '');
    setCatalogError(
      catalog.plans.length === 0
        ? catalog.error || 'No data plans are currently available.'
        : ''
    );
    setCatalogLoading(false);
  }, []);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  useEffect(() => {
    if (availableNetworks.length === 0) {
      setSelectedPlanId('');
      return;
    }
    let targetNetwork = availableNetworks.includes(network) ? network : availableNetworks[0];
    if (
      !hasAutoSelectedInitialNetworkRef.current &&
      !route.params?.prefillNetwork &&
      detectedNetwork &&
      availableNetworks.includes(detectedNetwork)
    ) {
      targetNetwork = detectedNetwork;
    }
    hasAutoSelectedInitialNetworkRef.current = true;
    if (targetNetwork !== network) {
      setNetwork(targetNetwork);
      setSelectedCategory('All');
      setShowAllPlans(false);
      setSelectedPlanId('');
      return;
    }
    const matchingPlans = plans.filter((plan) => plan.network === targetNetwork);
    const hasSelectedPlan = matchingPlans.some((plan) => plan.id === selectedPlanId);
    if (!hasSelectedPlan) {
      setSelectedPlanId(matchingPlans[0]?.id || '');
    }
  }, [availableNetworks, detectedNetwork, network, plans, route.params?.prefillNetwork, selectedPlanId]);

  const resetOrderState = () => {
    if (inFlightRef.current || purchaseLocked) return;
    setReceipt(null);
    setReceiptIsError(false);
    setPurchaseMessage('');
    setPurchaseIsError(false);
    setPurchaseLocked(false);
    setPendingReference(null);
    setIdempotencyKey(createIdempotencyKey('data'));
  };

  const submitDataOrder = async (
    order: { network: NetworkId; phone: string },
    plan: LaravelDataPlan,
    sameRequestRetry = false
  ) => {
    if (inFlightRef.current || (purchaseLocked && !sameRequestRetry) || submitting) return;
    if (!sandboxPurchasesAvailable) {
      setPurchaseIsError(true);
      setPurchaseMessage('No active data plans are currently available. Please try again later.');
      return;
    }
    if (!user?.transactionPinSet) {
      const msg = 'Set your 4-digit transaction PIN in Security Settings before making a purchase.';
      setPurchaseIsError(true);
      setPurchaseMessage(msg);
      mobileNotify.error(msg);
      return;
    }
    if (!/^\d{4}$/.test(transactionPin.trim())) {
      const msg = 'Enter your 4-digit transaction PIN before confirming this data purchase.';
      setPurchaseIsError(true);
      setPurchaseMessage(msg);
      mobileNotify.error(msg);
      return;
    }

    inFlightRef.current = true;
    setSubmitting(true);
    setPurchaseMessage('');
    setPurchaseIsError(false);
    try {
      const cleanPin = transactionPin.trim();
      const response = await mobileApiRequest<Record<string, unknown>>(
        LARAVEL_API_ROUTES.VTU.BUY_DATA,
        {
          method: 'POST',
          body: JSON.stringify({
            product_id: plan.id,
            network: order.network,
            phone: order.phone,
            transaction_pin: cleanPin,
          }),
          idempotencyKey,
          timeoutMs: 35000,
        }
      );

      const orderPayload = response.success ? response.data : response.errorData;
      const orderRecord = isRecord(orderPayload) ? orderPayload.order : null;
      const refunded = isRecord(orderPayload) && orderPayload.refunded === true;
      const reversalReference =
        isRecord(orderPayload) && typeof orderPayload.reversal_reference === 'string'
          ? orderPayload.reversal_reference
          : null;
      const parsedReceipt = parseLaravelVtuPurchaseReceipt(
        { order: orderRecord, refunded, reversal_reference: reversalReference },
        refunded,
        reversalReference
      );

      if (parsedReceipt) {
        setReceipt(parsedReceipt);
        const normalizedStatus = parsedReceipt.status.toLowerCase();
        const isPending = ['pending', 'processing', 'queued', 'initiated'].includes(
          normalizedStatus
        );
        const isFailed = ['failed', 'refunded', 'reversed', 'cancelled', 'canceled'].includes(
          normalizedStatus
        );
        setReceiptIsError(!response.success || isFailed);
        setPurchaseMessage(response.success ? '' : response.message || 'The data order failed.');
        setPurchaseIsError(!response.success || isFailed);
        setPurchaseLocked(isPending);
        setPendingReference(isPending ? parsedReceipt.reference : null);
        if (isPending) {
          setPurchaseMessage(
            'Order is still processing. Check its status before starting a new order.'
          );
        }
        if (!isPending) void refreshLaravelWalletData();
        return;
      }

      if (response.statusCode === 401 || response.statusCode === 403) {
        const session = await refreshLaravelWalletData();
        setPurchaseLocked(false);
        setPurchaseIsError(true);
        setPurchaseMessage(
          session.error || response.message || 'Your session expired. Please sign in again.'
        );
        return;
      }

      const knownRejection =
        response.statusCode !== undefined &&
        response.statusCode >= 400 &&
        response.statusCode < 500 &&
        response.statusCode !== 408 &&
        response.statusCode !== 409 &&
        response.statusCode !== 429;
      setPurchaseLocked(!knownRejection);
      setPendingReference(null);
      setPurchaseIsError(true);
      setPurchaseMessage(
        response.message ||
          'The order outcome could not be confirmed. Retry only with the same request key.'
      );
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const reviewAndSubmit = () => {
    if (inFlightRef.current || purchaseLocked || submitting) return;
    if (!selectedPlan) {
      setPurchaseIsError(true);
      setPurchaseMessage('Select an available data plan before continuing.');
      return;
    }
    const parsed = dataPurchaseSchema.safeParse({
      network,
      phone,
      productId: selectedPlan.id,
    });
    if (!parsed.success) {
      setPurchaseIsError(true);
      setPurchaseMessage(parsed.error.issues[0]?.message || 'Check the recipient number and plan.');
      return;
    }
    if (!sandboxPurchasesAvailable) {
      setPurchaseIsError(true);
      setPurchaseMessage('No active data plans are currently available. Please try again later.');
      return;
    }
    if (!user?.transactionPinSet) {
      const msg = 'Set your 4-digit transaction PIN in Security Settings before making a purchase.';
      setPurchaseIsError(true);
      setPurchaseMessage(msg);
      mobileNotify.error(msg);
      return;
    }

    setPurchaseMessage('');
    setPurchaseIsError(false);
    setTransactionPin('');
    setPendingOrder(parsed.data);
    setPinModalOpen(true);
  };

  const retrySameOrder = () => {
    if (!selectedPlan) return;
    const parsed = dataPurchaseSchema.safeParse({
      network,
      phone,
      productId: selectedPlan.id,
    });
    if (!parsed.success) {
      setPurchaseIsError(true);
      setPurchaseMessage(parsed.error.issues[0]?.message || 'The original order details are invalid.');
      return;
    }
    void submitDataOrder(parsed.data, selectedPlan, true);
  };

  const checkPendingOrder = async () => {
    if (!pendingReference || checkingStatus) return;
    setCheckingStatus(true);
    setPurchaseMessage('');
    const response = await mobileApiRequest<Record<string, unknown>>(
      LARAVEL_API_ROUTES.VTU.ORDER_DETAIL(encodeURIComponent(pendingReference)),
      { method: 'GET', timeoutMs: 15000 }
    );
    if (!response.success || !response.data) {
      setPurchaseIsError(true);
      setPurchaseMessage(response.message || 'Unable to retrieve the latest order status.');
      if (response.statusCode === 401 || response.statusCode === 403) {
        const session = await refreshLaravelWalletData();
        if (session.error) setPurchaseMessage(session.error);
      }
      setCheckingStatus(false);
      return;
    }

    const parsedReceipt = parseLaravelVtuPurchaseReceipt(response.data);
    if (!parsedReceipt) {
      setPurchaseIsError(true);
      setPurchaseMessage('Unable to verify order status right now. Please try again.');
      setCheckingStatus(false);
      return;
    }
    setReceipt(parsedReceipt);
    const normalizedStatus = parsedReceipt.status.toLowerCase();
    const isPending = ['pending', 'processing', 'queued', 'initiated'].includes(
      normalizedStatus
    );
    const isFailed = ['failed', 'refunded', 'reversed', 'cancelled', 'canceled'].includes(
      normalizedStatus
    );
    setPurchaseLocked(isPending);
    setPendingReference(isPending ? parsedReceipt.reference : null);
    setReceiptIsError(isFailed);
    setPurchaseIsError(isFailed);
    if (isPending) {
      setPurchaseMessage('Order is still processing. Please wait before starting a new order.');
    } else {
      setPurchaseMessage('');
      void refreshLaravelWalletData();
    }
    setCheckingStatus(false);
  };

  const startNewOrder = () => {
    resetOrderState();
  };

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.walletBanner}>
        <Text style={styles.walletBannerLabel}>Available Wallet Balance</Text>
        <Text style={styles.walletBannerValue}>
          {wallet ? formatKobo(wallet.availableBalanceKobo) : 'Unavailable'}
        </Text>
      </View>

      {!catalogLoading && plans.length === 0 ? (
        <View style={styles.sandboxNotice}>
          <Text style={styles.sandboxNoticeTitle}>Data plans unavailable</Text>
          <Text style={styles.sandboxNoticeText}>
            No active data plans are currently available. Please tap Refresh or try again later.
          </Text>
        </View>
      ) : null}

      <View style={[styles.formCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <View style={styles.catalogHeader}>
          <Text style={[styles.labelFirst, { color: colors.textPrimary }]}>Available data plans</Text>
          <Pressable
            disabled={catalogLoading || purchaseLocked || submitting}
            onPress={() => void loadCatalog()}
            style={styles.refreshButton}
          >
            <Text style={styles.refreshButtonText}>
              {catalogLoading ? 'Loading…' : 'Refresh'}
            </Text>
          </Pressable>
        </View>

        {catalogLoading ? (
          <View style={styles.loadingBox}>
            <LoadingSpinner size="inline" color={THEME.colors.electricBlue} label="Loading..." />
            <Text style={styles.emptyPlanText}>Loading...</Text>
          </View>
        ) : null}

        {catalogError ? (
          <View style={[styles.feedbackBox, styles.feedbackError]}>
            <Text style={[styles.feedbackText, styles.feedbackErrorText]}>{catalogError}</Text>
            <Pressable onPress={() => void loadCatalog()} style={styles.inlineRetryButton}>
              <Text style={styles.refreshButtonText}>Try again</Text>
            </Pressable>
          </View>
        ) : null}

        {catalogNotice ? (
          <View style={[styles.feedbackBox, styles.feedbackInfo]}>
            <Text style={styles.feedbackText}>{catalogNotice}</Text>
          </View>
        ) : null}

        {!catalogLoading && plans.length > 0 ? (
          <>
            {/* 1. SELECT NETWORK (SQUARE TILES) */}
            <Text style={styles.sectionMiniTitle}>1. SELECT NETWORK</Text>
            <View style={styles.networkGridRow}>
              {availableNetworks.map((availableNetwork) => {
                const active = network === availableNetwork;
                return (
                  <Pressable
                    key={availableNetwork}
                    disabled={purchaseLocked || submitting}
                    onPress={() => {
                      if (purchaseLocked || submitting) return;
                      setNetwork(availableNetwork);
                      setSelectedCategory('All');
                      setShowAllPlans(false);
                      setSelectedPlanId(
                        plans.find((plan) => plan.network === availableNetwork)?.id || ''
                      );
                      resetOrderState();
                    }}
                    style={[
                      styles.networkSquareTile,
                      active && styles.networkSquareTileActive,
                      purchaseLocked && styles.disabledControl,
                    ]}
                  >
                    {active ? <View style={styles.selectedAmberDot} /> : null}
                    <NetworkLogoBadge network={availableNetwork} />
                    <Text
                      style={[
                        styles.networkSquareLabel,
                        active && styles.networkSquareLabelActive,
                      ]}
                      numberOfLines={1}
                    >
                      {availableNetwork}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {/* 2. RECIPIENT PHONE NUMBER */}
            <View style={[styles.phoneCard, { backgroundColor: colors.surfaceElevated, borderColor: colors.border }]}>
              <View style={styles.phoneCardHeader}>
                <Text style={[styles.labelFirst, { color: colors.textPrimary }]}>2. Recipient Phone Number</Text>
                <View style={styles.detectedPill}>
                  <View
                    style={[
                      styles.netDot,
                      { backgroundColor: MOBILE_NET_COLORS[detectedNetwork || network] },
                    ]}
                  />
                  <Text style={styles.detectedPillText}>
                    {detectedNetwork || network}
                  </Text>
                </View>
              </View>
              <View style={styles.phoneInputRow}>
                <View style={{ flex: 1 }}>
                  <FintechInput
                    value={phone}
                    editable={!purchaseLocked && !submitting}
                    onChangeText={(value) => {
                      if (purchaseLocked || submitting) return;
                      setPhone(value);
                      const autoNet = detectNigerianNetwork(value);
                      if (autoNet && availableNetworks.includes(autoNet)) {
                        setNetwork(autoNet);
                        setSelectedCategory('All');
                        setShowAllPlans(false);
                      }
                      resetOrderState();
                    }}
                    keyboardType="phone-pad"
                    placeholder="0801 234 5678"
                  />
                </View>
                <MobileContactPickerButton
                  disabled={purchaseLocked || submitting}
                  onSelectPhone={(pickedPhone) => {
                    setPhone(pickedPhone);
                    const autoNet = detectNigerianNetwork(pickedPhone);
                    if (autoNet && availableNetworks.includes(autoNet)) {
                      setNetwork(autoNet);
                      setSelectedCategory('All');
                      setShowAllPlans(false);
                    }
                    resetOrderState();
                  }}
                />
              </View>
              <View style={{ marginTop: 8 }}>
                <SavedBeneficiariesBar
                  service="data"
                  currentRecipient={phone}
                  currentNetwork={network}
                  onSelect={(ben) => {
                    if (purchaseLocked || submitting) return;
                    setPhone(ben.recipient);
                    if (
                      ben.network &&
                      availableNetworks.includes(ben.network as NetworkId)
                    ) {
                      const targetNet = ben.network as NetworkId;
                      setNetwork(targetNet);
                      setSelectedCategory('All');
                      setShowAllPlans(false);
                      setSelectedPlanId(
                        plans.find((plan) => plan.network === targetNet)?.id || ''
                      );
                    }
                    resetOrderState();
                  }}
                />
              </View>
            </View>

            {/* 3. CATEGORY PILLS */}
            {availableCategories.length > 2 ? (
              <>
                <Text style={styles.sectionMiniTitle}>CATEGORY</Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.categoryScrollRow}
                >
                  {availableCategories.map((cat) => {
                    const active = selectedCategory === cat;
                    return (
                      <Pressable
                        key={cat}
                        disabled={purchaseLocked || submitting}
                        onPress={() => {
                          if (purchaseLocked || submitting) return;
                          setSelectedCategory(cat);
                          setShowAllPlans(false);
                          const nextList =
                            cat === 'All'
                              ? networkPlans
                              : networkPlans.filter(
                                  (p) =>
                                    (p.category || 'General').trim().toLowerCase() ===
                                    cat.toLowerCase()
                                );
                          setSelectedPlanId(nextList[0]?.id || '');
                          resetOrderState();
                        }}
                        style={[
                          styles.categoryPill,
                          active && styles.categoryPillActive,
                          purchaseLocked && styles.disabledControl,
                        ]}
                      >
                        <Text
                          style={[
                            styles.categoryPillText,
                            active && styles.categoryPillTextActive,
                          ]}
                        >
                          {cat}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </>
            ) : null}

            {/* 4. CHOOSE A PLAN (3-COLUMN TILE GRID) */}
            <View style={styles.planGridHeaderRow}>
              <Text style={styles.sectionMiniTitle}>CHOOSE A PLAN</Text>
              {selectedPlan ? (
                <Text style={styles.selectedPlanHint} numberOfLines={1}>
                  {selectedPlan.name}
                </Text>
              ) : null}
            </View>

            {filteredPlans.length === 0 ? (
              <View style={styles.emptyPlanBox}>
                <Text style={styles.emptyPlanText}>
                  No active plans available for {network}.
                </Text>
              </View>
            ) : (
              <>
                <View style={styles.planTileGrid}>
                  {(showAllPlans ? filteredPlans : filteredPlans.slice(0, 9)).map((plan) => {
                    const active = selectedPlan?.id === plan.id;
                    const isFav = favoritePlans.some((f) => f.planId === plan.id);
                    const sizeText = extractMobileShortDataSize(
                      plan.name,
                      plan.allowanceLabel
                    );
                    const validityText = plan.validityDays
                      ? `${plan.validityDays} ${plan.validityDays === 1 ? 'day' : 'days'}`
                      : '30 days';
                    return (
                      <Pressable
                        key={plan.id}
                        disabled={purchaseLocked || submitting}
                        onPress={() => {
                          if (purchaseLocked || submitting) return;
                          setSelectedPlanId(plan.id);
                          resetOrderState();
                        }}
                        style={[
                          styles.planTileCard,
                          active && styles.planTileCardActive,
                          purchaseLocked && styles.disabledControl,
                        ]}
                      >
                        <Pressable
                          hitSlop={8}
                          onPress={() => toggleMobileFavorite(plan.id, plan.network)}
                          style={{ position: 'absolute', top: 6, left: 6, zIndex: 2 }}
                          accessibilityLabel={isFav ? 'Remove from favorites' : 'Save to favorites'}
                        >
                          <Ionicons
                            name={isFav ? 'star' : 'star-outline'}
                            size={15}
                            color={isFav ? '#00C2FF' : '#94A3B8'}
                          />
                        </Pressable>
                        {active ? <View style={styles.selectedAmberDot} /> : null}
                        <Text style={styles.planTileSize} numberOfLines={1}>
                          {sizeText}
                        </Text>
                        <View style={styles.planTileValidityPill}>
                          <Text style={styles.planTileValidityText} numberOfLines={1}>
                            {validityText}
                          </Text>
                        </View>
                        {selectedCategory === 'All' && plan.category ? (
                          <Text style={styles.planTileCategory} numberOfLines={1}>
                            {plan.category}
                          </Text>
                        ) : null}
                        <Text style={styles.planTilePrice} numberOfLines={1}>
                          {formatKobo(plan.totalPriceKobo)}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                {filteredPlans.length > 9 ? (
                  <Pressable
                    onPress={() => setShowAllPlans((v) => !v)}
                    style={styles.seeAllPlansBtn}
                  >
                    <Text style={styles.seeAllPlansText}>
                      {showAllPlans
                        ? 'Show fewer plans'
                        : `See all (${filteredPlans.length})`}
                    </Text>
                    <Ionicons
                      name={showAllPlans ? 'chevron-up' : 'chevron-down'}
                      size={15}
                      color={THEME.colors.electricBlue}
                    />
                  </Pressable>
                ) : null}
              </>
            )}

            {!user?.transactionPinSet ? (
              <View style={[styles.feedbackBox, styles.feedbackError]}>
                <Text style={[styles.feedbackText, styles.feedbackErrorText]}>
                  You must set a 4-digit Transaction PIN before purchasing data.
                </Text>
                <Pressable
                  style={[styles.secondaryBtn, { marginTop: 8 }]}
                  onPress={() => navigation.navigate('SecuritySettings')}
                >
                  <Text style={styles.secondaryBtnText}>Set 4-Digit PIN</Text>
                </Pressable>
              </View>
            ) : null}

            <MobilePinAuthorizeModal
              visible={pinModalOpen}
              onClose={() => setPinModalOpen(false)}
              title="Confirm Data Payment"
              amountLabel={selectedPlan ? formatKobo(selectedPlan.totalPriceKobo) : '₦0.00'}
              summaryText={`${selectedPlan?.network || network} · ${selectedPlan?.name || 'Data'} · ${pendingOrder?.phone || ''}`}
              pin={transactionPin}
              onChangePin={setTransactionPin}
              submitting={submitting}
              warning={
                detectedNetwork && detectedNetwork !== (selectedPlan?.network || network)
                  ? `⚠️ ${pendingOrder?.phone || phone} looks like ${detectedNetwork}, but ${selectedPlan?.network || network} is selected. Continue only if ported.`
                  : null
              }
              onConfirm={() => {
                if (!selectedPlan || !pendingOrder) return;
                setPinModalOpen(false);
                void submitDataOrder(pendingOrder, selectedPlan);
              }}
            />

            {selectedPlan ? (
              <View style={styles.summaryCard}>
                <Text style={styles.summaryTitle}>Purchase summary</Text>
                <View style={styles.receiptRow}>
                  <Text style={styles.receiptKey}>Network</Text>
                  <Text style={styles.receiptVal}>{selectedPlan.network}</Text>
                </View>
                <View style={styles.receiptRow}>
                  <Text style={styles.receiptKey}>Recipient</Text>
                  <Text style={styles.receiptValMono}>{phone || 'Enter a phone number'}</Text>
                </View>
                <View style={styles.receiptRow}>
                  <Text style={styles.receiptKey}>Plan price</Text>
                  <Text style={styles.receiptValMono}>{formatKobo(selectedPlan.priceKobo)}</Text>
                </View>
                <View style={styles.receiptRow}>
                  <Text style={styles.receiptKey}>Fee</Text>
                  <Text style={styles.receiptValMono}>{formatKobo(selectedPlan.feeKobo)}</Text>
                </View>
                <View style={styles.receiptRow}>
                  <Text style={styles.receiptKey}>Current total</Text>
                  <Text style={styles.receiptValMono}>
                    {formatKobo(selectedPlan.totalPriceKobo)}
                  </Text>
                </View>
                {wallet ? (
                  wallet.availableBalanceKobo < selectedPlan.totalPriceKobo ? (
                    <View style={[styles.receiptRow, styles.receiptRowLast]}>
                      <Text style={[styles.receiptKey, { color: '#DC2626', fontWeight: '600' }]}>
                        Insufficient balance
                      </Text>
                      <Pressable
                        onPress={() => navigation.navigate('MainTabs', { screen: 'Wallet' })}
                        hitSlop={8}
                      >
                        <Text style={{ fontSize: 13, fontWeight: '600', color: '#0B3CFF' }}>
                          Fund Wallet
                        </Text>
                      </Pressable>
                    </View>
                  ) : (
                    <View style={[styles.receiptRow, styles.receiptRowLast]}>
                      <Text style={styles.receiptKey}>Balance after</Text>
                      <Text style={styles.receiptValMono}>
                        {formatKobo(wallet.availableBalanceKobo - selectedPlan.totalPriceKobo)}
                      </Text>
                    </View>
                  )
                ) : null}
              </View>
            ) : null}
          </>
        ) : null}

        {purchaseMessage ? (
          <View
            style={[
              styles.feedbackBox,
              purchaseIsError ? styles.feedbackError : styles.feedbackInfo,
            ]}
          >
            <Text
              style={[
                styles.feedbackText,
                purchaseIsError && styles.feedbackErrorText,
              ]}
            >
              {purchaseMessage}
            </Text>
          </View>
        ) : null}

        {purchaseLocked && !pendingReference ? (
          <Pressable
            disabled={submitting}
            style={[styles.primaryBtn, submitting && styles.disabledControl]}
            onPress={retrySameOrder}
          >
            {submitting ? (
              <ButtonLoadingContent label="Loading..." />
            ) : (
              <Text style={styles.primaryBtnText}>Retry same request safely</Text>
            )}
          </Pressable>
        ) : null}

        {purchaseLocked && pendingReference ? (
          <Pressable
            disabled={checkingStatus}
            style={[styles.primaryBtn, checkingStatus && styles.disabledControl]}
            onPress={() => void checkPendingOrder()}
          >
            {checkingStatus ? (
              <ButtonLoadingContent label="Verifying..." />
            ) : (
              <Text style={styles.primaryBtnText}>Check order status</Text>
            )}
          </Pressable>
        ) : null}

        {!purchaseLocked && !receipt ? (
          <Pressable
            disabled={catalogLoading || !selectedPlan || !sandboxPurchasesAvailable || submitting}
            style={[
              styles.primaryBtn,
              (!selectedPlan || submitting) && styles.disabledControl,
            ]}
            onPress={reviewAndSubmit}
          >
            {submitting ? (
              <ButtonLoadingContent label="Loading..." />
            ) : (
              <Text style={styles.primaryBtnText}>
                {selectedPlan && sandboxPurchasesAvailable ? 'Review data purchase' : 'Data unavailable'}
              </Text>
            )}
          </Pressable>
        ) : null}

        {receipt ? (
          <View style={styles.receiptCard}>
            <View style={styles.opayReceiptTop}>
              <StatusBadge status={receipt.status} />
              <Text style={styles.opayReceiptAmount}>
                {formatKobo(receipt.totalChargedKobo)}
              </Text>
              <Text style={styles.opayReceiptPlan} numberOfLines={1}>
                {receipt.network} · {receipt.productName}
              </Text>
            </View>
            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Recipient</Text>
              <Text style={styles.receiptValMono}>{receipt.recipient}</Text>
            </View>
            {receipt.feeKobo > 0 ? (
              <View style={styles.receiptRow}>
                <Text style={styles.receiptKey}>Fee</Text>
                <Text style={styles.receiptValMono}>{formatKobo(receipt.feeKobo)}</Text>
              </View>
            ) : null}
            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Reference</Text>
              <Text style={styles.receiptValMono}>{receipt.reference}</Text>
            </View>
            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Date</Text>
              <Text style={styles.receiptVal}>{formatPurchaseDate(receipt.createdAt)}</Text>
            </View>
            {receipt.refunded ? (
              <View style={styles.receiptRow}>
                <Text style={styles.receiptKey}>Refund</Text>
                <Text style={styles.receiptValSuccess}>
                  Refunded{receipt.reversalReference ? ` · ${receipt.reversalReference}` : ''}
                </Text>
              </View>
            ) : null}
            {receiptIsError && !purchaseMessage ? (
              <Text style={styles.feedbackErrorText}>This order could not be completed.</Text>
            ) : null}
            <View style={styles.opayActionRow}>
              <Pressable
                style={[styles.secondaryBtn, styles.opayActionBtn]}
                onPress={() =>
                  setShareReceiptData({
                    reference: receipt.reference,
                    service: 'Data',
                    productName: receipt.productName,
                    networkOrProvider: receipt.network,
                    recipient: receipt.recipient,
                    amountNaira: koboToNaira(receipt.amountKobo),
                    feeNaira: koboToNaira(receipt.feeKobo),
                    totalNaira: koboToNaira(receipt.totalChargedKobo),
                    status: receipt.status,
                    createdAt: receipt.createdAt,
                  })
                }
              >
                <Text style={styles.secondaryBtnText}>Share Receipt</Text>
              </Pressable>
              {!purchaseLocked ? (
                <Pressable
                  style={[styles.primaryBtn, styles.opayActionBtn, { marginTop: 10 }]}
                  onPress={startNewOrder}
                >
                  <Text style={styles.primaryBtnText}>New Order</Text>
                </Pressable>
              ) : null}
            </View>
            <Pressable
              style={styles.opayReportLink}
              onPress={() => {
                const lower = receipt.status.toLowerCase();
                navigation.navigate('Support', {
                  prefillRef: receipt.reference,
                  prefillCategory:
                    lower === 'failed' || lower === 'reversed'
                      ? 'Failed Transaction'
                      : lower === 'pending'
                        ? 'Delayed Delivery'
                        : 'General Enquiry',
                  prefillSubject: `Issue with Data Order (${receipt.reference})`,
                  prefillDescription: `Reporting ${receipt.productName} (${receipt.recipient}, ${formatKobo(receipt.totalChargedKobo)}, status: ${receipt.status}) with ref ${receipt.reference}. Please assist.`,
                });
              }}
            >
              <Text style={styles.reportBtnText}>Report an issue with this order</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
      <ReceiptShareModal
        visible={Boolean(shareReceiptData)}
        receipt={shareReceiptData}
        onClose={() => setShareReceiptData(null)}
      />
    </ScrollView>
  );
}

export function BuyDataScreen() {
  const { isDemoMode } = useMobileAuth();
  return isDemoMode ? <DemoBuyDataScreen /> : <LaravelBuyDataScreen />;
}

interface DemoAirtimeReceipt {
  network: NetworkId;
  phone: string;
  amountKobo: number;
  reference: string;
  status: string;
  updatedBalanceKobo: number;
}

const QUICK_AIRTIME_AMOUNTS = [100, 200, 500, 1000, 2000, 5000] as const;

function DemoBuyAirtimeScreen() {
  const { user, wallet, submitDemoAirtimeOrder } = useMobileAuth();
  const route = useRoute<RouteProp<MainStackParamList, 'BuyAirtime'>>();
  const { withLoading, isLoading } = useGlobalLoading();
  const inFlightRef = useRef(false);
  const [network, setNetwork] = useState<NetworkId>(route.params?.prefillNetwork ?? 'MTN');
  const [phone, setPhone] = useState(route.params?.prefillPhone || user?.phone || '');
  const [amount, setAmount] = useState(
    route.params?.prefillAmountNaira && route.params.prefillAmountNaira >= 50
      ? String(Math.round(route.params.prefillAmountNaira))
      : '1000'
  );
  const [orderIdempotencyKey, setOrderIdempotencyKey] = useState(() => createIdempotencyKey('air'));
  const [receipt, setReceipt] = useState<DemoAirtimeReceipt | null>(null);
  const [message, setMessage] = useState('');
  const [isError, setIsError] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const detected = detectNigerianNetwork(phone);
  const parsedAmountNumber = amount.trim() === '' ? Number.NaN : Number(amount);

  const resetOrderKey = () => {
    setOrderIdempotencyKey(createIdempotencyKey('air'));
    setMessage('');
    setIsError(false);
  };

  const handleSubmit = async () => {
    if (inFlightRef.current || isLoading) return;
    setMessage('');
    setIsError(false);

    const parsed = airtimeSchema.safeParse({
      network,
      phone,
      amount: parsedAmountNumber,
      rechargeType: 'VTU',
    });
    if (!parsed.success) {
      setIsError(true);
      setMessage(parsed.error.issues[0]?.message || 'Check recipient number and airtime amount.');
      return;
    }

    inFlightRef.current = true;
    setSubmitting(true);
    try {
      const result = await withLoading('Loading...', async () => {
        await new Promise((resolve) => setTimeout(resolve, 180));
        return submitDemoAirtimeOrder({
          network: parsed.data.network,
          phone: parsed.data.phone,
          amountNaira: parsed.data.amount,
          idempotencyKey: orderIdempotencyKey,
        });
      });

      if (!result.ok || !result.transaction || !result.wallet) {
        setIsError(true);
        setMessage(result.error || 'Could not complete demo airtime order.');
        return;
      }

      setReceipt({
        network: parsed.data.network,
        phone: normalizeNigerianPhone(parsed.data.phone),
        amountKobo: result.transaction.amountKobo,
        reference: result.transaction.reference,
        status: `${result.transaction.status} (DEMO)`,
        updatedBalanceKobo: result.wallet.availableBalanceKobo,
      });
      setMessage(
        `DEMO airtime order recorded (${result.transaction.reference}). Simulated only — no live VTU request was sent.`
      );
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.walletBanner}>
        <Text style={styles.walletBannerLabel}>Demo Wallet Balance</Text>
        <Text style={styles.walletBannerValue}>{formatKobo(wallet?.availableBalanceKobo ?? 0)}</Text>
      </View>

      <View style={styles.formCard}>
        <Text style={styles.labelFirst}>Network</Text>
        <View style={styles.chipRow}>
          {SUPPORTED_NETWORKS.map((net) => (
            <Pressable
              key={net}
              onPress={() => {
                setNetwork(net);
                resetOrderKey();
              }}
              style={[styles.chip, network === net && styles.chipActive]}
            >
              <Text style={[styles.chipText, network === net && styles.chipTextActive]}>{net}</Text>
            </Pressable>
          ))}
        </View>

        <Text style={styles.label}>Recipient Phone</Text>
        <FintechInput
          value={phone}
          onChangeText={(value) => {
            setPhone(value);
            resetOrderKey();
          }}
          keyboardType="phone-pad"
          placeholder="0803 456 7891"
        />
        {detected ? <Text style={styles.helper}>Detected prefix: {detected}</Text> : null}

        <Text style={styles.label}>Amount (NGN)</Text>
        <FintechInput
          value={amount}
          onChangeText={(value) => {
            setAmount(value);
            resetOrderKey();
          }}
          keyboardType="numeric"
          placeholder="1000"
        />
        <View style={styles.quickAmountRow}>
          {QUICK_AIRTIME_AMOUNTS.map((preset) => {
            const isSelected = parsedAmountNumber === preset;
            return (
              <Pressable
                key={preset}
                onPress={() => {
                  setAmount(String(preset));
                  resetOrderKey();
                }}
                style={[styles.chip, isSelected && styles.chipActive]}
              >
                <Text style={[styles.chipText, isSelected && styles.chipTextActive]}>
                  ₦{preset.toLocaleString('en-NG')}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {message ? (
          <View style={[styles.feedbackBox, isError ? styles.feedbackError : styles.feedbackInfo]}>
            <Text style={[styles.feedbackText, isError && styles.feedbackErrorText]}>
              {message}
            </Text>
          </View>
        ) : null}

        <Pressable
          style={[styles.primaryBtn, (submitting || isLoading) && styles.disabledControl]}
          disabled={submitting || isLoading}
          onPress={handleSubmit}
        >
          {submitting || isLoading ? (
            <ButtonLoadingContent label="Loading..." />
          ) : (
            <Text style={styles.primaryBtnText}>Submit Airtime Order (Demo)</Text>
          )}
        </Pressable>

        {receipt ? (
          <View style={styles.receiptCard}>
            <View style={styles.receiptHeader}>
              <Text style={styles.receiptTitle}>DEMO Purchase Receipt</Text>
              <View style={styles.demoBadge}>
                <Text style={styles.demoBadgeText}>DEMO · SIMULATED</Text>
              </View>
            </View>
            <Text style={styles.receiptNotice}>
              Simulated demo record only. No live VTU API request was made and no actual airtime was delivered.
            </Text>

            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Network</Text>
              <Text style={styles.receiptVal}>{receipt.network}</Text>
            </View>
            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Recipient Phone</Text>
              <Text style={styles.receiptValMono}>{receipt.phone}</Text>
            </View>
            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Airtime Amount</Text>
              <Text style={styles.receiptValMono}>{formatKobo(receipt.amountKobo)}</Text>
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
              <Text style={styles.secondaryBtnText}>Start New Demo Order</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </ScrollView>
  );
}

function LaravelBuyAirtimeScreen() {
  const { colors } = useAppTheme();
  const { user, wallet, refreshLaravelWalletData } = useMobileAuth();
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>();
  const route = useRoute<RouteProp<MainStackParamList, 'BuyAirtime'>>();
  const refreshSessionRef = useRef(refreshLaravelWalletData);
  refreshSessionRef.current = refreshLaravelWalletData;
  const [networks, setNetworks] = useState<LaravelAirtimeNetwork[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState('');
  const [catalogNotice, setCatalogNotice] = useState('');
  const [sandboxPurchasesAvailable, setSandboxPurchasesAvailable] = useState(false);
  const [network, setNetwork] = useState<NetworkId>(route.params?.prefillNetwork ?? 'MTN');
  const [shareReceiptData, setShareReceiptData] = useState<ShareableReceiptInput | null>(null);
  const [phone, setPhone] = useState(route.params?.prefillPhone || user?.phone || '');
  const [amount, setAmount] = useState(
    route.params?.prefillAmountNaira && route.params.prefillAmountNaira >= 50
      ? String(Math.round(route.params.prefillAmountNaira))
      : '1000'
  );
  const [airtimePinModalOpen, setAirtimePinModalOpen] = useState(false);
  const [pendingAirtimeOrder, setPendingAirtimeOrder] = useState<{
    network: NetworkId;
    phone: string;
    amount: number;
    rechargeType: 'VTU' | 'Share & Sell' | 'Awuf4U Bonus';
  } | null>(null);
  const [transactionPin, setTransactionPin] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => createIdempotencyKey('air'));
  const [receipt, setReceipt] = useState<LaravelVtuPurchaseReceipt | null>(null);
  const [receiptIsError, setReceiptIsError] = useState(false);
  const [purchaseMessage, setPurchaseMessage] = useState('');
  const [purchaseIsError, setPurchaseIsError] = useState(false);
  const [purchaseLocked, setPurchaseLocked] = useState(false);
  const [pendingReference, setPendingReference] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const inFlightRef = useRef(false);
  const catalogRequestRef = useRef(0);
  const hasAutoSelectedInitialNetworkRef = useRef(false);

  const availableNetworks = useMemo(() => networks.map((entry) => entry.network), [networks]);
  const selectedNetwork = networks.find((entry) => entry.network === network) ?? null;
  const detectedNetwork = detectNigerianNetwork(phone);
  const enteredAmount = amount.trim() === '' ? Number.NaN : Number(amount);
  const amountKobo =
    Number.isFinite(enteredAmount) &&
    enteredAmount > 0 &&
    Math.round(enteredAmount * 100) / 100 === enteredAmount
      ? nairaToKobo(enteredAmount)
      : null;
  const totalRequiredKobo =
    amountKobo !== null && selectedNetwork ? amountKobo + selectedNetwork.feeKobo : null;
  const isInsufficientBalance =
    wallet !== null &&
    totalRequiredKobo !== null &&
    totalRequiredKobo > wallet.availableBalanceKobo;

  const loadCatalog = useCallback(async () => {
    const requestId = catalogRequestRef.current + 1;
    catalogRequestRef.current = requestId;
    setCatalogLoading(true);
    setCatalogError('');
    setCatalogNotice('');
    setSandboxPurchasesAvailable(false);

    const response = await mobileApiRequest<Record<string, unknown>>(
      `${LARAVEL_API_ROUTES.VTU.PRODUCTS}?service=airtime`,
      { method: 'GET', timeoutMs: 15000, cacheTtlMs: 45000 }
    );
    if (catalogRequestRef.current !== requestId) return;

    if (!response.success || !response.data) {
      setNetworks([]);
      setCatalogError(response.message || 'Unable to load supported networks right now.');
      setCatalogLoading(false);
      if (response.statusCode === 401 || response.statusCode === 403) {
        const session = await refreshSessionRef.current();
        if (catalogRequestRef.current === requestId && session.error) {
          setCatalogError(session.error);
        }
      }
      return;
    }

    const catalog = parseLaravelAirtimeCatalog(response.data);
    setNetworks(catalog.networks);
    setSandboxPurchasesAvailable(catalog.networks.length > 0);
    setCatalogNotice(catalog.networks.length > 0 ? catalog.error || '' : '');
    setCatalogError(
      catalog.networks.length === 0
        ? catalog.error || 'No airtime networks are currently available.'
        : ''
    );
    setCatalogLoading(false);
  }, []);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  useEffect(() => {
    if (availableNetworks.length === 0) return;
    if (!availableNetworks.includes(network)) {
      setNetwork(availableNetworks[0]);
    }
  }, [availableNetworks, network]);

  const resetOrderState = () => {
    if (inFlightRef.current || purchaseLocked) return;
    setReceipt(null);
    setReceiptIsError(false);
    setPurchaseMessage('');
    setPurchaseIsError(false);
    setPurchaseLocked(false);
    setPendingReference(null);
    setIdempotencyKey(createIdempotencyKey('air'));
  };

  const submitAirtimeOrder = async (
    order: { network: NetworkId; phone: string; amount: number },
    sameRequestRetry = false
  ) => {
    if (inFlightRef.current || (purchaseLocked && !sameRequestRetry) || submitting) return;
    if (!sandboxPurchasesAvailable) {
      setPurchaseIsError(true);
      setPurchaseMessage('No active airtime networks are currently available. Please try again later.');
      return;
    }
    if (!user?.transactionPinSet) {
      const msg = 'Set your 4-digit transaction PIN in Security Settings before buying airtime.';
      setPurchaseIsError(true);
      setPurchaseMessage(msg);
      mobileNotify.error(msg);
      return;
    }
    if (!/^\d{4}$/.test(transactionPin.trim())) {
      const msg = 'Enter your 4-digit transaction PIN before confirming this airtime purchase.';
      setPurchaseIsError(true);
      setPurchaseMessage(msg);
      mobileNotify.error(msg);
      return;
    }

    const normalizedPhone = normalizeNigerianPhone(order.phone);
    inFlightRef.current = true;
    setSubmitting(true);
    setPurchaseMessage('');
    setPurchaseIsError(false);
    try {
      const cleanPin = transactionPin.trim();
      const response = await mobileApiRequest<Record<string, unknown>>(
        LARAVEL_API_ROUTES.VTU.BUY_AIRTIME,
        {
          method: 'POST',
          body: JSON.stringify({
            network: order.network,
            phone: normalizedPhone,
            amount: order.amount,
            transaction_pin: cleanPin,
          }),
          idempotencyKey,
          timeoutMs: 35000,
        }
      );

      const orderPayload = response.success ? response.data : response.errorData;
      const orderRecord = isRecord(orderPayload) ? orderPayload.order : null;
      const refunded = isRecord(orderPayload) && orderPayload.refunded === true;
      const reversalReference =
        isRecord(orderPayload) && typeof orderPayload.reversal_reference === 'string'
          ? orderPayload.reversal_reference
          : null;
      const parsedReceipt = parseLaravelVtuPurchaseReceipt(
        { order: orderRecord, refunded, reversal_reference: reversalReference },
        refunded,
        reversalReference
      );

      if (parsedReceipt) {
        setReceipt(parsedReceipt);
        const normalizedStatus = parsedReceipt.status.toLowerCase();
        const isPending = ['pending', 'processing', 'queued', 'initiated'].includes(
          normalizedStatus
        );
        const isFailed = ['failed', 'refunded', 'reversed', 'cancelled', 'canceled'].includes(
          normalizedStatus
        );
        setReceiptIsError(!response.success || isFailed);
        setPurchaseMessage(
          isPending
            ? 'Order is still processing. Check its status before starting a new order.'
            : response.success
              ? ''
              : response.message || 'The airtime order failed.'
        );
        setPurchaseIsError(!response.success || isFailed);
        setPurchaseLocked(isPending);
        setPendingReference(isPending ? parsedReceipt.reference : null);
        void refreshLaravelWalletData();
        if (isPending) {
          mobileNotify.warning(
            'Your airtime order is still processing. Check its status before starting another order.',
            { title: 'Pending Transaction' }
          );
        } else if (response.success && !isFailed) {
          mobileNotify.success(
            `Airtime purchase completed (${parsedReceipt.reference}).`,
            { title: 'Airtime Purchase Successful' }
          );
        } else {
          mobileNotify.error(response.message || 'The airtime order failed.');
        }
        return;
      }

      if (response.statusCode === 401 || response.statusCode === 403) {
        const session = await refreshLaravelWalletData();
        setPurchaseLocked(false);
        setPurchaseIsError(true);
        setPurchaseMessage(
          session.error || response.message || 'Your session expired. Please sign in again.'
        );
        return;
      }

      const knownRejection =
        response.statusCode !== undefined &&
        response.statusCode >= 400 &&
        response.statusCode < 500 &&
        response.statusCode !== 408 &&
        response.statusCode !== 409 &&
        response.statusCode !== 429;
      setPurchaseLocked(!knownRejection);
      setPendingReference(null);
      setPurchaseIsError(true);
      setPurchaseMessage(
        response.message ||
          'The order outcome could not be confirmed. Retry only with the same request key.'
      );
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const reviewAndSubmit = () => {
    if (inFlightRef.current || purchaseLocked || submitting) return;
    if (!selectedNetwork) {
      setPurchaseIsError(true);
      setPurchaseMessage('Select an available network before continuing.');
      return;
    }

    const parsed = airtimeSchema.safeParse({
      network,
      phone,
      amount: enteredAmount,
      rechargeType: 'VTU',
    });
    if (!parsed.success) {
      setPurchaseIsError(true);
      setPurchaseMessage(parsed.error.issues[0]?.message || 'Check the number and amount.');
      return;
    }
    if (Math.round(parsed.data.amount * 100) / 100 !== parsed.data.amount) {
      setPurchaseIsError(true);
      setPurchaseMessage('Airtime amounts can include at most 2 decimal places.');
      return;
    }

    const requestedAmountKobo = nairaToKobo(parsed.data.amount);
    if (
      requestedAmountKobo < selectedNetwork.minAmountKobo ||
      requestedAmountKobo > selectedNetwork.maxAmountKobo
    ) {
      setPurchaseIsError(true);
      setPurchaseMessage(
        `Enter an amount between ${formatKobo(selectedNetwork.minAmountKobo)} and ${formatKobo(selectedNetwork.maxAmountKobo)}.`
      );
      return;
    }
    if (!sandboxPurchasesAvailable) {
      setPurchaseIsError(true);
      setPurchaseMessage('No active airtime networks are currently available. Please try again later.');
      return;
    }
    if (!user?.transactionPinSet) {
      const msg = 'Set your 4-digit transaction PIN in Security Settings before buying airtime.';
      setPurchaseIsError(true);
      setPurchaseMessage(msg);
      mobileNotify.error(msg);
      return;
    }

    const normalizedPhone = normalizeNigerianPhone(parsed.data.phone);
    const totalChargeKobo = requestedAmountKobo + selectedNetwork.feeKobo;
    if (wallet && totalChargeKobo > wallet.availableBalanceKobo) {
      setPurchaseIsError(true);
      setPurchaseMessage(
        `Insufficient wallet balance. Required ${formatKobo(totalChargeKobo)}, available ${formatKobo(wallet.availableBalanceKobo)}.`
      );
      return;
    }

    setPurchaseMessage('');
    setPurchaseIsError(false);
    setTransactionPin('');
    setPendingAirtimeOrder({
      ...parsed.data,
      phone: normalizedPhone,
    });
    setAirtimePinModalOpen(true);
  };

  const retrySameOrder = () => {
    const parsed = airtimeSchema.safeParse({
      network,
      phone,
      amount: enteredAmount,
      rechargeType: 'VTU',
    });
    if (!parsed.success) {
      setPurchaseIsError(true);
      setPurchaseMessage(parsed.error.issues[0]?.message || 'The original order details are invalid.');
      return;
    }
    void submitAirtimeOrder(parsed.data, true);
  };

  const checkPendingOrder = async () => {
    if (!pendingReference || checkingStatus) return;
    setCheckingStatus(true);
    setPurchaseMessage('');
    const response = await mobileApiRequest<Record<string, unknown>>(
      LARAVEL_API_ROUTES.VTU.ORDER_DETAIL(encodeURIComponent(pendingReference)),
      { method: 'GET', timeoutMs: 15000 }
    );
    if (!response.success || !response.data) {
      setPurchaseIsError(true);
      setPurchaseMessage(response.message || 'Unable to retrieve the latest order status.');
      if (response.statusCode === 401 || response.statusCode === 403) {
        const session = await refreshLaravelWalletData();
        if (session.error) setPurchaseMessage(session.error);
      }
      setCheckingStatus(false);
      return;
    }

    const parsedReceipt = parseLaravelVtuPurchaseReceipt(response.data);
    if (!parsedReceipt) {
      setPurchaseIsError(true);
      setPurchaseMessage('Unable to verify order status right now. Please try again.');
      setCheckingStatus(false);
      return;
    }
    setReceipt(parsedReceipt);
    const normalizedStatus = parsedReceipt.status.toLowerCase();
    const isPending = ['pending', 'processing', 'queued', 'initiated'].includes(
      normalizedStatus
    );
    const isFailed = ['failed', 'refunded', 'reversed', 'cancelled', 'canceled'].includes(
      normalizedStatus
    );
    setPurchaseLocked(isPending);
    setPendingReference(isPending ? parsedReceipt.reference : null);
    setReceiptIsError(isFailed);
    setPurchaseIsError(isFailed);
    setPurchaseMessage(
      isPending
        ? 'Order is still processing. Please wait before starting a new order.'
        : ''
    );
    if (!isPending) void refreshLaravelWalletData();
    setCheckingStatus(false);
  };

  const startNewOrder = () => {
    resetOrderState();
  };

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.walletBanner}>
        <Text style={styles.walletBannerLabel}>Available Wallet Balance</Text>
        <Text style={styles.walletBannerValue}>
          {wallet ? formatKobo(wallet.availableBalanceKobo) : 'Unavailable'}
        </Text>
      </View>

      {!catalogLoading && networks.length === 0 ? (
        <View style={styles.sandboxNotice}>
          <Text style={styles.sandboxNoticeTitle}>Airtime unavailable</Text>
          <Text style={styles.sandboxNoticeText}>
            No active airtime networks are currently available. Please tap Refresh or try again later.
          </Text>
        </View>
      ) : null}

      <View style={[styles.formCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <View style={styles.catalogHeader}>
          <Text style={[styles.labelFirst, { color: colors.textPrimary }]}>Supported networks</Text>
          <Pressable
            disabled={catalogLoading || purchaseLocked || submitting}
            onPress={() => void loadCatalog()}
            style={styles.refreshButton}
          >
            <Text style={styles.refreshButtonText}>
              {catalogLoading ? 'Loading…' : 'Refresh'}
            </Text>
          </Pressable>
        </View>

        {catalogLoading ? (
          <View style={styles.loadingBox}>
            <LoadingSpinner size="inline" color={THEME.colors.electricBlue} label="Loading..." />
            <Text style={styles.emptyPlanText}>Loading...</Text>
          </View>
        ) : null}

        {catalogError ? (
          <View style={[styles.feedbackBox, styles.feedbackError]}>
            <Text style={[styles.feedbackText, styles.feedbackErrorText]}>{catalogError}</Text>
            <Pressable onPress={() => void loadCatalog()} style={styles.inlineRetryButton}>
              <Text style={styles.refreshButtonText}>Try again</Text>
            </Pressable>
          </View>
        ) : null}

        {catalogNotice ? (
          <View style={[styles.feedbackBox, styles.feedbackInfo]}>
            <Text style={styles.feedbackText}>{catalogNotice}</Text>
          </View>
        ) : null}

        {!catalogLoading && networks.length > 0 ? (
          <>
            <Text style={styles.sectionMiniTitle}>SELECT NETWORK</Text>
            <View style={styles.networkGridRow}>
              {networks.map((entry) => {
                const active = network === entry.network;
                return (
                  <Pressable
                    key={entry.network}
                    disabled={purchaseLocked || submitting}
                    onPress={() => {
                      if (inFlightRef.current || purchaseLocked || submitting) return;
                      setNetwork(entry.network);
                      resetOrderState();
                    }}
                    style={[
                      styles.networkSquareTile,
                      active && styles.networkSquareTileActive,
                      (purchaseLocked || submitting) && styles.disabledControl,
                    ]}
                  >
                    {active ? <View style={styles.selectedAmberDot} /> : null}
                    <NetworkLogoBadge network={entry.network} />
                    <Text
                      style={[
                        styles.networkSquareLabel,
                        active && styles.networkSquareLabelActive,
                      ]}
                      numberOfLines={1}
                    >
                      {entry.network}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <SavedBeneficiariesBar
              service="airtime"
              currentRecipient={phone}
              currentNetwork={network}
              onSelect={(ben) => {
                if (inFlightRef.current || purchaseLocked || submitting) return;
                setPhone(ben.recipient);
                if (
                  ben.network &&
                  availableNetworks.includes(ben.network as NetworkId)
                ) {
                  setNetwork(ben.network as NetworkId);
                }
                resetOrderState();
              }}
            />

            <Text style={styles.label}>Recipient phone</Text>
            <View style={styles.phoneInputRow}>
              <View style={{ flex: 1 }}>
                <FintechInput
                  value={phone}
                  editable={!purchaseLocked && !submitting}
                  onChangeText={(value) => {
                    if (inFlightRef.current || purchaseLocked || submitting) return;
                    setPhone(value);
                    const autoNet = detectNigerianNetwork(value);
                    if (autoNet && availableNetworks.includes(autoNet)) {
                      setNetwork(autoNet);
                    }
                    resetOrderState();
                  }}
                  keyboardType="phone-pad"
                  placeholder="0803 456 7891"
                />
              </View>
              <MobileContactPickerButton
                disabled={purchaseLocked || submitting}
                onSelectPhone={(pickedPhone) => {
                  setPhone(pickedPhone);
                  const autoNet = detectNigerianNetwork(pickedPhone);
                  if (autoNet && availableNetworks.includes(autoNet)) {
                    setNetwork(autoNet);
                  }
                  resetOrderState();
                }}
              />
            </View>
            {detectedNetwork ? (
              <View style={styles.helperRow}>
                <Text style={styles.identifiedText}>
                  Identified Network: {detectedNetwork} ✓
                </Text>
                <Text style={styles.portedNote}>Ignore warning for Ported Numbers</Text>
              </View>
            ) : null}

            <Text style={styles.label}>Amount (NGN)</Text>
            <FintechInput
              value={amount}
              editable={!purchaseLocked && !submitting}
              onChangeText={(value) => {
                if (inFlightRef.current || purchaseLocked || submitting) return;
                setAmount(value);
                resetOrderState();
              }}
              keyboardType="decimal-pad"
              placeholder="1000"
            />

            {selectedNetwork ? (
              <Text style={styles.helper}>
                Range: {formatKobo(selectedNetwork.minAmountKobo)} –{' '}
                {formatKobo(selectedNetwork.maxAmountKobo)}
              </Text>
            ) : null}

            <View style={styles.quickAmountRow}>
              {AIRTIME_QUICK_AMOUNTS.map((preset) => (
                <Pressable
                  key={preset}
                  disabled={purchaseLocked || submitting}
                  onPress={() => {
                    if (inFlightRef.current || purchaseLocked || submitting) return;
                    setAmount(String(preset));
                    resetOrderState();
                  }}
                  style={[
                    styles.chip,
                    enteredAmount === preset && styles.chipActive,
                    (purchaseLocked || submitting) && styles.disabledControl,
                  ]}
                >
                  <Text
                    style={[
                      styles.chipText,
                      enteredAmount === preset && styles.chipTextActive,
                    ]}
                  >
                    ₦{preset.toLocaleString('en-NG')}
                  </Text>
                </Pressable>
              ))}
            </View>

            {!user?.transactionPinSet ? (
              <View style={[styles.feedbackBox, styles.feedbackError]}>
                <Text style={[styles.feedbackText, styles.feedbackErrorText]}>
                  You must set a 4-digit Transaction PIN before buying airtime.
                </Text>
                <Pressable
                  style={[styles.secondaryBtn, { marginTop: 8 }]}
                  onPress={() => navigation.navigate('SecuritySettings')}
                >
                  <Text style={styles.secondaryBtnText}>Set 4-Digit PIN</Text>
                </Pressable>
              </View>
            ) : null}

            <MobilePinAuthorizeModal
              visible={airtimePinModalOpen}
              onClose={() => setAirtimePinModalOpen(false)}
              title="Confirm Airtime Payment"
              amountLabel={
                selectedNetwork && amountKobo !== null
                  ? formatKobo(amountKobo + selectedNetwork.feeKobo)
                  : '₦0.00'
              }
              summaryText={`${selectedNetwork?.network || network} Airtime · ${pendingAirtimeOrder?.phone || ''}`}
              pin={transactionPin}
              onChangePin={setTransactionPin}
              submitting={submitting}
              warning={
                detectedNetwork && detectedNetwork !== (selectedNetwork?.network || network)
                  ? `⚠️ ${pendingAirtimeOrder?.phone || phone} looks like ${detectedNetwork}, but ${selectedNetwork?.network || network} is selected. Continue only if ported.`
                  : null
              }
              onConfirm={() => {
                if (!pendingAirtimeOrder) return;
                setAirtimePinModalOpen(false);
                void submitAirtimeOrder(pendingAirtimeOrder);
              }}
            />

            {selectedNetwork ? (
              <View style={styles.summaryCard}>
                <Text style={styles.summaryTitle}>Purchase summary</Text>
                <View style={styles.receiptRow}>
                  <Text style={styles.receiptKey}>Network</Text>
                  <Text style={styles.receiptVal}>{selectedNetwork.network}</Text>
                </View>
                <View style={styles.receiptRow}>
                  <Text style={styles.receiptKey}>Recipient</Text>
                  <Text style={styles.receiptValMono}>{phone || 'Enter a phone number'}</Text>
                </View>
                <View style={styles.receiptRow}>
                  <Text style={styles.receiptKey}>Recharge type</Text>
                  <Text style={styles.receiptVal}>VTU</Text>
                </View>
                <View style={styles.receiptRow}>
                  <Text style={styles.receiptKey}>Airtime amount</Text>
                  <Text style={styles.receiptValMono}>
                    {amountKobo === null ? 'Enter a valid amount' : formatKobo(amountKobo)}
                  </Text>
                </View>
                <View style={styles.receiptRow}>
                  <Text style={styles.receiptKey}>Network fee</Text>
                  <Text style={styles.receiptValMono}>{formatKobo(selectedNetwork.feeKobo)}</Text>
                </View>
                <View style={styles.receiptRow}>
                  <Text style={styles.receiptKey}>Current total</Text>
                  <Text style={styles.receiptValMono}>
                    {amountKobo === null
                      ? 'Unavailable'
                      : formatKobo(amountKobo + selectedNetwork.feeKobo)}
                  </Text>
                </View>
                {wallet && amountKobo !== null ? (
                  wallet.availableBalanceKobo < amountKobo + selectedNetwork.feeKobo ? (
                    <View style={[styles.receiptRow, styles.receiptRowLast]}>
                      <Text style={[styles.receiptKey, { color: '#DC2626', fontWeight: '600' }]}>
                        Insufficient balance
                      </Text>
                      <Pressable
                        onPress={() => navigation.navigate('MainTabs', { screen: 'Wallet' })}
                        hitSlop={8}
                      >
                        <Text style={{ fontSize: 13, fontWeight: '600', color: '#0B3CFF' }}>
                          Fund Wallet
                        </Text>
                      </Pressable>
                    </View>
                  ) : (
                    <View style={[styles.receiptRow, styles.receiptRowLast]}>
                      <Text style={styles.receiptKey}>Balance after</Text>
                      <Text style={styles.receiptValMono}>
                        {formatKobo(
                          wallet.availableBalanceKobo - (amountKobo + selectedNetwork.feeKobo)
                        )}
                      </Text>
                    </View>
                  )
                ) : null}
              </View>
            ) : null}
            {isInsufficientBalance && wallet && totalRequiredKobo !== null ? (
              <View style={[styles.feedbackBox, styles.feedbackError]}>
                <Text style={[styles.feedbackText, styles.feedbackErrorText]}>
                  Insufficient wallet balance: required {formatKobo(totalRequiredKobo)}, available{' '}
                  {formatKobo(wallet.availableBalanceKobo)}.
                </Text>
              </View>
            ) : null}
          </>
        ) : null}

        {purchaseMessage ? (
          <View
            style={[
              styles.feedbackBox,
              purchaseIsError ? styles.feedbackError : styles.feedbackInfo,
            ]}
          >
            <Text
              style={[
                styles.feedbackText,
                purchaseIsError && styles.feedbackErrorText,
              ]}
            >
              {purchaseMessage}
            </Text>
          </View>
        ) : null}

        {purchaseLocked && !pendingReference ? (
          <Pressable
            disabled={submitting}
            style={[styles.primaryBtn, submitting && styles.disabledControl]}
            onPress={retrySameOrder}
          >
            {submitting ? (
              <ButtonLoadingContent label="Loading..." />
            ) : (
              <Text style={styles.primaryBtnText}>Retry same request safely</Text>
            )}
          </Pressable>
        ) : null}

        {purchaseLocked && pendingReference ? (
          <Pressable
            disabled={checkingStatus}
            style={[styles.primaryBtn, checkingStatus && styles.disabledControl]}
            onPress={() => void checkPendingOrder()}
          >
            {checkingStatus ? (
              <ButtonLoadingContent label="Verifying..." />
            ) : (
              <Text style={styles.primaryBtnText}>Check order status</Text>
            )}
          </Pressable>
        ) : null}

        {!purchaseLocked && !receipt ? (
          <Pressable
            disabled={
              !selectedNetwork || !sandboxPurchasesAvailable || submitting || isInsufficientBalance
            }
            style={[
              styles.primaryBtn,
              (!selectedNetwork ||
                !sandboxPurchasesAvailable ||
                submitting ||
                isInsufficientBalance) &&
                styles.disabledControl,
            ]}
            onPress={reviewAndSubmit}
          >
            {submitting ? (
              <ButtonLoadingContent label="Loading..." />
            ) : (
              <Text style={styles.primaryBtnText}>
                {selectedNetwork && sandboxPurchasesAvailable ? 'Review airtime purchase' : 'Airtime unavailable'}
              </Text>
            )}
          </Pressable>
        ) : null}

        {receipt ? (
          <View style={styles.receiptCard}>
            <View style={styles.opayReceiptTop}>
              <StatusBadge status={receipt.status} />
              <Text style={styles.opayReceiptAmount}>
                {formatKobo(receipt.totalChargedKobo)}
              </Text>
              <Text style={styles.opayReceiptPlan} numberOfLines={1}>
                {receipt.network} · Airtime Top-up
              </Text>
            </View>
            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Recipient</Text>
              <Text style={styles.receiptValMono}>{receipt.recipient}</Text>
            </View>
            {receipt.feeKobo > 0 ? (
              <View style={styles.receiptRow}>
                <Text style={styles.receiptKey}>Fee</Text>
                <Text style={styles.receiptValMono}>{formatKobo(receipt.feeKobo)}</Text>
              </View>
            ) : null}
            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Reference</Text>
              <Text style={styles.receiptValMono}>{receipt.reference}</Text>
            </View>
            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Date</Text>
              <Text style={styles.receiptVal}>{formatPurchaseDate(receipt.createdAt)}</Text>
            </View>
            {receipt.refunded ? (
              <View style={styles.receiptRow}>
                <Text style={styles.receiptKey}>Refund</Text>
                <Text style={styles.receiptValSuccess}>
                  Refunded{receipt.reversalReference ? ` · ${receipt.reversalReference}` : ''}
                </Text>
              </View>
            ) : null}
            {receiptIsError && !purchaseMessage ? (
              <Text style={styles.feedbackErrorText}>This order could not be completed.</Text>
            ) : null}
            <View style={styles.opayActionRow}>
              <Pressable
                style={[styles.secondaryBtn, styles.opayActionBtn]}
                onPress={() =>
                  setShareReceiptData({
                    reference: receipt.reference,
                    service: 'Airtime',
                    productName: receipt.productName,
                    networkOrProvider: receipt.network,
                    recipient: receipt.recipient,
                    amountNaira: koboToNaira(receipt.amountKobo),
                    feeNaira: koboToNaira(receipt.feeKobo),
                    totalNaira: koboToNaira(receipt.totalChargedKobo),
                    status: receipt.status,
                    createdAt: receipt.createdAt,
                  })
                }
              >
                <Text style={styles.secondaryBtnText}>Share Receipt</Text>
              </Pressable>
              {!purchaseLocked ? (
                <Pressable
                  style={[styles.primaryBtn, styles.opayActionBtn, { marginTop: 10 }]}
                  onPress={startNewOrder}
                >
                  <Text style={styles.primaryBtnText}>New Order</Text>
                </Pressable>
              ) : null}
            </View>
            <ReceiptShareModal
              visible={Boolean(shareReceiptData)}
              receipt={shareReceiptData}
              onClose={() => setShareReceiptData(null)}
            />
            <Pressable
              style={styles.opayReportLink}
              onPress={() => {
                const lower = receipt.status.toLowerCase();
                navigation.navigate('Support', {
                  prefillRef: receipt.reference,
                  prefillCategory:
                    lower === 'failed' || lower === 'reversed'
                      ? 'Failed Transaction'
                      : lower === 'pending'
                        ? 'Delayed Delivery'
                        : 'General Enquiry',
                  prefillSubject: `Issue with Airtime Order (${receipt.reference})`,
                  prefillDescription: `Reporting ${receipt.productName} (${receipt.recipient}, ${formatKobo(receipt.totalChargedKobo)}, status: ${receipt.status}) with ref ${receipt.reference}. Please assist.`,
                });
              }}
            >
              <Text style={styles.reportBtnText}>Report an issue with this order</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </ScrollView>
  );
}

export function BuyAirtimeScreen() {
  const { isDemoMode } = useMobileAuth();
  return isDemoMode ? <DemoBuyAirtimeScreen /> : <LaravelBuyAirtimeScreen />;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.colors.background },
  content: { padding: THEME.spacing.md, paddingBottom: 32 },
  formCard: {
    backgroundColor: THEME.colors.white,
    borderRadius: THEME.radius.lg,
    padding: 18,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    ...THEME.shadows.card,
  },
  sandboxNotice: {
    backgroundColor: THEME.colors.softBlue,
    borderColor: THEME.colors.electricBlue,
    borderWidth: 1,
    borderRadius: THEME.radius.md,
    padding: 12,
    marginBottom: 12,
  },
  sandboxNoticeTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
    marginBottom: 4,
  },
  sandboxNoticeText: {
    fontFamily: THEME.fonts.regular,
    fontSize: 11,
    lineHeight: 16,
    color: THEME.colors.secondaryText,
  },
  catalogHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  refreshButton: {
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  refreshButtonText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    fontWeight: '600',
    color: THEME.colors.electricBlue,
  },
  inlineRetryButton: {
    alignSelf: 'flex-start',
    marginTop: 6,
  },
  loadingBox: {
    minHeight: 68,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  disabledControl: {
    opacity: 0.55,
  },
  planDetails: {
    flex: 1,
    paddingRight: 10,
  },
  summaryCard: {
    marginTop: 12,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.background,
    padding: 12,
  },
  summaryTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
    marginBottom: 4,
  },
  labelFirst: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
    marginBottom: 8,
  },
  label: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
    marginTop: 16,
    marginBottom: 8,
  },
  chipRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  quickAmountRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 10 },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.background,
  },
  chipActive: {
    borderColor: THEME.colors.electricBlue,
    backgroundColor: THEME.colors.softBlue,
  },
  chipText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13,
    fontWeight: '600',
    color: THEME.colors.secondaryText,
  },
  chipTextActive: {
    color: THEME.colors.electricBlue,
  },
  helper: {
    fontFamily: THEME.fonts.medium,
    fontSize: 11,
    color: THEME.colors.violet,
    marginTop: 6,
  },
  helperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 6,
  },
  switchLink: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 11,
    color: THEME.colors.electricBlue,
    textDecorationLine: 'underline',
  },
  emptyPlanBox: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: THEME.colors.border,
    borderRadius: THEME.radius.md,
    padding: 14,
    backgroundColor: THEME.colors.background,
  },
  emptyPlanText: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
    color: THEME.colors.secondaryText,
    lineHeight: 17,
  },
  planCard: {
    backgroundColor: THEME.colors.white,
    padding: 14,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    marginBottom: 8,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  planCardActive: {
    borderColor: THEME.colors.electricBlue,
    backgroundColor: THEME.colors.softBlue,
  },
  planName: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
  },
  planMeta: {
    fontFamily: THEME.fonts.medium,
    fontSize: 11,
    color: THEME.colors.secondaryText,
    marginTop: 2,
  },
  planPrice: {
    fontFamily: THEME.fonts.mono,
    fontSize: 15,
    fontWeight: '700',
    color: THEME.colors.electricBlue,
  },
  feedbackBox: {
    marginTop: 14,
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
    marginTop: 18,
    ...THEME.shadows.primaryButton,
  },
  primaryBtnText: {
    fontFamily: THEME.fonts.bold,
    color: THEME.colors.white,
    fontWeight: '700',
    fontSize: 14,
  },
  walletBanner: {
    backgroundColor: THEME.colors.deepNavy,
    borderRadius: THEME.radius.lg,
    paddingHorizontal: 16,
    paddingVertical: 14,
    marginBottom: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  walletBannerLabel: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    color: '#CBD5E1',
  },
  walletBannerValue: {
    fontFamily: THEME.fonts.mono,
    fontSize: 16,
    fontWeight: '700',
    color: THEME.colors.white,
  },
  receiptCard: {
    marginTop: 14,
    borderRadius: THEME.radius.lg,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.background,
    padding: 12,
  },
  opayReceiptTop: {
    alignItems: 'center',
    paddingVertical: 6,
    paddingBottom: 10,
    gap: 4,
  },
  opayReceiptAmount: {
    fontFamily: THEME.fonts.mono,
    fontSize: 22,
    fontWeight: '800',
    color: THEME.colors.deepNavy,
    marginTop: 2,
  },
  opayReceiptPlan: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    fontWeight: '600',
    color: THEME.colors.secondaryText,
  },
  opayActionRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 2,
  },
  opayActionBtn: {
    flex: 1,
    paddingVertical: 10,
  },
  opayReportLink: {
    alignItems: 'center',
    paddingTop: 10,
    paddingBottom: 2,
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
  reportBtn: {
    marginTop: 10,
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: THEME.radius.md,
    backgroundColor: '#FEF2F2',
    paddingVertical: 11,
    alignItems: 'center',
  },
  reportBtnText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.danger,
  },
  identifiedText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    fontWeight: '600',
    color: THEME.colors.tealDark,
  },
  portedNote: {
    fontFamily: THEME.fonts.regular,
    fontSize: 11,
    color: THEME.colors.secondaryText,
  },
  pickerField: {
    marginTop: 4,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    borderRadius: THEME.radius.md,
    backgroundColor: THEME.colors.white,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  pickerFieldValue: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13.5,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
  },
  pickerFieldSub: {
    fontFamily: THEME.fonts.regular,
    fontSize: 11.5,
    color: THEME.colors.secondaryText,
    marginTop: 2,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: THEME.colors.white,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 16,
    maxHeight: '78%',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: THEME.colors.border,
    marginBottom: 10,
  },
  modalTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 15,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
  },
  phoneCard: {
    borderRadius: THEME.radius.lg,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.background,
    padding: 12,
    marginBottom: 4,
  },
  phoneCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  phoneInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  detectedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: THEME.colors.white,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  netDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  detectedPillText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 11,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
  },
  sectionMiniTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    color: THEME.colors.secondaryText,
    marginTop: 14,
    marginBottom: 8,
  },
  networkGridRow: {
    flexDirection: 'row',
    gap: 8,
  },
  networkSquareTile: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.white,
    paddingVertical: 11,
    paddingHorizontal: 4,
    gap: 5,
  },
  networkSquareTileActive: {
    borderColor: THEME.colors.electricBlue,
    backgroundColor: THEME.colors.softBlue,
  },
  networkBrandBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mtnOval: {
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: '#002D5A',
  },
  mtnOvalText: {
    color: '#002D5A',
    fontSize: 8.5,
    fontWeight: '900',
  },
  airtelMarkText: {
    color: '#FFFFFF',
    fontSize: 9.5,
    fontWeight: '900',
    fontStyle: 'italic',
  },
  gloRing: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  gloMarkText: {
    color: '#FFFFFF',
    fontSize: 9.5,
    fontWeight: '900',
  },
  nineRing: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: '#A3E635',
    alignItems: 'center',
    justifyContent: 'center',
  },
  nineNumText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '900',
  },
  networkBadgeCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  networkBadgeLetter: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '800',
    color: THEME.colors.white,
  },
  networkSquareLabel: {
    fontFamily: THEME.fonts.bold,
    fontSize: 11.5,
    fontWeight: '700',
    color: THEME.colors.secondaryText,
  },
  networkSquareLabelActive: {
    color: THEME.colors.deepNavy,
  },
  categoryScrollRow: {
    gap: 8,
    paddingVertical: 2,
  },
  categoryPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: THEME.colors.background,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  categoryPillActive: {
    backgroundColor: THEME.colors.electricBlue,
    borderColor: THEME.colors.electricBlue,
  },
  categoryPillText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.secondaryText,
  },
  categoryPillTextActive: {
    color: THEME.colors.white,
  },
  planGridHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  selectedPlanHint: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 11,
    fontWeight: '600',
    color: THEME.colors.electricBlue,
    maxWidth: '58%',
    marginTop: 6,
  },
  planTileGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  planTileCard: {
    position: 'relative',
    width: '48.4%',
    minHeight: 102,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.white,
    paddingVertical: 12,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  selectedAmberDot: {
    position: 'absolute',
    top: 7,
    right: 7,
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#00C2FF',
  },
  planTileCardActive: {
    borderColor: THEME.colors.electricBlue,
    backgroundColor: THEME.colors.softBlue,
  },
  planTileSize: {
    fontFamily: THEME.fonts.bold,
    fontSize: 18,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
  },
  planTileValidityPill: {
    backgroundColor: THEME.colors.background,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  planTileValidityText: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
    fontWeight: '400',
    color: THEME.colors.secondaryText,
  },
  planTileCategory: {
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
    fontWeight: '500',
    color: THEME.colors.electricBlue,
    textTransform: 'uppercase',
  },
  planTilePrice: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 15,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    color: THEME.colors.deepNavy,
    marginTop: 2,
  },
  seeAllPlansBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 10,
  },
  seeAllPlansText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12.5,
    fontWeight: '700',
    color: THEME.colors.electricBlue,
  },
});
