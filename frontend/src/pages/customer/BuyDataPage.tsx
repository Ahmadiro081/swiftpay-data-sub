import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Contact,
  Download,
  History,
  Printer,
  RotateCcw,
  SlidersHorizontal,
  Star,
} from 'lucide-react';
import { toast } from '../../services/notify';
import { LARAVEL_API_ROUTES } from '../../../../shared/constants/api';
import { useAppState } from '../../contexts/AppStateContext';
import { useGlobalLoading } from '../../contexts/LoadingContext';
import { apiRequest } from '../../services/apiClient';
import type { DataPlan, DataPlanCategory, NetworkId, Transaction } from '../../types';
import { cn } from '../../utils/cn';
import {
  createIdempotencyKey,
  detectNigerianNetwork,
  downloadDemoReceipt,
  formatKobo,
  formatNaira,
  isValidNigerianPhone,
  koboToNaira,
  nairaToKobo,
  normalizeNigerianPhone,
  pickPhoneFromDeviceContacts,
} from '../../utils/formatters';
import {
  parseLaravelVtuPurchaseReceipt,
  type LaravelVtuPurchaseReceipt,
} from '../../../../shared/constants/vtu';
import { DemoNotice, NETWORK_META, NetworkMark, ReceiptModal } from '../../components/common/BrandAndNetwork';
import { PinAuthorizeModal } from '../../components/common/PinAuthorizeModal';
import { SavedBeneficiariesBar } from '../../components/common/SavedBeneficiariesBar';
import { FavoritePlansStrip, PlanFinderCard } from '../../components/common/SmartBuyWidgets';
import { EmptyState, ErrorState, PageSkeleton } from '../../components/common/StateFeedback';
import {
  consumeOneTimePhonePrefill,
  readFavoritePlans,
  removeFavoritePlanRef,
  toggleFavoritePlanRef,
  type FavoritePlanRef,
} from '../../utils/smartBuy';
import { Badge, Card, DS_ICON_STROKE } from '../../design-system';
import { Button, FieldError, FieldLabel, Input } from '../../components/ui/primitives';

const STEPS = [
  { num: 1, label: 'Select Plan' },
  { num: 2, label: 'Review & PIN' },
  { num: 3, label: 'Confirmation' },
];

function mapLiveDataPlansResponse(payload: unknown): {
  plans: DataPlan[];
  sandboxAvailable: boolean;
} {
  const root = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const inner = root.data && typeof root.data === 'object' ? (root.data as Record<string, unknown>) : root;
  const sandboxAvailable =
    inner.sandbox_purchases_available === undefined ? true : Boolean(inner.sandbox_purchases_available);
  const list = Array.isArray(inner.plans)
    ? inner.plans
    : Array.isArray(inner.products)
    ? inner.products
    : Array.isArray(inner.data)
    ? inner.data
    : Array.isArray(inner)
    ? inner
    : [];

  const plans = list
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => {
      const customerPrice =
        typeof item.price_kobo === 'number'
          ? koboToNaira(item.price_kobo)
          : typeof item.total_price_kobo === 'number'
            ? koboToNaira(item.total_price_kobo)
            : typeof item.customer_price_kobo === 'number'
              ? koboToNaira(item.customer_price_kobo)
              : Number(item.customer_price_ngn ?? item.customerPrice ?? 0);
      const resellerPrice =
        typeof item.reseller_price_kobo === 'number'
          ? koboToNaira(item.reseller_price_kobo)
          : Number(item.reseller_price_ngn ?? customerPrice);
      const validityDays = Number(item.validity_days ?? 30);
      const validityLabel = String(
        item.validity_label ??
          item.validity ??
          (validityDays > 0 ? `${validityDays} Days` : '30 Days')
      );

      return {
        id: String(item.id ?? item.code ?? ''),
        network: String(item.network ?? 'MTN') as NetworkId,
        name: String(item.name ?? ''),
        category: String(item.category ?? 'SME') as DataPlan['category'],
        allowanceLabel: String(item.allowance_label ?? item.name ?? ''),
        sizeGb: Number(item.size_gb ?? 0),
        validityDays,
        validityLabel,
        description: String(item.description ?? ''),
        customerPrice,
        resellerPrices: {
          Standard: resellerPrice,
          Agent: resellerPrice,
          'Premium Agent': resellerPrice,
          Enterprise: resellerPrice,
        },
        active: item.is_active !== false && item.active !== false,
      };
    });

  return { plans, sandboxAvailable };
}

function mapDataReceiptToTransaction(
  receipt: LaravelVtuPurchaseReceipt,
  currentUser: ReturnType<typeof useAppState>['currentUser']
): Transaction {
  const status: Transaction['status'] =
    receipt.status === 'Successful'
      ? 'Successful'
      : receipt.status === 'Pending'
      ? 'Pending'
      : receipt.status === 'Reversed'
      ? 'Reversed'
      : 'Failed';

  return {
    id: receipt.reference,
    reference: receipt.reference,
    userId: currentUser?.id || 'live-user',
    userName: currentUser?.fullName || 'Customer',
    userRole: currentUser?.role || 'customer',
    service: 'Data',
    network: (['MTN', 'Airtel', 'Glo', '9mobile'].includes(receipt.network)
      ? receipt.network
      : 'MTN') as NetworkId,
    recipient: receipt.recipient,
    planName: receipt.productName || `${receipt.network} Data Plan`,
    amount: koboToNaira(receipt.amountKobo),
    fee: koboToNaira(receipt.feeKobo),
    totalCost: koboToNaira(receipt.totalChargedKobo),
    status,
    createdAt: receipt.createdAt || new Date().toISOString(),
    isDemo: false,
  };
}

function extractShortDataSize(name: string, allowanceLabel?: string): string {
  const source = allowanceLabel && /\d/.test(allowanceLabel) ? allowanceLabel : name;
  const match = source.match(/(\d+(?:\.\d+)?\s*(?:MB|GB|TB))/i);
  if (match) {
    return match[1].replace(/\s+/g, '').toUpperCase();
  }
  return name.slice(0, 14);
}

export function BuyDataPage() {
  const {
    state,
    currentUser,
    isLiveSession,
    executeSimulatedPurchase,
    refreshLaravelWalletBalance,
    syncLaravelWalletBalanceKobo,
  } = useAppState();
  const { withLoading } = useGlobalLoading();
  const [searchParams] = useSearchParams();

  const initialNet = (searchParams.get('network') as NetworkId) || 'MTN';
  const validInitialNet: NetworkId = ['MTN', 'Airtel', 'Glo', '9mobile'].includes(initialNet)
    ? initialNet
    : 'MTN';

  const [step, setStep] = useState<number>(1);
  const [selectedNetwork, setSelectedNetwork] = useState<NetworkId>(validInitialNet);
  const [phoneNumber, setPhoneNumber] = useState<string>(
    () => consumeOneTimePhonePrefill() || currentUser?.phone || ''
  );
  const [phoneError, setPhoneError] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [planSearch, setPlanSearch] = useState<string>('');
  const [showSmartSelector, setShowSmartSelector] = useState<boolean>(false);
  const [maxBudget, setMaxBudget] = useState<number>(6000);
  const [minSizeGb, setMinSizeGb] = useState<number>(0);
  const [validityFilter, setValidityFilter] = useState<'all' | '1' | '7' | '30'>('all');
  const [selectedPlanId, setSelectedPlanId] = useState<string>(searchParams.get('plan') || '');
  const [showAllPlans, setShowAllPlans] = useState<boolean>(false);
  const [simulatedOutcome, setSimulatedOutcome] = useState<'Successful' | 'Pending' | 'Failed'>('Successful');
  const [transactionPin, setTransactionPin] = useState<string>('');
  const [pinModalOpen, setPinModalOpen] = useState<boolean>(false);
  const [processing, setProcessing] = useState<boolean>(false);
  const [checkingStatus, setCheckingStatus] = useState<boolean>(false);
  const [completedTx, setCompletedTx] = useState<Transaction | null>(null);
  const [liveReceipt, setLiveReceipt] = useState<LaravelVtuPurchaseReceipt | null>(null);
  const [receiptOpen, setReceiptOpen] = useState<boolean>(false);
  const [livePlans, setLivePlans] = useState<DataPlan[]>([]);
  const [catalogLoading, setCatalogLoading] = useState<boolean>(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState<string>('');
  const [favoritePlans, setFavoritePlans] = useState<FavoritePlanRef[]>(() => readFavoritePlans());
  const [finderOpen, setFinderOpen] = useState<boolean>(false);

  const loadLiveCatalog = useCallback(async () => {
    if (!isLiveSession) return;
    setCatalogLoading(true);
    setCatalogError(null);
    try {
      const [plansRes] = await Promise.all([
        apiRequest<unknown>(LARAVEL_API_ROUTES.VTU.DATA_PLANS, { method: 'GET', cacheTtlMs: 45_000 }),
        refreshLaravelWalletBalance(),
      ]);
      if (!plansRes.ok || !plansRes.data) {
        setLivePlans([]);
        setCatalogError(plansRes.error || 'Unable to load data plans.');
        return;
      }
      const parsed = mapLiveDataPlansResponse(plansRes.data);
      setLivePlans(parsed.plans);
      if (parsed.plans.length === 0) {
        setCatalogError('No active data plans are currently available.');
      }
    } finally {
      setCatalogLoading(false);
    }
  }, [isLiveSession, refreshLaravelWalletBalance]);

  useEffect(() => {
    if (isLiveSession) {
      void loadLiveCatalog();
    } else {
      setLivePlans([]);
      setCatalogError(null);
    }
  }, [isLiveSession, loadLiveCatalog]);

  const detectedNetwork = useMemo(() => detectNigerianNetwork(phoneNumber), [phoneNumber]);
  const catalogSource = isLiveSession ? livePlans : state.dataPlans;

  const prefillPlanName = searchParams.get('planName')?.trim().toLowerCase() || '';
  useEffect(() => {
    if (!prefillPlanName || selectedPlanId) return;
    const match = catalogSource.find(
      (p) =>
        p.active &&
        p.network === selectedNetwork &&
        p.name.trim().toLowerCase() === prefillPlanName
    );
    if (match) {
      setSelectedPlanId(match.id);
    }
  }, [catalogSource, prefillPlanName, selectedNetwork, selectedPlanId]);

  const availableNetworks = useMemo<NetworkId[]>(() => {
    const activeNets = new Set<NetworkId>();
    for (const plan of catalogSource) {
      if (plan.active) {
        activeNets.add(plan.network);
      }
    }
    const ordered = (['MTN', 'Airtel', 'Glo', '9mobile'] as NetworkId[]).filter((n) =>
      activeNets.has(n)
    );
    return ordered.length > 0 ? ordered : ['MTN', 'Airtel', 'Glo', '9mobile'];
  }, [catalogSource]);

  useEffect(() => {
    if (!availableNetworks.includes(selectedNetwork)) {
      setSelectedNetwork(availableNetworks[0]);
      setCategoryFilter('All');
    }
  }, [availableNetworks, selectedNetwork]);

  useEffect(() => {
    if (detectedNetwork && availableNetworks.includes(detectedNetwork)) {
      setSelectedNetwork(detectedNetwork);
      setCategoryFilter('All');
    }
  }, [availableNetworks, detectedNetwork]);

  const networkPlans = useMemo(
    () =>
      catalogSource
        .filter((plan) => plan.active && plan.network === selectedNetwork)
        .sort((a, b) => a.customerPrice - b.customerPrice),
    [catalogSource, selectedNetwork]
  );

  const dynamicCategories = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const plan of networkPlans) {
      const raw = (plan.category || 'General').trim();
      const key = raw.toLowerCase();
      const existing = counts.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(key, { label: raw, count: 1 });
      }
    }
    return [
      { key: 'All', label: 'All', count: networkPlans.length },
      ...Array.from(counts.entries()).map(([key, val]) => ({
        key,
        label: val.label,
        count: val.count,
      })),
    ];
  }, [networkPlans]);

  const availablePlans = useMemo(() => {
    const q = planSearch.trim().toLowerCase();
    return networkPlans.filter((plan) => {
      if (
        categoryFilter !== 'All' &&
        (plan.category || 'General').trim().toLowerCase() !== categoryFilter.toLowerCase()
      ) {
        return false;
      }
      if (
        q !== '' &&
        !plan.name.toLowerCase().includes(q) &&
        !plan.allowanceLabel.toLowerCase().includes(q) &&
        !plan.validityLabel.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (showSmartSelector) {
        if (plan.customerPrice > maxBudget) return false;
        if (plan.sizeGb < minSizeGb) return false;
        if (validityFilter === '1' && plan.validityDays > 2) return false;
        if (validityFilter === '7' && (plan.validityDays < 3 || plan.validityDays > 14)) return false;
        if (validityFilter === '30' && plan.validityDays < 28) return false;
      }
      return true;
    });
  }, [networkPlans, categoryFilter, planSearch, showSmartSelector, maxBudget, minSizeGb, validityFilter]);

  const selectedPlan: DataPlan | undefined = useMemo(
    () => availablePlans.find((p) => p.id === selectedPlanId) ?? availablePlans[0],
    [availablePlans, selectedPlanId]
  );

  useEffect(() => {
    if (availablePlans.length === 0) {
      if (selectedPlanId !== '') setSelectedPlanId('');
      return;
    }
    if (!availablePlans.some((p) => p.id === selectedPlanId)) {
      setSelectedPlanId(availablePlans[0].id);
    }
  }, [availablePlans, selectedPlanId]);

  const serviceFee = 0;
  const totalCost = (selectedPlan?.customerPrice ?? 0) + serviceFee;
  const walletBalanceKobo = nairaToKobo(currentUser?.walletBalance ?? 0);
  const totalCostKobo = nairaToKobo(totalCost);

  const handleOpenPinConfirm = () => {
    if (!selectedPlan || processing) return;
    const cleanPhone = normalizeNigerianPhone(phoneNumber);
    if (!isValidNigerianPhone(cleanPhone)) {
      const msg = 'Enter a valid 11-digit Nigerian phone number (e.g. 0803 456 7891).';
      setPhoneError(msg);
      toast.error(msg);
      return;
    }
    setPhoneError('');
    setPhoneNumber(cleanPhone);
    setSubmitError(null);
    if (!isLiveSession) {
      void handleConfirmPurchase();
      return;
    }
    if (!currentUser?.transactionPinSet) {
      const msg = 'Set your 4-digit transaction PIN in Security Settings before making a purchase.';
      setSubmitError(msg);
      toast.error(msg);
      return;
    }
    setTransactionPin('');
    setIdempotencyKey((prev) => prev || createIdempotencyKey('web-data'));
    setPinModalOpen(true);
  };

  const handleConfirmPurchase = async () => {
    if (!selectedPlan || processing) return;
    const cleanPhone = normalizeNigerianPhone(phoneNumber);
    if (!isValidNigerianPhone(cleanPhone)) {
      const msg = 'Enter a valid 11-digit Nigerian phone number (e.g. 0803 456 7891).';
      setPhoneError(msg);
      toast.error(msg);
      return;
    }
    setPhoneError('');
    setPhoneNumber(cleanPhone);
    setSubmitError(null);
    setProcessing(true);
    try {
      let cleanPin = '';
      if (isLiveSession) {
        if (!currentUser?.transactionPinSet) {
          const msg = 'Set your 4-digit transaction PIN in Security Settings before making a purchase.';
          setSubmitError(msg);
          toast.error(msg);
          return;
        }
        cleanPin = transactionPin.trim();
        if (!/^\d{4}$/.test(cleanPin)) {
          const msg = 'Enter your 4-digit transaction PIN to authorize this purchase.';
          setSubmitError(msg);
          toast.error(msg);
          return;
        }
      }

      if (!isLiveSession) {
        const result = await withLoading('Processing data purchase...', async () => {
          await new Promise((r) => setTimeout(r, 450));
          return executeSimulatedPurchase({
            service: 'Data',
            network: selectedNetwork,
            recipient: normalizeNigerianPhone(phoneNumber),
            planName: `${selectedPlan.name} (${selectedPlan.validityLabel})`,
            amount: selectedPlan.customerPrice,
            fee: serviceFee,
            simulatedOutcome,
          });
        });

        if (!result.ok || !result.transaction) {
          toast.error(result.error || 'Could not process simulated purchase.');
          return;
        }

        setCompletedTx(result.transaction);
        setStep(3);
        if (result.transaction.status === 'Successful') {
          toast.success('Simulated data order completed (Demo Mode).');
        } else if (result.transaction.status === 'Pending') {
          toast.info('Simulated order logged as Pending provider confirmation.');
        } else {
          toast.error('Simulated failure triggered. No demo funds deducted.');
        }
        return;
      }

      if (walletBalanceKobo < totalCostKobo) {
        const msg = `Insufficient wallet balance. Required ${formatKobo(totalCostKobo)}, available ${formatKobo(walletBalanceKobo)}.`;
        setSubmitError(msg);
        toast.error(msg);
        return;
      }

      const activeKey = idempotencyKey || createIdempotencyKey('web-data');
      if (!idempotencyKey) setIdempotencyKey(activeKey);

      const res = await withLoading('Processing data purchase...', () =>
        apiRequest<{
          success?: boolean;
          message?: string;
          data?: Record<string, unknown>;
        }>(LARAVEL_API_ROUTES.VTU.BUY_DATA, {
          method: 'POST',
          idempotencyKey: activeKey,
          body: JSON.stringify({
            product_id: selectedPlan.id,
            network: selectedPlan.network,
            phone: normalizeNigerianPhone(phoneNumber),
            transaction_pin: cleanPin,
          }),
        })
      );

      const responseData = res.ok ? res.data?.data ?? res.data : res.errorData;
      const parsedReceipt = parseLaravelVtuPurchaseReceipt(responseData);

      if (parsedReceipt) {
        if (responseData && typeof responseData === 'object' && !Array.isArray(responseData)) {
          const walletObj = (responseData as Record<string, unknown>).wallet;
          if (walletObj && typeof walletObj === 'object' && !Array.isArray(walletObj)) {
            const avail = (walletObj as Record<string, unknown>).available_balance_kobo;
            if (typeof avail === 'number' && Number.isSafeInteger(avail) && avail >= 0) {
              syncLaravelWalletBalanceKobo(avail);
            }
          }
        }
        void refreshLaravelWalletBalance();
        const mappedTx = mapDataReceiptToTransaction(parsedReceipt, currentUser);
        setLiveReceipt(parsedReceipt);
        setCompletedTx(mappedTx);
        setPinModalOpen(false);
        setStep(3);
        if (mappedTx.status === 'Successful') {
          toast.success(res.data?.message || 'Data purchase completed.');
        } else if (mappedTx.status === 'Pending') {
          toast.info(res.data?.message || 'Data purchase is processing with provider.');
        } else {
          toast.error(
            res.error ||
              (parsedReceipt.refunded
                ? 'Data delivery failed and your wallet was refunded.'
                : 'Data purchase failed.')
          );
        }
        return;
      }

      const message = res.error || 'Could not complete data purchase. Please try again.';
      setSubmitError(message);
      toast.error(message);
      if (res.statusCode && res.statusCode >= 400 && res.statusCode < 500 && res.statusCode !== 409) {
        void refreshLaravelWalletBalance();
      }
    } finally {
      setProcessing(false);
    }
  };

  const handleCheckPendingStatus = async () => {
    if (!isLiveSession || !liveReceipt || checkingStatus) return;
    setCheckingStatus(true);
    try {
      const res = await apiRequest<{ success?: boolean; data?: Record<string, unknown> }>(
        LARAVEL_API_ROUTES.VTU.ORDER_DETAIL(encodeURIComponent(liveReceipt.reference)),
        { method: 'GET' }
      );
      if (!res.ok || !res.data) {
        toast.error(res.error || 'Could not check order status.');
        return;
      }
      const updated = parseLaravelVtuPurchaseReceipt(res.data.data ?? res.data);
      if (!updated) {
        toast.error('Order details returned in an unexpected format.');
        return;
      }
      setLiveReceipt(updated);
      setCompletedTx(mapDataReceiptToTransaction(updated, currentUser));
      void refreshLaravelWalletBalance();
      toast.info(`Order ${updated.reference} status: ${updated.status}`);
    } finally {
      setCheckingStatus(false);
    }
  };

  const handleResetFlow = () => {
    setStep(1);
    setSelectedPlanId('');
    setCompletedTx(null);
    setLiveReceipt(null);
    setTransactionPin('');
    setIdempotencyKey('');
    setSubmitError(null);
    setSimulatedOutcome('Successful');
  };

  const historyRoute = currentUser?.role === 'reseller' ? '/reseller/transactions' : '/dashboard/transactions';
  const visibleTilePlans = showAllPlans ? availablePlans : availablePlans.slice(0, 9);

  return (
    <div className="w-full max-w-5xl mx-auto space-y-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="text-xs text-[#6B7280] bg-white border border-[#E5E7EB] px-3 py-1.5 rounded-[12px] whitespace-nowrap">
          Balance:{' '}
          <span className="tabular-nums font-bold text-[#111827]">
            {formatNaira(currentUser?.walletBalance ?? 0)}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {catalogSource.length > 0 && (
            <button
              type="button"
              onClick={() => setFinderOpen((v) => !v)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-[12px] border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer',
                finderOpen
                  ? 'border-[#0B3CFF] bg-[#EAF0FF] text-[#0B3CFF]'
                  : 'bg-white border-[#E5E7EB] text-[#111827] hover:bg-[#F6F8FF]'
              )}
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-[#0B3CFF]" strokeWidth={DS_ICON_STROKE} />
              <span>{finderOpen ? 'Hide Plan Finder' : 'Find your plan'}</span>
            </button>
          )}
          <Link
            to={historyRoute}
            className="inline-flex items-center gap-1.5 rounded-[12px] bg-white border border-[#E5E7EB] px-3 py-1.5 text-xs font-semibold text-[#111827] hover:bg-[#F6F8FF] transition-colors whitespace-nowrap"
          >
            <History className="h-3.5 w-3.5 text-[#0B3CFF]" strokeWidth={DS_ICON_STROKE} />
            <span>History</span>
          </Link>
        </div>
      </div>

      {step !== 3 && finderOpen && catalogSource.length > 0 && (
        <PlanFinderCard
          plans={catalogSource}
          availableNetworks={availableNetworks}
          favorites={favoritePlans}
          onToggleFavorite={(planId, net) =>
            setFavoritePlans((prev) => toggleFavoritePlanRef(prev, planId, net))
          }
          onSelectPlan={(plan) => {
            setSelectedNetwork(plan.network);
            setCategoryFilter('All');
            setSelectedPlanId(plan.id);
            setFinderOpen(false);
          }}
        />
      )}

      {step !== 3 && favoritePlans.length > 0 && catalogSource.length > 0 && (
        <FavoritePlansStrip
          favorites={favoritePlans}
          plans={catalogSource}
          onRemove={(planId) =>
            setFavoritePlans((prev) => removeFavoritePlanRef(prev, planId))
          }
          onSelectPlan={(plan) => {
            setSelectedNetwork(plan.network);
            setCategoryFilter('All');
            setSelectedPlanId(plan.id);
          }}
        />
      )}

      {/* SINGLE-FORM DATA ORDER: Desktop 2/3 Form + 1/3 Sticky Review Summary */}
      {step !== 3 && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <Card className="lg:col-span-8 space-y-5">
          {!isLiveSession && (
            <DemoNotice
              compact
              title="Simulated VTU Checkout"
              message="No real money or telecom airtime is debited."
            />
          )}

          {catalogError && availablePlans.length === 0 && !catalogLoading && (
            <ErrorState
              message={catalogError}
              retrying={catalogLoading}
              onRetry={() => void loadLiveCatalog()}
            />
          )}

          {/* STEP 1. SELECT NETWORK */}
          <div className="space-y-1.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
              1. Select Network
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {availableNetworks.map((net) => {
                const active = selectedNetwork === net;
                return (
                  <button
                    key={net}
                    type="button"
                    disabled={processing || (catalogLoading && networkPlans.length === 0)}
                    onClick={() => {
                      setSelectedNetwork(net);
                      setCategoryFilter('All');
                      setSelectedPlanId('');
                      setShowAllPlans(false);
                      setSubmitError(null);
                    }}
                    className={cn(
                      'relative flex items-center justify-between gap-2 h-12 rounded-[14px] border px-3 transition-colors cursor-pointer',
                      active
                        ? 'border-[#0B3CFF] bg-[#EAF0FF]'
                        : 'border-[#E2E8F0] bg-white hover:border-[#CBD5E1] hover:bg-[#F6F8FF]'
                    )}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <NetworkMark network={net} size="md" />
                      <span
                        className={cn(
                          'text-[13px] font-semibold truncate',
                          active ? 'text-[#071633]' : 'text-[#475569]'
                        )}
                      >
                        {net}
                      </span>
                    </span>
                    {active && (
                      <span
                        className="h-2 w-2 rounded-full bg-[#00C2FF] shrink-0"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* STEP 2. RECIPIENT PHONE NUMBER */}
          <div className="rounded-[14px] border border-[#E5E7EB] bg-[#F6F8FF] p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <FieldLabel htmlFor="data-phone" required className="mb-0 whitespace-nowrap">
                2. Recipient Phone Number
              </FieldLabel>
              <div className="flex items-center gap-2 shrink-0">
                {currentUser?.phone && phoneNumber !== currentUser.phone && (
                  <button
                    type="button"
                    onClick={() => {
                      setPhoneNumber(currentUser.phone);
                      setPhoneError('');
                      const autoNet = detectNigerianNetwork(currentUser.phone);
                      if (autoNet && availableNetworks.includes(autoNet)) {
                        setSelectedNetwork(autoNet);
                        setCategoryFilter('All');
                      }
                    }}
                    className="text-[11px] font-semibold text-[#0B3CFF] hover:underline cursor-pointer whitespace-nowrap"
                  >
                    My number
                  </button>
                )}
                <span className="inline-flex items-center gap-1 rounded-[8px] bg-white border border-[#E5E7EB] px-2 py-0.5 text-[11px] font-bold text-[#111827] whitespace-nowrap">
                  <NetworkMark network={detectedNetwork || selectedNetwork} size="sm" />
                </span>
              </div>
            </div>
            <div className="relative">
              <Input
                id="data-phone"
                type="tel"
                value={phoneNumber}
                disabled={processing}
                onChange={(e) => {
                  const val = e.target.value;
                  setPhoneNumber(val);
                  setPhoneError('');
                  setSubmitError(null);
                  const autoNet = detectNigerianNetwork(val);
                  if (autoNet && availableNetworks.includes(autoNet)) {
                    setSelectedNetwork(autoNet);
                    setCategoryFilter('All');
                  }
                }}
                placeholder="0801 234 5678"
                className="h-12 rounded-[14px] border-[#D1D5DB] text-[16px] font-normal tabular-nums bg-white pr-12"
                error={phoneError}
              />
              <button
                type="button"
                disabled={processing}
                title="Import from Contacts"
                aria-label="Import from Contacts"
                onClick={() => {
                  void pickPhoneFromDeviceContacts()
                    .then(({ supported, phone }) => {
                      if (!supported) {
                        toast.info('Contact import works on supported mobile browsers. Use Saved Numbers below on desktop.');
                        return;
                      }
                      if (!phone) return;
                      setPhoneNumber(phone);
                      setPhoneError('');
                      setSubmitError(null);
                      const autoNet = detectNigerianNetwork(phone);
                      if (autoNet && availableNetworks.includes(autoNet)) {
                        setSelectedNetwork(autoNet);
                        setCategoryFilter('All');
                      }
                    })
                    .catch(() => {
                      toast.info('Unable to access device contacts on this browser.');
                    });
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 h-8 w-8 rounded-[8px] bg-[#EAF0FF] text-[#0B3CFF] hover:bg-[#DBEAFE] flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
              >
                <Contact className="h-4 w-4" />
              </button>
            </div>
            <FieldError message={phoneError} />
            <SavedBeneficiariesBar
              service="data"
              currentRecipient={phoneNumber}
              currentNetwork={selectedNetwork}
              onSelect={(ben) => {
                setPhoneNumber(ben.recipient);
                setPhoneError('');
                if (
                  ben.network === 'MTN' ||
                  ben.network === 'Airtel' ||
                  ben.network === 'Glo' ||
                  ben.network === '9mobile'
                ) {
                  if (availableNetworks.includes(ben.network)) {
                    setSelectedNetwork(ben.network);
                    setCategoryFilter('All');
                  }
                }
              }}
            />
          </div>

          {/* 3. CATEGORY PILLS */}
          {dynamicCategories.length > 1 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                Category
              </p>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {dynamicCategories.map((cat) => {
                  const active = categoryFilter === cat.key;
                  return (
                    <button
                      key={cat.key}
                      type="button"
                      disabled={processing}
                      onClick={() => {
                        setCategoryFilter(cat.key);
                        setSelectedPlanId('');
                        setShowAllPlans(false);
                        setSubmitError(null);
                      }}
                      className={cn(
                        'shrink-0 rounded-[8px] px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer',
                        active
                          ? 'bg-[#0B3CFF] text-white'
                          : 'bg-[#F3F4F6] text-[#6B7280] hover:text-[#111827]'
                      )}
                    >
                      {cat.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 4. CHOOSE A PLAN (3-COLUMN TILE GRID) */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                Choose a Plan
              </p>
              {selectedPlan && (
                <span className="text-[11px] font-semibold text-[#0B3CFF] truncate max-w-[65%]">
                  {selectedPlan.name}
                </span>
              )}
            </div>

            {catalogLoading && availablePlans.length === 0 ? (
              <PageSkeleton variant="plan-grid" />
            ) : availablePlans.length === 0 && !catalogError ? (
              <EmptyState
                title={`No ${selectedNetwork} plans found`}
                subtitle="Try clearing your search or choosing another network."
                actionLabel={categoryFilter !== 'All' || planSearch ? 'Clear filter' : undefined}
                variant="secondary"
                onAction={() => {
                  setCategoryFilter('All');
                  setPlanSearch('');
                }}
              />
            ) : availablePlans.length === 0 ? null : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2.5">
                  {visibleTilePlans.map((plan) => {
                    const active = selectedPlan?.id === plan.id;
                    const isFav = favoritePlans.some((f) => f.planId === plan.id);
                    const sizeLabel = extractShortDataSize(plan.name, plan.allowanceLabel);
                    return (
                      <div
                        key={plan.id}
                        role="button"
                        tabIndex={processing ? -1 : 0}
                        aria-pressed={active}
                        onClick={() => {
                          if (processing) return;
                          setSelectedPlanId(plan.id);
                          setIdempotencyKey('');
                          setSubmitError(null);
                        }}
                        onKeyDown={(e) => {
                          if (processing) return;
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedPlanId(plan.id);
                            setIdempotencyKey('');
                            setSubmitError(null);
                          }
                        }}
                        className={cn(
                          'relative flex flex-col items-center justify-center rounded-[14px] border p-3 text-center transition-colors cursor-pointer min-h-[100px]',
                          active
                            ? 'border-[#0B3CFF] bg-[#EAF0FF]'
                            : 'border-[#E5E7EB] bg-white hover:border-[#D1D5DB]',
                          processing && 'opacity-50 pointer-events-none'
                        )}
                      >
                        <button
                          type="button"
                          aria-label={isFav ? `Remove ${plan.name} from favorites` : `Save ${plan.name} to favorites`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setFavoritePlans((prev) => toggleFavoritePlanRef(prev, plan.id, plan.network));
                          }}
                          className="absolute top-1.5 left-1.5 h-6 w-6 rounded-full flex items-center justify-center text-[#94A3B8] hover:text-[#0B3CFF] cursor-pointer"
                        >
                          <Star
                            className={cn('h-3.5 w-3.5', isFav && 'fill-[#00C2FF] text-[#0B3CFF]')}
                            strokeWidth={DS_ICON_STROKE}
                          />
                        </button>
                        {active && (
                          <span
                            className="absolute top-2 right-2 h-2 w-2 rounded-full bg-[#00C2FF]"
                            aria-hidden="true"
                          />
                        )}
                        <span className="font-sans text-[18px] font-bold text-[#111827] leading-tight">
                          {sizeLabel}
                        </span>
                        <span className="mt-1 inline-flex items-center rounded-full bg-[#F3F4F6] px-2 py-0.5 text-[12px] font-normal text-[#6B7280]">
                          {plan.validityLabel}
                        </span>
                        {categoryFilter === 'All' && plan.category ? (
                          <span className="mt-0.5 text-[12px] font-medium uppercase tracking-wide text-[#0B3CFF]">
                            {plan.category}
                          </span>
                        ) : null}
                        <span className="mt-1.5 tabular-nums text-[15px] font-semibold text-[#111827]">
                          {formatNaira(plan.customerPrice)}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {availablePlans.length > 9 && (
                  <button
                    type="button"
                    onClick={() => setShowAllPlans((v) => !v)}
                    className="w-full py-2 inline-flex items-center justify-center gap-1 text-xs font-semibold text-[#0B3CFF] hover:underline cursor-pointer"
                  >
                    <span>
                      {showAllPlans ? 'Show fewer plans' : `See all (${availablePlans.length})`}
                    </span>
                    <ChevronDown
                      className={cn('h-3.5 w-3.5 transition-transform', showAllPlans && 'rotate-180')}
                    />
                  </button>
                )}
              </>
            )}
          </div>

          {isLiveSession && !currentUser?.transactionPinSet && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-medium text-amber-900 flex flex-wrap items-center justify-between gap-3">
              <span>You must set a 4-digit Transaction PIN before completing purchases.</span>
              <Link to="/dashboard/settings" className="font-bold underline whitespace-nowrap">
                Set 4-Digit PIN
              </Link>
            </div>
          )}

          {!isLiveSession && (
            <div className="p-3 rounded-[12px] bg-[#F6F8FF] border border-[#E5E7EB] space-y-1.5">
              <p className="text-xs font-semibold text-[#111827]">
                Demo Provider Response Simulator
              </p>
              <div className="flex flex-wrap gap-2">
                {(['Successful', 'Pending', 'Failed'] as const).map((outcome) => (
                  <button
                    key={outcome}
                    type="button"
                    disabled={processing}
                    onClick={() => setSimulatedOutcome(outcome)}
                    className={cn(
                      'px-3 py-1 rounded-[8px] text-xs font-semibold border cursor-pointer transition-colors disabled:opacity-50',
                      simulatedOutcome === outcome
                        ? 'bg-[#071633] text-white border-[#071633]'
                        : 'bg-white text-[#6B7280] border-[#E5E7EB] hover:text-[#111827]'
                    )}
                  >
                    Simulate {outcome}
                  </button>
                ))}
              </div>
            </div>
          )}

          {submitError && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-[#DC2626]" role="alert">
              {submitError}
            </div>
          )}

          {selectedPlan && (currentUser?.walletBalance ?? 0) < totalCost && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-[#DC2626] flex flex-wrap items-center justify-between gap-3">
              <span>
                {isLiveSession
                  ? 'Insufficient wallet balance for this data plan.'
                  : 'Insufficient simulated wallet balance for this order.'}
              </span>
              <Link to="/dashboard/wallet" className="font-bold underline whitespace-nowrap">
                {isLiveSession ? 'Fund Wallet' : 'Add Demo Funds'}
              </Link>
            </div>
          )}

          {/* Sticky Bottom Summary Bar (Mobile only — Desktop uses right 1/3 Review Summary) */}
          <div className="lg:hidden sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-0 z-20 -mx-4 -mb-4 px-4 py-3 bg-white/95 backdrop-blur-xs border-t border-[#E5E7EB] rounded-b-[20px] flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[12px] text-[#6B7280] truncate">
                {selectedPlan
                  ? `${selectedNetwork} · ${extractShortDataSize(selectedPlan.name, selectedPlan.allowanceLabel)}`
                  : 'No plan selected'}
              </p>
              <p className="text-[18px] font-bold tabular-nums text-[#071633]">
                {selectedPlan ? formatNaira(totalCost) : '₦0.00'}
              </p>
            </div>
            <Button
              type="button"
              variant="primary"
              size="lg"
              className="shrink-0 min-w-[128px] sm:min-w-[148px] h-12 rounded-[14px]"
              isLoading={processing}
              loadingText="Processing..."
              disabled={
                !selectedPlan ||
                (currentUser?.walletBalance ?? 0) < totalCost ||
                (isLiveSession && (catalogLoading || !currentUser?.transactionPinSet))
              }
              onClick={handleOpenPinConfirm}
            >
              {selectedPlan ? 'Buy Data' : 'Select Plan'}
            </Button>
          </div>
        </Card>

        {/* STEP 4: DESKTOP STICKY REVIEW SUMMARY (1/3) */}
        <Card className="hidden lg:block lg:col-span-4 lg:sticky lg:top-20 space-y-4">
          <div className="flex items-center justify-between border-b border-[#E5E7EB] pb-3">
            <h2 className="font-sans text-[16px] font-semibold text-[#0A1633]">Order Summary</h2>
            <NetworkMark network={selectedNetwork} size="sm" />
          </div>

          <div className="space-y-2.5 text-[14px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#64748B]">Network</span>
              <span className="font-semibold text-[#0A1633]">{selectedNetwork}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#64748B]">Recipient</span>
              <span className="font-semibold tabular-nums text-[#0A1633]">
                {phoneNumber.trim() || 'Not entered'}
              </span>
            </div>
            <div className="flex items-start justify-between gap-2">
              <span className="text-[#64748B] shrink-0">Plan</span>
              <span className="font-semibold text-[#0A1633] text-right">
                {selectedPlan ? selectedPlan.name : 'Select a plan'}
              </span>
            </div>
            {selectedPlan?.validityLabel && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#64748B]">Validity</span>
                <span className="text-[#0A1633]">{selectedPlan.validityLabel}</span>
              </div>
            )}
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#64748B]">Amount</span>
              <span className="font-semibold tabular-nums text-[#0A1633]">
                {selectedPlan ? formatNaira(selectedPlan.customerPrice) : '₦0.00'}
              </span>
            </div>
            {serviceFee > 0 && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#64748B]">Service Fee</span>
                <span className="font-semibold tabular-nums text-[#0A1633]">{formatNaira(serviceFee)}</span>
              </div>
            )}
          </div>

          <div className="border-t border-[#E5E7EB] pt-3 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-medium text-[#64748B]">Total Payable</span>
              <span className="text-[22px] font-bold tabular-nums text-[#071633]">
                {selectedPlan ? formatNaira(totalCost) : '₦0.00'}
              </span>
            </div>
            {currentUser?.walletBalance !== undefined && selectedPlan && (
              currentUser.walletBalance < totalCost ? (
                <div className="flex items-center justify-between gap-2 text-[13px] pt-1">
                  <span className="font-semibold text-[#DC2626]">Insufficient balance</span>
                  <Link
                    to={currentUser.role === 'reseller' ? '/reseller/wallet' : '/dashboard/wallet'}
                    className="font-semibold text-[#0B3CFF] hover:underline whitespace-nowrap"
                  >
                    Fund Wallet
                  </Link>
                </div>
              ) : (
                <div className="flex items-center justify-between text-[13px]">
                  <span className="text-[#64748B]">Balance after</span>
                  <span className="font-semibold tabular-nums text-[#64748B]">
                    {formatNaira(currentUser.walletBalance - totalCost)}
                  </span>
                </div>
              )
            )}
          </div>

          <Button
            type="button"
            variant="primary"
            size="lg"
            className="w-full h-12 rounded-[14px]"
            isLoading={processing}
            loadingText="Processing..."
            disabled={
              !selectedPlan ||
              (currentUser?.walletBalance ?? 0) < totalCost ||
              (isLiveSession && (catalogLoading || !currentUser?.transactionPinSet))
            }
            onClick={handleOpenPinConfirm}
          >
            {selectedPlan ? 'Buy Data' : 'Select Plan'}
          </Button>
        </Card>
        </div>
      )}

      {/* STEP 3: PAYMENT CONFIRMATION */}
      {step === 3 && completedTx && (
        <Card className="p-6 text-center space-y-5">
          <div className="flex justify-center">
            {completedTx.status === 'Successful' ? (
              <div className="h-12 w-12 rounded-[12px] bg-[#DCFCE7] text-[#16A34A] flex items-center justify-center">
                <CheckCircle2 className="h-6 w-6" strokeWidth={DS_ICON_STROKE} />
              </div>
            ) : completedTx.status === 'Pending' ? (
              <div className="h-12 w-12 rounded-[12px] bg-[#FFEDD5] text-[#EA580C] flex items-center justify-center">
                <Clock className="h-6 w-6" strokeWidth={DS_ICON_STROKE} />
              </div>
            ) : (
              <div className="h-12 w-12 rounded-[12px] bg-[#FEE2E2] text-[#DC2626] flex items-center justify-center">
                <AlertCircle className="h-6 w-6" strokeWidth={DS_ICON_STROKE} />
              </div>
            )}
          </div>

          <div>
            <p className="text-xs font-medium text-[#6B7280]">
              {isLiveSession ? 'DATA ORDER' : 'SIMULATED DEMO TRANSACTION'}
            </p>
            <h3 className="mt-1 font-sans text-xl font-bold text-[#111827]">
              {completedTx.status === 'Successful'
                ? isLiveSession
                  ? 'Data Order Completed'
                  : 'Demo Data Order Completed'
                : completedTx.status === 'Pending'
                ? isLiveSession
                  ? 'Data Order Processing'
                  : 'Demo Order Logged as Pending'
                : isLiveSession
                ? 'Data Order Failed'
                : 'Demo Order Failed — Wallet Not Debited'}
            </h3>
            <p className="mt-2 text-sm text-[#6B7280] max-w-md mx-auto">
              {completedTx.planName} for{' '}
              <span className="font-semibold text-[#111827]">{completedTx.recipient}</span>.
              {!isLiveSession && ' Demo mode only — no real network delivery.'}
            </p>
          </div>

          <div className="rounded-[12px] bg-[#F6F8FF] border border-[#E5E7EB] p-4 text-left text-sm space-y-2.5">
            <div className="flex justify-between">
              <span className="text-[#6B7280]">Reference</span>
              <span className="font-semibold text-[#111827]">{completedTx.reference}</span>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-[#6B7280]">Status</span>
              <Badge status={completedTx.status} />
            </div>
            <div className="flex justify-between">
              <span className="text-[#6B7280]">Total Cost</span>
              <span className="tabular-nums font-bold text-[#111827]">{formatNaira(completedTx.totalCost)}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            {isLiveSession && completedTx.status === 'Pending' && liveReceipt && (
              <Button
                type="button"
                variant="secondary"
                isLoading={checkingStatus}
                loadingText="Checking..."
                onClick={() => void handleCheckPendingStatus()}
              >
                <Clock className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
                Check Status
              </Button>
            )}
            <Button type="button" variant="primary" onClick={() => setReceiptOpen(true)}>
              <Printer className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
              View / Print Receipt
            </Button>
            <Button type="button" variant="secondary" onClick={() => downloadDemoReceipt(completedTx)}>
              <Download className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
              {isLiveSession ? 'Download PDF Receipt' : 'Download Demo Receipt'}
            </Button>
            <Button type="button" variant="ghost" onClick={handleResetFlow}>
              <RotateCcw className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
              Buy Another Plan
            </Button>
          </div>
        </Card>
      )}

      <ReceiptModal
        transaction={completedTx}
        open={receiptOpen}
        onClose={() => setReceiptOpen(false)}
      />

      <PinAuthorizeModal
        open={pinModalOpen}
        onClose={() => setPinModalOpen(false)}
        title="Confirm Data Payment"
        amountLabel={formatNaira(totalCost)}
        summaryText={`${selectedNetwork} · ${selectedPlan?.name || 'Data'} · ${phoneNumber}`}
        pin={transactionPin}
        onChangePin={(next) => {
          setTransactionPin(next);
          setSubmitError(null);
        }}
        onConfirm={() => void handleConfirmPurchase()}
        loading={processing}
        error={submitError}
        warning={
          detectedNetwork && detectedNetwork !== selectedNetwork
            ? `⚠️ ${phoneNumber} looks like ${detectedNetwork}, but ${selectedNetwork} is selected. Continue only if ported.`
            : null
        }
      />
    </div>
  );
}
