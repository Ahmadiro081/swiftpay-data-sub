import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertCircle, CheckCircle2, GraduationCap, Printer, RefreshCw, Tv, Zap } from 'lucide-react';
import { toast } from '../../services/notify';
import { LARAVEL_API_ROUTES } from '../../../../shared/constants/api';
import { useAppState } from '../../contexts/AppStateContext';
import { useGlobalLoading } from '../../contexts/LoadingContext';
import { apiRequest } from '../../services/apiClient';

function createIdempotencyKey(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
import { CABLE_TV_PLANS, EDUCATION_PINS, ELECTRICITY_DISCOS } from '../../data/demoData';
import type { Transaction } from '../../types';
import { cn } from '../../utils/cn';
import { formatNaira, koboToNaira } from '../../utils/formatters';
import { DemoNotice, ReceiptModal } from '../../components/common/BrandAndNetwork';
import { PinAuthorizeModal } from '../../components/common/PinAuthorizeModal';
import { Card, DS_ICON_STROKE } from '../../design-system';
import { Button, EmptyState, FieldLabel, Input, Select, Skeleton } from '../../components/ui/primitives';

type BillTab = 'electricity' | 'cable' | 'education';

const BILL_API_ROUTES = {
  ELECTRICITY_PROVIDERS: '/api/v1/electricity/providers',
  ELECTRICITY_VALIDATE: '/api/v1/electricity/meters/validate',
  ELECTRICITY_ORDERS: '/api/v1/electricity/orders',
  ELECTRICITY_ORDER_DETAIL: (reference: string) => `/api/v1/electricity/orders/${encodeURIComponent(reference)}`,
  CABLE_PROVIDERS: '/api/v1/cable-tv/providers',
  CABLE_PACKAGES: '/api/v1/cable-tv/packages',
  CABLE_VALIDATE: '/api/v1/cable-tv/validate',
  CABLE_ORDERS: '/api/v1/cable-tv/orders',
  EDUCATION_PRODUCTS: '/api/v1/education/products',
  EDUCATION_ORDERS: '/api/v1/education/orders',
  EDUCATION_ORDER_DETAIL: (reference: string) => `/api/v1/education/orders/${encodeURIComponent(reference)}`,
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

function mapBillOrderStatus(raw: string): Transaction['status'] {
  const s = raw.toLowerCase();
  if (s === 'successful') return 'Successful';
  if (s === 'reversed') return 'Reversed';
  if (s === 'failed') return 'Failed';
  return 'Pending';
}

export function PayBillsPage() {
  const {
    currentUser,
    state,
    isLiveSession,
    executeSimulatedPurchase,
    refreshLaravelWalletBalance,
    syncLaravelWalletBalanceKobo,
  } = useAppState();
  const { withLoading } = useGlobalLoading();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = (searchParams.get('tab') as BillTab) || 'electricity';
  const [activeTab, setActiveTab] = useState<BillTab>(
    ['electricity', 'cable', 'education'].includes(initialTab) ? initialTab : 'electricity'
  );

  // Live catalog state
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [liveElecProviders, setLiveElecProviders] = useState<LiveElectricityProvider[]>([]);
  const [liveCableProviders, setLiveCableProviders] = useState<LiveCableProvider[]>([]);
  const [liveCablePackages, setLiveCablePackages] = useState<LiveCablePackage[]>([]);
  const [liveEduProducts, setLiveEduProducts] = useState<LiveEducationProduct[]>([]);

  // Electricity state
  const [discoId, setDiscoId] = useState(ELECTRICITY_DISCOS[0].id);
  const [liveDiscoCode, setLiveDiscoCode] = useState('');
  const [meterType, setMeterType] = useState<'Prepaid' | 'Postpaid'>('Prepaid');
  const [meterNumber, setMeterNumber] = useState(isLiveSession ? '' : '45029811402');
  const [verifiedMeterName, setVerifiedMeterName] = useState<string | null>(null);
  const [verifyingMeter, setVerifyingMeter] = useState(false);
  const [elecAmount, setElecAmount] = useState(5000);

  // Cable TV state
  const [cableProvider, setCableProvider] = useState<'DStv' | 'GOtv' | 'Startimes'>('GOtv');
  const [liveCableProviderCode, setLiveCableProviderCode] = useState('');
  const [smartCard, setSmartCard] = useState(isLiveSession ? '' : '7029183412');
  const [verifiedCableName, setVerifiedCableName] = useState<string | null>(null);
  const [verifyingCable, setVerifyingCable] = useState(false);
  const [cablePlanId, setCablePlanId] = useState('gotv-max');
  const [liveCablePkgCode, setLiveCablePkgCode] = useState('');

  // Education state
  const [eduId, setEduId] = useState(EDUCATION_PINS[0].id);
  const [liveEduProductCode, setLiveEduProductCode] = useState('');
  const [eduProfileCode, setEduProfileCode] = useState('');
  const [eduQty, setEduQty] = useState(1);

  const [processing, setProcessing] = useState(false);
  const [transactionPin, setTransactionPin] = useState('');
  const [pinModalBill, setPinModalBill] = useState<BillTab | null>(null);
  const [pinError, setPinError] = useState<string | null>(null);
  const [lastTx, setLastTx] = useState<Transaction | null>(null);
  const [receiptOpen, setReceiptOpen] = useState(false);

  const openBillPinModal = (bill: BillTab): boolean => {
    if (!currentUser?.transactionPinSet) {
      toast.error('Set your 4-digit transaction PIN in Security Settings before paying bills.');
      return false;
    }
    setTransactionPin('');
    setPinError(null);
    setPinModalBill(bill);
    return true;
  };

  const handleConfirmBillWithPin = async () => {
    if (!pinModalBill || processing) return;
    const cleanPin = transactionPin.trim();
    if (!/^\d{4}$/.test(cleanPin)) {
      setPinError('Enter your 4-digit transaction PIN.');
      return;
    }
    setPinError(null);
    setProcessing(true);
    try {
      if (pinModalBill === 'electricity') {
        const idempotencyKey = createIdempotencyKey('web-elec');
        const res = await withLoading('Processing electricity payment...', () =>
          apiRequest<{
            success?: boolean;
            message?: string;
            data?: {
              order?: {
                id: string;
                reference: string;
                disco_code?: string;
                meter_type?: string;
                meter_number?: string;
                total_charged_kobo?: number;
                amount_kobo?: number;
                fee_kobo?: number;
                status?: string;
                created_at?: string;
              };
              wallet?: { available_balance_kobo?: number };
            };
          }>(BILL_API_ROUTES.ELECTRICITY_ORDERS, {
            method: 'POST',
            idempotencyKey,
            body: JSON.stringify({
              disco_code: liveDiscoCode,
              meter_type: meterType.toLowerCase(),
              meter_number: meterNumber.trim(),
              amount: elecAmount,
              transaction_pin: cleanPin,
            }),
          })
        );
        const walletKobo = res.data?.data?.wallet?.available_balance_kobo;
        if (typeof walletKobo === 'number') {
          syncLaravelWalletBalanceKobo(walletKobo);
        } else {
          void refreshLaravelWalletBalance();
        }
        const order = res.data?.data?.order;
        if (!res.ok || !order) {
          const msg = res.error || res.data?.message || 'Unable to process electricity payment.';
          setPinError(msg);
          toast.error(msg);
          return;
        }
        let tokenValue: string | undefined;
        if (order.status === 'successful' && meterType === 'Prepaid') {
          const detailRes = await apiRequest<{
            success?: boolean;
            data?: { token?: string | null };
          }>(BILL_API_ROUTES.ELECTRICITY_ORDER_DETAIL(order.reference), { method: 'GET' });
          if (detailRes.ok && detailRes.data?.data?.token) {
            tokenValue = detailRes.data.data.token;
          }
        }
        setLastTx({
          id: order.id || order.reference,
          reference: order.reference,
          userId: currentUser?.id || '',
          userName: currentUser?.fullName || 'Customer',
          userRole: currentUser?.role || 'customer',
          service: 'Electricity',
          provider: order.disco_code || liveDiscoCode,
          recipient: order.meter_number || meterNumber.trim(),
          planName: `${order.disco_code || liveDiscoCode} ${meterType} Electricity`,
          amount: koboToNaira(Number(order.amount_kobo ?? elecAmount * 100)),
          fee: koboToNaira(Number(order.fee_kobo ?? 0)),
          totalCost: koboToNaira(Number(order.total_charged_kobo ?? elecAmount * 100)),
          status: mapBillOrderStatus(String(order.status || 'pending')),
          createdAt: order.created_at || new Date().toISOString(),
          isDemo: false,
          metadata: { meterType, token: tokenValue },
        });
        setPinModalBill(null);
        setTransactionPin('');
        toast.success(res.data?.message || 'Electricity payment submitted.');
      } else if (pinModalBill === 'cable') {
        const pkg = liveCablePackages.find((p) => p.code === liveCablePkgCode);
        if (!pkg) {
          setPinModalBill(null);
          return;
        }
        const idempotencyKey = createIdempotencyKey('web-cable');
        const res = await withLoading('Processing Cable TV payment...', () =>
          apiRequest<{
            success?: boolean;
            message?: string;
            data?: {
              order?: {
                id: string;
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
              wallet?: { available_balance_kobo?: number };
            };
          }>(BILL_API_ROUTES.CABLE_ORDERS, {
            method: 'POST',
            idempotencyKey,
            body: JSON.stringify({
              provider_code: liveCableProviderCode,
              package_code: pkg.code,
              smartcard_number: smartCard.trim(),
              transaction_pin: cleanPin,
            }),
          })
        );
        const walletKobo = res.data?.data?.wallet?.available_balance_kobo;
        if (typeof walletKobo === 'number') {
          syncLaravelWalletBalanceKobo(walletKobo);
        } else {
          void refreshLaravelWalletBalance();
        }
        const order = res.data?.data?.order;
        if (!res.ok || !order) {
          const msg = res.error || res.data?.message || 'Unable to process Cable TV renewal.';
          setPinError(msg);
          toast.error(msg);
          return;
        }
        setLastTx({
          id: order.id || order.reference,
          reference: order.reference,
          userId: currentUser?.id || '',
          userName: currentUser?.fullName || 'Customer',
          userRole: currentUser?.role || 'customer',
          service: 'Cable TV',
          provider: order.provider_code || liveCableProviderCode,
          recipient: order.smartcard_number || smartCard.trim(),
          planName: order.package_name || pkg.name,
          amount: koboToNaira(Number(order.amount_kobo ?? pkg.price_kobo)),
          fee: koboToNaira(Number(order.fee_kobo ?? pkg.fee_kobo)),
          totalCost: koboToNaira(Number(order.total_charged_kobo ?? pkg.total_price_kobo)),
          status: mapBillOrderStatus(String(order.status || 'pending')),
          createdAt: order.created_at || new Date().toISOString(),
          isDemo: false,
        });
        setPinModalBill(null);
        setTransactionPin('');
        toast.success(res.data?.message || 'Cable TV subscription submitted.');
      } else if (pinModalBill === 'education') {
        const product = liveEduProducts.find((p) => p.code === liveEduProductCode);
        if (!product) {
          setPinModalBill(null);
          return;
        }
        const idempotencyKey = createIdempotencyKey('web-edu');
        const res = await withLoading('Processing Education PIN order...', () =>
          apiRequest<{
            success?: boolean;
            message?: string;
            data?: {
              order?: {
                id: string;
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
              wallet?: { available_balance_kobo?: number };
            };
          }>(BILL_API_ROUTES.EDUCATION_ORDERS, {
            method: 'POST',
            idempotencyKey,
            body: JSON.stringify({
              provider_code: product.provider_code,
              product_code: product.code,
              quantity: eduQty,
              ...(product.requires_profile_code ? { profile_code: eduProfileCode.trim().toUpperCase() } : {}),
              transaction_pin: cleanPin,
            }),
          })
        );
        const walletKobo = res.data?.data?.wallet?.available_balance_kobo;
        if (typeof walletKobo === 'number') {
          syncLaravelWalletBalanceKobo(walletKobo);
        } else {
          void refreshLaravelWalletBalance();
        }
        const order = res.data?.data?.order;
        if (!res.ok || !order) {
          const msg = res.error || res.data?.message || 'Unable to process Education PIN order.';
          setPinError(msg);
          toast.error(msg);
          return;
        }
        let pinVal: string | undefined;
        let serialVal: string | undefined;
        if (order.status === 'successful') {
          const detailRes = await apiRequest<{
            success?: boolean;
            data?: { delivered_pins?: Array<{ pin?: string; serial_number?: string | null }> };
          }>(BILL_API_ROUTES.EDUCATION_ORDER_DETAIL(order.reference), { method: 'GET' });
          const firstPin = detailRes.data?.data?.delivered_pins?.[0];
          if (firstPin?.pin) pinVal = firstPin.pin;
          if (firstPin?.serial_number) serialVal = firstPin.serial_number;
        }
        setLastTx({
          id: order.id || order.reference,
          reference: order.reference,
          userId: currentUser?.id || '',
          userName: currentUser?.fullName || 'Customer',
          userRole: currentUser?.role || 'customer',
          service: 'Education PIN',
          provider: order.provider_code || product.provider_code,
          recipient: currentUser?.email || 'Account',
          planName: `${order.product_name || product.name} × ${eduQty}`,
          amount: koboToNaira(Number(order.amount_kobo ?? product.price_kobo * eduQty)),
          fee: koboToNaira(Number(order.fee_kobo ?? product.fee_kobo)),
          totalCost: koboToNaira(Number(order.total_charged_kobo ?? product.total_price_kobo)),
          status: mapBillOrderStatus(String(order.status || 'pending')),
          createdAt: order.created_at || new Date().toISOString(),
          isDemo: false,
          metadata: { pin: pinVal, serialNumber: serialVal },
        });
        setPinModalBill(null);
        setTransactionPin('');
        toast.success(res.data?.message || 'Education PIN order submitted.');
      }
    } finally {
      setProcessing(false);
    }
  };

  const loadLiveCatalogs = useCallback(async () => {
    if (!isLiveSession) return;
    setCatalogLoading(true);
    setCatalogError('');
    try {
      const [elecRes, cableProvRes, cablePkgRes, eduProdRes] = await Promise.all([
        apiRequest<{ success?: boolean; data?: LiveElectricityProvider[] }>(
          BILL_API_ROUTES.ELECTRICITY_PROVIDERS,
          { method: 'GET' }
        ),
        apiRequest<{ success?: boolean; data?: LiveCableProvider[] }>(
          BILL_API_ROUTES.CABLE_PROVIDERS,
          { method: 'GET' }
        ),
        apiRequest<{ success?: boolean; data?: LiveCablePackage[] }>(
          BILL_API_ROUTES.CABLE_PACKAGES,
          { method: 'GET' }
        ),
        apiRequest<{ success?: boolean; data?: LiveEducationProduct[] }>(
          BILL_API_ROUTES.EDUCATION_PRODUCTS,
          { method: 'GET' }
        ),
      ]);

      const elecList = Array.isArray(elecRes.data?.data) ? elecRes.data.data : [];
      const cProvList = Array.isArray(cableProvRes.data?.data) ? cableProvRes.data.data : [];
      const cPkgList = Array.isArray(cablePkgRes.data?.data) ? cablePkgRes.data.data : [];
      const eduList = Array.isArray(eduProdRes.data?.data) ? eduProdRes.data.data : [];

      setLiveElecProviders(elecList);
      setLiveCableProviders(cProvList);
      setLiveCablePackages(cPkgList);
      setLiveEduProducts(eduList);

      if (elecList.length > 0) {
        setLiveDiscoCode((prev) => (elecList.some((p) => p.code === prev) ? prev : elecList[0].code));
      }
      if (cProvList.length > 0) {
        const defaultProv = cProvList[0].code;
        setLiveCableProviderCode((prev) =>
          cProvList.some((p) => p.code === prev) ? prev : defaultProv
        );
      }
      if (cPkgList.length > 0) {
        setLiveCablePkgCode((prev) => (cPkgList.some((p) => p.code === prev) ? prev : cPkgList[0].code));
      }
      if (eduList.length > 0) {
        setLiveEduProductCode((prev) => (eduList.some((p) => p.code === prev) ? prev : eduList[0].code));
      }

      if (!elecRes.ok && !cableProvRes.ok && !eduProdRes.ok) {
        setCatalogError('Unable to load utility & education providers from the server.');
      }
    } finally {
      setCatalogLoading(false);
    }
  }, [isLiveSession]);

  useEffect(() => {
    if (isLiveSession) {
      void loadLiveCatalogs();
      void refreshLaravelWalletBalance();
    }
  }, [isLiveSession, loadLiveCatalogs, refreshLaravelWalletBalance]);

  const switchTab = (tab: BillTab) => {
    setActiveTab(tab);
    setSearchParams({ tab });
  };

  const handleVerifyMeter = async () => {
    if (meterNumber.trim().length < 8) {
      toast.error('Enter a valid meter number (at least 8 digits).');
      return;
    }
    if (isLiveSession) {
      if (!liveDiscoCode) {
        toast.error('Select an electricity provider.');
        return;
      }
      setVerifyingMeter(true);
      try {
        const res = await apiRequest<{
          success?: boolean;
          message?: string;
          data?: { customer_name?: string; customer_address?: string | null };
        }>(BILL_API_ROUTES.ELECTRICITY_VALIDATE, {
          method: 'POST',
          body: JSON.stringify({
            disco_code: liveDiscoCode,
            meter_type: meterType.toLowerCase(),
            meter_number: meterNumber.trim(),
          }),
        });
        if (!res.ok || !res.data?.success || !res.data?.data) {
          toast.error(res.error || res.data?.message || 'Unable to verify meter number.');
          return;
        }
        const name = res.data.data.customer_name || 'Verified Customer';
        const addr = res.data.data.customer_address ? ` · ${res.data.data.customer_address}` : '';
        setVerifiedMeterName(`${name}${addr}`);
        toast.success(res.data.message || 'Meter number verified.');
      } finally {
        setVerifyingMeter(false);
      }
      return;
    }
    setVerifyingMeter(true);
    await new Promise((r) => setTimeout(r, 350));
    setVerifyingMeter(false);
    setVerifiedMeterName(`${currentUser?.fullName || 'Demo Customer'} · Katsina GRA Feeder (Simulated)`);
    toast.success('Simulated meter lookup verified.');
  };

  const handleVerifyCable = async () => {
    if (smartCard.trim().length < 8) {
      toast.error('Enter a valid IUC / Smartcard number.');
      return;
    }
    if (isLiveSession) {
      if (!liveCableProviderCode) {
        toast.error('Select a Cable TV provider.');
        return;
      }
      setVerifyingCable(true);
      try {
        const res = await apiRequest<{
          success?: boolean;
          message?: string;
          data?: { customer_name?: string; current_bouquet?: string | null };
        }>(BILL_API_ROUTES.CABLE_VALIDATE, {
          method: 'POST',
          body: JSON.stringify({
            provider_code: liveCableProviderCode,
            smartcard_number: smartCard.trim(),
          }),
        });
        if (!res.ok || !res.data?.success || !res.data?.data) {
          toast.error(res.error || res.data?.message || 'Unable to verify smartcard number.');
          return;
        }
        const name = res.data.data.customer_name || 'Verified Subscriber';
        const bouquet = res.data.data.current_bouquet ? ` · ${res.data.data.current_bouquet}` : '';
        setVerifiedCableName(`${name}${bouquet}`);
        toast.success(res.data.message || 'Smartcard verified.');
      } finally {
        setVerifyingCable(false);
      }
      return;
    }
    setVerifyingCable(true);
    await new Promise((r) => setTimeout(r, 350));
    setVerifyingCable(false);
    setVerifiedCableName(`${currentUser?.fullName || 'Demo Subscriber'} · Active Account (Simulated)`);
    toast.success('Simulated smartcard verified.');
  };

  const handlePayElectricity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (processing) return;
    if (meterNumber.trim().length < 8 || elecAmount < 1000) {
      toast.error('Enter a valid meter number and minimum amount of ₦1,000.');
      return;
    }
    if (isLiveSession) {
      if (!liveDiscoCode) {
        toast.error('No electricity provider selected.');
        return;
      }
      openBillPinModal('electricity');
      return;
    }
    setProcessing(true);
    try {
      const res = await withLoading('Processing electricity payment...', async () => {
        await new Promise((r) => setTimeout(r, 420));
        const disco = ELECTRICITY_DISCOS.find((d) => d.id === discoId)!;
        const token = `${Math.floor(1000 + Math.random() * 9000)}-${Math.floor(1000 + Math.random() * 9000)}-${Math.floor(1000 + Math.random() * 9000)}-${Math.floor(1000 + Math.random() * 9000)} (DEMO)`;
        return executeSimulatedPurchase({
          service: 'Electricity',
          provider: disco.shortName,
          recipient: meterNumber.trim(),
          planName: `${disco.shortName} ${meterType} Electricity`,
          amount: elecAmount,
          fee: state.settings.electricityServiceFee,
          metadata: { meterType, token },
        });
      });
      if (!res.ok || !res.transaction) {
        toast.error(res.error || 'Could not process simulated electricity payment.');
        return;
      }
      setLastTx(res.transaction);
      toast.success('Simulated electricity token generated.');
    } finally {
      setProcessing(false);
    }
  };

  const handlePayCable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (processing) return;
    if (isLiveSession) {
      const pkg = liveCablePackages.find((p) => p.code === liveCablePkgCode);
      if (!pkg || !liveCableProviderCode || smartCard.trim().length < 8) {
        toast.error('Select a bouquet and enter a valid smartcard number.');
        return;
      }
      openBillPinModal('cable');
      return;
    }
    const plan = CABLE_TV_PLANS.find((p) => p.id === cablePlanId);
    if (!plan || smartCard.trim().length < 8) {
      toast.error('Select a bouquet and enter a valid smartcard number.');
      return;
    }
    setProcessing(true);
    try {
      const res = await withLoading('Processing Cable TV payment...', async () => {
        await new Promise((r) => setTimeout(r, 420));
        return executeSimulatedPurchase({
          service: 'Cable TV',
          provider: plan.provider,
          recipient: smartCard.trim(),
          planName: `${plan.name} Bouquet`,
          amount: plan.price,
          fee: state.settings.cableTvServiceFee,
        });
      });
      if (!res.ok || !res.transaction) {
        toast.error(res.error || 'Could not process cable TV renewal.');
        return;
      }
      setLastTx(res.transaction);
      toast.success(`Simulated ${plan.name} renewal recorded.`);
    } finally {
      setProcessing(false);
    }
  };

  const handleBuyEduPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (processing) return;
    if (isLiveSession) {
      const product = liveEduProducts.find((p) => p.code === liveEduProductCode);
      if (!product) {
        toast.error('Select an education PIN product.');
        return;
      }
      if (product.requires_profile_code && !/^[A-Za-z0-9]{8,20}$/.test(eduProfileCode.trim())) {
        toast.error('Enter a valid candidate profile code (8–20 alphanumeric characters).');
        return;
      }
      openBillPinModal('education');
      return;
    }
    const item = EDUCATION_PINS.find((p) => p.id === eduId)!;
    setProcessing(true);
    try {
      const res = await withLoading('Processing Education PIN order...', async () => {
        await new Promise((r) => setTimeout(r, 400));
        const pin = `DEMO-${Math.floor(1000000000 + Math.random() * 8999999999)}`;
        const serial = `SN-${Math.floor(100000 + Math.random() * 899999)}`;
        return executeSimulatedPurchase({
          service: 'Education PIN',
          provider: item.provider,
          recipient: currentUser?.email || 'customer@demo.ng',
          planName: `${item.name} × ${eduQty}`,
          amount: item.price * eduQty,
          fee: 0,
          metadata: { pin, serialNumber: serial },
        });
      });
      if (!res.ok || !res.transaction) {
        toast.error(res.error || 'Could not generate simulated PIN.');
        return;
      }
      setLastTx(res.transaction);
      toast.success(`Simulated ${item.provider} PIN generated.`);
    } finally {
      setProcessing(false);
    }
  };

  const activeLiveElec = liveElecProviders.find((p) => p.code === liveDiscoCode) ?? liveElecProviders[0];
  const filteredLiveCablePkgs = liveCablePackages.filter((p) => p.provider_code === liveCableProviderCode);
  const selectedLiveCablePkg =
    filteredLiveCablePkgs.find((p) => p.code === liveCablePkgCode) ?? filteredLiveCablePkgs[0];
  const selectedLiveEdu =
    liveEduProducts.find((p) => p.code === liveEduProductCode) ?? liveEduProducts[0];

  const filteredCablePlans = CABLE_TV_PLANS.filter((p) => p.provider === cableProvider);
  const selectedCablePlan = CABLE_TV_PLANS.find((p) => p.id === cablePlanId);
  const selectedEduPin = EDUCATION_PINS.find((p) => p.id === eduId) ?? EDUCATION_PINS[0];
  const walletBalance = currentUser?.walletBalance ?? 0;

  const liveElecFee = activeLiveElec ? koboToNaira(activeLiveElec.service_fee_kobo) : 0;
  const elecFeeDisplay = isLiveSession ? liveElecFee : state.settings.electricityServiceFee;
  const elecTotal = (Number.isFinite(elecAmount) ? elecAmount : 0) + elecFeeDisplay;

  const cableFeeDisplay = isLiveSession
    ? selectedLiveCablePkg
      ? koboToNaira(selectedLiveCablePkg.fee_kobo)
      : 0
    : state.settings.cableTvServiceFee;
  const cableTotal = isLiveSession
    ? selectedLiveCablePkg
      ? koboToNaira(selectedLiveCablePkg.price_kobo + selectedLiveCablePkg.fee_kobo)
      : 0
    : (selectedCablePlan?.price ?? 0) + state.settings.cableTvServiceFee;

  const eduTotal = isLiveSession
    ? selectedLiveEdu
      ? koboToNaira(selectedLiveEdu.price_kobo * eduQty + selectedLiveEdu.fee_kobo)
      : 0
    : selectedEduPin.price * eduQty;

  return (
    <div className="w-full max-w-5xl mx-auto space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-2 rounded-[12px] bg-white border border-[#E5E7EB] px-3 py-1.5 text-xs text-[#6B7280]">
          <span>{isLiveSession ? 'Balance:' : 'Demo:'}</span>
          <span className="tabular-nums font-bold text-[#111827]">
            {formatNaira(walletBalance)}
          </span>
        </div>
      </div>

      {!isLiveSession && (
        <DemoNotice
          compact
          message="Meter lookups, tokens, and exam PINs shown here are generated locally for frontend demonstration."
        />
      )}

      {isLiveSession && catalogError && (
        <div className="rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#DC2626] flex items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={DS_ICON_STROKE} />
            <span>{catalogError}</span>
          </div>
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadLiveCatalogs()}>
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={DS_ICON_STROKE} /> Retry
          </Button>
        </div>
      )}

      {/* Segmented Bill Type Switcher */}
      <div className="grid grid-cols-3 gap-1.5 p-1 bg-white rounded-[12px] border border-[#E5E7EB]">
        {[
          { id: 'electricity' as BillTab, label: 'Electricity', shortLabel: 'Power', icon: Zap },
          { id: 'cable' as BillTab, label: 'Cable TV', shortLabel: 'Cable TV', icon: Tv },
          { id: 'education' as BillTab, label: 'Educational PINs', shortLabel: 'Exam PINs', icon: GraduationCap },
        ].map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              disabled={processing}
              onClick={() => switchTab(tab.id)}
              className={cn(
                'flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-[8px] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap min-w-0',
                activeTab === tab.id
                  ? 'bg-[#0B3CFF] text-white'
                  : 'text-[#6B7280] hover:text-[#111827] hover:bg-[#F6F8FF]'
              )}
            >
              <Icon className="h-4 w-4 shrink-0" strokeWidth={DS_ICON_STROKE} />
              <span className="truncate">{tab.shortLabel}</span>
            </button>
          );
        })}
      </div>

      {lastTx && (
        <Card className="border-[#16A34A]/40 bg-[#DCFCE7]/50 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="h-5 w-5 text-[#16A34A] shrink-0 mt-0.5" strokeWidth={DS_ICON_STROKE} />
            <div className="text-sm">
              <p className="font-bold text-[#111827]">
                {lastTx.service} Order Complete · {formatNaira(lastTx.totalCost)}
              </p>
              <p className="text-xs text-[#16A34A] tabular-nums mt-0.5">
                Ref: {lastTx.reference}
                {lastTx.metadata?.token && ` · Token: ${lastTx.metadata.token}`}
                {lastTx.metadata?.pin && ` · PIN: ${lastTx.metadata.pin}`}
              </p>
            </div>
          </div>
          <Button type="button" variant="secondary" size="sm" onClick={() => setReceiptOpen(true)}>
            <Printer className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
            View Receipt
          </Button>
        </Card>
      )}

      {/* ELECTRICITY FORM */}
      {activeTab === 'electricity' && (
        isLiveSession && catalogLoading && liveElecProviders.length === 0 ? (
          <Card><div className="py-8 text-center text-sm text-[#64748B]">Loading electricity providers...</div></Card>
        ) : isLiveSession && liveElecProviders.length === 0 ? (
          <Card>
            <EmptyState
              title="No Electricity Providers Available"
              description="Electricity DisCos are currently unavailable from the backend catalog."
            />
          </Card>
        ) : (
        <form onSubmit={handlePayElectricity} className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <Card className="lg:col-span-8 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <FieldLabel htmlFor="bill-disco" required>Electricity Distribution Company</FieldLabel>
                {isLiveSession ? (
                  <Select id="bill-disco" disabled={processing} value={liveDiscoCode} onChange={(e) => setLiveDiscoCode(e.target.value)}>
                    {liveElecProviders.map((d) => (
                      <option key={d.id} value={d.code}>
                        {d.name}{d.states_covered ? ` (${d.states_covered})` : ''}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <Select id="bill-disco" disabled={processing} value={discoId} onChange={(e) => setDiscoId(e.target.value)}>
                    {ELECTRICITY_DISCOS.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.states})
                      </option>
                    ))}
                  </Select>
                )}
              </div>
              <div>
                <FieldLabel htmlFor="bill-mtype" required>Meter Type</FieldLabel>
                <Select
                  id="bill-mtype"
                  disabled={processing}
                  value={meterType}
                  onChange={(e) => setMeterType(e.target.value as 'Prepaid' | 'Postpaid')}
                >
                  <option value="Prepaid">Prepaid Meter</option>
                  <option value="Postpaid">Postpaid Account</option>
                </Select>
              </div>
            </div>

            <div>
              <FieldLabel htmlFor="bill-meter" required>Meter / Account Number</FieldLabel>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <Input
                  id="bill-meter"
                  disabled={processing || verifyingMeter}
                  value={meterNumber}
                  onChange={(e) => {
                    setMeterNumber(e.target.value.replace(/\D/g, ''));
                    setVerifiedMeterName(null);
                  }}
                  placeholder="Enter meter number"
                  className="tabular-nums"
                />
                <Button type="button" variant="secondary" className="shrink-0" isLoading={verifyingMeter} loadingText="Verifying..." disabled={processing} onClick={handleVerifyMeter}>
                  Verify Meter
                </Button>
              </div>
              {verifyingMeter && <Skeleton className="mt-2.5 h-5 w-64" />}
              {!verifyingMeter && verifiedMeterName && (
                <p className="mt-2 text-xs font-semibold text-[#16A34A]">
                  Verified Customer: {verifiedMeterName}
                </p>
              )}
            </div>

            <div>
              <FieldLabel htmlFor="bill-amt" required>Amount (NGN, min ₦1,000)</FieldLabel>
              <Input
                id="bill-amt"
                type="number"
                min={1000}
                max={250000}
                disabled={processing}
                value={elecAmount}
                onChange={(e) => setElecAmount(Number(e.target.value))}
                className="tabular-nums"
              />
            </div>

            {walletBalance < elecTotal && (
              <p className="text-xs font-medium text-[#DC2626] bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5">
                Insufficient {isLiveSession ? 'wallet' : 'demo wallet'} balance ({formatNaira(walletBalance)} available for {formatNaira(elecTotal)} total).
              </p>
            )}

            {isLiveSession && !currentUser?.transactionPinSet ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs font-medium text-amber-900 flex flex-wrap items-center justify-between gap-3">
                <span>You must set a 4-digit Transaction PIN before paying bills.</span>
                <Link to="/dashboard/settings" className="font-bold underline whitespace-nowrap">
                  Set 4-Digit PIN
                </Link>
              </div>
            ) : null}

            <div className="lg:hidden sticky bottom-16 z-20 -mx-4 -mb-4 px-4 py-3 bg-white/95 backdrop-blur-xs border-t border-[#E5E7EB] rounded-b-[20px] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[12px] text-[#6B7280] truncate">{meterType} Electricity</p>
                <p className="text-[18px] font-bold tabular-nums text-[#071633]">{formatNaira(elecTotal)}</p>
              </div>
              <Button
                type="submit"
                variant="primary"
                size="lg"
                className="shrink-0 min-w-[148px] h-12 rounded-[14px]"
                isLoading={processing}
                disabled={walletBalance < elecTotal || (isLiveSession && !currentUser?.transactionPinSet)}
              >
                {isLiveSession ? 'Pay Bill' : 'Pay (Demo)'}
              </Button>
            </div>
          </Card>

          <Card className="hidden lg:block lg:col-span-4 lg:sticky lg:top-20 space-y-4">
            <h2 className="font-sans text-[16px] font-semibold text-[#0A1633] border-b border-[#E5E7EB] pb-3">
              Order Summary
            </h2>
            <div className="space-y-2.5 text-[14px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#64748B]">Provider</span>
                <span className="font-semibold text-[#0A1633] text-right">
                  {isLiveSession
                    ? activeLiveElec?.short_name || activeLiveElec?.name || liveDiscoCode || '—'
                    : ELECTRICITY_DISCOS.find((d) => d.id === discoId)?.name || '—'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#64748B]">Meter Type</span>
                <span className="font-semibold text-[#0A1633]">{meterType}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#64748B]">Meter Number</span>
                <span className="font-semibold tabular-nums text-[#0A1633]">{meterNumber || 'Not entered'}</span>
              </div>
              {verifiedMeterName && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#64748B]">Customer</span>
                  <span className="font-semibold text-[#16A34A] text-right">{verifiedMeterName}</span>
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#64748B]">Amount</span>
                <span className="font-semibold tabular-nums text-[#0A1633]">{formatNaira(Number.isFinite(elecAmount) ? elecAmount : 0)}</span>
              </div>
              {elecFeeDisplay > 0 && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#64748B]">Service Fee</span>
                  <span className="font-semibold tabular-nums text-[#0A1633]">{formatNaira(elecFeeDisplay)}</span>
                </div>
              )}
            </div>
            <div className="border-t border-[#E5E7EB] pt-3 flex items-center justify-between">
              <span className="text-[13px] font-medium text-[#64748B]">Total Payable</span>
              <span className="text-[22px] font-bold tabular-nums text-[#071633]">{formatNaira(elecTotal)}</span>
            </div>
            <Button
              type="submit"
              variant="primary"
              size="lg"
              className="w-full h-12 rounded-[14px]"
              isLoading={processing}
              disabled={walletBalance < elecTotal || (isLiveSession && !currentUser?.transactionPinSet)}
            >
              {isLiveSession ? 'Pay Electricity Bill' : 'Pay Electricity Bill (Demo)'}
            </Button>
          </Card>
        </form>
        )
      )}

      {/* CABLE TV FORM */}
      {activeTab === 'cable' && (
        isLiveSession && catalogLoading && liveCableProviders.length === 0 ? (
          <Card><div className="py-8 text-center text-sm text-[#64748B]">Loading Cable TV bouquets...</div></Card>
        ) : isLiveSession && liveCableProviders.length === 0 ? (
          <Card>
            <EmptyState
              title="No Cable TV Providers Available"
              description="Cable TV providers and bouquets are currently unavailable from the backend catalog."
            />
          </Card>
        ) : (
        <form onSubmit={handlePayCable} className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <Card className="lg:col-span-8 space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {isLiveSession
                ? liveCableProviders.map((prov) => {
                    const active = liveCableProviderCode === prov.code;
                    return (
                      <button
                        key={prov.id}
                        type="button"
                        disabled={processing}
                        onClick={() => {
                          setLiveCableProviderCode(prov.code);
                          const firstPkg = liveCablePackages.find((p) => p.provider_code === prov.code);
                          if (firstPkg) setLiveCablePkgCode(firstPkg.code);
                          setVerifiedCableName(null);
                        }}
                        className={cn(
                          'relative py-3 px-2 sm:px-4 rounded-[14px] border text-xs sm:text-sm font-semibold transition-colors cursor-pointer',
                          active
                            ? 'border-[#0B3CFF] bg-[#EAF0FF] text-[#0B3CFF]'
                            : 'border-[#E5E7EB] text-[#111827] hover:bg-[#F6F8FF]'
                        )}
                      >
                        {active && <span className="absolute top-2 right-2 h-2 w-2 rounded-full bg-[#00C2FF]" aria-hidden="true" />}
                        {prov.short_name || prov.name}
                      </button>
                    );
                  })
                : (['DStv', 'GOtv', 'Startimes'] as const).map((prov) => {
                    const active = cableProvider === prov;
                    return (
                      <button
                        key={prov}
                        type="button"
                        disabled={processing}
                        onClick={() => {
                          setCableProvider(prov);
                          const first = CABLE_TV_PLANS.find((p) => p.provider === prov);
                          if (first) setCablePlanId(first.id);
                          setVerifiedCableName(null);
                        }}
                        className={cn(
                          'relative py-3 px-2 sm:px-4 rounded-[14px] border text-xs sm:text-sm font-semibold transition-colors cursor-pointer',
                          active
                            ? 'border-[#0B3CFF] bg-[#EAF0FF] text-[#0B3CFF]'
                            : 'border-[#E5E7EB] text-[#111827] hover:bg-[#F6F8FF]'
                        )}
                      >
                        {active && <span className="absolute top-2 right-2 h-2 w-2 rounded-full bg-[#00C2FF]" aria-hidden="true" />}
                        {prov}
                      </button>
                    );
                  })}
            </div>

            <div>
              <FieldLabel htmlFor="cable-iuc" required>Smartcard / IUC Number</FieldLabel>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <Input
                  id="cable-iuc"
                  disabled={processing || verifyingCable}
                  value={smartCard}
                  onChange={(e) => {
                    setSmartCard(e.target.value.replace(/\D/g, ''));
                    setVerifiedCableName(null);
                  }}
                  className="tabular-nums"
                  placeholder="Enter smartcard or IUC number"
                />
                <Button type="button" variant="secondary" className="shrink-0" isLoading={verifyingCable} loadingText="Verifying..." disabled={processing} onClick={handleVerifyCable}>
                  Verify IUC
                </Button>
              </div>
              {verifyingCable && <Skeleton className="mt-2.5 h-5 w-64" />}
              {!verifyingCable && verifiedCableName && (
                <p className="mt-2 text-xs font-semibold text-[#16A34A]">
                  Verified Decoder: {verifiedCableName}
                </p>
              )}
            </div>

            <div>
              <FieldLabel htmlFor="cable-plan" required>Select Bouquet</FieldLabel>
              {isLiveSession ? (
                <Select id="cable-plan" disabled={processing} value={selectedLiveCablePkg?.code || ''} onChange={(e) => setLiveCablePkgCode(e.target.value)}>
                  {filteredLiveCablePkgs.map((plan) => (
                    <option key={plan.id} value={plan.code}>
                      {plan.name} — {formatNaira(koboToNaira(plan.price_kobo))}
                    </option>
                  ))}
                </Select>
              ) : (
                <Select id="cable-plan" disabled={processing} value={cablePlanId} onChange={(e) => setCablePlanId(e.target.value)}>
                  {filteredCablePlans.map((plan) => (
                    <option key={plan.id} value={plan.id}>
                      {plan.name} — {formatNaira(plan.price)} ({plan.channels})
                    </option>
                  ))}
                </Select>
              )}
            </div>

            {walletBalance < cableTotal && (
              <p className="text-xs font-medium text-[#DC2626] bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5">
                Insufficient {isLiveSession ? 'wallet' : 'demo wallet'} balance ({formatNaira(walletBalance)} available for {formatNaira(cableTotal)} total).
              </p>
            )}

            {isLiveSession && !currentUser?.transactionPinSet ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs font-medium text-amber-900 flex flex-wrap items-center justify-between gap-3">
                <span>You must set a 4-digit Transaction PIN before renewing Cable TV.</span>
                <Link to="/dashboard/settings" className="font-bold underline whitespace-nowrap">
                  Set 4-Digit PIN
                </Link>
              </div>
            ) : null}

            <div className="lg:hidden sticky bottom-16 z-20 -mx-4 -mb-4 px-4 py-3 bg-white/95 backdrop-blur-xs border-t border-[#E5E7EB] rounded-b-[20px] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[12px] text-[#6B7280] truncate">
                  {isLiveSession ? selectedLiveCablePkg?.name || 'Cable Bouquet' : selectedCablePlan?.name || 'Cable Bouquet'}
                </p>
                <p className="text-[18px] font-bold tabular-nums text-[#071633]">{formatNaira(cableTotal)}</p>
              </div>
              <Button
                type="submit"
                variant="primary"
                size="lg"
                className="shrink-0 min-w-[148px] h-12 rounded-[14px]"
                isLoading={processing}
                disabled={walletBalance < cableTotal || (isLiveSession && !currentUser?.transactionPinSet)}
              >
                {isLiveSession ? 'Renew Bouquet' : 'Renew (Demo)'}
              </Button>
            </div>
          </Card>

          <Card className="hidden lg:block lg:col-span-4 lg:sticky lg:top-20 space-y-4">
            <h2 className="font-sans text-[16px] font-semibold text-[#0A1633] border-b border-[#E5E7EB] pb-3">
              Order Summary
            </h2>
            <div className="space-y-2.5 text-[14px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#64748B]">Provider</span>
                <span className="font-semibold text-[#0A1633]">
                  {isLiveSession ? liveCableProviderCode || '—' : cableProvider}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#64748B]">Smartcard / IUC</span>
                <span className="font-semibold tabular-nums text-[#0A1633]">{smartCard || 'Not entered'}</span>
              </div>
              <div className="flex items-start justify-between gap-2">
                <span className="text-[#64748B] shrink-0">Bouquet</span>
                <span className="font-semibold text-[#0A1633] text-right">
                  {isLiveSession ? selectedLiveCablePkg?.name || '—' : selectedCablePlan?.name || '—'}
                </span>
              </div>
              {cableFeeDisplay > 0 && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#64748B]">Service Fee</span>
                  <span className="font-semibold tabular-nums text-[#0A1633]">{formatNaira(cableFeeDisplay)}</span>
                </div>
              )}
            </div>
            <div className="border-t border-[#E5E7EB] pt-3 flex items-center justify-between">
              <span className="text-[13px] font-medium text-[#64748B]">Total Payable</span>
              <span className="text-[22px] font-bold tabular-nums text-[#071633]">{formatNaira(cableTotal)}</span>
            </div>
            <Button
              type="submit"
              variant="primary"
              size="lg"
              className="w-full h-12 rounded-[14px]"
              isLoading={processing}
              disabled={walletBalance < cableTotal || (isLiveSession && !currentUser?.transactionPinSet)}
            >
              {isLiveSession
                ? `Renew ${liveCableProviderCode || 'Cable'} Bouquet`
                : `Renew ${cableProvider} Bouquet (Demo)`}
            </Button>
          </Card>
        </form>
        )
      )}

      {/* EDUCATION PINS FORM */}
      {activeTab === 'education' && (
        isLiveSession && catalogLoading && liveEduProducts.length === 0 ? (
          <Card><div className="py-8 text-center text-sm text-[#64748B]">Loading exam PIN products...</div></Card>
        ) : isLiveSession && liveEduProducts.length === 0 ? (
          <Card>
            <EmptyState
              title="No Education PIN Products Available"
              description="Exam PIN products are currently unavailable from the backend catalog."
            />
          </Card>
        ) : (
        <form onSubmit={handleBuyEduPin} className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <Card className="lg:col-span-8 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {isLiveSession
                ? liveEduProducts.map((pin) => {
                    const active = selectedLiveEdu?.code === pin.code;
                    return (
                      <button
                        key={pin.id}
                        type="button"
                        disabled={processing}
                        onClick={() => setLiveEduProductCode(pin.code)}
                        className={cn(
                          'relative p-4 rounded-[14px] border text-left transition-colors cursor-pointer',
                          active
                            ? 'border-[#0B3CFF] bg-[#EAF0FF]'
                            : 'border-[#E5E7EB] hover:bg-[#F6F8FF]'
                        )}
                      >
                        {active && <span className="absolute top-2.5 right-2.5 h-2 w-2 rounded-full bg-[#00C2FF]" aria-hidden="true" />}
                        <div className="flex items-baseline justify-between gap-2 pr-4">
                          <span className="font-sans font-bold text-base text-[#111827]">{pin.provider_code}</span>
                          <span className="tabular-nums font-bold text-[#0B3CFF]">{formatNaira(koboToNaira(pin.price_kobo))}</span>
                        </div>
                        <p className="text-sm font-semibold text-[#111827] mt-1">{pin.name}</p>
                        {pin.description && <p className="text-xs text-[#6B7280] mt-1">{pin.description}</p>}
                      </button>
                    );
                  })
                : EDUCATION_PINS.map((pin) => {
                    const active = eduId === pin.id;
                    return (
                      <button
                        key={pin.id}
                        type="button"
                        disabled={processing}
                        onClick={() => setEduId(pin.id)}
                        className={cn(
                          'relative p-4 rounded-[14px] border text-left transition-colors cursor-pointer',
                          active
                            ? 'border-[#0B3CFF] bg-[#EAF0FF]'
                            : 'border-[#E5E7EB] hover:bg-[#F6F8FF]'
                        )}
                      >
                        {active && <span className="absolute top-2.5 right-2.5 h-2 w-2 rounded-full bg-[#00C2FF]" aria-hidden="true" />}
                        <div className="flex items-baseline justify-between gap-2 pr-4">
                          <span className="font-sans font-bold text-base text-[#111827]">{pin.provider}</span>
                          <span className="tabular-nums font-bold text-[#0B3CFF]">{formatNaira(pin.price)}</span>
                        </div>
                        <p className="text-sm font-semibold text-[#111827] mt-1">{pin.name}</p>
                        <p className="text-xs text-[#6B7280] mt-1">{pin.description}</p>
                      </button>
                    );
                  })}
            </div>

            {isLiveSession && selectedLiveEdu?.requires_profile_code && (
              <div>
                <FieldLabel htmlFor="edu-profile-code" required>Candidate Profile Code</FieldLabel>
                <Input
                  id="edu-profile-code"
                  disabled={processing}
                  value={eduProfileCode}
                  onChange={(e) => setEduProfileCode(e.target.value.toUpperCase())}
                  placeholder="Enter candidate profile code"
                  className="tabular-nums"
                />
              </div>
            )}

            <div className="max-w-xs w-full">
              <FieldLabel htmlFor="edu-qty">Quantity</FieldLabel>
              <Select id="edu-qty" disabled={processing} value={String(eduQty)} onChange={(e) => setEduQty(Number(e.target.value))}>
                {[1, 2, 3, 5, 10].map((q) => (
                  <option key={q} value={q}>
                    {q} {q === 1 ? 'PIN' : 'PINs'}
                  </option>
                ))}
              </Select>
            </div>

            {walletBalance < eduTotal && (
              <p className="text-xs font-medium text-[#DC2626] bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5">
                Insufficient {isLiveSession ? 'wallet' : 'demo wallet'} balance ({formatNaira(walletBalance)} available for {formatNaira(eduTotal)} total).
              </p>
            )}

            {isLiveSession && !currentUser?.transactionPinSet ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs font-medium text-amber-900 flex flex-wrap items-center justify-between gap-3">
                <span>You must set a 4-digit Transaction PIN before purchasing exam PINs.</span>
                <Link to="/dashboard/settings" className="font-bold underline whitespace-nowrap">
                  Set 4-Digit PIN
                </Link>
              </div>
            ) : null}

            <div className="lg:hidden sticky bottom-16 z-20 -mx-4 -mb-4 px-4 py-3 bg-white/95 backdrop-blur-xs border-t border-[#E5E7EB] rounded-b-[20px] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[12px] text-[#6B7280] truncate">
                  {isLiveSession ? selectedLiveEdu?.name || 'Exam PIN' : selectedEduPin.name} × {eduQty}
                </p>
                <p className="text-[18px] font-bold tabular-nums text-[#071633]">{formatNaira(eduTotal)}</p>
              </div>
              <Button
                type="submit"
                variant="primary"
                size="lg"
                className="shrink-0 min-w-[148px] h-12 rounded-[14px]"
                isLoading={processing}
                disabled={walletBalance < eduTotal || (isLiveSession && !currentUser?.transactionPinSet)}
              >
                {isLiveSession ? 'Buy PIN' : 'Buy (Demo)'}
              </Button>
            </div>
          </Card>

          <Card className="hidden lg:block lg:col-span-4 lg:sticky lg:top-20 space-y-4">
            <h2 className="font-sans text-[16px] font-semibold text-[#0A1633] border-b border-[#E5E7EB] pb-3">
              Order Summary
            </h2>
            <div className="space-y-2.5 text-[14px]">
              <div className="flex items-start justify-between gap-2">
                <span className="text-[#64748B] shrink-0">Product</span>
                <span className="font-semibold text-[#0A1633] text-right">
                  {isLiveSession ? selectedLiveEdu?.name || '—' : selectedEduPin.name}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#64748B]">Quantity</span>
                <span className="font-semibold tabular-nums text-[#0A1633]">{eduQty}</span>
              </div>
              {isLiveSession && selectedLiveEdu?.requires_profile_code && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#64748B]">Profile Code</span>
                  <span className="font-semibold tabular-nums text-[#0A1633]">{eduProfileCode || 'Not entered'}</span>
                </div>
              )}
            </div>
            <div className="border-t border-[#E5E7EB] pt-3 flex items-center justify-between">
              <span className="text-[13px] font-medium text-[#64748B]">Total Payable</span>
              <span className="text-[22px] font-bold tabular-nums text-[#071633]">{formatNaira(eduTotal)}</span>
            </div>
            <Button
              type="submit"
              variant="primary"
              size="lg"
              className="w-full h-12 rounded-[14px]"
              isLoading={processing}
              disabled={walletBalance < eduTotal || (isLiveSession && !currentUser?.transactionPinSet)}
            >
              {isLiveSession ? 'Purchase Exam PIN' : 'Generate Demo Exam PIN'}
            </Button>
          </Card>
        </form>
        )
      )}

      <PinAuthorizeModal
        open={Boolean(pinModalBill)}
        onClose={() => {
          setPinModalBill(null);
          setPinError(null);
          setTransactionPin('');
        }}
        title={
          pinModalBill === 'electricity'
            ? 'Authorize Electricity'
            : pinModalBill === 'cable'
              ? 'Authorize Cable TV'
              : 'Authorize Exam PIN'
        }
        amountLabel={formatNaira(
          pinModalBill === 'electricity'
            ? elecTotal
            : pinModalBill === 'cable'
              ? cableTotal
              : eduTotal
        )}
        summaryText={
          pinModalBill === 'electricity'
            ? `${liveDiscoCode || 'Disco'} • ${meterType} • ${meterNumber.trim()}`
            : pinModalBill === 'cable'
              ? `${selectedLiveCablePkg?.name || 'Cable Bouquet'} • ${smartCard.trim()}`
              : `${selectedLiveEdu?.name || 'Exam PIN'} × ${eduQty}`
        }
        pin={transactionPin}
        onChangePin={(next) => {
          setTransactionPin(next);
          if (pinError) setPinError(null);
        }}
        onConfirm={() => void handleConfirmBillWithPin()}
        loading={processing}
        error={pinError}
      />

      <ReceiptModal transaction={lastTx} open={receiptOpen} onClose={() => setReceiptOpen(false)} />
    </div>
  );
}
