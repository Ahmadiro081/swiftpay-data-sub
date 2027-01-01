import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Contact,
  Download,
  Printer,
  RefreshCw,
  RotateCcw,
  Share2,
  XCircle,
} from 'lucide-react';
import { toast } from '../../services/notify';
import { LARAVEL_API_ROUTES } from '../../../../shared/constants/api';
import {
  AIRTIME_QUICK_AMOUNTS,
  createIdempotencyKey,
  formatKobo,
  formatShareableReceiptText,
  koboToNaira,
  nairaToKobo,
  parseLaravelAirtimeCatalog,
  parseLaravelVtuPurchaseReceipt,
  type LaravelAirtimeNetwork,
  type LaravelVtuPurchaseReceipt,
} from '../../../../shared/constants/vtu';
import { useAppState } from '../../contexts/AppStateContext';
import { useGlobalLoading } from '../../contexts/LoadingContext';
import { apiRequest } from '../../services/apiClient';
import type { NetworkId, Transaction, TransactionStatus } from '../../types';
import { cn } from '../../utils/cn';
import { detectNigerianNetwork, downloadDemoReceipt, formatNaira, normalizeNigerianPhone, pickPhoneFromDeviceContacts } from '../../utils/formatters';
import { airtimeSchema, type AirtimeFormValues } from '../../utils/validation';
import { consumeOneTimePhonePrefill } from '../../utils/smartBuy';
import { DemoNotice, NetworkMark, ReceiptModal } from '../../components/common/BrandAndNetwork';
import { PinAuthorizeModal } from '../../components/common/PinAuthorizeModal';
import { SavedBeneficiariesBar } from '../../components/common/SavedBeneficiariesBar';
import { Card, DS_ICON_STROKE } from '../../design-system';
import {
  Button,
  FieldError,
  FieldLabel,
  InlineLoading,
  Input,
  Select,
} from '../../components/ui/primitives';

function normalizeReceiptStatus(status: string, refunded: boolean): TransactionStatus {
  const lower = status.trim().toLowerCase();
  if (lower === 'successful' || lower === 'success' || lower === 'completed') return 'Successful';
  if (lower === 'pending' || lower === 'processing') return 'Pending';
  if (lower === 'reversed' || refunded) return 'Reversed';
  return 'Failed';
}

function isNetworkIdValue(value: string): value is NetworkId {
  return value === 'MTN' || value === 'Airtel' || value === 'Glo' || value === '9mobile';
}

function mapReceiptToTransaction(
  receipt: LaravelVtuPurchaseReceipt,
  user: { id: string; fullName: string; role: Transaction['userRole'] } | null
): Transaction {
  const status = normalizeReceiptStatus(receipt.status, receipt.refunded);
  return {
    id: receipt.reference,
    reference: receipt.reference,
    userId: user?.id || 'live-user',
    userName: user?.fullName || 'Customer',
    userRole: user?.role || 'customer',
    service: 'Airtime',
    network: isNetworkIdValue(receipt.network) ? receipt.network : undefined,
    provider: 'VTU.ng Sandbox',
    recipient: receipt.recipient,
    planName: receipt.productName || `${receipt.network} VTU Airtime`,
    amount: koboToNaira(receipt.amountKobo),
    fee: koboToNaira(receipt.feeKobo),
    totalCost: koboToNaira(receipt.totalChargedKobo),
    status,
    createdAt: receipt.createdAt || new Date().toISOString(),
    isDemo: false,
    metadata: {
      rechargeType: 'VTU',
      ...(receipt.refunded
        ? {
            adminNote: receipt.reversalReference
              ? `Refunded to wallet (${receipt.reversalReference})`
              : 'Refunded to wallet',
          }
        : {}),
    },
  };
}

export function BuyAirtimePage() {
  const {
    currentUser,
    state,
    isLiveSession,
    executeSimulatedPurchase,
    refreshLaravelWalletBalance,
    syncLaravelWalletBalanceKobo,
  } = useAppState();
  const { withLoading } = useGlobalLoading();
  const [searchParams] = useSearchParams();
  const rawParamNet = searchParams.get('network') as NetworkId | null;
  const initialNetwork: NetworkId =
    rawParamNet && ['MTN', 'Airtel', 'Glo', '9mobile'].includes(rawParamNet) ? rawParamNet : 'MTN';
  const [initialPhone] = useState<string>(
    () => consumeOneTimePhonePrefill() || currentUser?.phone || ''
  );
  const rawParamAmount = Number(searchParams.get('amount'));
  const initialAmount = Number.isFinite(rawParamAmount) && rawParamAmount >= 50 ? rawParamAmount : 100;

  const [reviewing, setReviewing] = useState(false);
  const [pendingValues, setPendingValues] = useState<AirtimeFormValues | null>(null);
  const [transactionPin, setTransactionPin] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState<string>('');
  const [processing, setProcessing] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [completedTx, setCompletedTx] = useState<Transaction | null>(null);
  const [liveReceipt, setLiveReceipt] = useState<LaravelVtuPurchaseReceipt | null>(null);
  const [receiptOpen, setReceiptOpen] = useState(false);

  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [sandboxAvailable, setSandboxAvailable] = useState(false);
  const [liveNetworks, setLiveNetworks] = useState<LaravelAirtimeNetwork[]>([]);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [pinModalOpen, setPinModalOpen] = useState(false);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors },
  } = useForm<AirtimeFormValues>({
    resolver: zodResolver(airtimeSchema),
    defaultValues: {
      network: initialNetwork,
      phone: initialPhone,
      amount: initialAmount,
      rechargeType: 'VTU',
    },
  });

  const selectedNetwork = watch('network');
  const phoneVal = watch('phone');
  const amountVal = Number(watch('amount') || 0);
  const detectedNet = detectNigerianNetwork(phoneVal || '');

  const loadLiveCatalog = useCallback(async () => {
    if (!isLiveSession) return;
    setCatalogLoading(true);
    setCatalogError(null);
    try {
      const [productsRes] = await Promise.all([
        apiRequest<{ success?: boolean; data?: Record<string, unknown> }>(
          `${LARAVEL_API_ROUTES.VTU.PRODUCTS}?service=airtime`,
          { method: 'GET', cacheTtlMs: 45_000 }
        ),
        refreshLaravelWalletBalance(),
      ]);

      if (!productsRes.ok || !productsRes.data) {
        setLiveNetworks([]);
        setSandboxAvailable(false);
        setCatalogError(productsRes.error || 'Unable to load airtime networks right now. Please try again.');
        return;
      }

      const payload = productsRes.data.data ?? productsRes.data;
      const parsed = parseLaravelAirtimeCatalog(payload);
      setLiveNetworks(parsed.networks);
      const hasActiveNetworks = parsed.networks.length > 0;
      setSandboxAvailable(hasActiveNetworks);
      if (parsed.error) {
        setCatalogError(parsed.error);
      } else if (!hasActiveNetworks) {
        setCatalogError('Airtime purchases are currently unavailable. Please try again later.');
      }
    } finally {
      setCatalogLoading(false);
    }
  }, [isLiveSession, refreshLaravelWalletBalance]);

  useEffect(() => {
    if (isLiveSession) {
      void loadLiveCatalog();
    } else {
      setLiveNetworks([]);
      setSandboxAvailable(false);
      setCatalogError(null);
    }
  }, [isLiveSession, loadLiveCatalog]);

  const liveNetworkMap = useMemo(() => {
    const map = new Map<NetworkId, LaravelAirtimeNetwork>();
    for (const item of liveNetworks) {
      map.set(item.network, item);
    }
    return map;
  }, [liveNetworks]);

  useEffect(() => {
    if (!isLiveSession || liveNetworks.length === 0) return;
    if (!liveNetworkMap.has(selectedNetwork)) {
      setValue('network', liveNetworks[0].network);
    }
  }, [isLiveSession, liveNetworkMap, liveNetworks, selectedNetwork, setValue]);

  useEffect(() => {
    if (!detectedNet) return;
    if (!isLiveSession || liveNetworkMap.has(detectedNet)) {
      setValue('network', detectedNet);
    }
  }, [detectedNet, isLiveSession, liveNetworkMap, setValue]);

  const activeLiveConfig = isLiveSession ? liveNetworkMap.get(selectedNetwork) ?? null : null;
  const minAmountNgn = activeLiveConfig ? koboToNaira(activeLiveConfig.minAmountKobo) : 50;
  const maxAmountNgn = activeLiveConfig ? koboToNaira(activeLiveConfig.maxAmountKobo) : 50000;
  const feeKobo = isLiveSession ? activeLiveConfig?.feeKobo ?? 0 : nairaToKobo(state.settings.airtimeServiceFee);
  const feeNgn = koboToNaira(feeKobo);
  const requestedAmountKobo = Number.isFinite(amountVal) && amountVal > 0 ? nairaToKobo(amountVal) : 0;
  const totalPreviewKobo = requestedAmountKobo + feeKobo;
  const walletBalanceKobo = nairaToKobo(currentUser?.walletBalance ?? 0);
  const isInsufficientBalance =
    requestedAmountKobo > 0 && walletBalanceKobo < totalPreviewKobo;

  const syncWalletFromOrderResponse = useCallback(
    (payload: unknown) => {
      if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
        const record = payload as Record<string, unknown>;
        const wallet = record.wallet;
        if (wallet && typeof wallet === 'object' && !Array.isArray(wallet)) {
          const avail = (wallet as Record<string, unknown>).available_balance_kobo;
          if (typeof avail === 'number' && Number.isSafeInteger(avail) && avail >= 0) {
            syncLaravelWalletBalanceKobo(avail);
          }
        }
      }
      void refreshLaravelWalletBalance();
    },
    [refreshLaravelWalletBalance, syncLaravelWalletBalanceKobo]
  );

  const onReview = async (values: AirtimeFormValues) => {
    setSubmitError(null);
    const normalizedPhone = normalizeNigerianPhone(values.phone);
    if (isLiveSession) {
      if (!sandboxAvailable) {
        toast.error('Airtime purchases are currently unavailable. Please try again later.');
        return;
      }
      const config = liveNetworkMap.get(values.network);
      if (!config) {
        toast.error(`${values.network} airtime is currently unavailable.`);
        return;
      }
      const amountKobo = nairaToKobo(values.amount);
      if (amountKobo < config.minAmountKobo || amountKobo > config.maxAmountKobo) {
        toast.error(
          `Amount for ${values.network} must be between ${formatKobo(config.minAmountKobo)} and ${formatKobo(config.maxAmountKobo)}.`
        );
        return;
      }
      if (walletBalanceKobo < amountKobo + config.feeKobo) {
        toast.error(
          `Insufficient wallet balance. Required ${formatKobo(amountKobo + config.feeKobo)}, available ${formatKobo(walletBalanceKobo)}.`
        );
        return;
      }
    }
    if (processing) return;
    const cleanValues: AirtimeFormValues = {
      ...values,
      phone: normalizedPhone,
      rechargeType: isLiveSession ? 'VTU' : values.rechargeType,
    };
    const activeKey = idempotencyKey || (isLiveSession ? createIdempotencyKey('web-airtime') : '');
    if (isLiveSession && !idempotencyKey) {
      setIdempotencyKey(activeKey);
    }

    setPendingValues(cleanValues);
    setSubmitError(null);

    if (!isLiveSession) {
      setProcessing(true);
      try {
        const res = await withLoading('Processing airtime purchase...', async () => {
          await new Promise((r) => setTimeout(r, 420));
          return executeSimulatedPurchase({
            service: 'Airtime',
            network: cleanValues.network,
            recipient: cleanValues.phone,
            planName: `${cleanValues.network} ${cleanValues.rechargeType} Airtime`,
            amount: cleanValues.amount,
            fee: feeNgn,
            metadata: { rechargeType: cleanValues.rechargeType },
          });
        });
        if (!res.ok || !res.transaction) {
          toast.error(res.error || 'Could not process demo airtime recharge.');
          return;
        }
        setCompletedTx(res.transaction);
        toast.success('Simulated airtime recharge recorded (Demo Mode).');
      } finally {
        setProcessing(false);
      }
      return;
    }

    if (!currentUser?.transactionPinSet) {
      const msg = 'Set your 4-digit transaction PIN in Security Settings before making a purchase.';
      setSubmitError(msg);
      toast.error(msg);
      return;
    }
    setTransactionPin('');
    setPinModalOpen(true);
  };

  const handleConfirmLiveAirtime = async () => {
    if (!pendingValues || processing) return;
    const cleanPin = transactionPin.trim();
    if (!/^\d{4}$/.test(cleanPin)) {
      const msg = 'Enter your 4-digit transaction PIN to authorize this purchase.';
      setSubmitError(msg);
      return;
    }
    const activeKey = idempotencyKey || createIdempotencyKey('web-airtime');
    if (!idempotencyKey) {
      setIdempotencyKey(activeKey);
    }
    setSubmitError(null);
    setProcessing(true);

    try {
      const res = await apiRequest<{
        success?: boolean;
        message?: string;
        data?: Record<string, unknown>;
      }>(LARAVEL_API_ROUTES.VTU.BUY_AIRTIME, {
        method: 'POST',
        idempotencyKey: activeKey,
        body: JSON.stringify({
          network: pendingValues.network,
          phone: pendingValues.phone,
          amount: pendingValues.amount,
          transaction_pin: cleanPin,
        }),
      });

      const responseData = res.ok ? res.data?.data ?? res.data : res.errorData;
      const parsedReceipt = parseLaravelVtuPurchaseReceipt(responseData);

      if (parsedReceipt) {
        syncWalletFromOrderResponse(responseData);
        const mappedTx = mapReceiptToTransaction(parsedReceipt, currentUser);
        setLiveReceipt(parsedReceipt);
        setCompletedTx(mappedTx);
        setPinModalOpen(false);
        setReviewing(false);

        if (mappedTx.status === 'Successful') {
          toast.success(res.data?.message || 'Airtime purchase completed.');
        } else if (mappedTx.status === 'Pending') {
          toast.info(res.data?.message || 'Airtime purchase is processing with provider.');
        } else {
          toast.error(
            res.error ||
              (parsedReceipt.refunded
                ? 'Airtime delivery failed and your wallet was refunded.'
                : 'Airtime purchase failed.')
          );
        }
        return;
      }

      const message =
        res.error || 'Could not complete airtime purchase. Please verify status or retry safely.';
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
      setCompletedTx(mapReceiptToTransaction(updated, currentUser));
      void refreshLaravelWalletBalance();
      toast.info(`Order ${updated.reference} status: ${updated.status}`);
    } finally {
      setCheckingStatus(false);
    }
  };

  const handleReset = () => {
    setCompletedTx(null);
    setLiveReceipt(null);
    setPendingValues(null);
    setTransactionPin('');
    setIdempotencyKey('');
    setSubmitError(null);
    setReviewing(false);
    reset({
      network: liveNetworks[0]?.network || 'MTN',
      phone: currentUser?.phone || '',
      amount: 1000,
      rechargeType: 'VTU',
    });
    if (isLiveSession) {
      void refreshLaravelWalletBalance();
    }
  };

  const pendingFeeNgn =
    isLiveSession && pendingValues
      ? koboToNaira(liveNetworkMap.get(pendingValues.network)?.feeKobo ?? feeKobo)
      : feeNgn;

  return (
    <div className="w-full max-w-5xl mx-auto space-y-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-[#6B7280] bg-white border border-[#E5E7EB] px-3 py-1.5 rounded-[12px]">
          {isLiveSession ? 'Balance:' : 'Demo:'}{' '}
          <span className="tabular-nums font-bold text-[#111827]">
            {formatNaira(currentUser?.walletBalance ?? 0)}
          </span>
        </p>
        {isLiveSession && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={catalogLoading}
            onClick={() => void loadLiveCatalog()}
          >
            <RefreshCw className={cn('h-3.5 w-3.5', catalogLoading && 'animate-spin')} strokeWidth={DS_ICON_STROKE} />
            Refresh
          </Button>
        )}
      </div>

      {!isLiveSession ? (
        <DemoNotice
          compact
          message="Simulated airtime purchase only. No real telecom top-up or live wallet settlement is performed."
        />
      ) : null}

      {isLiveSession && catalogError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 flex items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{catalogError}</span>
          </div>
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadLiveCatalog()}>
            Retry
          </Button>
        </div>
      )}

      {completedTx ? (
        <Card className="p-6 text-center space-y-5">
          {completedTx.status === 'Successful' ? (
            <div className="h-12 w-12 rounded-[12px] bg-[#DCFCE7] text-[#16A34A] flex items-center justify-center mx-auto">
              <CheckCircle2 className="h-6 w-6" strokeWidth={DS_ICON_STROKE} />
            </div>
          ) : completedTx.status === 'Pending' ? (
            <div className="h-12 w-12 rounded-[12px] bg-[#FFEDD5] text-[#EA580C] flex items-center justify-center mx-auto">
              <Clock className="h-6 w-6" strokeWidth={DS_ICON_STROKE} />
            </div>
          ) : (
            <div className="h-12 w-12 rounded-[12px] bg-[#FEE2E2] text-[#DC2626] flex items-center justify-center mx-auto">
              <XCircle className="h-6 w-6" strokeWidth={DS_ICON_STROKE} />
            </div>
          )}

          <div>
            <p className="text-xs font-medium text-[#6B7280]">
              {isLiveSession
                ? `AIRTIME ORDER ${completedTx.status.toUpperCase()}`
                : 'DEMO SIMULATION COMPLETE'}
            </p>
            <h3 className="font-sans text-xl font-bold text-[#111827] mt-1">
              {completedTx.status === 'Successful'
                ? `${formatNaira(completedTx.amount)} ${completedTx.network ?? ''} Airtime ${isLiveSession ? 'Delivered' : 'Logged'}`
                : completedTx.status === 'Pending'
                  ? `${formatNaira(completedTx.amount)} ${completedTx.network ?? ''} Airtime Processing`
                  : `${formatNaira(completedTx.amount)} ${completedTx.network ?? ''} Airtime ${completedTx.status}`}
            </h3>
            <p className="text-sm text-[#6B7280] mt-1">
              Recipient:{' '}
              <span className="font-semibold text-[#111827]">{completedTx.recipient}</span> ·
              Ref: <span>{completedTx.reference}</span>
            </p>
            {liveReceipt?.refunded && (
              <p className="text-xs text-[#0E7490] font-medium mt-2">
                Wallet refund recorded
                {liveReceipt.reversalReference ? ` (${liveReceipt.reversalReference})` : ''}.
              </p>
            )}
          </div>

          <div className="flex flex-wrap justify-center gap-3">
            {isLiveSession && completedTx.status === 'Pending' && (
              <Button
                type="button"
                variant="soft"
                isLoading={checkingStatus}
                loadingText="Checking..."
                onClick={() => void handleCheckPendingStatus()}
              >
                <RefreshCw className="h-4 w-4" />
                Check Delivery Status
              </Button>
            )}
            <Button variant="primary" onClick={() => setReceiptOpen(true)}>
              <Printer className="h-4 w-4" />
              View Receipt
            </Button>
            <Button
              type="button"
              variant="soft"
              onClick={() => {
                const text = formatShareableReceiptText({
                  reference: completedTx.reference,
                  service: completedTx.service,
                  productName: completedTx.planName,
                  networkOrProvider: completedTx.network || completedTx.provider,
                  recipient: completedTx.recipient,
                  amountNaira: completedTx.amount,
                  feeNaira: completedTx.fee,
                  totalNaira: completedTx.totalCost,
                  status: completedTx.status,
                  createdAt: completedTx.createdAt,
                  isDemo: completedTx.isDemo,
                });
                window.open(
                  `https://wa.me/?text=${encodeURIComponent(text)}`,
                  '_blank',
                  'noopener,noreferrer'
                );
              }}
            >
              <Share2 className="h-4 w-4" />
              Share on WhatsApp
            </Button>
            <Button variant="secondary" onClick={() => downloadDemoReceipt(completedTx)}>
              <Download className="h-4 w-4" />
              Download Receipt
            </Button>
            <Button variant="ghost" onClick={handleReset}>
              <RotateCcw className="h-4 w-4" />
              New Airtime Recharge
            </Button>
          </div>
        </Card>
      ) : (
        <form onSubmit={handleSubmit(onReview)} noValidate className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <Card className="lg:col-span-8">
          {isLiveSession && catalogLoading && liveNetworks.length === 0 ? (
            <div className="py-10 flex justify-center">
              <InlineLoading size="page" label="Loading airtime networks..." />
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <FieldLabel required className="mb-0">
                    Select Network
                  </FieldLabel>
                  <div className="grid grid-cols-4 gap-2">
                    {(['MTN', 'Airtel', 'Glo', '9mobile'] as NetworkId[])
                      .filter((net) => !isLiveSession || liveNetworkMap.has(net))
                      .map((net) => {
                        const active = selectedNetwork === net;
                        return (
                          <button
                            key={net}
                            type="button"
                            disabled={processing || (isLiveSession && !sandboxAvailable)}
                            onClick={() => {
                              setValue('network', net);
                              setIdempotencyKey('');
                              setSubmitError(null);
                            }}
                            className={cn(
                              'relative flex flex-col items-center justify-center gap-1 rounded-[14px] border py-2.5 px-1.5 transition-colors cursor-pointer disabled:opacity-50',
                              active
                                ? 'border-[#0B3CFF] bg-[#EAF0FF]'
                                : 'border-[#E5E7EB] bg-white hover:border-[#D1D5DB]'
                            )}
                          >
                            {active && (
                              <span
                                className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-[#00C2FF]"
                                aria-hidden="true"
                              />
                            )}
                            <NetworkMark network={net} size="md" />
                            <span
                              className={cn(
                                'text-[12px] font-semibold',
                                active ? 'text-[#071633]' : 'text-[#6B7280]'
                              )}
                            >
                              {net}
                            </span>
                          </button>
                        );
                      })}
                  </div>
                </div>

                {!isLiveSession && (
                  <div>
                    <FieldLabel htmlFor="air-type" required>
                      Recharge Type
                    </FieldLabel>
                    <Select id="air-type" disabled={isLiveSession || processing} {...register('rechargeType')}>
                      <option value="VTU">VTU (Direct Top-Up)</option>
                      <option value="Share & Sell">Share &amp; Sell</option>
                      <option value="Awuf4U Bonus">Awuf4U Bonus</option>
                    </Select>
                  </div>
                )}
              </div>

              <SavedBeneficiariesBar
                service="airtime"
                currentRecipient={phoneVal || ''}
                currentNetwork={selectedNetwork}
                onSelect={(ben) => {
                  setValue('phone', ben.recipient, { shouldValidate: true });
                  if (
                    ben.network === 'MTN' ||
                    ben.network === 'Airtel' ||
                    ben.network === 'Glo' ||
                    ben.network === '9mobile'
                  ) {
                    if (!isLiveSession || liveNetworkMap.has(ben.network)) {
                      setValue('network', ben.network);
                    }
                  }
                }}
              />

              <div>
                <FieldLabel htmlFor="air-phone" required>
                  Phone Number
                </FieldLabel>
                <div className="relative">
                  <Input
                    id="air-phone"
                    type="tel"
                    placeholder="0803 456 7891"
                    className="h-12 rounded-[14px] text-[16px] font-normal tabular-nums pr-12"
                    disabled={processing}
                    error={errors.phone?.message}
                    {...register('phone', {
                      onChange: (e) => {
                        setIdempotencyKey('');
                        setSubmitError(null);
                        const autoNet = detectNigerianNetwork(String(e.target.value || ''));
                        if (autoNet && (!isLiveSession || liveNetworkMap.has(autoNet))) {
                          setValue('network', autoNet);
                        }
                      },
                    })}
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
                          setValue('phone', phone, { shouldValidate: true });
                          setIdempotencyKey('');
                          setSubmitError(null);
                          const autoNet = detectNigerianNetwork(phone);
                          if (autoNet && (!isLiveSession || liveNetworkMap.has(autoNet))) {
                            setValue('network', autoNet);
                          }
                        })
                        .catch(() => {
                          toast.info('Unable to access device contacts on this browser.');
                        });
                    }}
                    className="absolute right-2 top-1/2 -translate-y-1/2 h-8 w-8 rounded-[8px] bg-[#EAF0FF] text-[#0B3CFF] hover:bg-[#DBEAFE] flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Contact className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
                  </button>
                </div>
                <FieldError message={errors.phone?.message} />
                {detectedNet && (
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-[#16A34A] inline-flex items-center gap-1">
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#16A34A]" strokeWidth={DS_ICON_STROKE} />
                      Identified Network: <strong>{detectedNet}</strong>
                    </span>
                    <span className="text-[#64748B]">
                      Note: Ignore warning for <strong>Ported Numbers</strong>
                    </span>
                  </div>
                )}
              </div>

              <div>
                <FieldLabel htmlFor="air-amount" required>
                  Amount (NGN) · {formatNaira(minAmountNgn)} – {formatNaira(maxAmountNgn)}
                </FieldLabel>
                <Input
                  id="air-amount"
                  type="number"
                  min={minAmountNgn}
                  max={maxAmountNgn}
                  disabled={processing}
                  className="h-12 rounded-[14px] text-[16px] font-normal tabular-nums"
                  error={errors.amount?.message}
                  {...register('amount', {
                    valueAsNumber: true,
                    onChange: () => {
                      setIdempotencyKey('');
                      setSubmitError(null);
                    },
                  })}
                />
                <FieldError message={errors.amount?.message} />

                <div className="mt-2.5 grid grid-cols-3 sm:grid-cols-6 gap-2">
                  {AIRTIME_QUICK_AMOUNTS.filter(
                    (amt) => amt >= minAmountNgn && amt <= maxAmountNgn
                  ).map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      disabled={processing}
                      onClick={() => {
                        setValue('amount', amt, { shouldValidate: true });
                        setIdempotencyKey('');
                        setSubmitError(null);
                      }}
                      className={cn(
                        'h-11 px-2 rounded-[14px] text-[14px] font-semibold tabular-nums border transition-colors cursor-pointer',
                        amountVal === amt
                          ? 'bg-[#EAF0FF] text-[#0B3CFF] border-[#0B3CFF]'
                          : 'bg-white text-[#111827] border-[#E5E7EB] hover:border-[#0B3CFF]/50'
                      )}
                    >
                      ₦{amt.toLocaleString()}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <FieldLabel>Amount To Pay</FieldLabel>
                <div className="h-12 px-4 rounded-[12px] border border-[#E5E7EB] bg-[#F6F8FF] flex items-center justify-between">
                  <span className="tabular-nums text-base font-bold text-[#111827]">
                    {requestedAmountKobo > 0 ? formatKobo(totalPreviewKobo) : '₦0.00'}
                  </span>
                  {feeKobo > 0 && (
                    <span className="text-[11px] font-semibold text-[#64748B]">
                      Incl. {formatKobo(feeKobo)} fee
                    </span>
                  )}
                </div>
              </div>

              {isLiveSession && !currentUser?.transactionPinSet && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-medium text-amber-900 flex flex-wrap items-center justify-between gap-3">
                  <span>You must set a 4-digit Transaction PIN before buying airtime.</span>
                  <Link to="/dashboard/settings" className="font-bold underline whitespace-nowrap">
                    Set 4-Digit PIN
                  </Link>
                </div>
              )}

              {submitError && (
                <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-[#DC2626]" role="alert">
                  {submitError}
                </div>
              )}

              {isInsufficientBalance && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>
                    Insufficient balance: required {formatKobo(totalPreviewKobo)}, available{' '}
                    {formatKobo(walletBalanceKobo)}.
                  </span>
                </div>
              )}

              {/* Sticky Bottom Summary Bar (Mobile only — Desktop uses right 1/3 Review Summary) */}
              <div className="lg:hidden sticky bottom-16 z-20 -mx-4 -mb-4 px-4 py-3 bg-white/95 backdrop-blur-xs border-t border-[#E5E7EB] rounded-b-[20px] flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[12px] text-[#6B7280] truncate">
                    {selectedNetwork} Airtime{feeKobo > 0 ? ` · +${formatKobo(feeKobo)} fee` : ''}
                  </p>
                  <p className="text-[18px] font-bold tabular-nums text-[#071633]">
                    {requestedAmountKobo > 0 ? formatKobo(totalPreviewKobo) : '₦0.00'}
                  </p>
                </div>
                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  className="shrink-0 min-w-[148px] h-12 rounded-[14px]"
                  isLoading={processing}
                  loadingText="Processing..."
                  disabled={
                    (isLiveSession &&
                      (!sandboxAvailable ||
                        !activeLiveConfig ||
                        catalogLoading ||
                        !currentUser?.transactionPinSet)) ||
                    isInsufficientBalance
                  }
                >
                  {isLiveSession ? 'Buy Airtime' : 'Confirm Demo'}
                </Button>
              </div>
            </div>
          )}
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
                {phoneVal?.trim() || 'Not entered'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#64748B]">Amount</span>
              <span className="font-semibold tabular-nums text-[#0A1633]">
                {requestedAmountKobo > 0 ? formatKobo(requestedAmountKobo) : '₦0.00'}
              </span>
            </div>
            {feeKobo > 0 && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#64748B]">Service Fee</span>
                <span className="font-semibold tabular-nums text-[#0A1633]">{formatKobo(feeKobo)}</span>
              </div>
            )}
          </div>

          <div className="border-t border-[#E5E7EB] pt-3 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-medium text-[#64748B]">Total Payable</span>
              <span className="text-[22px] font-bold tabular-nums text-[#071633]">
                {requestedAmountKobo > 0 ? formatKobo(totalPreviewKobo) : '₦0.00'}
              </span>
            </div>
            {currentUser?.walletBalance !== undefined && requestedAmountKobo > 0 && (
              walletBalanceKobo < totalPreviewKobo ? (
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
                    {formatKobo(walletBalanceKobo - totalPreviewKobo)}
                  </span>
                </div>
              )
            )}
          </div>

          <Button
            type="submit"
            variant="primary"
            size="lg"
            className="w-full h-12 rounded-[14px]"
            isLoading={processing}
            loadingText="Processing..."
            disabled={
              (isLiveSession &&
                (!sandboxAvailable ||
                  !activeLiveConfig ||
                  catalogLoading ||
                  !currentUser?.transactionPinSet)) ||
              isInsufficientBalance
            }
          >
            {isLiveSession ? 'Buy Airtime' : 'Confirm Demo Airtime'}
          </Button>
        </Card>
        </form>
      )}

      <ReceiptModal transaction={completedTx} open={receiptOpen} onClose={() => setReceiptOpen(false)} />

      <PinAuthorizeModal
        open={pinModalOpen}
        onClose={() => setPinModalOpen(false)}
        title="Confirm Airtime Payment"
        amountLabel={formatKobo(totalPreviewKobo)}
        summaryText={`${pendingValues?.network || selectedNetwork} Airtime · ${pendingValues?.phone || ''}`}
        pin={transactionPin}
        onChangePin={(next) => {
          setTransactionPin(next);
          setSubmitError(null);
        }}
        onConfirm={() => void handleConfirmLiveAirtime()}
        loading={processing}
        error={submitError}
        warning={
          detectedNet && detectedNet !== (pendingValues?.network || selectedNetwork)
            ? `⚠️ ${pendingValues?.phone || phoneVal} looks like ${detectedNet}, but ${pendingValues?.network || selectedNetwork} is selected. Continue only if ported.`
            : null
        }
      />
    </div>
  );
}
