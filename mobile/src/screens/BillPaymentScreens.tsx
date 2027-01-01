import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { MainStackParamList } from '../navigation/AppNavigator';
import {
  createIdempotencyKey,
  detectNigerianNetwork,
  formatKobo,
  koboToNaira,
  normalizeNigerianPhone,
} from '../../../shared/constants/vtu';
import {
  DEMO_CABLE_PLANS,
  DEMO_CABLE_PROVIDERS,
  DEMO_ELECTRICITY_DISCOS,
  type DemoCableProvider,
  type DemoMeterType,
  useMobileAuth,
} from '../contexts/AuthContext';
import { useGlobalLoading } from '../contexts/LoadingContext';
import {
  ButtonLoadingContent,
  FintechInput,
  LoadingSpinner,
  StatusBadge,
} from '../components/FintechUI';
import { MobilePinAuthorizeModal } from '../components/MobilePinAuthorizeModal';
import { mobileApiRequest } from '../services/mobileApiClient';
import { mobileNotify } from '../services/notify';
import { shareBrandedReceiptPdf } from '../services/pdfReceipt';
import { ReceiptShareModal } from '../components/ReceiptShareModal';
import type { ShareableReceiptInput } from '../../../shared/constants/vtu';
import { THEME } from '../theme/tokens';

const QUICK_ELECTRICITY_AMOUNTS = [1000, 2000, 5000, 10000, 20000] as const;

function validateBillTransactionPin(
  transactionPinSet: boolean | undefined,
  pin: string
): { ok: true; pin: string } | { ok: false; error: string } {
  if (!transactionPinSet) {
    return {
      ok: false,
      error: 'Set your 4-digit transaction PIN in Security Settings before paying bills.',
    };
  }
  const cleanPin = pin.trim();
  if (!/^\d{4}$/.test(cleanPin)) {
    return {
      ok: false,
      error: 'Enter your 4-digit transaction PIN to authorize this payment.',
    };
  }
  return { ok: true, pin: cleanPin };
}

function BillTransactionPinSection({
  transactionPinSet,
  onGoToSecurity,
}: {
  transactionPinSet: boolean | undefined;
  pin?: string;
  onChangePin?: (v: string) => void;
  disabled?: boolean;
  onGoToSecurity: () => void;
}) {
  if (transactionPinSet) {
    return null;
  }
  return (
    <View style={[styles.feedbackBox, styles.feedbackError]}>
      <Text style={styles.feedbackText}>
        You must set a 4-digit Transaction PIN before paying bills.
      </Text>
      <Pressable style={[styles.secondaryBtn, { marginTop: 8 }]} onPress={onGoToSecurity}>
        <Text style={styles.secondaryBtnText}>Set 4-Digit PIN</Text>
      </Pressable>
    </View>
  );
}

const BILL_API_ROUTES = {
  ELECTRICITY_PROVIDERS: '/api/v1/electricity/providers',
  ELECTRICITY_VALIDATE: '/api/v1/electricity/meters/validate',
  ELECTRICITY_ORDERS: '/api/v1/electricity/orders',
  ELECTRICITY_ORDER_DETAIL: (reference: string) =>
    `/api/v1/electricity/orders/${encodeURIComponent(reference)}`,
  CABLE_PROVIDERS: '/api/v1/cable-tv/providers',
  CABLE_PACKAGES: '/api/v1/cable-tv/packages',
  CABLE_VALIDATE: '/api/v1/cable-tv/validate',
  CABLE_ORDERS: '/api/v1/cable-tv/orders',
  EDUCATION_PRODUCTS: '/api/v1/education/products',
  EDUCATION_ORDERS: '/api/v1/education/orders',
  EDUCATION_ORDER_DETAIL: (reference: string) =>
    `/api/v1/education/orders/${encodeURIComponent(reference)}`,
} as const;

interface LiveElectricityProvider {
  id: string;
  code: string;
  name: string;
  short_name: string;
  states_covered?: string | null;
  supports_prepaid: boolean;
  supports_postpaid: boolean;
  min_amount_kobo: number;
  max_amount_kobo: number;
  service_fee_kobo: number;
}

interface LiveCableProvider {
  id: string;
  code: string;
  name: string;
  short_name: string;
  service_fee_kobo: number;
}

interface LiveCablePackage {
  id: string;
  code: string;
  provider_code: string;
  provider_name: string;
  name: string;
  description?: string | null;
  price_kobo: number;
  fee_kobo: number;
  total_price_kobo: number;
}

interface LiveEducationProduct {
  id: string;
  code: string;
  provider_code: string;
  provider_name: string;
  name: string;
  description?: string | null;
  requires_profile_code: boolean;
  min_quantity: number;
  max_quantity: number;
  price_kobo: number;
  fee_kobo: number;
  total_price_kobo: number;
}

interface LiveBillReceipt {
  reference: string;
  service: 'Electricity' | 'Cable TV' | 'Education PIN';
  provider: string;
  productName: string;
  recipient: string;
  amountKobo: number;
  feeKobo: number;
  totalChargedKobo: number;
  status: string;
  createdAt: string;
  token?: string;
  pin?: string;
  serialNumber?: string;
}

interface DemoElectricityReceipt {
  discoName: string;
  discoShortCode: string;
  meterType: DemoMeterType;
  meterNumber: string;
  customerName: string;
  phone: string;
  amountKobo: number;
  simulatedToken?: string;
  reference: string;
  status: string;
  updatedBalanceKobo: number;
}

interface DemoCableReceipt {
  provider: DemoCableProvider;
  planName: string;
  durationLabel: string;
  smartcardNumber: string;
  customerName: string;
  phone: string;
  amountKobo: number;
  reference: string;
  status: string;
  updatedBalanceKobo: number;
}

function mapStatusBadgeValue(status: string): string {
  const normalized = status.toLowerCase();
  if (normalized === 'successful') return 'Successful';
  if (normalized === 'failed') return 'Failed';
  if (normalized === 'reversed') return 'Reversed';
  return 'Pending';
}

export function BuyElectricityScreen() {
  const {
    user,
    wallet,
    isDemoMode,
    authSource,
    submitDemoElectricityOrder,
    refreshLaravelWalletData,
  } = useMobileAuth();
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>();
  const { withLoading, isLoading } = useGlobalLoading();
  const inFlightRef = useRef(false);
  const isLiveSession = !isDemoMode && authSource === 'laravel';

  // Live state
  const [liveProviders, setLiveProviders] = useState<LiveElectricityProvider[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [liveDiscoCode, setLiveDiscoCode] = useState('');
  const [verifyingMeter, setVerifyingMeter] = useState(false);
  const [verifiedMeterName, setVerifiedMeterName] = useState<string | null>(null);
  const [liveReceipt, setLiveReceipt] = useState<LiveBillReceipt | null>(null);
  const [shareReceiptData, setShareReceiptData] = useState<ShareableReceiptInput | null>(null);

  // Demo state
  const [discoId, setDiscoId] = useState(DEMO_ELECTRICITY_DISCOS[0].id);
  const [customerName, setCustomerName] = useState(user?.fullName || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [demoReceipt, setDemoReceipt] = useState<DemoElectricityReceipt | null>(null);

  // Shared form state
  const [meterType, setMeterType] = useState<DemoMeterType>('Prepaid');
  const [meterNumber, setMeterNumber] = useState('');
  const [amount, setAmount] = useState('5000');
  const [orderIdempotencyKey, setOrderIdempotencyKey] = useState(() => createIdempotencyKey('elc'));
  const [message, setMessage] = useState('');
  const [isError, setIsError] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [transactionPin, setTransactionPin] = useState('');
  const [pinModalOpen, setPinModalOpen] = useState(false);

  const selectedDisco =
    DEMO_ELECTRICITY_DISCOS.find((d) => d.id === discoId) ?? DEMO_ELECTRICITY_DISCOS[0];
  const selectedLiveProvider =
    liveProviders.find((p) => p.code === liveDiscoCode) ?? liveProviders[0] ?? null;
  const parsedAmount = amount.trim() === '' ? Number.NaN : Number(amount);
  const detected = detectNigerianNetwork(phone);

  const resetOrderKey = () => {
    setOrderIdempotencyKey(createIdempotencyKey('elc'));
    setMessage('');
    setIsError(false);
  };

  const loadLiveProviders = useCallback(async () => {
    if (!isLiveSession) return;
    setCatalogLoading(true);
    setCatalogError('');
    try {
      const res = await mobileApiRequest<LiveElectricityProvider[]>(
        BILL_API_ROUTES.ELECTRICITY_PROVIDERS,
        { method: 'GET' }
      );
      const list = Array.isArray(res.data) ? res.data : [];
      if (!res.success || list.length === 0) {
        setCatalogError(res.message || 'Unable to load electricity providers.');
        setLiveProviders([]);
        return;
      }
      setLiveProviders(list);
      setLiveDiscoCode((prev) => (list.some((p) => p.code === prev) ? prev : list[0].code));
    } finally {
      setCatalogLoading(false);
    }
  }, [isLiveSession]);

  useEffect(() => {
    if (isLiveSession) {
      void loadLiveProviders();
      void refreshLaravelWalletData();
    }
  }, [isLiveSession, loadLiveProviders, refreshLaravelWalletData]);

  const handleVerifyMeter = async () => {
    if (meterNumber.trim().length < 8) {
      setIsError(true);
      setMessage('Enter a valid meter number (at least 8 digits).');
      return;
    }
    if (!liveDiscoCode) {
      setIsError(true);
      setMessage('Select an electricity provider.');
      return;
    }
    setVerifyingMeter(true);
    setMessage('');
    setIsError(false);
    try {
      const res = await mobileApiRequest<{
        customer_name?: string;
        customer_address?: string | null;
      }>(BILL_API_ROUTES.ELECTRICITY_VALIDATE, {
        method: 'POST',
        body: JSON.stringify({
          disco_code: liveDiscoCode,
          meter_type: meterType.toLowerCase(),
          meter_number: meterNumber.trim(),
        }),
      });
      if (!res.success || !res.data) {
        const msg = res.message || 'Unable to verify meter number.';
        setIsError(true);
        setMessage(msg);
        mobileNotify.error(msg);
        return;
      }
      const name = res.data.customer_name || 'Verified Customer';
      const addr = res.data.customer_address ? ` · ${res.data.customer_address}` : '';
      setVerifiedMeterName(`${name}${addr}`);
      mobileNotify.success('Meter verified.');
    } finally {
      setVerifyingMeter(false);
    }
  };

  const confirmLiveOrder = async () => {
    if (inFlightRef.current || isLoading) return;
    const pinCheck = validateBillTransactionPin(user?.transactionPinSet, transactionPin);
    if (!pinCheck.ok) {
      setIsError(true);
      setMessage(pinCheck.error);
      mobileNotify.error(pinCheck.error);
      return;
    }
    inFlightRef.current = true;
    setSubmitting(true);
    try {
      const res = await withLoading('Processing electricity payment...', () =>
        mobileApiRequest<{
          order?: {
            id?: string;
            reference: string;
            disco_code?: string;
            meter_type?: string;
            meter_number?: string;
            amount_kobo?: number;
            fee_kobo?: number;
            total_charged_kobo?: number;
            status?: string;
            created_at?: string;
          };
        }>(BILL_API_ROUTES.ELECTRICITY_ORDERS, {
          method: 'POST',
          idempotencyKey: orderIdempotencyKey,
          body: JSON.stringify({
            disco_code: liveDiscoCode,
            meter_type: meterType.toLowerCase(),
            meter_number: meterNumber.trim(),
            amount: parsedAmount,
            transaction_pin: pinCheck.pin,
          }),
        })
      );
      void refreshLaravelWalletData();
      const order = res.data?.order;
      if (!res.success || !order) {
        const msg = res.message || 'Unable to process electricity payment.';
        setIsError(true);
        setMessage(msg);
        mobileNotify.error(msg);
        return;
      }

      let tokenValue: string | undefined;
      if (order.status === 'successful' && meterType === 'Prepaid') {
        const detailRes = await mobileApiRequest<{ token?: string | null }>(
          BILL_API_ROUTES.ELECTRICITY_ORDER_DETAIL(order.reference),
          { method: 'GET' }
        );
        if (detailRes.success && detailRes.data?.token) {
          tokenValue = detailRes.data.token;
        }
      }

      setLiveReceipt({
        reference: order.reference,
        service: 'Electricity',
        provider: (order.disco_code || liveDiscoCode).toUpperCase(),
        productName: `${(order.disco_code || liveDiscoCode).toUpperCase()} ${meterType} Electricity`,
        recipient: order.meter_number || meterNumber.trim(),
        amountKobo: Number(order.amount_kobo ?? Math.round(parsedAmount * 100)),
        feeKobo: Number(order.fee_kobo ?? 0),
        totalChargedKobo: Number(order.total_charged_kobo ?? Math.round(parsedAmount * 100)),
        status: mapStatusBadgeValue(String(order.status || 'pending')),
        createdAt: order.created_at || new Date().toISOString(),
        token: tokenValue,
      });
      setMessage(res.message || 'Electricity payment submitted.');
      mobileNotify.success(res.message || 'Electricity payment submitted.');
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
      setPinModalOpen(false);
      setTransactionPin('');
    }
  };

  const handleSubmit = async () => {
    if (inFlightRef.current || isLoading) return;
    setMessage('');
    setIsError(false);

    if (isLiveSession) {
      if (!liveDiscoCode || meterNumber.trim().length < 8) {
        setIsError(true);
        setMessage('Select a DisCo and enter a valid meter number (at least 8 digits).');
        return;
      }
      if (!Number.isFinite(parsedAmount) || parsedAmount < 1000) {
        setIsError(true);
        setMessage('Enter a valid amount of at least ₦1,000.');
        return;
      }
      if (!user?.transactionPinSet) {
        const err = 'Set your 4-digit transaction PIN in Security Settings before paying bills.';
        setIsError(true);
        setMessage(err);
        mobileNotify.error(err);
        return;
      }
      setTransactionPin('');
      setPinModalOpen(true);
      return;
    }

    inFlightRef.current = true;
    setSubmitting(true);
    try {
      const result = await withLoading('Loading...', async () => {
        await new Promise((resolve) => setTimeout(resolve, 180));
        return submitDemoElectricityOrder({
          discoId,
          meterType,
          meterNumber,
          customerName,
          phone,
          amountNaira: parsedAmount,
          idempotencyKey: orderIdempotencyKey,
        });
      });

      if (!result.ok || !result.transaction || !result.wallet || !result.disco) {
        setIsError(true);
        setMessage(result.error || 'Could not complete demo electricity payment.');
        return;
      }

      setDemoReceipt({
        discoName: result.disco.name,
        discoShortCode: result.disco.shortCode,
        meterType,
        meterNumber: meterNumber.replace(/\s+/g, ''),
        customerName: customerName.trim(),
        phone: normalizeNigerianPhone(phone),
        amountKobo: result.transaction.amountKobo,
        simulatedToken: result.simulatedToken,
        reference: result.transaction.reference,
        status: `${result.transaction.status} (DEMO)`,
        updatedBalanceKobo: result.wallet.availableBalanceKobo,
      });
      setMessage(
        `DEMO electricity payment recorded (${result.transaction.reference}). Simulated only — no live utility payment or real electricity token was generated.`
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
      <View style={styles.walletBanner}>
        <Text style={styles.walletBannerLabel}>
          {isLiveSession ? 'Available Wallet Balance' : 'Demo Wallet Balance'}
        </Text>
        <Text style={styles.walletBannerValue}>{formatKobo(wallet?.availableBalanceKobo ?? 0)}</Text>
      </View>

      <View style={styles.formCard}>
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.labelFirst}>Electricity Provider (DisCo)</Text>
          {!isLiveSession ? (
            <View style={styles.demoBadge}>
              <Text style={styles.demoBadgeText}>DEMO CATALOG</Text>
            </View>
          ) : null}
        </View>

        {isLiveSession ? (
          catalogLoading ? (
            <LoadingSpinner label="Loading electricity providers..." />
          ) : catalogError ? (
            <View style={[styles.feedbackBox, styles.feedbackError]}>
              <Text style={[styles.feedbackText, styles.feedbackErrorText]}>{catalogError}</Text>
              <Pressable style={styles.secondaryBtn} onPress={() => void loadLiveProviders()}>
                <Text style={styles.secondaryBtnText}>Retry Loading Providers</Text>
              </Pressable>
            </View>
          ) : (
            <>
              <View style={styles.chipRow}>
                {liveProviders.map((prov) => (
                  <Pressable
                    key={prov.code}
                    onPress={() => {
                      setLiveDiscoCode(prov.code);
                      setVerifiedMeterName(null);
                      resetOrderKey();
                    }}
                    style={[styles.chip, liveDiscoCode === prov.code && styles.chipActive]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        liveDiscoCode === prov.code && styles.chipTextActive,
                      ]}
                    >
                      {prov.short_name || prov.code.toUpperCase()}
                    </Text>
                  </Pressable>
                ))}
              </View>
              {selectedLiveProvider ? (
                <Text style={styles.helperSub}>
                  {selectedLiveProvider.name}
                  {selectedLiveProvider.states_covered
                    ? ` · ${selectedLiveProvider.states_covered}`
                    : ''}
                  {selectedLiveProvider.service_fee_kobo > 0
                    ? ` · Fee ${formatKobo(selectedLiveProvider.service_fee_kobo)}`
                    : ''}
                </Text>
              ) : null}
            </>
          )
        ) : (
          <>
            <View style={styles.chipRow}>
              {DEMO_ELECTRICITY_DISCOS.map((disco) => (
                <Pressable
                  key={disco.id}
                  onPress={() => {
                    setDiscoId(disco.id);
                    resetOrderKey();
                  }}
                  style={[styles.chip, discoId === disco.id && styles.chipActive]}
                >
                  <Text style={[styles.chipText, discoId === disco.id && styles.chipTextActive]}>
                    {disco.shortCode}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.helperSub}>
              {selectedDisco.name} · {selectedDisco.coverage}
            </Text>
          </>
        )}

        <Text style={styles.label}>Meter Type</Text>
        <View style={styles.segmentRow}>
          {(['Prepaid', 'Postpaid'] as const).map((type) => (
            <Pressable
              key={type}
              onPress={() => {
                setMeterType(type);
                setVerifiedMeterName(null);
                resetOrderKey();
              }}
              style={[styles.segmentBtn, meterType === type && styles.segmentBtnActive]}
            >
              <Text style={[styles.segmentText, meterType === type && styles.segmentTextActive]}>
                {type}
              </Text>
            </Pressable>
          ))}
        </View>

        <Text style={styles.label}>Meter Number</Text>
        <FintechInput
          value={meterNumber}
          onChangeText={(value) => {
            setMeterNumber(value);
            setVerifiedMeterName(null);
            resetOrderKey();
          }}
          keyboardType="number-pad"
          placeholder="e.g. 45012345678"
        />

        {isLiveSession ? (
          <>
            <Pressable
              style={[styles.secondaryBtn, verifyingMeter && styles.disabledBtn]}
              disabled={verifyingMeter}
              onPress={() => void handleVerifyMeter()}
            >
              <Text style={styles.secondaryBtnText}>
                {verifyingMeter ? 'Verifying Meter...' : 'Verify Meter Number'}
              </Text>
            </Pressable>
            {verifiedMeterName ? (
              <View style={[styles.feedbackBox, styles.feedbackInfo]}>
                <Text style={styles.feedbackText}>Verified: {verifiedMeterName}</Text>
              </View>
            ) : null}
          </>
        ) : (
          <>
            <Text style={styles.label}>Customer / Account Holder Name</Text>
            <FintechInput
              value={customerName}
              onChangeText={(value) => {
                setCustomerName(value);
                resetOrderKey();
              }}
              placeholder="Enter customer full name"
            />

            <Text style={styles.label}>Customer Phone Number</Text>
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
          </>
        )}

        <Text style={styles.label}>Amount (NGN · Min ₦1,000)</Text>
        <FintechInput
          value={amount}
          onChangeText={(value) => {
            setAmount(value);
            resetOrderKey();
          }}
          keyboardType="numeric"
          placeholder="5000"
        />

        <View style={styles.quickRow}>
          {QUICK_ELECTRICITY_AMOUNTS.map((amt) => (
            <Pressable
              key={amt}
              onPress={() => {
                setAmount(String(amt));
                resetOrderKey();
              }}
              style={[styles.quickChip, Number(amount) === amt && styles.quickChipActive]}
            >
              <Text
                style={[styles.quickChipText, Number(amount) === amt && styles.quickChipTextActive]}
              >
                ₦{amt.toLocaleString()}
              </Text>
            </Pressable>
          ))}
        </View>

        {message ? (
          <View style={[styles.feedbackBox, isError ? styles.feedbackError : styles.feedbackInfo]}>
            <Text style={[styles.feedbackText, isError && styles.feedbackErrorText]}>
              {message}
            </Text>
          </View>
        ) : null}

        {isLiveSession ? (
          <BillTransactionPinSection
            transactionPinSet={user?.transactionPinSet}
            pin={transactionPin}
            onChangePin={setTransactionPin}
            disabled={submitting || isLoading}
            onGoToSecurity={() => navigation.navigate('SecuritySettings')}
          />
        ) : null}

        <View style={styles.receiptCard}>
          <Text style={styles.receiptTitle}>Order Summary</Text>
          <View style={styles.receiptRow}>
            <Text style={styles.receiptKey}>DisCo</Text>
            <Text style={styles.receiptVal}>
              {isLiveSession
                ? selectedLiveProvider?.short_name || selectedLiveProvider?.name || liveDiscoCode || '—'
                : selectedDisco.shortCode}
            </Text>
          </View>
          <View style={styles.receiptRow}>
            <Text style={styles.receiptKey}>Meter ({meterType})</Text>
            <Text style={styles.receiptValMono}>{meterNumber.trim() || 'Not entered'}</Text>
          </View>
          <View style={[styles.receiptRow, styles.receiptRowLast]}>
            <Text style={styles.receiptKey}>Amount</Text>
            <Text style={styles.receiptValMono}>
              {Number.isFinite(parsedAmount) && parsedAmount > 0
                ? formatKobo(Math.round(parsedAmount * 100))
                : '₦0.00'}
            </Text>
          </View>
        </View>

        <Pressable
          style={[
            styles.primaryBtn,
            (submitting || isLoading || (isLiveSession && (catalogLoading || !user?.transactionPinSet))) &&
              styles.disabledBtn,
          ]}
          disabled={submitting || isLoading || (isLiveSession && (catalogLoading || !user?.transactionPinSet))}
          onPress={() => void handleSubmit()}
        >
          {submitting || isLoading ? (
            <ButtonLoadingContent label="Processing..." />
          ) : (
            <Text style={styles.primaryBtnText}>
              {isLiveSession
                ? `Pay ${meterType} Electricity`
                : `Pay ${meterType} Electricity (Demo)`}
            </Text>
          )}
        </Pressable>

        {liveReceipt ? (
          <View style={styles.receiptCard}>
            <View style={styles.receiptHeader}>
              <Text style={styles.receiptTitle}>Electricity Receipt</Text>
              <StatusBadge status={liveReceipt.status} />
            </View>
            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>DisCo</Text>
              <Text style={styles.receiptVal}>{liveReceipt.provider}</Text>
            </View>
            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Meter Number</Text>
              <Text style={styles.receiptValMono}>{liveReceipt.recipient}</Text>
            </View>
            {liveReceipt.token ? (
              <View style={styles.receiptRow}>
                <Text style={styles.receiptKey}>Prepaid Token</Text>
                <Text style={styles.receiptValMono}>{liveReceipt.token}</Text>
              </View>
            ) : null}
            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Total Charged</Text>
              <Text style={styles.receiptValMono}>{formatKobo(liveReceipt.totalChargedKobo)}</Text>
            </View>
            <View style={[styles.receiptRow, styles.receiptRowLast]}>
              <Text style={styles.receiptKey}>Reference</Text>
              <Text style={styles.receiptValMono}>{liveReceipt.reference}</Text>
            </View>
            <View style={styles.receiptActionRow}>
              <Pressable
                style={[styles.secondaryBtn, styles.receiptActionBtn]}
                onPress={() =>
                  void Share.share({
                    message: `SwiftPay Electricity Receipt\nRef: ${liveReceipt.reference}\nDisCo: ${liveReceipt.provider}\nMeter: ${liveReceipt.recipient}\nAmount: ${formatKobo(liveReceipt.totalChargedKobo)}${liveReceipt.token ? `\nToken: ${liveReceipt.token}` : ''}`,
                  })
                }
              >
                <Text style={styles.secondaryBtnText}>Share Text</Text>
              </Pressable>
              <Pressable
                style={[styles.secondaryBtn, styles.receiptActionBtn]}
                onPress={() =>
                  setShareReceiptData({
                    reference: liveReceipt.reference,
                    service: 'Electricity',
                    productName: liveReceipt.productName,
                    networkOrProvider: liveReceipt.provider,
                    recipient: liveReceipt.recipient,
                    amountNaira: koboToNaira(liveReceipt.amountKobo),
                    feeNaira: koboToNaira(liveReceipt.feeKobo),
                    totalNaira: koboToNaira(liveReceipt.totalChargedKobo),
                    status: liveReceipt.status,
                    createdAt: liveReceipt.createdAt,
                  })
                }
              >
                <Text style={styles.secondaryBtnText}>Share Image</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {demoReceipt ? (
          <View style={styles.receiptCard}>
            <View style={styles.receiptHeader}>
              <Text style={styles.receiptTitle}>DEMO Electricity Receipt</Text>
              <View style={styles.demoBadge}>
                <Text style={styles.demoBadgeText}>DEMO · SIMULATED</Text>
              </View>
            </View>
            <Text style={styles.receiptNotice}>
              Simulated demo record only. No actual DisCo vending or real meter token was issued.
            </Text>

            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Provider</Text>
              <Text style={styles.receiptVal}>
                {demoReceipt.discoShortCode} ({demoReceipt.discoName})
              </Text>
            </View>
            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Meter</Text>
              <Text style={styles.receiptValMono}>
                {demoReceipt.meterNumber} · {demoReceipt.meterType}
              </Text>
            </View>
            {demoReceipt.simulatedToken ? (
              <View style={styles.receiptRow}>
                <Text style={styles.receiptKey}>Simulated Token</Text>
                <Text style={styles.receiptValMono}>{demoReceipt.simulatedToken}</Text>
              </View>
            ) : null}
            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Amount</Text>
              <Text style={styles.receiptValMono}>{formatKobo(demoReceipt.amountKobo)}</Text>
            </View>
            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Reference</Text>
              <Text style={styles.receiptValMono}>{demoReceipt.reference}</Text>
            </View>
            <View style={[styles.receiptRow, styles.receiptRowLast]}>
              <Text style={styles.receiptKey}>Updated Demo Balance</Text>
              <Text style={styles.receiptValMono}>{formatKobo(demoReceipt.updatedBalanceKobo)}</Text>
            </View>

            <Pressable
              style={styles.secondaryBtn}
              onPress={() => {
                setDemoReceipt(null);
                resetOrderKey();
              }}
            >
              <Text style={styles.secondaryBtnText}>Start New Demo Payment</Text>
            </Pressable>
          </View>
        ) : null}
      </View>

      <MobilePinAuthorizeModal
        visible={pinModalOpen}
        onClose={() => {
          setPinModalOpen(false);
          setTransactionPin('');
        }}
        title="Authorize Electricity"
        amountLabel={formatKobo(
          Math.round((Number.isFinite(parsedAmount) ? parsedAmount : 0) * 100) +
            (selectedLiveProvider?.service_fee_kobo ?? 0)
        )}
        summaryText={`${(liveDiscoCode || 'DISCO').toUpperCase()} • ${meterType} • ${meterNumber.trim()}`}
        pin={transactionPin}
        onChangePin={setTransactionPin}
        onConfirm={() => void confirmLiveOrder()}
        submitting={submitting}
      />
      <ReceiptShareModal
        visible={Boolean(shareReceiptData)}
        receipt={shareReceiptData}
        onClose={() => setShareReceiptData(null)}
      />
    </ScrollView>
  );
}

export function BuyCableTvScreen() {
  const {
    user,
    wallet,
    isDemoMode,
    authSource,
    submitDemoCableTvOrder,
    refreshLaravelWalletData,
  } = useMobileAuth();
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>();
  const { withLoading, isLoading } = useGlobalLoading();
  const inFlightRef = useRef(false);
  const isLiveSession = !isDemoMode && authSource === 'laravel';

  // Live state
  const [liveProviders, setLiveProviders] = useState<LiveCableProvider[]>([]);
  const [livePackages, setLivePackages] = useState<LiveCablePackage[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [liveProviderCode, setLiveProviderCode] = useState('');
  const [livePackageCode, setLivePackageCode] = useState('');
  const [verifyingCable, setVerifyingCable] = useState(false);
  const [verifiedCableName, setVerifiedCableName] = useState<string | null>(null);
  const [liveReceipt, setLiveReceipt] = useState<LiveBillReceipt | null>(null);
  const [shareReceiptData, setShareReceiptData] = useState<ShareableReceiptInput | null>(null);

  // Demo state
  const [provider, setProvider] = useState<DemoCableProvider>('DStv');
  const providerPlans = DEMO_CABLE_PLANS.filter((p) => p.provider === provider && p.active);
  const [selectedPlanId, setSelectedPlanId] = useState(providerPlans[0]?.id ?? '');
  const [customerName, setCustomerName] = useState(user?.fullName || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [demoReceipt, setDemoReceipt] = useState<DemoCableReceipt | null>(null);

  // Shared state
  const [smartcardNumber, setSmartcardNumber] = useState('');
  const [orderIdempotencyKey, setOrderIdempotencyKey] = useState(() => createIdempotencyKey('cbl'));
  const [message, setMessage] = useState('');
  const [isError, setIsError] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [transactionPin, setTransactionPin] = useState('');
  const [pinModalOpen, setPinModalOpen] = useState(false);

  const detected = detectNigerianNetwork(phone);
  const filteredLivePackages = livePackages.filter((pkg) => pkg.provider_code === liveProviderCode);

  const resetOrderKey = () => {
    setOrderIdempotencyKey(createIdempotencyKey('cbl'));
    setMessage('');
    setIsError(false);
  };

  const loadLiveCableCatalog = useCallback(async () => {
    if (!isLiveSession) return;
    setCatalogLoading(true);
    setCatalogError('');
    try {
      const [provRes, pkgRes] = await Promise.all([
        mobileApiRequest<LiveCableProvider[]>(BILL_API_ROUTES.CABLE_PROVIDERS, { method: 'GET' }),
        mobileApiRequest<LiveCablePackage[]>(BILL_API_ROUTES.CABLE_PACKAGES, { method: 'GET' }),
      ]);
      const provList = Array.isArray(provRes.data) ? provRes.data : [];
      const pkgList = Array.isArray(pkgRes.data) ? pkgRes.data : [];
      if (!provRes.success || provList.length === 0) {
        setCatalogError(provRes.message || 'Unable to load Cable TV providers.');
        setLiveProviders([]);
        setLivePackages([]);
        return;
      }
      setLiveProviders(provList);
      setLivePackages(pkgList);
      const nextProvCode = provList.some((p) => p.code === liveProviderCode)
        ? liveProviderCode
        : provList[0].code;
      setLiveProviderCode(nextProvCode);
      const matchingPkgs = pkgList.filter((p) => p.provider_code === nextProvCode);
      if (matchingPkgs.length > 0) {
        setLivePackageCode((prev) =>
          matchingPkgs.some((p) => p.code === prev) ? prev : matchingPkgs[0].code
        );
      }
    } finally {
      setCatalogLoading(false);
    }
  }, [isLiveSession, liveProviderCode]);

  useEffect(() => {
    if (isLiveSession) {
      void loadLiveCableCatalog();
      void refreshLaravelWalletData();
    }
  }, [isLiveSession, loadLiveCableCatalog, refreshLaravelWalletData]);

  const handleVerifyCable = async () => {
    if (smartcardNumber.trim().length < 8) {
      setIsError(true);
      setMessage('Enter a valid IUC / Smartcard number.');
      return;
    }
    if (!liveProviderCode) {
      setIsError(true);
      setMessage('Select a Cable TV provider.');
      return;
    }
    setVerifyingCable(true);
    setMessage('');
    setIsError(false);
    try {
      const res = await mobileApiRequest<{
        customer_name?: string;
        current_bouquet?: string | null;
      }>(BILL_API_ROUTES.CABLE_VALIDATE, {
        method: 'POST',
        body: JSON.stringify({
          provider_code: liveProviderCode,
          smartcard_number: smartcardNumber.trim(),
        }),
      });
      if (!res.success || !res.data) {
        const msg = res.message || 'Unable to verify smartcard number.';
        setIsError(true);
        setMessage(msg);
        mobileNotify.error(msg);
        return;
      }
      const name = res.data.customer_name || 'Verified Subscriber';
      const bouquet = res.data.current_bouquet ? ` · ${res.data.current_bouquet}` : '';
      setVerifiedCableName(`${name}${bouquet}`);
      mobileNotify.success('Smartcard verified.');
    } finally {
      setVerifyingCable(false);
    }
  };

  const confirmLiveOrder = async () => {
    if (inFlightRef.current || isLoading) return;
    const pkg = filteredLivePackages.find((p) => p.code === livePackageCode);
    if (!pkg || !liveProviderCode) return;
    const pinCheck = validateBillTransactionPin(user?.transactionPinSet, transactionPin);
    if (!pinCheck.ok) {
      setIsError(true);
      setMessage(pinCheck.error);
      mobileNotify.error(pinCheck.error);
      return;
    }
    inFlightRef.current = true;
    setSubmitting(true);
    try {
      const res = await withLoading('Processing Cable TV payment...', () =>
        mobileApiRequest<{
          order?: {
            id?: string;
            reference: string;
            provider_code?: string;
            package_name?: string;
            smartcard_number?: string;
            amount_kobo?: number;
            fee_kobo?: number;
            total_charged_kobo?: number;
            status?: string;
            created_at?: string;
          };
        }>(BILL_API_ROUTES.CABLE_ORDERS, {
          method: 'POST',
          idempotencyKey: orderIdempotencyKey,
          body: JSON.stringify({
            provider_code: liveProviderCode,
            package_code: pkg.code,
            smartcard_number: smartcardNumber.trim(),
            transaction_pin: pinCheck.pin,
          }),
        })
      );
      void refreshLaravelWalletData();
      const order = res.data?.order;
      if (!res.success || !order) {
        const msg = res.message || 'Unable to process Cable TV renewal.';
        setIsError(true);
        setMessage(msg);
        mobileNotify.error(msg);
        return;
      }
      setLiveReceipt({
        reference: order.reference,
        service: 'Cable TV',
        provider: (order.provider_code || liveProviderCode).toUpperCase(),
        productName: order.package_name || pkg.name,
        recipient: order.smartcard_number || smartcardNumber.trim(),
        amountKobo: Number(order.amount_kobo ?? pkg.price_kobo),
        feeKobo: Number(order.fee_kobo ?? pkg.fee_kobo),
        totalChargedKobo: Number(order.total_charged_kobo ?? pkg.total_price_kobo),
        status: mapStatusBadgeValue(String(order.status || 'pending')),
        createdAt: order.created_at || new Date().toISOString(),
      });
      setMessage(res.message || 'Cable TV subscription submitted.');
      mobileNotify.success(res.message || 'Cable TV subscription submitted.');
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
      setPinModalOpen(false);
      setTransactionPin('');
    }
  };

  const handleSubmit = async () => {
    if (inFlightRef.current || isLoading) return;
    setMessage('');
    setIsError(false);

    if (isLiveSession) {
      const pkg = filteredLivePackages.find((p) => p.code === livePackageCode);
      if (!pkg || !liveProviderCode || smartcardNumber.trim().length < 8) {
        setIsError(true);
        setMessage('Select a bouquet and enter a valid smartcard number.');
        return;
      }
      if (!user?.transactionPinSet) {
        const err = 'Set your 4-digit transaction PIN in Security Settings before paying bills.';
        setIsError(true);
        setMessage(err);
        mobileNotify.error(err);
        return;
      }
      setTransactionPin('');
      setPinModalOpen(true);
      return;
    }

    inFlightRef.current = true;
    setSubmitting(true);
    try {
      const result = await withLoading('Loading...', async () => {
        await new Promise((resolve) => setTimeout(resolve, 180));
        return submitDemoCableTvOrder({
          provider,
          planId: selectedPlanId,
          smartcardNumber,
          customerName,
          phone,
          idempotencyKey: orderIdempotencyKey,
        });
      });

      if (!result.ok || !result.transaction || !result.wallet || !result.plan) {
        setIsError(true);
        setMessage(result.error || 'Could not complete demo Cable TV payment.');
        return;
      }

      setDemoReceipt({
        provider: result.plan.provider,
        planName: result.plan.name,
        durationLabel: result.plan.durationLabel,
        smartcardNumber: smartcardNumber.replace(/\s+/g, ''),
        customerName: customerName.trim(),
        phone: normalizeNigerianPhone(phone),
        amountKobo: result.transaction.amountKobo,
        reference: result.transaction.reference,
        status: `${result.transaction.status} (DEMO)`,
        updatedBalanceKobo: result.wallet.availableBalanceKobo,
      });
      setMessage(
        `DEMO Cable TV renewal recorded (${result.transaction.reference}). Simulated only — no live decoder activation occurred.`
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
      <View style={styles.walletBanner}>
        <Text style={styles.walletBannerLabel}>
          {isLiveSession ? 'Available Wallet Balance' : 'Demo Wallet Balance'}
        </Text>
        <Text style={styles.walletBannerValue}>{formatKobo(wallet?.availableBalanceKobo ?? 0)}</Text>
      </View>

      <View style={styles.formCard}>
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.labelFirst}>Cable TV Provider</Text>
          {!isLiveSession ? (
            <View style={styles.demoBadge}>
              <Text style={styles.demoBadgeText}>DEMO PLANS</Text>
            </View>
          ) : null}
        </View>

        {isLiveSession ? (
          catalogLoading ? (
            <LoadingSpinner label="Loading Cable TV packages..." />
          ) : catalogError ? (
            <View style={[styles.feedbackBox, styles.feedbackError]}>
              <Text style={[styles.feedbackText, styles.feedbackErrorText]}>{catalogError}</Text>
              <Pressable style={styles.secondaryBtn} onPress={() => void loadLiveCableCatalog()}>
                <Text style={styles.secondaryBtnText}>Retry Loading Packages</Text>
              </Pressable>
            </View>
          ) : (
            <>
              <View style={styles.chipRow}>
                {liveProviders.map((prov) => (
                  <Pressable
                    key={prov.code}
                    onPress={() => {
                      setLiveProviderCode(prov.code);
                      const firstMatch = livePackages.find((p) => p.provider_code === prov.code);
                      setLivePackageCode(firstMatch?.code ?? '');
                      setVerifiedCableName(null);
                      resetOrderKey();
                    }}
                    style={[styles.chip, liveProviderCode === prov.code && styles.chipActive]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        liveProviderCode === prov.code && styles.chipTextActive,
                      ]}
                    >
                      {prov.short_name || prov.name}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <Text style={styles.label}>Select Bouquet</Text>
              {filteredLivePackages.length === 0 ? (
                <Text style={styles.helperSub}>No packages available for this provider.</Text>
              ) : (
                filteredLivePackages.map((pkg) => (
                  <Pressable
                    key={pkg.code}
                    onPress={() => {
                      setLivePackageCode(pkg.code);
                      resetOrderKey();
                    }}
                    style={[styles.planCard, livePackageCode === pkg.code && styles.planCardActive]}
                  >
                    <View style={styles.planInfoCol}>
                      <Text style={styles.planName}>{pkg.name}</Text>
                      {pkg.description ? (
                        <Text style={styles.planMeta}>{pkg.description}</Text>
                      ) : null}
                    </View>
                    <Text style={styles.planPrice}>{formatKobo(pkg.total_price_kobo)}</Text>
                  </Pressable>
                ))
              )}
            </>
          )
        ) : (
          <>
            <View style={styles.chipRow}>
              {DEMO_CABLE_PROVIDERS.map((prov) => (
                <Pressable
                  key={prov}
                  onPress={() => {
                    setProvider(prov);
                    const firstPlan = DEMO_CABLE_PLANS.find((p) => p.provider === prov && p.active);
                    setSelectedPlanId(firstPlan?.id || '');
                    resetOrderKey();
                  }}
                  style={[styles.chip, provider === prov && styles.chipActive]}
                >
                  <Text style={[styles.chipText, provider === prov && styles.chipTextActive]}>
                    {prov}
                  </Text>
                </Pressable>
              ))}
            </View>

            <Text style={styles.label}>Select Bouquet ({provider})</Text>
            {providerPlans.map((plan) => (
              <Pressable
                key={plan.id}
                onPress={() => {
                  setSelectedPlanId(plan.id);
                  resetOrderKey();
                }}
                style={[styles.planCard, selectedPlanId === plan.id && styles.planCardActive]}
              >
                <View style={styles.planInfoCol}>
                  <Text style={styles.planName}>{plan.name}</Text>
                  <Text style={styles.planMeta}>
                    {plan.provider} · {plan.durationLabel} (Demo)
                  </Text>
                </View>
                <Text style={styles.planPrice}>{formatKobo(plan.priceKobo)}</Text>
              </Pressable>
            ))}
          </>
        )}

        <Text style={styles.label}>Smartcard / IUC Number</Text>
        <FintechInput
          value={smartcardNumber}
          onChangeText={(value) => {
            setSmartcardNumber(value);
            setVerifiedCableName(null);
            resetOrderKey();
          }}
          keyboardType="number-pad"
          placeholder="e.g. 7023456789"
        />

        {isLiveSession ? (
          <>
            <Pressable
              style={[styles.secondaryBtn, verifyingCable && styles.disabledBtn]}
              disabled={verifyingCable}
              onPress={() => void handleVerifyCable()}
            >
              <Text style={styles.secondaryBtnText}>
                {verifyingCable ? 'Verifying Smartcard...' : 'Verify Smartcard / IUC'}
              </Text>
            </Pressable>
            {verifiedCableName ? (
              <View style={[styles.feedbackBox, styles.feedbackInfo]}>
                <Text style={styles.feedbackText}>Verified: {verifiedCableName}</Text>
              </View>
            ) : null}
          </>
        ) : (
          <>
            <Text style={styles.label}>Subscriber Name</Text>
            <FintechInput
              value={customerName}
              onChangeText={(value) => {
                setCustomerName(value);
                resetOrderKey();
              }}
              placeholder="Enter subscriber full name"
            />

            <Text style={styles.label}>Contact Phone Number</Text>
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
          </>
        )}

        {message ? (
          <View style={[styles.feedbackBox, isError ? styles.feedbackError : styles.feedbackInfo]}>
            <Text style={[styles.feedbackText, isError && styles.feedbackErrorText]}>
              {message}
            </Text>
          </View>
        ) : null}

        {isLiveSession ? (
          <BillTransactionPinSection
            transactionPinSet={user?.transactionPinSet}
            pin={transactionPin}
            onChangePin={setTransactionPin}
            disabled={submitting || isLoading}
            onGoToSecurity={() => navigation.navigate('SecuritySettings')}
          />
        ) : null}

        <View style={styles.receiptCard}>
          <Text style={styles.receiptTitle}>Order Summary</Text>
          <View style={styles.receiptRow}>
            <Text style={styles.receiptKey}>Provider</Text>
            <Text style={styles.receiptVal}>
              {isLiveSession ? liveProviderCode || '—' : provider}
            </Text>
          </View>
          <View style={styles.receiptRow}>
            <Text style={styles.receiptKey}>Smartcard / IUC</Text>
            <Text style={styles.receiptValMono}>{smartcardNumber.trim() || 'Not entered'}</Text>
          </View>
          <View style={[styles.receiptRow, styles.receiptRowLast]}>
            <Text style={styles.receiptKey}>Total</Text>
            <Text style={styles.receiptValMono}>
              {(() => {
                if (isLiveSession) {
                  const pkg =
                    filteredLivePackages.find((p) => p.code === livePackageCode) ??
                    filteredLivePackages[0];
                  return pkg ? formatKobo(pkg.total_price_kobo) : '₦0.00';
                }
                const demoPlan =
                  providerPlans.find((p) => p.id === selectedPlanId) ?? providerPlans[0];
                return demoPlan ? formatKobo(demoPlan.priceKobo) : '₦0.00';
              })()}
            </Text>
          </View>
        </View>

        <Pressable
          style={[
            styles.primaryBtn,
            (submitting || isLoading || (isLiveSession && (catalogLoading || !user?.transactionPinSet))) &&
              styles.disabledBtn,
          ]}
          disabled={submitting || isLoading || (isLiveSession && (catalogLoading || !user?.transactionPinSet))}
          onPress={() => void handleSubmit()}
        >
          {submitting || isLoading ? (
            <ButtonLoadingContent label="Processing..." />
          ) : (
            <Text style={styles.primaryBtnText}>
              {isLiveSession
                ? 'Pay Cable TV Subscription'
                : `Pay ${provider} Subscription (Demo)`}
            </Text>
          )}
        </Pressable>

        {liveReceipt ? (
          <View style={styles.receiptCard}>
            <View style={styles.receiptHeader}>
              <Text style={styles.receiptTitle}>Cable TV Receipt</Text>
              <StatusBadge status={liveReceipt.status} />
            </View>
            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Provider</Text>
              <Text style={styles.receiptVal}>{liveReceipt.provider}</Text>
            </View>
            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Package</Text>
              <Text style={styles.receiptVal}>{liveReceipt.productName}</Text>
            </View>
            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Smartcard / IUC</Text>
              <Text style={styles.receiptValMono}>{liveReceipt.recipient}</Text>
            </View>
            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Total Charged</Text>
              <Text style={styles.receiptValMono}>{formatKobo(liveReceipt.totalChargedKobo)}</Text>
            </View>
            <View style={[styles.receiptRow, styles.receiptRowLast]}>
              <Text style={styles.receiptKey}>Reference</Text>
              <Text style={styles.receiptValMono}>{liveReceipt.reference}</Text>
            </View>
            <View style={styles.receiptActionRow}>
              <Pressable
                style={[styles.secondaryBtn, styles.receiptActionBtn]}
                onPress={() =>
                  void Share.share({
                    message: `SwiftPay Cable TV Receipt\nRef: ${liveReceipt.reference}\nProvider: ${liveReceipt.provider}\nPlan: ${liveReceipt.productName}\nSmartcard: ${liveReceipt.recipient}\nTotal: ${formatKobo(liveReceipt.totalChargedKobo)}`,
                  })
                }
              >
                <Text style={styles.secondaryBtnText}>Share Text</Text>
              </Pressable>
              <Pressable
                style={[styles.secondaryBtn, styles.receiptActionBtn]}
                onPress={() =>
                  setShareReceiptData({
                    reference: liveReceipt.reference,
                    service: 'Cable TV',
                    productName: liveReceipt.productName,
                    networkOrProvider: liveReceipt.provider,
                    recipient: liveReceipt.recipient,
                    amountNaira: koboToNaira(liveReceipt.amountKobo),
                    feeNaira: koboToNaira(liveReceipt.feeKobo),
                    totalNaira: koboToNaira(liveReceipt.totalChargedKobo),
                    status: liveReceipt.status,
                    createdAt: liveReceipt.createdAt,
                  })
                }
              >
                <Text style={styles.secondaryBtnText}>Share Image</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {demoReceipt ? (
          <View style={styles.receiptCard}>
            <View style={styles.receiptHeader}>
              <Text style={styles.receiptTitle}>DEMO Cable TV Receipt</Text>
              <View style={styles.demoBadge}>
                <Text style={styles.demoBadgeText}>DEMO · SIMULATED</Text>
              </View>
            </View>
            <Text style={styles.receiptNotice}>
              Simulated demo record only. No actual DStv, GOtv, or StarTimes subscription was activated.
            </Text>

            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Provider</Text>
              <Text style={styles.receiptVal}>{demoReceipt.provider}</Text>
            </View>
            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Plan</Text>
              <Text style={styles.receiptVal}>
                {demoReceipt.planName} ({demoReceipt.durationLabel})
              </Text>
            </View>
            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Smartcard / IUC</Text>
              <Text style={styles.receiptValMono}>{demoReceipt.smartcardNumber}</Text>
            </View>
            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Amount</Text>
              <Text style={styles.receiptValMono}>{formatKobo(demoReceipt.amountKobo)}</Text>
            </View>
            <View style={styles.receiptRow}>
              <Text style={styles.receiptKey}>Reference</Text>
              <Text style={styles.receiptValMono}>{demoReceipt.reference}</Text>
            </View>
            <View style={[styles.receiptRow, styles.receiptRowLast]}>
              <Text style={styles.receiptKey}>Updated Demo Balance</Text>
              <Text style={styles.receiptValMono}>{formatKobo(demoReceipt.updatedBalanceKobo)}</Text>
            </View>

            <Pressable
              style={styles.secondaryBtn}
              onPress={() => {
                setDemoReceipt(null);
                resetOrderKey();
              }}
            >
              <Text style={styles.secondaryBtnText}>Start New Demo Subscription</Text>
            </Pressable>
          </View>
        ) : null}
      </View>

      <MobilePinAuthorizeModal
        visible={pinModalOpen}
        onClose={() => {
          setPinModalOpen(false);
          setTransactionPin('');
        }}
        title="Authorize Cable TV"
        amountLabel={formatKobo(
          filteredLivePackages.find((p) => p.code === livePackageCode)?.total_price_kobo ?? 0
        )}
        summaryText={`${
          filteredLivePackages.find((p) => p.code === livePackageCode)?.name || 'Cable Bouquet'
        } • ${smartcardNumber.trim()}`}
        pin={transactionPin}
        onChangePin={setTransactionPin}
        onConfirm={() => void confirmLiveOrder()}
        submitting={submitting}
      />
      <ReceiptShareModal
        visible={Boolean(shareReceiptData)}
        receipt={shareReceiptData}
        onClose={() => setShareReceiptData(null)}
      />
    </ScrollView>
  );
}

export function BuyEducationPinScreen() {
  const { user, wallet, isDemoMode, authSource, refreshLaravelWalletData } = useMobileAuth();
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>();
  const { withLoading, isLoading } = useGlobalLoading();
  const inFlightRef = useRef(false);
  const isLiveSession = !isDemoMode && authSource === 'laravel';
  const [transactionPin, setTransactionPin] = useState('');
  const [pinModalOpen, setPinModalOpen] = useState(false);

  const [products, setProducts] = useState<LiveEducationProduct[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [selectedCode, setSelectedCode] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [profileCode, setProfileCode] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => createIdempotencyKey('edu'));
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState('');
  const [isError, setIsError] = useState(false);
  const [receipt, setReceipt] = useState<LiveBillReceipt | null>(null);
  const [shareReceiptData, setShareReceiptData] = useState<ShareableReceiptInput | null>(null);

  const selectedProduct = products.find((p) => p.code === selectedCode) ?? products[0] ?? null;

  const loadProducts = useCallback(async () => {
    if (!isLiveSession) return;
    setCatalogLoading(true);
    setCatalogError('');
    try {
      const res = await mobileApiRequest<LiveEducationProduct[]>(
        BILL_API_ROUTES.EDUCATION_PRODUCTS,
        { method: 'GET' }
      );
      const list = Array.isArray(res.data) ? res.data : [];
      if (!res.success || list.length === 0) {
        setCatalogError(res.message || 'Unable to load education PIN products.');
        setProducts([]);
        return;
      }
      setProducts(list);
      setSelectedCode((prev) => (list.some((p) => p.code === prev) ? prev : list[0].code));
    } finally {
      setCatalogLoading(false);
    }
  }, [isLiveSession]);

  useEffect(() => {
    if (isLiveSession) {
      void loadProducts();
      void refreshLaravelWalletData();
    }
  }, [isLiveSession, loadProducts, refreshLaravelWalletData]);

  const confirmLiveOrder = async () => {
    if (!isLiveSession || inFlightRef.current || isLoading || !selectedProduct) return;
    const parsedQty = Number.parseInt(quantity, 10);
    const pinCheck = validateBillTransactionPin(user?.transactionPinSet, transactionPin);
    if (!pinCheck.ok) {
      setIsError(true);
      setMessage(pinCheck.error);
      mobileNotify.error(pinCheck.error);
      return;
    }
    inFlightRef.current = true;
    setSubmitting(true);
    try {
      const res = await withLoading('Processing Education PIN order...', () =>
        mobileApiRequest<{
          order?: {
            id?: string;
            reference: string;
            provider_code?: string;
            product_name?: string;
            quantity?: number;
            amount_kobo?: number;
            fee_kobo?: number;
            total_charged_kobo?: number;
            status?: string;
            created_at?: string;
          };
        }>(BILL_API_ROUTES.EDUCATION_ORDERS, {
          method: 'POST',
          idempotencyKey,
          body: JSON.stringify({
            provider_code: selectedProduct.provider_code,
            product_code: selectedProduct.code,
            quantity: parsedQty,
            ...(selectedProduct.requires_profile_code
              ? { profile_code: profileCode.trim().toUpperCase() }
              : {}),
            transaction_pin: pinCheck.pin,
          }),
        })
      );

      void refreshLaravelWalletData();
      const order = res.data?.order;
      if (!res.success || !order) {
        const msg = res.message || 'Unable to process Education PIN order.';
        setIsError(true);
        setMessage(msg);
        mobileNotify.error(msg);
        return;
      }

      let pinVal: string | undefined;
      let serialVal: string | undefined;
      if (order.status === 'successful') {
        const detailRes = await mobileApiRequest<{
          delivered_pins?: Array<{ pin?: string; serial_number?: string | null }>;
        }>(BILL_API_ROUTES.EDUCATION_ORDER_DETAIL(order.reference), { method: 'GET' });
        const firstPin = detailRes.data?.delivered_pins?.[0];
        if (firstPin?.pin) pinVal = firstPin.pin;
        if (firstPin?.serial_number) serialVal = firstPin.serial_number;
      }

      setReceipt({
        reference: order.reference,
        service: 'Education PIN',
        provider: (order.provider_code || selectedProduct.provider_code).toUpperCase(),
        productName: order.product_name || selectedProduct.name,
        recipient: profileCode.trim() || `${parsedQty} PIN(s)`,
        amountKobo: Number(order.amount_kobo ?? selectedProduct.price_kobo * parsedQty),
        feeKobo: Number(order.fee_kobo ?? selectedProduct.fee_kobo),
        totalChargedKobo: Number(order.total_charged_kobo ?? selectedProduct.total_price_kobo * parsedQty),
        status: mapStatusBadgeValue(String(order.status || 'pending')),
        createdAt: order.created_at || new Date().toISOString(),
        pin: pinVal,
        serialNumber: serialVal,
      });
      setMessage(res.message || 'Education PIN order submitted.');
      mobileNotify.success(res.message || 'Education PIN order submitted.');
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
      setPinModalOpen(false);
      setTransactionPin('');
    }
  };

  const handleSubmit = async () => {
    if (!isLiveSession || inFlightRef.current || isLoading) return;
    setMessage('');
    setIsError(false);

    if (!selectedProduct) {
      setIsError(true);
      setMessage('Select an education PIN product.');
      return;
    }

    const parsedQty = Number.parseInt(quantity, 10);
    if (
      !Number.isFinite(parsedQty) ||
      parsedQty < selectedProduct.min_quantity ||
      parsedQty > selectedProduct.max_quantity
    ) {
      setIsError(true);
      setMessage(
        `Enter a quantity between ${selectedProduct.min_quantity} and ${selectedProduct.max_quantity}.`
      );
      return;
    }

    if (selectedProduct.requires_profile_code && !/^[A-Za-z0-9]{8,20}$/.test(profileCode.trim())) {
      setIsError(true);
      setMessage('Enter a valid candidate profile code (8–20 alphanumeric characters).');
      return;
    }

    if (!user?.transactionPinSet) {
      const err = 'Set your 4-digit transaction PIN in Security Settings before paying bills.';
      setIsError(true);
      setMessage(err);
      mobileNotify.error(err);
      return;
    }
    setTransactionPin('');
    setPinModalOpen(true);
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.walletBanner}>
        <Text style={styles.walletBannerLabel}>
          {isLiveSession ? 'Available Wallet Balance' : 'Demo Wallet Balance'}
        </Text>
        <Text style={styles.walletBannerValue}>{formatKobo(wallet?.availableBalanceKobo ?? 0)}</Text>
      </View>

      <View style={styles.formCard}>
        {!isLiveSession ? (
          <View style={[styles.feedbackBox, styles.feedbackInfo]}>
            <Text style={styles.feedbackText}>
              Sign in with a live account to purchase WAEC, NECO, or JAMB education PINs. Demo mode does not simulate exam PINs.
            </Text>
          </View>
        ) : catalogLoading ? (
          <LoadingSpinner label="Loading education PIN products..." />
        ) : catalogError ? (
          <View style={[styles.feedbackBox, styles.feedbackError]}>
            <Text style={[styles.feedbackText, styles.feedbackErrorText]}>{catalogError}</Text>
            <Pressable style={styles.secondaryBtn} onPress={() => void loadProducts()}>
              <Text style={styles.secondaryBtnText}>Retry Loading Products</Text>
            </Pressable>
          </View>
        ) : (
          <>
            <Text style={styles.labelFirst}>Select Exam / Education Product</Text>
            {products.map((prod) => (
              <Pressable
                key={prod.code}
                onPress={() => {
                  setSelectedCode(prod.code);
                  setIdempotencyKey(createIdempotencyKey('edu'));
                  setMessage('');
                  setIsError(false);
                }}
                style={[styles.planCard, selectedCode === prod.code && styles.planCardActive]}
              >
                <View style={styles.planInfoCol}>
                  <Text style={styles.planName}>{prod.name}</Text>
                  <Text style={styles.planMeta}>
                    {prod.provider_name}
                    {prod.description ? ` · ${prod.description}` : ''}
                  </Text>
                </View>
                <Text style={styles.planPrice}>{formatKobo(prod.total_price_kobo)}</Text>
              </Pressable>
            ))}

            {selectedProduct ? (
              <>
                <Text style={styles.label}>
                  Quantity ({selectedProduct.min_quantity}–{selectedProduct.max_quantity})
                </Text>
                <FintechInput
                  value={quantity}
                  onChangeText={(value) => {
                    setQuantity(value);
                    setIdempotencyKey(createIdempotencyKey('edu'));
                  }}
                  keyboardType="number-pad"
                  placeholder="1"
                />

                {selectedProduct.requires_profile_code ? (
                  <>
                    <Text style={styles.label}>Candidate Profile Code</Text>
                    <FintechInput
                      value={profileCode}
                      onChangeText={(value) => {
                        setProfileCode(value);
                        setIdempotencyKey(createIdempotencyKey('edu'));
                      }}
                      autoCapitalize="characters"
                      placeholder="Enter 8–20 character profile code"
                    />
                  </>
                ) : null}
              </>
            ) : null}

            {message ? (
              <View
                style={[styles.feedbackBox, isError ? styles.feedbackError : styles.feedbackInfo]}
              >
                <Text style={[styles.feedbackText, isError && styles.feedbackErrorText]}>
                  {message}
                </Text>
              </View>
            ) : null}

            <BillTransactionPinSection
              transactionPinSet={user?.transactionPinSet}
              pin={transactionPin}
              onChangePin={setTransactionPin}
              disabled={submitting || isLoading}
              onGoToSecurity={() => navigation.navigate('SecuritySettings')}
            />

            {selectedProduct ? (
              <View style={styles.receiptCard}>
                <Text style={styles.receiptTitle}>Order Summary</Text>
                <View style={styles.receiptRow}>
                  <Text style={styles.receiptKey}>Product</Text>
                  <Text style={styles.receiptVal}>{selectedProduct.name}</Text>
                </View>
                <View style={styles.receiptRow}>
                  <Text style={styles.receiptKey}>Quantity</Text>
                  <Text style={styles.receiptValMono}>{Number.parseInt(quantity, 10) || 1}</Text>
                </View>
                <View style={[styles.receiptRow, styles.receiptRowLast]}>
                  <Text style={styles.receiptKey}>Total</Text>
                  <Text style={styles.receiptValMono}>
                    {formatKobo(
                      selectedProduct.price_kobo * (Number.parseInt(quantity, 10) || 1) +
                        selectedProduct.fee_kobo
                    )}
                  </Text>
                </View>
              </View>
            ) : null}

            <Pressable
              style={[
                styles.primaryBtn,
                (submitting || isLoading || !user?.transactionPinSet) && styles.disabledBtn,
              ]}
              disabled={submitting || isLoading || !user?.transactionPinSet}
              onPress={() => void handleSubmit()}
            >
              {submitting || isLoading ? (
                <ButtonLoadingContent label="Processing..." />
              ) : (
                <Text style={styles.primaryBtnText}>Buy Education PIN</Text>
              )}
            </Pressable>

            {receipt ? (
              <View style={styles.receiptCard}>
                <View style={styles.receiptHeader}>
                  <Text style={styles.receiptTitle}>Education PIN Receipt</Text>
                  <StatusBadge status={receipt.status} />
                </View>
                <View style={styles.receiptRow}>
                  <Text style={styles.receiptKey}>Product</Text>
                  <Text style={styles.receiptVal}>{receipt.productName}</Text>
                </View>
                {receipt.pin ? (
                  <View style={styles.receiptRow}>
                    <Text style={styles.receiptKey}>Exam PIN</Text>
                    <Text style={styles.receiptValMono}>{receipt.pin}</Text>
                  </View>
                ) : null}
                {receipt.serialNumber ? (
                  <View style={styles.receiptRow}>
                    <Text style={styles.receiptKey}>Serial Number</Text>
                    <Text style={styles.receiptValMono}>{receipt.serialNumber}</Text>
                  </View>
                ) : null}
                <View style={styles.receiptRow}>
                  <Text style={styles.receiptKey}>Total Charged</Text>
                  <Text style={styles.receiptValMono}>{formatKobo(receipt.totalChargedKobo)}</Text>
                </View>
                <View style={[styles.receiptRow, styles.receiptRowLast]}>
                  <Text style={styles.receiptKey}>Reference</Text>
                  <Text style={styles.receiptValMono}>{receipt.reference}</Text>
                </View>
                <View style={styles.receiptActionRow}>
                  <Pressable
                    style={[styles.secondaryBtn, styles.receiptActionBtn]}
                    onPress={() =>
                      void Share.share({
                        message: `SwiftPay Education PIN Receipt\nRef: ${receipt.reference}\nProduct: ${receipt.productName}\nTotal: ${formatKobo(receipt.totalChargedKobo)}${receipt.pin ? `\nPIN: ${receipt.pin}` : ''}${receipt.serialNumber ? `\nSerial: ${receipt.serialNumber}` : ''}`,
                      })
                    }
                  >
                    <Text style={styles.secondaryBtnText}>Share Text</Text>
                  </Pressable>
                  <Pressable
                    style={[styles.secondaryBtn, styles.receiptActionBtn]}
                    onPress={() =>
                      setShareReceiptData({
                        reference: receipt.reference,
                        service: 'Education PIN',
                        productName: receipt.productName,
                        networkOrProvider: receipt.provider,
                        recipient: receipt.recipient,
                        amountNaira: koboToNaira(receipt.amountKobo),
                        feeNaira: koboToNaira(receipt.feeKobo),
                        totalNaira: koboToNaira(receipt.totalChargedKobo),
                        status: receipt.status,
                        createdAt: receipt.createdAt,
                      })
                    }
                  >
                    <Text style={styles.secondaryBtnText}>Share Image</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}
          </>
        )}
      </View>

      <MobilePinAuthorizeModal
        visible={pinModalOpen}
        onClose={() => {
          setPinModalOpen(false);
          setTransactionPin('');
        }}
        title="Authorize Exam PIN"
        amountLabel={formatKobo(
          selectedProduct
            ? selectedProduct.price_kobo * (Number.parseInt(quantity, 10) || 1) +
                selectedProduct.fee_kobo
            : 0
        )}
        summaryText={`${selectedProduct?.name || 'Exam PIN'} × ${Number.parseInt(quantity, 10) || 1}`}
        pin={transactionPin}
        onChangePin={setTransactionPin}
        onConfirm={() => void confirmLiveOrder()}
        submitting={submitting}
      />
      <ReceiptShareModal
        visible={Boolean(shareReceiptData)}
        receipt={shareReceiptData}
        onClose={() => setShareReceiptData(null)}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.colors.background },
  content: { padding: THEME.spacing.md, paddingBottom: 32 },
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
  formCard: {
    backgroundColor: THEME.colors.white,
    borderRadius: THEME.radius.lg,
    padding: THEME.spacing.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  labelFirst: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13,
    fontWeight: '600',
    color: THEME.colors.deepNavy,
    marginBottom: 6,
  },
  label: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13,
    fontWeight: '600',
    color: THEME.colors.deepNavy,
    marginBottom: 6,
    marginTop: 14,
  },
  helperSub: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
    color: THEME.colors.secondaryText,
    marginTop: 6,
  },
  helper: {
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
    color: THEME.colors.tealDark,
    marginTop: 4,
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    paddingHorizontal: 14,
    paddingVertical: 8,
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
  chipTextActive: { color: THEME.colors.electricBlue },
  segmentRow: { flexDirection: 'row', gap: 8 },
  segmentBtn: {
    flex: 1,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    paddingVertical: 10,
    alignItems: 'center',
    backgroundColor: THEME.colors.background,
  },
  segmentBtnActive: {
    borderColor: THEME.colors.electricBlue,
    backgroundColor: THEME.colors.softBlue,
  },
  segmentText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13,
    fontWeight: '600',
    color: THEME.colors.secondaryText,
  },
  segmentTextActive: { color: THEME.colors.electricBlue },
  quickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  quickChip: {
    borderRadius: THEME.radius.sm,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: THEME.colors.background,
  },
  quickChipActive: {
    borderColor: THEME.colors.electricBlue,
    backgroundColor: THEME.colors.softBlue,
  },
  quickChipText: {
    fontFamily: THEME.fonts.mono,
    fontSize: 12,
    fontWeight: '600',
    color: THEME.colors.secondaryText,
  },
  quickChipTextActive: { color: THEME.colors.electricBlue },
  planCard: {
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    padding: 12,
    marginBottom: 8,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  planCardActive: {
    borderColor: THEME.colors.electricBlue,
    backgroundColor: THEME.colors.softBlue,
  },
  planInfoCol: { flex: 1 },
  planName: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13,
    fontWeight: '600',
    color: THEME.colors.deepNavy,
  },
  planMeta: {
    fontFamily: THEME.fonts.regular,
    fontSize: 11,
    color: THEME.colors.secondaryText,
    marginTop: 2,
  },
  planPrice: {
    fontFamily: THEME.fonts.mono,
    fontSize: 14,
    fontWeight: '700',
    color: THEME.colors.electricBlue,
  },
  feedbackBox: {
    borderRadius: THEME.radius.md,
    padding: 10,
    marginTop: 14,
  },
  feedbackInfo: {
    backgroundColor: THEME.colors.softBlue,
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  feedbackError: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  feedbackText: {
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
    color: THEME.colors.deepNavy,
    lineHeight: 17,
  },
  feedbackErrorText: { color: THEME.colors.danger },
  primaryBtn: {
    backgroundColor: THEME.colors.electricBlue,
    borderRadius: THEME.radius.md,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 16,
  },
  primaryBtnText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
    fontWeight: '700',
    color: THEME.colors.white,
  },
  receiptCard: {
    marginTop: 16,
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
    marginBottom: 8,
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
  receiptActionRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
  },
  receiptActionBtn: {
    flex: 1,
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
  disabledBtn: {
    opacity: 0.6,
  },
});
