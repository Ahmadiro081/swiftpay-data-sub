import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import type {
  AccountStatus,
  NetworkId,
  NotificationItem,
  Reseller,
  SupportTicket,
  TransactionStatus,
  User,
  UserRole,
  VTUProduct,
  Wallet,
  WalletLedgerSource,
  WalletTransaction,
} from '../../../shared/types';
import { isAdminRole, isSuperAdminRole } from '../../../shared/types';
import { LARAVEL_API_ROUTES } from '../../../shared/constants/api';
import {
  SUPPORTED_NETWORKS,
  createIdempotencyKey,
  formatKobo,
  isValidNigerianPhone,
  nairaToKobo,
  normalizeNigerianPhone,
} from '../../../shared/constants/vtu';
import {
  type MobileApiResponse,
  getStoredAuthToken,
  mobileApiRequest,
  setStoredAuthToken,
} from '../services/mobileApiClient';
import { mobileNotify } from '../services/notify';
import {
  registerDevicePushTokenWithLaravel,
  syncUnreadNotificationsToDeviceShade,
  unregisterDevicePushTokenWithLaravel,
} from '../services/pushNotifications';
import {
  type BiometricAccountHint,
  type BiometricAuthDeps,
  type BiometricAvailability,
  authenticateAndRetrieveBiometricToken,
  clearBiometricSessionCredential,
  getBiometricAccountHint,
  getBiometricAvailability,
  isBiometricLoginConfigured,
  maskIdentifierForDisplay,
  promptBiometricAuthentication,
  refreshBiometricTokenIfSameUser,
  saveBiometricSessionCredential,
} from '../services/biometricAuthService';

export interface DemoDataOrderInput {
  network: NetworkId;
  phone: string;
  productId: string;
  idempotencyKey: string;
}

export interface DemoDataOrderResult {
  ok: boolean;
  error?: string;
  errorCode?:
    | 'not_demo_mode'
    | 'unauthenticated'
    | 'wallet_unavailable'
    | 'invalid_product'
    | 'duplicate_idempotency_key'
    | 'insufficient_balance';
  transaction?: WalletTransaction;
  wallet?: Wallet;
  product?: VTUProduct;
}

export interface DemoAirtimeOrderInput {
  network: NetworkId;
  phone: string;
  amountNaira: number;
  idempotencyKey?: string;
}

export interface DemoAirtimeOrderResult {
  ok: boolean;
  error?: string;
  errorCode?:
    | 'not_demo_mode'
    | 'unauthenticated'
    | 'wallet_unavailable'
    | 'invalid_network'
    | 'invalid_phone'
    | 'invalid_amount'
    | 'duplicate_idempotency_key'
    | 'insufficient_balance';
  transaction?: WalletTransaction;
  wallet?: Wallet;
}

export type DemoFundingChannel = 'Paystack' | 'Bank Transfer';

export interface DemoWalletFundingInput {
  amountNaira: number;
  channel: DemoFundingChannel;
  idempotencyKey?: string;
}

export interface DemoWalletFundingResult {
  ok: boolean;
  error?: string;
  errorCode?:
    | 'not_demo_mode'
    | 'unauthenticated'
    | 'wallet_unavailable'
    | 'invalid_channel'
    | 'invalid_amount'
    | 'duplicate_idempotency_key';
  transaction?: WalletTransaction;
  wallet?: Wallet;
}

export type DemoMeterType = 'Prepaid' | 'Postpaid';

export interface DemoElectricityDisco {
  id: string;
  shortCode: string;
  name: string;
  coverage: string;
}

export interface DemoElectricityOrderInput {
  discoId: string;
  meterType: DemoMeterType;
  meterNumber: string;
  customerName: string;
  phone: string;
  amountNaira: number;
  idempotencyKey?: string;
}

export interface DemoElectricityOrderResult {
  ok: boolean;
  error?: string;
  errorCode?:
    | 'not_demo_mode'
    | 'unauthenticated'
    | 'wallet_unavailable'
    | 'invalid_disco'
    | 'invalid_meter_type'
    | 'invalid_meter_number'
    | 'invalid_customer_name'
    | 'invalid_phone'
    | 'invalid_amount'
    | 'duplicate_idempotency_key'
    | 'insufficient_balance';
  transaction?: WalletTransaction;
  wallet?: Wallet;
  disco?: DemoElectricityDisco;
  simulatedToken?: string;
}

export type DemoCableProvider = 'DStv' | 'GOtv' | 'StarTimes';

export interface DemoCablePlan {
  id: string;
  provider: DemoCableProvider;
  name: string;
  durationLabel: string;
  priceKobo: number;
  active: boolean;
}

export interface DemoCableTvOrderInput {
  provider: DemoCableProvider;
  planId: string;
  smartcardNumber: string;
  customerName: string;
  phone: string;
  idempotencyKey?: string;
}

export interface DemoCableTvOrderResult {
  ok: boolean;
  error?: string;
  errorCode?:
    | 'not_demo_mode'
    | 'unauthenticated'
    | 'wallet_unavailable'
    | 'invalid_provider'
    | 'invalid_plan'
    | 'invalid_smartcard'
    | 'invalid_customer_name'
    | 'invalid_phone'
    | 'duplicate_idempotency_key'
    | 'insufficient_balance';
  transaction?: WalletTransaction;
  wallet?: Wallet;
  plan?: DemoCablePlan;
}

export type TransactionTypeFilter = 'All' | 'Data' | 'Airtime' | 'Funding' | 'Bills' | 'Commission';
export type TransactionStatusFilter = 'All' | TransactionStatus;

export type AuthSessionSource = 'none' | 'demo' | 'laravel';

export interface LaravelRegisterInput {
  fullName: string;
  email: string;
  phone?: string;
  password: string;
  confirmPassword: string;
  state?: string;
  gender?: 'male' | 'female';
}

export interface BiometricActionResult {
  ok: boolean;
  error?: string;
  errorCode?: string;
  biometricCleared?: boolean;
  user?: User;
  wallet?: Wallet | null;
}

export interface RememberedLoginUser {
  fullName: string;
  identifier: string;
  gender?: 'male' | 'female' | null;
}

const REMEMBERED_LOGIN_USER_KEY = 'swiftpay_last_login_user_v1';

export interface LocalDemoPreferences {
  orderAlertsEnabled: boolean;
  promoAlertsEnabled: boolean;
  hideBalanceOnHome: boolean;
}

export interface ResellerDemoSummary {
  businessName: string;
  resellerLevel: Reseller['resellerLevel'];
  apiAccessEnabled: boolean;
  totalOrdersCount: number;
  totalSalesVolumeKobo: number;
  totalFundingKobo: number;
  demoCommissionKobo: number;
  availableBalanceKobo: number;
  ledgerBalanceKobo: number;
}

interface MobileAuthContextValue {
  user: User | null;
  wallet: Wallet | null;
  transactions: WalletTransaction[];
  walletTransactionPagination: LaravelWalletTransactionPagination | null;
  walletDataError: string | null;
  products: VTUProduct[];
  notifications: NotificationItem[];
  tickets: SupportTicket[];
  isDemoMode: boolean;
  restoringSession: boolean;
  authSource: AuthSessionSource;
  biometricAvailability: BiometricAvailability | null;
  biometricEnabled: boolean;
  biometricEnabledForCurrentUser: boolean;
  biometricAccountHint: BiometricAccountHint | null;
  biometricBusy: boolean;
  rememberedUser: RememberedLoginUser | null;
  clearRememberedUser: () => Promise<void>;
  googleAuthConfigured: boolean;
  localPreferences: LocalDemoPreferences;
  signInDemo: () => void;
  signInDemoReseller: () => void;
  registerWithLaravel: (input: LaravelRegisterInput) => Promise<{ ok: boolean; error?: string }>;
  signInWithLaravel: (identifier: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  signInWithGoogle: (idToken: string, state?: string) => Promise<{ ok: boolean; error?: string }>;
  requestPasswordReset: (email: string) => Promise<{ ok: boolean; message?: string; error?: string }>;
  confirmPasswordReset: (input: {
    email: string;
    token: string;
    password: string;
    confirmPassword: string;
  }) => Promise<{ ok: boolean; message?: string; error?: string }>;
  refreshLaravelWalletData: () => Promise<{ ok: boolean; error?: string }>;
  loadMoreLaravelWalletTransactions: () => Promise<{ ok: boolean; error?: string }>;
  signInWithBiometrics: () => Promise<BiometricActionResult>;
  enableBiometricLogin: () => Promise<BiometricActionResult>;
  disableBiometricLogin: () => Promise<void>;
  refreshBiometricStatus: () => Promise<void>;
  signOut: () => Promise<void>;
  touchActivity: () => void;
  markEmailVerified: () => void;
  markTransactionPinSet: () => void;
  markNotificationRead: (id: string) => void;
  updateLocalPreference: <K extends keyof LocalDemoPreferences>(key: K, value: LocalDemoPreferences[K]) => void;
  updateUserProfile: (input: {
    fullName: string;
    phone: string;
    state: string;
    gender?: 'male' | 'female' | null;
    businessName?: string;
  }) => Promise<{ ok: boolean; error?: string; user?: User }>;
  updateUserGender: (gender: 'male' | 'female') => Promise<{ ok: boolean; error?: string; user?: User }>;
  recordDemoTicket: (subject: string, category: SupportTicket['category'], description: string) => void;
  submitDemoDataOrder: (input: DemoDataOrderInput) => DemoDataOrderResult;
  submitDemoAirtimeOrder: (input: DemoAirtimeOrderInput) => DemoAirtimeOrderResult;
  submitDemoWalletFunding: (input: DemoWalletFundingInput) => DemoWalletFundingResult;
  submitDemoElectricityOrder: (input: DemoElectricityOrderInput) => DemoElectricityOrderResult;
  submitDemoCableTvOrder: (input: DemoCableTvOrderInput) => DemoCableTvOrderResult;
}

const DEMO_USER: User = {
  id: 'usr-cust-001',
  fullName: 'Ibrahim Musa Danjuma',
  email: 'ibrahim.musa@demo.swiftpaydatasub.com.ng',
  phone: '08034567891',
  role: 'customer',
  status: 'Active',
  emailVerified: true,
  kycVerified: true,
  state: 'Katsina',
  referralCode: 'IBRAHIM-KT24',
  twoFactorEnabled: true,
  transactionPinSet: true,
  createdAt: '2026-02-14T09:15:00.000Z',
  updatedAt: '2026-11-24T08:40:00.000Z',
};

const DEMO_WALLET: Wallet = {
  id: 'wal-cust-001',
  userId: 'usr-cust-001',
  currency: 'NGN',
  availableBalanceKobo: nairaToKobo(48750),
  ledgerBalanceKobo: nairaToKobo(48750),
  lockedBalanceKobo: 0,
  status: 'active',
  updatedAt: '2026-11-24T09:42:00.000Z',
};

const DEMO_PRODUCTS: VTUProduct[] = [
  {
    id: 'mtn-sme-1gb',
    code: 'MTN_SME_1GB',
    service: 'data',
    network: 'MTN',
    providerCode: 'MTN-SME',
    name: 'MTN 1GB SME',
    category: 'SME',
    allowanceLabel: '1 GB',
    sizeGb: 1,
    validityLabel: '30 Days',
    validityDays: 30,
    customerPriceKobo: nairaToKobo(310),
    resellerPricesKobo: {
      Standard: nairaToKobo(295),
      Agent: nairaToKobo(285),
      'Premium Agent': nairaToKobo(275),
      Enterprise: nairaToKobo(265),
    },
    feeKobo: 0,
    active: true,
  },
  {
    id: 'airtel-corp-2gb',
    code: 'AIRTEL_CORP_2GB',
    service: 'data',
    network: 'Airtel',
    providerCode: 'AIRTEL-CG',
    name: 'Airtel 2GB Corporate',
    category: 'Corporate',
    allowanceLabel: '2 GB',
    sizeGb: 2,
    validityLabel: '30 Days',
    validityDays: 30,
    customerPriceKobo: nairaToKobo(630),
    resellerPricesKobo: {
      Standard: nairaToKobo(605),
      Agent: nairaToKobo(585),
      'Premium Agent': nairaToKobo(565),
      Enterprise: nairaToKobo(545),
    },
    feeKobo: 0,
    active: true,
  },
];

const DEMO_TRANSACTIONS: WalletTransaction[] = [
  {
    id: 'wt-1',
    walletId: 'wal-cust-001',
    userId: 'usr-cust-001',
    reference: 'DDS-9K2L1M-4410',
    idempotencyKey: createIdempotencyKey('demo'),
    direction: 'debit',
    source: 'vtu_data_purchase',
    amountKobo: nairaToKobo(610),
    balanceBeforeKobo: nairaToKobo(49360),
    balanceAfterKobo: nairaToKobo(48750),
    status: 'Successful',
    description: 'MTN 2GB SME for 08034567891 (Demo)',
    createdAt: '2026-11-24T09:42:00.000Z',
  },
  {
    id: 'wt-2',
    walletId: 'wal-cust-001',
    userId: 'usr-cust-001',
    reference: 'DDS-DEP-88219',
    idempotencyKey: createIdempotencyKey('demo'),
    direction: 'credit',
    source: 'deposit_paystack',
    amountKobo: nairaToKobo(25000),
    balanceBeforeKobo: nairaToKobo(24360),
    balanceAfterKobo: nairaToKobo(49360),
    status: 'Successful',
    description: 'Simulated Paystack wallet credit (Demo)',
    createdAt: '2026-11-23T15:10:00.000Z',
  },
];

const DEMO_NOTIFICATIONS: NotificationItem[] = [
  {
    id: 'not-1',
    title: 'Demo Mode Active',
    body: 'Android app scaffold is currently viewing simulated kobo wallet records until connected to the Laravel REST API.',
    category: 'system',
    read: false,
    createdAt: '2026-11-24T09:42:00.000Z',
  },
];

export const DEMO_RESELLER_USER: Reseller = {
  id: 'usr-res-001',
  fullName: 'Sadiq Abdullahi',
  email: 'reseller@demo.swiftpaydatasub.com.ng',
  phone: '08061234567',
  role: 'reseller',
  status: 'Active',
  emailVerified: true,
  kycVerified: true,
  state: 'Katsina',
  referralCode: 'DDS-AGT-KT01',
  twoFactorEnabled: true,
  transactionPinSet: true,
  createdAt: '2026-01-10T08:00:00.000Z',
  updatedAt: '2026-11-24T09:00:00.000Z',
  walletId: 'wal-res-001',
  walletBalanceKobo: nairaToKobo(125000),
  totalDepositsKobo: nairaToKobo(200000),
  totalSpendingKobo: nairaToKobo(75000),
  resellerLevel: 'Agent',
  businessName: 'SwiftPay Express Communications',
  apiAccessEnabled: false,
};

export const DEMO_RESELLER_WALLET: Wallet = {
  id: 'wal-res-001',
  userId: 'usr-res-001',
  currency: 'NGN',
  availableBalanceKobo: nairaToKobo(125000),
  ledgerBalanceKobo: nairaToKobo(125000),
  lockedBalanceKobo: 0,
  status: 'active',
  updatedAt: '2026-11-24T09:00:00.000Z',
};

export const DEMO_RESELLER_TRANSACTIONS: WalletTransaction[] = [
  {
    id: 'wt-res-1',
    walletId: 'wal-res-001',
    userId: 'usr-res-001',
    reference: 'DDS-COM-7410',
    idempotencyKey: 'demo_reseller_comm_1',
    direction: 'credit',
    source: 'commission_payout',
    amountKobo: nairaToKobo(2450),
    balanceBeforeKobo: nairaToKobo(122550),
    balanceAfterKobo: nairaToKobo(125000),
    status: 'Successful',
    description: 'Reseller volume commission settlement (DEMO — Placeholder)',
    createdAt: '2026-11-24T08:55:00.000Z',
  },
  {
    id: 'wt-res-2',
    walletId: 'wal-res-001',
    userId: 'usr-res-001',
    reference: 'DDS-DAT-R8821',
    idempotencyKey: 'demo_reseller_data_1',
    direction: 'debit',
    source: 'vtu_data_purchase',
    amountKobo: nairaToKobo(310),
    balanceBeforeKobo: nairaToKobo(122860),
    balanceAfterKobo: nairaToKobo(122550),
    status: 'Successful',
    description: 'MTN 1GB SME for 08039991122 (DEMO — Simulated)',
    createdAt: '2026-11-24T08:30:00.000Z',
  },
  {
    id: 'wt-res-3',
    walletId: 'wal-res-001',
    userId: 'usr-res-001',
    reference: 'DDS-DEP-R5001',
    idempotencyKey: 'demo_reseller_fund_1',
    direction: 'credit',
    source: 'deposit_bank_transfer',
    amountKobo: nairaToKobo(100000),
    balanceBeforeKobo: nairaToKobo(22860),
    balanceAfterKobo: nairaToKobo(122860),
    status: 'Successful',
    description: 'Simulated Bank Transfer wallet funding (DEMO — Simulated)',
    createdAt: '2026-11-23T14:20:00.000Z',
  },
];

export const DEMO_ELECTRICITY_DISCOS: readonly DemoElectricityDisco[] = [
  { id: 'kedco', shortCode: 'KEDCO', name: 'Kano Electricity (KEDCO)', coverage: 'Kano, Katsina, Jigawa' },
  { id: 'kaedco', shortCode: 'KAEDCO', name: 'Kaduna Electric (KAEDCO)', coverage: 'Kaduna, Sokoto, Kebbi, Zamfara' },
  { id: 'aedc', shortCode: 'AEDC', name: 'Abuja Electric (AEDC)', coverage: 'FCT, Kogi, Nasarawa, Niger' },
  { id: 'ikedc', shortCode: 'IKEDC', name: 'Ikeja Electric (IKEDC)', coverage: 'Lagos Mainland' },
  { id: 'ekedc', shortCode: 'EKEDC', name: 'Eko Electric (EKEDC)', coverage: 'Lagos Island & South' },
  { id: 'ibedc', shortCode: 'IBEDC', name: 'Ibadan Electric (IBEDC)', coverage: 'Oyo, Ogun, Osun, Kwara' },
  { id: 'eedc', shortCode: 'EEDC', name: 'Enugu Electric (EEDC)', coverage: 'South-East States' },
  { id: 'phed', shortCode: 'PHED', name: 'Port Harcourt Electric (PHED)', coverage: 'Rivers, Bayelsa, Cross River, Akwa Ibom' },
];

export const DEMO_CABLE_PROVIDERS: readonly DemoCableProvider[] = ['DStv', 'GOtv', 'StarTimes'];

export const DEMO_CABLE_PLANS: readonly DemoCablePlan[] = [
  { id: 'dstv-padi', provider: 'DStv', name: 'DStv Padi', durationLabel: '1 Month', priceKobo: nairaToKobo(3600), active: true },
  { id: 'dstv-yanga', provider: 'DStv', name: 'DStv Yanga', durationLabel: '1 Month', priceKobo: nairaToKobo(5100), active: true },
  { id: 'dstv-confam', provider: 'DStv', name: 'DStv Confam', durationLabel: '1 Month', priceKobo: nairaToKobo(9300), active: true },
  { id: 'dstv-compact', provider: 'DStv', name: 'DStv Compact', durationLabel: '1 Month', priceKobo: nairaToKobo(15700), active: true },
  { id: 'gotv-smallie', provider: 'GOtv', name: 'GOtv Smallie', durationLabel: '1 Month', priceKobo: nairaToKobo(1575), active: true },
  { id: 'gotv-jinja', provider: 'GOtv', name: 'GOtv Jinja', durationLabel: '1 Month', priceKobo: nairaToKobo(3300), active: true },
  { id: 'gotv-jolli', provider: 'GOtv', name: 'GOtv Jolli', durationLabel: '1 Month', priceKobo: nairaToKobo(4850), active: true },
  { id: 'gotv-max', provider: 'GOtv', name: 'GOtv Max', durationLabel: '1 Month', priceKobo: nairaToKobo(7200), active: true },
  { id: 'startimes-nova', provider: 'StarTimes', name: 'StarTimes Nova', durationLabel: '1 Month', priceKobo: nairaToKobo(1900), active: true },
  { id: 'startimes-basic', provider: 'StarTimes', name: 'StarTimes Basic', durationLabel: '1 Month', priceKobo: nairaToKobo(3300), active: true },
  { id: 'startimes-smart', provider: 'StarTimes', name: 'StarTimes Smart', durationLabel: '1 Month', priceKobo: nairaToKobo(4200), active: true },
  { id: 'startimes-classic', provider: 'StarTimes', name: 'StarTimes Classic', durationLabel: '1 Month', priceKobo: nairaToKobo(5000), active: true },
];

export const DEMO_FUNDING_MIN_NAIRA = 200;
export const DEMO_FUNDING_MAX_NAIRA = 2000000;
export const DEMO_ELECTRICITY_MIN_NAIRA = 1000;
export const DEMO_ELECTRICITY_MAX_NAIRA = 200000;

const DEFAULT_LOCAL_PREFERENCES: LocalDemoPreferences = {
  orderAlertsEnabled: true,
  promoAlertsEnabled: false,
  hideBalanceOnHome: false,
};

const AuthContext = createContext<MobileAuthContextValue | null>(null);

export function processDemoDataOrder(params: {
  isDemoMode: boolean;
  user: User | null;
  wallet: Wallet | null;
  products: VTUProduct[];
  transactions: WalletTransaction[];
  usedIdempotencyKeys: Set<string>;
  input: DemoDataOrderInput;
}): DemoDataOrderResult {
  const { isDemoMode, user, wallet, products, transactions, usedIdempotencyKeys, input } = params;

  if (!isDemoMode) {
    return {
      ok: false,
      errorCode: 'not_demo_mode',
      error: 'Demo data purchases can only run in DEMO mode.',
    };
  }

  if (!user) {
    return {
      ok: false,
      errorCode: 'unauthenticated',
      error: 'Please sign in to your demo account before submitting an order.',
    };
  }

  if (!wallet || wallet.status !== 'active') {
    return {
      ok: false,
      errorCode: 'wallet_unavailable',
      error: 'Demo wallet is unavailable or inactive.',
    };
  }

  const cleanKey = input.idempotencyKey.trim();
  if (
    !cleanKey ||
    usedIdempotencyKeys.has(cleanKey) ||
    transactions.some((tx) => tx.idempotencyKey === cleanKey)
  ) {
    return {
      ok: false,
      errorCode: 'duplicate_idempotency_key',
      error: `Duplicate submission blocked: Idempotency-Key "${cleanKey || '(empty)'}" was already processed (DEMO).`,
    };
  }

  const product = products.find(
    (p) =>
      p.id === input.productId &&
      p.service === 'data' &&
      p.network === input.network &&
      p.active
  );

  if (!product) {
    return {
      ok: false,
      errorCode: 'invalid_product',
      error: `Selected ${input.network} data plan is unavailable in the demo catalog.`,
    };
  }

  const totalCostKobo = product.customerPriceKobo + product.feeKobo;
  if (totalCostKobo <= 0) {
    return {
      ok: false,
      errorCode: 'invalid_product',
      error: 'Selected data plan has an invalid price.',
    };
  }

  if (wallet.availableBalanceKobo < totalCostKobo) {
    return {
      ok: false,
      errorCode: 'insufficient_balance',
      error: 'Insufficient demo wallet balance for this data plan.',
    };
  }

  const existingRefs = new Set(transactions.map((tx) => tx.reference));
  let reference = '';
  do {
    const stamp = Date.now().toString(36).toUpperCase();
    const rand = Math.floor(1000 + Math.random() * 9000);
    reference = `DDS-DAT-${stamp}-${rand}`;
  } while (existingRefs.has(reference));

  const now = new Date().toISOString();
  const cleanPhone = input.phone.trim();
  const balanceBeforeKobo = wallet.availableBalanceKobo;
  const balanceAfterKobo = balanceBeforeKobo - totalCostKobo;

  const updatedWallet: Wallet = {
    ...wallet,
    availableBalanceKobo: balanceAfterKobo,
    ledgerBalanceKobo: Math.max(0, wallet.ledgerBalanceKobo - totalCostKobo),
    updatedAt: now,
  };

  const transaction: WalletTransaction = {
    id: `wt-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
    walletId: wallet.id,
    userId: user.id,
    reference,
    idempotencyKey: cleanKey,
    direction: 'debit',
    source: 'vtu_data_purchase',
    amountKobo: totalCostKobo,
    balanceBeforeKobo,
    balanceAfterKobo,
    status: 'Successful',
    description: `${product.name} for ${cleanPhone} (DEMO — Simulated)`,
    createdAt: now,
  };

  return {
    ok: true,
    transaction,
    wallet: updatedWallet,
    product,
  };
}

export const DEMO_AIRTIME_MIN_NAIRA = 50;
export const DEMO_AIRTIME_MAX_NAIRA = 50000;

export function processDemoAirtimeOrder(params: {
  isDemoMode: boolean;
  user: User | null;
  wallet: Wallet | null;
  transactions: WalletTransaction[];
  usedIdempotencyKeys: Set<string>;
  input: DemoAirtimeOrderInput;
}): DemoAirtimeOrderResult {
  const { isDemoMode, user, wallet, transactions, usedIdempotencyKeys, input } = params;

  if (!isDemoMode) {
    return {
      ok: false,
      errorCode: 'not_demo_mode',
      error: 'Demo airtime purchases can only run in DEMO mode.',
    };
  }

  if (!user) {
    return {
      ok: false,
      errorCode: 'unauthenticated',
      error: 'Please sign in to your demo account before submitting an order.',
    };
  }

  if (!wallet || wallet.status !== 'active') {
    return {
      ok: false,
      errorCode: 'wallet_unavailable',
      error: 'Demo wallet is unavailable or inactive.',
    };
  }

  if (!SUPPORTED_NETWORKS.includes(input.network)) {
    return {
      ok: false,
      errorCode: 'invalid_network',
      error: 'Select a valid Nigerian mobile network (MTN, Airtel, Glo, or 9mobile).',
    };
  }

  if (typeof input.phone !== 'string' || !isValidNigerianPhone(input.phone)) {
    return {
      ok: false,
      errorCode: 'invalid_phone',
      error: 'Enter a valid 11-digit Nigerian phone number (e.g. 0803 123 4567).',
    };
  }

  if (
    typeof input.amountNaira !== 'number' ||
    !Number.isFinite(input.amountNaira) ||
    input.amountNaira < DEMO_AIRTIME_MIN_NAIRA ||
    input.amountNaira > DEMO_AIRTIME_MAX_NAIRA
  ) {
    return {
      ok: false,
      errorCode: 'invalid_amount',
      error: `Enter an airtime amount between ₦${DEMO_AIRTIME_MIN_NAIRA.toLocaleString('en-NG')} and ₦${DEMO_AIRTIME_MAX_NAIRA.toLocaleString('en-NG')}.`,
    };
  }

  const amountKobo = nairaToKobo(input.amountNaira);
  if (amountKobo <= 0) {
    return {
      ok: false,
      errorCode: 'invalid_amount',
      error: 'Enter a valid airtime amount.',
    };
  }

  let cleanKey: string;
  if (input.idempotencyKey !== undefined) {
    cleanKey = input.idempotencyKey.trim();
    if (
      !cleanKey ||
      usedIdempotencyKeys.has(cleanKey) ||
      transactions.some((tx) => tx.idempotencyKey === cleanKey)
    ) {
      return {
        ok: false,
        errorCode: 'duplicate_idempotency_key',
        error: `Duplicate submission blocked: Idempotency-Key "${cleanKey || '(empty)'}" was already processed (DEMO).`,
      };
    }
  } else {
    do {
      cleanKey = createIdempotencyKey('air');
    } while (
      usedIdempotencyKeys.has(cleanKey) ||
      transactions.some((tx) => tx.idempotencyKey === cleanKey)
    );
  }

  if (wallet.availableBalanceKobo < amountKobo) {
    return {
      ok: false,
      errorCode: 'insufficient_balance',
      error: 'Insufficient demo wallet balance for this airtime purchase.',
    };
  }

  const existingRefs = new Set(transactions.map((tx) => tx.reference));
  let reference = '';
  do {
    const stamp = Date.now().toString(36).toUpperCase();
    const rand = Math.floor(1000 + Math.random() * 9000);
    reference = `DDS-AIR-${stamp}-${rand}`;
  } while (existingRefs.has(reference));

  const now = new Date().toISOString();
  const cleanPhone = normalizeNigerianPhone(input.phone);
  const balanceBeforeKobo = wallet.availableBalanceKobo;
  const balanceAfterKobo = balanceBeforeKobo - amountKobo;

  const updatedWallet: Wallet = {
    ...wallet,
    availableBalanceKobo: balanceAfterKobo,
    ledgerBalanceKobo: Math.max(0, wallet.ledgerBalanceKobo - amountKobo),
    updatedAt: now,
  };

  const transaction: WalletTransaction = {
    id: `wt-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
    walletId: wallet.id,
    userId: user.id,
    reference,
    idempotencyKey: cleanKey,
    direction: 'debit',
    source: 'vtu_airtime_purchase',
    amountKobo,
    balanceBeforeKobo,
    balanceAfterKobo,
    status: 'Successful',
    description: `${input.network} Airtime (${formatKobo(amountKobo)}) for ${cleanPhone} (DEMO — Simulated)`,
    createdAt: now,
  };

  return {
    ok: true,
    transaction,
    wallet: updatedWallet,
  };
}

export function processDemoWalletFunding(params: {
  isDemoMode: boolean;
  user: User | null;
  wallet: Wallet | null;
  transactions: WalletTransaction[];
  usedIdempotencyKeys: Set<string>;
  input: DemoWalletFundingInput;
}): DemoWalletFundingResult {
  const { isDemoMode, user, wallet, transactions, usedIdempotencyKeys, input } = params;

  if (!isDemoMode) {
    return {
      ok: false,
      errorCode: 'not_demo_mode',
      error: 'Demo wallet funding can only run in DEMO mode.',
    };
  }

  if (!user) {
    return {
      ok: false,
      errorCode: 'unauthenticated',
      error: 'Please sign in to your demo account before funding your wallet.',
    };
  }

  if (!wallet || wallet.status !== 'active') {
    return {
      ok: false,
      errorCode: 'wallet_unavailable',
      error: 'Demo wallet is unavailable or inactive.',
    };
  }

  if (input.channel !== 'Paystack' && input.channel !== 'Bank Transfer') {
    return {
      ok: false,
      errorCode: 'invalid_channel',
      error: 'Select a valid funding channel (Paystack or Bank Transfer).',
    };
  }

  if (
    typeof input.amountNaira !== 'number' ||
    !Number.isFinite(input.amountNaira) ||
    input.amountNaira < DEMO_FUNDING_MIN_NAIRA ||
    input.amountNaira > DEMO_FUNDING_MAX_NAIRA
  ) {
    return {
      ok: false,
      errorCode: 'invalid_amount',
      error: `Enter a funding amount between ₦${DEMO_FUNDING_MIN_NAIRA.toLocaleString('en-NG')} and ₦${DEMO_FUNDING_MAX_NAIRA.toLocaleString('en-NG')}.`,
    };
  }

  const amountKobo = nairaToKobo(input.amountNaira);
  if (amountKobo <= 0) {
    return {
      ok: false,
      errorCode: 'invalid_amount',
      error: 'Enter a valid funding amount.',
    };
  }

  let cleanKey: string;
  if (input.idempotencyKey !== undefined) {
    cleanKey = input.idempotencyKey.trim();
    if (
      !cleanKey ||
      usedIdempotencyKeys.has(cleanKey) ||
      transactions.some((tx) => tx.idempotencyKey === cleanKey)
    ) {
      return {
        ok: false,
        errorCode: 'duplicate_idempotency_key',
        error: `Duplicate submission blocked: Idempotency-Key "${cleanKey || '(empty)'}" was already processed (DEMO).`,
      };
    }
  } else {
    do {
      cleanKey = createIdempotencyKey('fund');
    } while (
      usedIdempotencyKeys.has(cleanKey) ||
      transactions.some((tx) => tx.idempotencyKey === cleanKey)
    );
  }

  const existingRefs = new Set(transactions.map((tx) => tx.reference));
  let reference = '';
  do {
    const stamp = Date.now().toString(36).toUpperCase();
    const rand = Math.floor(1000 + Math.random() * 9000);
    reference = `DDS-DEP-${stamp}-${rand}`;
  } while (existingRefs.has(reference));

  const now = new Date().toISOString();
  const balanceBeforeKobo = wallet.availableBalanceKobo;
  const balanceAfterKobo = balanceBeforeKobo + amountKobo;

  const updatedWallet: Wallet = {
    ...wallet,
    availableBalanceKobo: balanceAfterKobo,
    ledgerBalanceKobo: wallet.ledgerBalanceKobo + amountKobo,
    updatedAt: now,
  };

  const source: WalletLedgerSource =
    input.channel === 'Paystack' ? 'deposit_paystack' : 'deposit_bank_transfer';

  const transaction: WalletTransaction = {
    id: `wt-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
    walletId: wallet.id,
    userId: user.id,
    reference,
    idempotencyKey: cleanKey,
    direction: 'credit',
    source,
    amountKobo,
    balanceBeforeKobo,
    balanceAfterKobo,
    status: 'Successful',
    description: `Simulated ${input.channel} wallet funding (DEMO — Simulated)`,
    createdAt: now,
  };

  return {
    ok: true,
    transaction,
    wallet: updatedWallet,
  };
}

export function processDemoElectricityOrder(params: {
  isDemoMode: boolean;
  user: User | null;
  wallet: Wallet | null;
  transactions: WalletTransaction[];
  usedIdempotencyKeys: Set<string>;
  input: DemoElectricityOrderInput;
}): DemoElectricityOrderResult {
  const { isDemoMode, user, wallet, transactions, usedIdempotencyKeys, input } = params;

  if (!isDemoMode) {
    return {
      ok: false,
      errorCode: 'not_demo_mode',
      error: 'Demo electricity payments can only run in DEMO mode.',
    };
  }

  if (!user) {
    return {
      ok: false,
      errorCode: 'unauthenticated',
      error: 'Please sign in to your demo account before paying an electricity bill.',
    };
  }

  if (!wallet || wallet.status !== 'active') {
    return {
      ok: false,
      errorCode: 'wallet_unavailable',
      error: 'Demo wallet is unavailable or inactive.',
    };
  }

  const disco = DEMO_ELECTRICITY_DISCOS.find((d) => d.id === input.discoId);
  if (!disco) {
    return {
      ok: false,
      errorCode: 'invalid_disco',
      error: 'Select a valid electricity distribution company (DisCo).',
    };
  }

  if (input.meterType !== 'Prepaid' && input.meterType !== 'Postpaid') {
    return {
      ok: false,
      errorCode: 'invalid_meter_type',
      error: 'Select Prepaid or Postpaid meter type.',
    };
  }

  const cleanMeter = input.meterNumber.replace(/\s+/g, '');
  if (!/^\d{10,13}$/.test(cleanMeter)) {
    return {
      ok: false,
      errorCode: 'invalid_meter_number',
      error: 'Enter a valid 10 to 13-digit meter number.',
    };
  }

  const cleanCustomerName = input.customerName.trim();
  if (cleanCustomerName.length < 3) {
    return {
      ok: false,
      errorCode: 'invalid_customer_name',
      error: 'Enter the customer or account holder name (min. 3 characters).',
    };
  }

  if (typeof input.phone !== 'string' || !isValidNigerianPhone(input.phone)) {
    return {
      ok: false,
      errorCode: 'invalid_phone',
      error: 'Enter a valid 11-digit Nigerian phone number.',
    };
  }

  if (
    typeof input.amountNaira !== 'number' ||
    !Number.isFinite(input.amountNaira) ||
    input.amountNaira < DEMO_ELECTRICITY_MIN_NAIRA ||
    input.amountNaira > DEMO_ELECTRICITY_MAX_NAIRA
  ) {
    return {
      ok: false,
      errorCode: 'invalid_amount',
      error: `Enter an electricity amount between ₦${DEMO_ELECTRICITY_MIN_NAIRA.toLocaleString('en-NG')} and ₦${DEMO_ELECTRICITY_MAX_NAIRA.toLocaleString('en-NG')}.`,
    };
  }

  const amountKobo = nairaToKobo(input.amountNaira);
  if (amountKobo <= 0) {
    return {
      ok: false,
      errorCode: 'invalid_amount',
      error: 'Enter a valid electricity payment amount.',
    };
  }

  let cleanKey: string;
  if (input.idempotencyKey !== undefined) {
    cleanKey = input.idempotencyKey.trim();
    if (
      !cleanKey ||
      usedIdempotencyKeys.has(cleanKey) ||
      transactions.some((tx) => tx.idempotencyKey === cleanKey)
    ) {
      return {
        ok: false,
        errorCode: 'duplicate_idempotency_key',
        error: `Duplicate submission blocked: Idempotency-Key "${cleanKey || '(empty)'}" was already processed (DEMO).`,
      };
    }
  } else {
    do {
      cleanKey = createIdempotencyKey('elc');
    } while (
      usedIdempotencyKeys.has(cleanKey) ||
      transactions.some((tx) => tx.idempotencyKey === cleanKey)
    );
  }

  if (wallet.availableBalanceKobo < amountKobo) {
    return {
      ok: false,
      errorCode: 'insufficient_balance',
      error: 'Insufficient demo wallet balance for this electricity payment.',
    };
  }

  const existingRefs = new Set(transactions.map((tx) => tx.reference));
  let reference = '';
  do {
    const stamp = Date.now().toString(36).toUpperCase();
    const rand = Math.floor(1000 + Math.random() * 9000);
    reference = `DDS-ELC-${stamp}-${rand}`;
  } while (existingRefs.has(reference));

  const simulatedToken =
    input.meterType === 'Prepaid'
      ? `DEMO-${Math.floor(1000 + Math.random() * 9000)}-${Math.floor(1000 + Math.random() * 9000)}-${Math.floor(1000 + Math.random() * 9000)}-${Math.floor(1000 + Math.random() * 9000)}`
      : undefined;

  const now = new Date().toISOString();
  const balanceBeforeKobo = wallet.availableBalanceKobo;
  const balanceAfterKobo = balanceBeforeKobo - amountKobo;

  const updatedWallet: Wallet = {
    ...wallet,
    availableBalanceKobo: balanceAfterKobo,
    ledgerBalanceKobo: Math.max(0, wallet.ledgerBalanceKobo - amountKobo),
    updatedAt: now,
  };

  const transaction: WalletTransaction = {
    id: `wt-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
    walletId: wallet.id,
    userId: user.id,
    reference,
    idempotencyKey: cleanKey,
    direction: 'debit',
    source: 'vtu_bill_purchase',
    amountKobo,
    balanceBeforeKobo,
    balanceAfterKobo,
    status: 'Successful',
    description: `${disco.shortCode} ${input.meterType} Electricity (${cleanMeter}) for ${cleanCustomerName} (DEMO — Simulated)`,
    createdAt: now,
  };

  return {
    ok: true,
    transaction,
    wallet: updatedWallet,
    disco,
    simulatedToken,
  };
}

export function processDemoCableTvOrder(params: {
  isDemoMode: boolean;
  user: User | null;
  wallet: Wallet | null;
  transactions: WalletTransaction[];
  usedIdempotencyKeys: Set<string>;
  input: DemoCableTvOrderInput;
}): DemoCableTvOrderResult {
  const { isDemoMode, user, wallet, transactions, usedIdempotencyKeys, input } = params;

  if (!isDemoMode) {
    return {
      ok: false,
      errorCode: 'not_demo_mode',
      error: 'Demo cable TV payments can only run in DEMO mode.',
    };
  }

  if (!user) {
    return {
      ok: false,
      errorCode: 'unauthenticated',
      error: 'Please sign in to your demo account before paying a cable TV bill.',
    };
  }

  if (!wallet || wallet.status !== 'active') {
    return {
      ok: false,
      errorCode: 'wallet_unavailable',
      error: 'Demo wallet is unavailable or inactive.',
    };
  }

  if (!DEMO_CABLE_PROVIDERS.includes(input.provider)) {
    return {
      ok: false,
      errorCode: 'invalid_provider',
      error: 'Select a valid Cable TV provider (DStv, GOtv, or StarTimes).',
    };
  }

  const plan = DEMO_CABLE_PLANS.find(
    (p) => p.id === input.planId && p.provider === input.provider && p.active
  );
  if (!plan) {
    return {
      ok: false,
      errorCode: 'invalid_plan',
      error: `Select an active ${input.provider} subscription plan.`,
    };
  }

  const cleanSmartcard = input.smartcardNumber.replace(/\s+/g, '');
  if (!/^\d{10,12}$/.test(cleanSmartcard)) {
    return {
      ok: false,
      errorCode: 'invalid_smartcard',
      error: 'Enter a valid 10 to 12-digit Smartcard / IUC number.',
    };
  }

  const cleanCustomerName = input.customerName.trim();
  if (cleanCustomerName.length < 3) {
    return {
      ok: false,
      errorCode: 'invalid_customer_name',
      error: 'Enter the subscriber name (min. 3 characters).',
    };
  }

  if (typeof input.phone !== 'string' || !isValidNigerianPhone(input.phone)) {
    return {
      ok: false,
      errorCode: 'invalid_phone',
      error: 'Enter a valid 11-digit Nigerian phone number.',
    };
  }

  let cleanKey: string;
  if (input.idempotencyKey !== undefined) {
    cleanKey = input.idempotencyKey.trim();
    if (
      !cleanKey ||
      usedIdempotencyKeys.has(cleanKey) ||
      transactions.some((tx) => tx.idempotencyKey === cleanKey)
    ) {
      return {
        ok: false,
        errorCode: 'duplicate_idempotency_key',
        error: `Duplicate submission blocked: Idempotency-Key "${cleanKey || '(empty)'}" was already processed (DEMO).`,
      };
    }
  } else {
    do {
      cleanKey = createIdempotencyKey('cbl');
    } while (
      usedIdempotencyKeys.has(cleanKey) ||
      transactions.some((tx) => tx.idempotencyKey === cleanKey)
    );
  }

  const amountKobo = plan.priceKobo;
  if (wallet.availableBalanceKobo < amountKobo) {
    return {
      ok: false,
      errorCode: 'insufficient_balance',
      error: 'Insufficient demo wallet balance for this cable TV plan.',
    };
  }

  const existingRefs = new Set(transactions.map((tx) => tx.reference));
  let reference = '';
  do {
    const stamp = Date.now().toString(36).toUpperCase();
    const rand = Math.floor(1000 + Math.random() * 9000);
    reference = `DDS-CBL-${stamp}-${rand}`;
  } while (existingRefs.has(reference));

  const now = new Date().toISOString();
  const balanceBeforeKobo = wallet.availableBalanceKobo;
  const balanceAfterKobo = balanceBeforeKobo - amountKobo;

  const updatedWallet: Wallet = {
    ...wallet,
    availableBalanceKobo: balanceAfterKobo,
    ledgerBalanceKobo: Math.max(0, wallet.ledgerBalanceKobo - amountKobo),
    updatedAt: now,
  };

  const transaction: WalletTransaction = {
    id: `wt-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
    walletId: wallet.id,
    userId: user.id,
    reference,
    idempotencyKey: cleanKey,
    direction: 'debit',
    source: 'vtu_bill_purchase',
    amountKobo,
    balanceBeforeKobo,
    balanceAfterKobo,
    status: 'Successful',
    description: `${plan.provider} ${plan.name} (IUC ${cleanSmartcard}) for ${cleanCustomerName} (DEMO — Simulated)`,
    createdAt: now,
  };

  return {
    ok: true,
    transaction,
    wallet: updatedWallet,
    plan,
  };
}

export function getTransactionTypeLabel(source: WalletLedgerSource): string {
  switch (source) {
    case 'vtu_data_purchase':
      return 'Data Purchase';
    case 'vtu_airtime_purchase':
      return 'Airtime Purchase';
    case 'deposit_paystack':
      return 'Wallet Funding (Paystack)';
    case 'deposit_bank_transfer':
      return 'Wallet Funding (Bank)';
    case 'vtu_bill_purchase':
      return 'Bill Payment';
    case 'commission_payout':
      return 'Reseller Commission';
    case 'withdrawal':
      return 'Withdrawal';
    case 'order_reversal':
      return 'Reversal';
    case 'admin_adjustment':
      return 'Adjustment';
    default:
      return 'Transaction';
  }
}

export function filterTransactions(
  transactions: WalletTransaction[],
  filters: {
    typeFilter: TransactionTypeFilter;
    statusFilter: TransactionStatusFilter;
  }
): WalletTransaction[] {
  return transactions.filter((tx) => {
    if (filters.statusFilter !== 'All' && tx.status !== filters.statusFilter) {
      return false;
    }
    switch (filters.typeFilter) {
      case 'Data':
        return tx.source === 'vtu_data_purchase';
      case 'Airtime':
        return tx.source === 'vtu_airtime_purchase';
      case 'Funding':
        return tx.source === 'deposit_paystack' || tx.source === 'deposit_bank_transfer';
      case 'Bills':
        return tx.source === 'vtu_bill_purchase';
      case 'Commission':
        return tx.source === 'commission_payout';
      case 'All':
      default:
        return true;
    }
  });
}

export function canAccessResellerPortal(user: User | null): user is Reseller {
  return Boolean(user && user.role === 'reseller');
}

export function canAccessAdminPortal(user: User | null): boolean {
  return Boolean(user && isAdminRole(user.role));
}

export function canAccessSuperAdminPortal(user: User | null): boolean {
  return Boolean(user && isSuperAdminRole(user.role));
}

export function getDefaultTabForRole(role: UserRole | undefined): 'Dashboard' | 'Reseller' | 'Admin' {
  if (isAdminRole(role)) return 'Admin';
  if (role === 'reseller') return 'Reseller';
  return 'Dashboard';
}

export function normalizeLaravelRole(role?: string | null): UserRole {
  const normalized = (role || '').trim().toLowerCase();
  if (normalized === 'super_admin') return 'super_admin';
  if (normalized === 'admin') return 'admin';
  if (normalized === 'reseller') return 'reseller';
  return 'customer';
}

export function normalizeLaravelStatus(status?: string | null): AccountStatus {
  const normalized = (status || '').trim().toLowerCase();
  if (normalized === 'suspended') return 'Suspended';
  if (normalized === 'pending verification' || normalized === 'pending') {
    return 'Pending Verification';
  }
  return 'Active';
}

export function computeResellerDemoSummary(
  user: User | null,
  wallet: Wallet | null,
  transactions: WalletTransaction[]
): ResellerDemoSummary | null {
  if (!canAccessResellerPortal(user)) {
    return null;
  }

  let totalOrdersCount = 0;
  let totalSalesVolumeKobo = 0;
  let totalFundingKobo = 0;
  let demoCommissionKobo = 0;

  for (const tx of transactions) {
    if (
      tx.direction === 'debit' &&
      (tx.source === 'vtu_data_purchase' ||
        tx.source === 'vtu_airtime_purchase' ||
        tx.source === 'vtu_bill_purchase')
    ) {
      totalOrdersCount += 1;
      totalSalesVolumeKobo += tx.amountKobo;
    } else if (tx.source === 'deposit_paystack' || tx.source === 'deposit_bank_transfer') {
      totalFundingKobo += tx.amountKobo;
    } else if (tx.source === 'commission_payout') {
      demoCommissionKobo += tx.amountKobo;
    }
  }

  return {
    businessName: user.businessName || user.fullName,
    resellerLevel: user.resellerLevel || 'Standard',
    apiAccessEnabled: Boolean(user.apiAccessEnabled),
    totalOrdersCount,
    totalSalesVolumeKobo,
    totalFundingKobo,
    demoCommissionKobo,
    availableBalanceKobo: wallet?.availableBalanceKobo ?? 0,
    ledgerBalanceKobo: wallet?.ledgerBalanceKobo ?? 0,
  };
}

interface RawLaravelUser {
  id: string | number;
  fullName?: string;
  full_name?: string;
  email: string;
  phone?: string | null;
  gender?: string | null;
  role?: string | null;
  status?: string | null;
  emailVerified?: boolean;
  email_verified?: boolean;
  email_verified_at?: string | null;
  kycVerified?: boolean;
  kyc_verified_at?: string | null;
  state?: string | null;
  referralCode?: string;
  referral_code?: string;
  twoFactorEnabled?: boolean;
  two_factor_enabled?: boolean;
  transactionPinSet?: boolean;
  transaction_pin_set?: boolean;
  createdAt?: string;
  created_at?: string;
  updatedAt?: string;
  updated_at?: string;
  lastLoginAt?: string;
  last_login_at?: string | null;
  resellerLevel?: Reseller['resellerLevel'];
  reseller_level?: Reseller['resellerLevel'];
  businessName?: string;
  business_name?: string;
  apiAccessEnabled?: boolean;
  api_access_enabled?: boolean;
}

interface RawLaravelWallet {
  id?: string | number;
  userId?: string | number;
  user_id?: string | number;
  currency?: 'NGN';
  availableBalanceKobo?: number;
  available_balance_kobo?: number;
  ledgerBalanceKobo?: number;
  ledger_balance_kobo?: number;
  lockedBalanceKobo?: number;
  locked_balance_kobo?: number;
  status?: 'active' | 'frozen';
  updatedAt?: string;
  updated_at?: string;
}

interface RawLaravelAuthPayload {
  user?: RawLaravelUser;
  wallet?: RawLaravelWallet | null;
  token?: string;
  accessToken?: string;
}

export function normalizeLaravelUser(raw: RawLaravelUser): User {
  const resolvedRole = normalizeLaravelRole(raw.role);
  const resolvedStatus = normalizeLaravelStatus(raw.status);
  const base: User = {
    id: String(raw.id),
    fullName: (raw.fullName ?? raw.full_name ?? raw.email ?? '').trim(),
    email: (raw.email || '').trim().toLowerCase(),
    phone: raw.phone ?? '',
    gender:
      raw.gender === 'female' || raw.gender === 'male'
        ? raw.gender
        : null,
    role: resolvedRole,
    status: resolvedStatus,
    emailVerified: Boolean(raw.emailVerified ?? raw.email_verified ?? raw.email_verified_at),
    kycVerified: Boolean(raw.kycVerified ?? Boolean(raw.kyc_verified_at)),
    state: raw.state ?? 'Katsina',
    referralCode: raw.referralCode ?? raw.referral_code ?? '',
    twoFactorEnabled: Boolean(raw.twoFactorEnabled ?? raw.two_factor_enabled),
    transactionPinSet: Boolean(raw.transactionPinSet ?? raw.transaction_pin_set),
    createdAt: raw.createdAt ?? raw.created_at ?? new Date().toISOString(),
    updatedAt: raw.updatedAt ?? raw.updated_at ?? new Date().toISOString(),
    lastLoginAt: raw.lastLoginAt ?? raw.last_login_at ?? undefined,
  };

  if (base.role === 'reseller') {
    const reseller: Reseller = {
      ...base,
      role: 'reseller',
      walletId: '',
      walletBalanceKobo: 0,
      totalDepositsKobo: 0,
      totalSpendingKobo: 0,
      resellerLevel: raw.resellerLevel ?? raw.reseller_level ?? 'Standard',
      businessName: raw.businessName ?? raw.business_name ?? base.fullName,
      apiAccessEnabled: Boolean(raw.apiAccessEnabled ?? raw.api_access_enabled),
    };
    return reseller;
  }

  return base;
}

export function normalizeLaravelWallet(
  raw: RawLaravelWallet | null | undefined,
  userId: string
): Wallet | null {
  if (!raw) return null;
  return {
    id: String(raw.id ?? `wal-${userId}`),
    userId: String(raw.userId ?? raw.user_id ?? userId),
    currency: raw.currency ?? 'NGN',
    availableBalanceKobo: Number(raw.availableBalanceKobo ?? raw.available_balance_kobo ?? 0),
    ledgerBalanceKobo: Number(raw.ledgerBalanceKobo ?? raw.ledger_balance_kobo ?? 0),
    lockedBalanceKobo: Number(raw.lockedBalanceKobo ?? raw.locked_balance_kobo ?? 0),
    status: raw.status ?? 'active',
    updatedAt: raw.updatedAt ?? raw.updated_at ?? new Date().toISOString(),
  };
}

export interface RawLaravelWalletTransaction {
  id: string | number;
  walletId?: string | number;
  wallet_id?: string | number;
  userId?: string | number;
  user_id?: string | number;
  reference: string;
  idempotencyKey?: string | null;
  idempotency_key?: string | null;
  direction: WalletTransaction['direction'];
  source: WalletLedgerSource;
  amountKobo?: number;
  amount_kobo?: number;
  balanceBeforeKobo?: number;
  balance_before_kobo?: number;
  balanceAfterKobo?: number;
  balance_after_kobo?: number;
  status: TransactionStatus;
  description?: string | null;
  relatedOrderId?: string | null;
  related_order_id?: string | null;
  createdAt?: string;
  created_at?: string;
}

export interface RawLaravelPaginatedTransactions {
  data?: RawLaravelWalletTransaction[];
  current_page?: number;
  last_page?: number;
  per_page?: number;
  total?: number;
}

export interface LaravelWalletTransactionPagination {
  currentPage: number;
  lastPage: number;
  perPage: number;
  total: number;
}

export function extractLaravelTransactionPagination(
  rawData: RawLaravelPaginatedTransactions | RawLaravelWalletTransaction[] | null | undefined
): LaravelWalletTransactionPagination | null {
  if (!rawData || Array.isArray(rawData)) return null;

  const currentPage = Number(rawData.current_page);
  const lastPage = Number(rawData.last_page);
  const perPage = Number(rawData.per_page);
  const total = Number(rawData.total);
  if (
    !Number.isInteger(currentPage) ||
    currentPage < 1 ||
    !Number.isInteger(lastPage) ||
    lastPage < 1 ||
    !Number.isInteger(perPage) ||
    perPage < 1 ||
    !Number.isInteger(total) ||
    total < 0
  ) {
    return null;
  }

  return { currentPage, lastPage, perPage, total };
}

export function buildLaravelRegisterPayload(input: LaravelRegisterInput): Record<string, string> {
  const payload: Record<string, string> = {
    full_name: input.fullName.trim(),
    email: input.email.trim().toLowerCase(),
    password: input.password,
    password_confirmation: input.confirmPassword,
    state: (input.state || '').trim(),
  };

  if (input.phone && input.phone.trim() !== '') {
    payload.phone = input.phone.trim();
  }
  if (input.gender === 'male' || input.gender === 'female') {
    payload.gender = input.gender;
  }

  return payload;
}

export function normalizeLaravelWalletTransaction(
  raw: RawLaravelWalletTransaction,
  fallbackUserId: string,
  fallbackWalletId: string
): WalletTransaction {
  return {
    id: String(raw.id),
    walletId: String(raw.walletId ?? raw.wallet_id ?? fallbackWalletId),
    userId: String(raw.userId ?? raw.user_id ?? fallbackUserId),
    reference: String(raw.reference),
    idempotencyKey: String(raw.idempotencyKey ?? raw.idempotency_key ?? raw.reference),
    direction: raw.direction === 'credit' ? 'credit' : 'debit',
    source: raw.source,
    amountKobo: Number(raw.amountKobo ?? raw.amount_kobo ?? 0),
    balanceBeforeKobo: Number(raw.balanceBeforeKobo ?? raw.balance_before_kobo ?? 0),
    balanceAfterKobo: Number(raw.balanceAfterKobo ?? raw.balance_after_kobo ?? 0),
    status: raw.status,
    description: raw.description ?? '',
    relatedOrderId: raw.relatedOrderId ?? raw.related_order_id ?? undefined,
    createdAt: raw.createdAt ?? raw.created_at ?? '',
  };
}

export function extractLaravelTransactionsList(
  rawData: RawLaravelPaginatedTransactions | RawLaravelWalletTransaction[] | null | undefined,
  fallbackUserId: string,
  fallbackWalletId: string
): WalletTransaction[] {
  if (!rawData) return [];
  const items = Array.isArray(rawData)
    ? rawData
    : Array.isArray(rawData.data)
    ? rawData.data
    : [];
  return items.map((item) =>
    normalizeLaravelWalletTransaction(item, fallbackUserId, fallbackWalletId)
  );
}

export async function fetchLaravelWalletAndTransactions(params: {
  userId: string;
  fallbackWallet?: Wallet | null;
  bearerToken?: string;
  apiRequest: <T>(
    endpoint: string,
    options?: { method?: string; bearerToken?: string; timeoutMs?: number }
  ) => Promise<MobileApiResponse<T>>;
}): Promise<{
  ok: boolean;
  wallet: Wallet | null;
  transactions: WalletTransaction[];
  transactionPagination: LaravelWalletTransactionPagination | null;
  walletLoaded: boolean;
  transactionsLoaded: boolean;
  authExpired: boolean;
  error?: string;
}> {
  const { userId, fallbackWallet = null, bearerToken, apiRequest } = params;

  const [walletRes, txRes] = await Promise.all([
    apiRequest<RawLaravelWallet>(LARAVEL_API_ROUTES.WALLET.SUMMARY, {
      method: 'GET',
      bearerToken,
      timeoutMs: 10_000,
    }),
    apiRequest<RawLaravelPaginatedTransactions | RawLaravelWalletTransaction[]>(
      `${LARAVEL_API_ROUTES.WALLET.TRANSACTIONS}?per_page=50`,
      {
        method: 'GET',
        bearerToken,
        timeoutMs: 10_000,
      }
    ),
  ]);

  const walletLoaded = walletRes.success && Boolean(walletRes.data);
  const transactionsLoaded = txRes.success && Boolean(txRes.data);
  const authExpired = [walletRes, txRes].some(
    (response) =>
      !response.success && (response.statusCode === 401 || response.statusCode === 403)
  );
  const resolvedWallet = walletLoaded
    ? normalizeLaravelWallet(walletRes.data, userId)
    : fallbackWallet;

  const walletId = resolvedWallet?.id ?? `wal-${userId}`;
  const resolvedTransactions = transactionsLoaded
    ? extractLaravelTransactionsList(txRes.data, userId, walletId)
    : [];
  const errors = [
    !walletLoaded
      ? walletRes.message || 'Could not load wallet balance from server.'
      : null,
    !transactionsLoaded
      ? txRes.message || 'Could not load wallet transactions from server.'
      : null,
  ].filter((message): message is string => Boolean(message));

  return {
    ok: walletLoaded && transactionsLoaded,
    wallet: resolvedWallet,
    transactions: resolvedTransactions,
    transactionPagination: transactionsLoaded
      ? extractLaravelTransactionPagination(txRes.data)
      : null,
    walletLoaded,
    transactionsLoaded,
    authExpired,
    ...(errors.length > 0 ? { error: errors.join(' ') } : {}),
  };
}

export async function fetchLaravelWalletTransactionsPage(params: {
  userId: string;
  page: number;
  bearerToken?: string;
  apiRequest: <T>(
    endpoint: string,
    options?: { method?: string; bearerToken?: string; timeoutMs?: number }
  ) => Promise<MobileApiResponse<T>>;
}): Promise<{
  ok: boolean;
  transactions: WalletTransaction[];
  pagination: LaravelWalletTransactionPagination | null;
  authExpired: boolean;
  error?: string;
}> {
  const { userId, page, bearerToken, apiRequest } = params;
  const response = await apiRequest<
    RawLaravelPaginatedTransactions | RawLaravelWalletTransaction[]
  >(`${LARAVEL_API_ROUTES.WALLET.TRANSACTIONS}?page=${page}&per_page=50`, {
    method: 'GET',
    bearerToken,
    timeoutMs: 10_000,
  });

  const responseData = response.data;
  const hasTransactionList =
    Array.isArray(responseData) ||
    (responseData !== null &&
      typeof responseData === 'object' &&
      'data' in responseData &&
      Array.isArray(responseData.data));
  if (!response.success || !responseData || !hasTransactionList) {
    return {
      ok: false,
      transactions: [],
      pagination: null,
      authExpired: response.statusCode === 401 || response.statusCode === 403,
      error: response.message || 'Could not load additional wallet transactions.',
    };
  }

  return {
    ok: true,
    transactions: extractLaravelTransactionsList(responseData, userId, `wal-${userId}`),
    pagination: extractLaravelTransactionPagination(responseData),
    authExpired: false,
  };
}

export async function executeLaravelRegistrationFlow(params: {
  input: LaravelRegisterInput;
  apiRequest: <T>(
    endpoint: string,
    options?: { method?: string; body?: string; bearerToken?: string; timeoutMs?: number }
  ) => Promise<MobileApiResponse<T>>;
  persistActiveToken: (token: string | null) => Promise<void>;
}): Promise<{
  ok: boolean;
  error?: string;
  user?: User;
  wallet?: Wallet | null;
  transactions?: WalletTransaction[];
  transactionPagination?: LaravelWalletTransactionPagination | null;
  walletDataError?: string;
}> {
  const { input, apiRequest, persistActiveToken } = params;

  const payload = buildLaravelRegisterPayload(input);
  const res = await apiRequest<RawLaravelAuthPayload>(LARAVEL_API_ROUTES.AUTH.REGISTER, {
    method: 'POST',
    body: JSON.stringify(payload),
  });

  if (!res.success || !res.data?.user) {
    return { ok: false, error: res.message || 'Unable to create account.' };
  }

  const issuedToken = res.data.token ?? res.data.accessToken ?? null;
  if (issuedToken) {
    await persistActiveToken(issuedToken);
  }

  const normalizedUser = normalizeLaravelUser(res.data.user);
  const initialWallet = normalizeLaravelWallet(res.data.wallet, normalizedUser.id);

  if (issuedToken) {
    const synced = await fetchLaravelWalletAndTransactions({
      userId: normalizedUser.id,
      fallbackWallet: initialWallet,
      bearerToken: issuedToken,
      apiRequest,
    });
    if (synced.authExpired) {
      await persistActiveToken(null);
      return {
        ok: false,
        error: 'Your session has expired or your account is unavailable. Please sign in again.',
      };
    }
    return {
      ok: true,
      user: normalizedUser,
      wallet: synced.wallet,
      transactions: synced.transactions,
      transactionPagination: synced.transactionPagination,
      walletDataError: synced.error,
    };
  }

  return {
    ok: true,
    user: normalizedUser,
    wallet: initialWallet,
    transactions: [],
    transactionPagination: null,
  };
}

export async function executeLaravelGoogleSignInFlow(params: {
  isDemoMode: boolean;
  googleAuthConfigured: boolean;
  idToken: string;
  state?: string;
  apiRequest: <T>(
    endpoint: string,
    options?: { method?: string; body?: string; bearerToken?: string; timeoutMs?: number }
  ) => Promise<MobileApiResponse<T>>;
  persistActiveToken: (token: string | null) => Promise<void>;
}): Promise<{
  ok: boolean;
  error?: string;
  user?: User;
  wallet?: Wallet | null;
  transactions?: WalletTransaction[];
  transactionPagination?: LaravelWalletTransactionPagination | null;
  walletDataError?: string;
  token?: string | null;
}> {
  const { isDemoMode, googleAuthConfigured, idToken, state, apiRequest, persistActiveToken } =
    params;

  if (isDemoMode) {
    return {
      ok: false,
      error:
        'Google Sign-In is unavailable in preview mode. Please sign in with your account credentials.',
    };
  }

  if (!googleAuthConfigured) {
    return {
      ok: false,
      error:
        'Google Sign-In is temporarily unavailable on this build. Please sign in with your email/phone and password.',
    };
  }

  const cleanToken = idToken.trim();
  if (!cleanToken) {
    return { ok: false, error: 'Google identity token was not provided.' };
  }

  const res = await apiRequest<RawLaravelAuthPayload>(LARAVEL_API_ROUTES.AUTH.GOOGLE, {
    method: 'POST',
    body: JSON.stringify({
      id_token: cleanToken,
      ...(state && state.trim() ? { state: state.trim() } : {}),
    }),
  });

  if (!res.success || !res.data?.user) {
    return { ok: false, error: res.message || 'Unable to complete Google Sign-In.' };
  }

  const resolvedUser = normalizeLaravelUser(res.data.user);
  if (resolvedUser.status === 'Suspended') {
    await persistActiveToken(null);
    return {
      ok: false,
      error: 'Your account has been suspended. Contact support.',
    };
  }

  const issuedToken = res.data.token ?? res.data.accessToken ?? null;
  if (issuedToken) {
    await persistActiveToken(issuedToken);
  }

  const resolvedWallet = normalizeLaravelWallet(res.data.wallet, resolvedUser.id);
  const synced = await fetchLaravelWalletAndTransactions({
    userId: resolvedUser.id,
    fallbackWallet: resolvedWallet,
    bearerToken: issuedToken ?? undefined,
    apiRequest,
  });
  if (synced.authExpired) {
    await persistActiveToken(null);
    return {
      ok: false,
      error: 'Your session has expired or your account is unavailable. Please sign in again.',
    };
  }

  return {
    ok: true,
    user: resolvedUser,
    wallet: synced.wallet ?? resolvedWallet,
    transactions: synced.transactions,
    transactionPagination: synced.transactionPagination,
    walletDataError: synced.error,
    token: issuedToken,
  };
}

export async function executeBiometricEnrollmentFlow(params: {
  isDemoMode: boolean;
  authSource: AuthSessionSource;
  user: User | null;
  getActiveToken: () => Promise<string | null>;
  biometricDeps?: BiometricAuthDeps;
}): Promise<BiometricActionResult & { accountHint?: BiometricAccountHint }> {
  const { isDemoMode, authSource, user, getActiveToken, biometricDeps } = params;

  if (isDemoMode || authSource !== 'laravel' || !user) {
    return {
      ok: false,
      errorCode: 'demo_mode_blocked',
      error:
        'Fingerprint login requires an active Laravel account session. Demo Customer and Demo Reseller sessions cannot enroll biometric credentials.',
    };
  }

  const availability = await getBiometricAvailability(biometricDeps);
  if (!availability.isAvailable) {
    return {
      ok: false,
      errorCode: availability.hasHardware ? 'not_enrolled' : 'no_hardware',
      error: availability.detailMessage,
    };
  }

  const activeToken = await getActiveToken();
  if (!activeToken || !activeToken.trim()) {
    return {
      ok: false,
      errorCode: 'missing_session_token',
      error: 'Active Laravel session credential not found. Please sign in with your password again.',
    };
  }

  const prompt = await promptBiometricAuthentication(
    'Confirm your fingerprint to enable fingerprint login on this device',
    biometricDeps
  );
  if (!prompt.success) {
    return {
      ok: false,
      errorCode: prompt.errorCode,
      error: prompt.error,
    };
  }

  const accountHint: BiometricAccountHint = {
    userId: user.id,
    maskedIdentifier: maskIdentifierForDisplay(user.email || user.phone || user.fullName),
    role: user.role,
    gender: user.gender ?? null,
  };

  const saved = await saveBiometricSessionCredential(activeToken, accountHint, biometricDeps);
  if (!saved.ok) {
    return {
      ok: false,
      errorCode: 'secure_store_error',
      error: saved.error || 'Could not save biometric credential.',
    };
  }

  return { ok: true, accountHint };
}

export async function executeBiometricLoginFlow(params: {
  isDemoMode: boolean;
  apiRequest: <T>(
    endpoint: string,
    options?: { method?: string; bearerToken?: string }
  ) => Promise<MobileApiResponse<T>>;
  persistActiveToken: (token: string | null) => Promise<void>;
  biometricDeps?: BiometricAuthDeps;
}): Promise<BiometricActionResult> {
  const { isDemoMode, apiRequest, persistActiveToken, biometricDeps } = params;

  if (isDemoMode) {
    return {
      ok: false,
      errorCode: 'demo_mode_blocked',
      error:
        'Fingerprint login is disabled in offline Demo Mode. Connect the Laravel API or use Demo Customer/Reseller preview.',
    };
  }

  const unlocked = await authenticateAndRetrieveBiometricToken(biometricDeps);
  if (!unlocked.ok || !unlocked.token) {
    return {
      ok: false,
      errorCode: unlocked.errorCode,
      error: unlocked.error,
      biometricCleared: unlocked.shouldDisableBiometric,
    };
  }

  // Validate the stored Laravel Sanctum token against GET /api/v1/auth/me before restoring the session.
  const meRes = await apiRequest<RawLaravelAuthPayload>(LARAVEL_API_ROUTES.AUTH.ME, {
    method: 'GET',
    bearerToken: unlocked.token,
  });

  if (!meRes.success || !meRes.data?.user) {
    const isRevokedOrExpired = meRes.statusCode === 401 || meRes.statusCode === 403;
    if (isRevokedOrExpired) {
      await clearBiometricSessionCredential(biometricDeps);
      await persistActiveToken(null);
      return {
        ok: false,
        errorCode: meRes.statusCode === 403 ? 'account_suspended' : 'session_expired',
        biometricCleared: true,
        error:
          meRes.statusCode === 403
            ? meRes.message || 'Your account cannot sign in right now. Contact support.'
            : 'Your saved session has expired or was revoked. Please sign in with your email/phone and password.',
      };
    }

    return {
      ok: false,
      errorCode: 'network_error',
      error:
        meRes.message ||
        'Could not verify your session with the server. Check your connection or sign in with your password.',
    };
  }

  const normalizedUser = normalizeLaravelUser(meRes.data.user);
  if (!unlocked.accountHint || String(normalizedUser.id) !== unlocked.accountHint.userId) {
    await clearBiometricSessionCredential(biometricDeps);
    await persistActiveToken(null);
    return {
      ok: false,
      errorCode: 'account_mismatch',
      biometricCleared: true,
      error:
        'Stored biometric credential does not match the enrolled account and was cleared. Please sign in with your email/phone and password.',
    };
  }

  const normalizedWallet = normalizeLaravelWallet(meRes.data.wallet, normalizedUser.id);
  await persistActiveToken(unlocked.token);

  return {
    ok: true,
    user: normalizedUser,
    wallet: normalizedWallet,
  };
}

export async function executeSecureSignOut(params: {
  isDemoMode: boolean;
  authSource: AuthSessionSource;
  userId?: string | null;
  apiRequest: <T>(endpoint: string, options?: { method?: string }) => Promise<MobileApiResponse<T>>;
  persistActiveToken: (token: string | null) => Promise<void>;
  biometricDeps?: BiometricAuthDeps;
}): Promise<{ biometricPreserved: boolean }> {
  const { isDemoMode, authSource, userId, apiRequest, persistActiveToken, biometricDeps } = params;

  const [configured, hint] = await Promise.all([
    isBiometricLoginConfigured(biometricDeps),
    getBiometricAccountHint(biometricDeps),
  ]);

  const biometricEnrolledForCurrentUser = Boolean(
    !isDemoMode &&
      authSource === 'laravel' &&
      userId &&
      configured &&
      hint &&
      hint.userId === userId
  );

  // Only revoke the Sanctum token server-side when biometric login is NOT preserving it
  // for the signing-out user (Laravel currently has no separate refresh-token endpoint).
  if (!isDemoMode && authSource === 'laravel' && !biometricEnrolledForCurrentUser) {
    try {
      await apiRequest(LARAVEL_API_ROUTES.AUTH.LOGOUT, { method: 'POST' });
    } catch {
      // Proceed with local session clearance even if server logout fails
    }
  }

  // Always clear the active authenticated session token on logout.
  await persistActiveToken(null);

  return { biometricPreserved: Boolean(configured && hint) };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [walletDataError, setWalletDataError] = useState<string | null>(null);
  const [walletTransactionPagination, setWalletTransactionPagination] =
    useState<LaravelWalletTransactionPagination | null>(null);
  const [authSource, setAuthSource] = useState<AuthSessionSource>('none');
  const [restoringSession, setRestoringSession] = useState<boolean>(
    Boolean((process.env.EXPO_PUBLIC_API_BASE_URL || '').trim())
  );
  const [transactions, setTransactions] = useState<WalletTransaction[]>(DEMO_TRANSACTIONS);
  const [products] = useState<VTUProduct[]>(DEMO_PRODUCTS);
  const [notifications, setNotifications] = useState<NotificationItem[]>(DEMO_NOTIFICATIONS);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [localPreferences, setLocalPreferences] = useState<LocalDemoPreferences>(DEFAULT_LOCAL_PREFERENCES);
  const [biometricAvailability, setBiometricAvailability] = useState<BiometricAvailability | null>(
    null
  );
  const [biometricEnabled, setBiometricEnabled] = useState(false);
  const [biometricAccountHint, setBiometricAccountHint] = useState<BiometricAccountHint | null>(null);
  const [biometricBusy, setBiometricBusy] = useState(false);
  const [rememberedUser, setRememberedUser] = useState<RememberedLoginUser | null>(null);
  const usedIdempotencyKeysRef = useRef<Set<string>>(
    new Set(DEMO_TRANSACTIONS.map((tx) => tx.idempotencyKey))
  );

  const isDemoMode = !(process.env.EXPO_PUBLIC_API_BASE_URL || '').trim();
  const googleAuthConfigured = Boolean((process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID || '').trim());

  const saveRememberedUserProfile = useCallback(async (profile: User) => {
    const idValue = (profile.email || profile.phone || '').trim();
    if (!idValue) return;
    const next: RememberedLoginUser = {
      fullName: (profile.fullName || idValue).trim(),
      identifier: idValue,
      gender: profile.gender ?? null,
    };
    setRememberedUser(next);
    try {
      await SecureStore.setItemAsync(REMEMBERED_LOGIN_USER_KEY, JSON.stringify(next));
    } catch {
      // Ignore SecureStore failures outside native runtime.
    }
  }, []);

  const clearRememberedUser = useCallback(async () => {
    setRememberedUser(null);
    try {
      await SecureStore.deleteItemAsync(REMEMBERED_LOGIN_USER_KEY);
    } catch {
      // Ignore SecureStore failures.
    }
    await clearBiometricSessionCredential();
    setBiometricEnabled(false);
    setBiometricAccountHint(null);
  }, []);

  const refreshBiometricStatus = useCallback(async () => {
    const [availability, configured, hint, rememberedRaw] = await Promise.all([
      getBiometricAvailability(),
      isBiometricLoginConfigured(),
      getBiometricAccountHint(),
      SecureStore.getItemAsync(REMEMBERED_LOGIN_USER_KEY).catch(() => null),
    ]);
    setBiometricAvailability(availability);
    const hasBoundEnrollment = Boolean(!isDemoMode && configured && hint && hint.userId);
    setBiometricEnabled(Boolean(hasBoundEnrollment && availability.isAvailable));
    setBiometricAccountHint(hasBoundEnrollment ? hint : null);
    if (rememberedRaw) {
      try {
        const parsed = JSON.parse(rememberedRaw) as Partial<RememberedLoginUser>;
        if (parsed.identifier && parsed.fullName) {
          setRememberedUser({
            fullName: parsed.fullName,
            identifier: parsed.identifier,
            gender: parsed.gender ?? null,
          });
        }
      } catch {
        setRememberedUser(null);
      }
    }
  }, [isDemoMode]);

  useEffect(() => {
    void refreshBiometricStatus();
  }, [refreshBiometricStatus]);

  // Restore any existing Sanctum token session on app startup using GET /api/v1/auth/me
  // so the authenticated backend role (customer, reseller, admin) is always authoritative.
  useEffect(() => {
    let cancelled = false;

    if (isDemoMode) {
      setRestoringSession(false);
      return;
    }

    const restoreSession = async () => {
      try {
        const storedToken = await getStoredAuthToken();
        if (!storedToken || !storedToken.trim()) {
          return;
        }

        const requestDuringRestore = <T,>(
          endpoint: string,
          options?: { method?: string; bearerToken?: string; timeoutMs?: number }
        ) =>
          mobileApiRequest<T>(endpoint, {
            ...options,
            timeoutMs: options?.timeoutMs ?? 10_000,
          });

        const meRes = await requestDuringRestore<RawLaravelAuthPayload>(
          LARAVEL_API_ROUTES.AUTH.ME,
          {
            method: 'GET',
            bearerToken: storedToken,
          }
        );

        if (cancelled) return;

        if (!meRes.success || !meRes.data?.user) {
          if (meRes.statusCode === 401 || meRes.statusCode === 403) {
            await setStoredAuthToken(null);
          }
          return;
        }

        const restoredUser = normalizeLaravelUser(meRes.data.user);
        if (restoredUser.status === 'Suspended') {
          await setStoredAuthToken(null);
          return;
        }

        const initialWallet = normalizeLaravelWallet(meRes.data.wallet, restoredUser.id);
        usedIdempotencyKeysRef.current = new Set();
        setTransactions([]);
        setAuthSource('laravel');
        setUser(restoredUser);
        setWallet(initialWallet);
        setRestoringSession(false);

        const synced = await fetchLaravelWalletAndTransactions({
          userId: restoredUser.id,
          fallbackWallet: initialWallet,
          bearerToken: storedToken,
          apiRequest: requestDuringRestore,
        });

        if (cancelled) return;
        if (synced.authExpired) {
          await setStoredAuthToken(null);
          setUser(null);
          return;
        }

        if (synced.wallet) {
          setWallet(synced.wallet);
        }
        if (synced.transactionsLoaded) {
          setTransactions(synced.transactions);
          setWalletTransactionPagination(synced.transactionPagination);
        }
        setWalletDataError(synced.error ?? null);
      } finally {
        if (!cancelled) {
          setRestoringSession(false);
        }
      }
    };

    void restoreSession();

    return () => {
      cancelled = true;
    };
  }, [isDemoMode]);

  const signInDemo = () => {
    setAuthSource('demo');
    setUser(DEMO_USER);
    setWallet(DEMO_WALLET);
    setTransactions(DEMO_TRANSACTIONS);
    setWalletTransactionPagination(null);
    setWalletDataError(null);
    usedIdempotencyKeysRef.current = new Set(DEMO_TRANSACTIONS.map((tx) => tx.idempotencyKey));
  };

  const signInDemoReseller = () => {
    setAuthSource('demo');
    setUser(DEMO_RESELLER_USER);
    setWallet(DEMO_RESELLER_WALLET);
    setTransactions(DEMO_RESELLER_TRANSACTIONS);
    setWalletTransactionPagination(null);
    setWalletDataError(null);
    usedIdempotencyKeysRef.current = new Set(
      DEMO_RESELLER_TRANSACTIONS.map((tx) => tx.idempotencyKey)
    );
  };

  const clearExpiredLaravelSession = async () => {
    await setStoredAuthToken(null);
    await clearBiometricSessionCredential();
    setAuthSource('none');
    setUser(null);
    setWallet(null);
    setTransactions([]);
    setWalletTransactionPagination(null);
    setWalletDataError(null);
  };

  const refreshLaravelWalletData = async (
    overrideToken?: string,
    overrideUserId?: string,
    fallbackWallet?: Wallet | null
  ): Promise<{ ok: boolean; error?: string }> => {
    const targetUserId = overrideUserId ?? user?.id;
    if (isDemoMode || !targetUserId) {
      return { ok: false, error: 'Live Laravel session is not active.' };
    }

    const synced = await fetchLaravelWalletAndTransactions({
      userId: targetUserId,
      fallbackWallet: fallbackWallet ?? wallet,
      bearerToken: overrideToken,
      apiRequest: mobileApiRequest,
    });

    if (synced.authExpired) {
      await clearExpiredLaravelSession();
      return {
        ok: false,
        error: 'Your session has expired or your account is unavailable. Please sign in again.',
      };
    }

    if (synced.wallet) {
      setWallet(synced.wallet);
    }
    if (synced.transactionsLoaded) {
      setTransactions(synced.transactions);
      setWalletTransactionPagination(synced.transactionPagination);
    }
    setWalletDataError(synced.error ?? null);
    return { ok: synced.ok, error: synced.error };
  };

  const loadMoreLaravelWalletTransactions = async (): Promise<{
    ok: boolean;
    error?: string;
  }> => {
    const targetUserId = user?.id;
    if (isDemoMode || !targetUserId) {
      return { ok: false, error: 'Live Laravel session is not active.' };
    }

    const pagination = walletTransactionPagination;
    if (!pagination || pagination.currentPage >= pagination.lastPage) {
      return { ok: true };
    }

    const result = await fetchLaravelWalletTransactionsPage({
      userId: targetUserId,
      page: pagination.currentPage + 1,
      apiRequest: mobileApiRequest,
    });

    if (result.authExpired) {
      await clearExpiredLaravelSession();
      return {
        ok: false,
        error: 'Your session has expired or your account is unavailable. Please sign in again.',
      };
    }
    if (!result.ok) {
      return {
        ok: false,
        error: result.error || 'Could not load additional wallet transactions.',
      };
    }

    setTransactions((currentTransactions) => {
      const existingIds = new Set(currentTransactions.map((transaction) => transaction.id));
      const newTransactions = result.transactions.filter(
        (transaction) => !existingIds.has(transaction.id)
      );
      return [...currentTransactions, ...newTransactions];
    });
    setWalletTransactionPagination(result.pagination);
    return { ok: true };
  };

  const registerWithLaravel = async (input: LaravelRegisterInput) => {
    const result = await executeLaravelRegistrationFlow({
      input,
      apiRequest: mobileApiRequest,
      persistActiveToken: setStoredAuthToken,
    });

    if (!result.ok || !result.user) {
      return { ok: false, error: result.error || 'Unable to create account.' };
    }

    setAuthSource('laravel');
    setUser(result.user);
    setWallet(result.wallet ?? null);
    setTransactions(result.transactions ?? []);
    setWalletTransactionPagination(result.transactionPagination ?? null);
    setWalletDataError(result.walletDataError ?? null);
    usedIdempotencyKeysRef.current = new Set();
    return { ok: true };
  };

  const signInWithLaravel = async (identifier: string, password: string) => {
    const cleanIdentifier = identifier.trim();
    if (!cleanIdentifier || !password) {
      return { ok: false, error: 'Enter your email or phone number and password.' };
    }

    // Clear any stale Sanctum token before authenticating with fresh credentials.
    await setStoredAuthToken(null);

    const res = await mobileApiRequest<RawLaravelAuthPayload>(LARAVEL_API_ROUTES.AUTH.LOGIN, {
      method: 'POST',
      bearerToken: '',
      body: JSON.stringify({ identifier: cleanIdentifier, password, device_name: 'android_app' }),
    });
    if (!res.success || !res.data?.user) {
      return {
        ok: false,
        error: res.message || 'Unable to sign in. Please check your credentials.',
      };
    }

    let resolvedUser = normalizeLaravelUser(res.data.user);
    if (resolvedUser.status === 'Suspended') {
      await setStoredAuthToken(null);
      return { ok: false, error: 'Your account has been suspended. Contact support.' };
    }

    const issuedToken = res.data.token ?? res.data.accessToken ?? null;
    if (!issuedToken) {
      return { ok: false, error: 'The server did not issue a session token. Please try again.' };
    }

    await setStoredAuthToken(issuedToken);

    let resolvedWallet = normalizeLaravelWallet(res.data.wallet, resolvedUser.id);

    // Fetch authoritative authenticated profile & role from GET /api/v1/auth/me.
    const meRes = await mobileApiRequest<RawLaravelAuthPayload>(LARAVEL_API_ROUTES.AUTH.ME, {
      method: 'GET',
      bearerToken: issuedToken,
    });
    if (meRes.success && meRes.data?.user) {
      const meUser = normalizeLaravelUser(meRes.data.user);
      if (meUser.status === 'Suspended') {
        await setStoredAuthToken(null);
        return { ok: false, error: 'Your account has been suspended. Contact support.' };
      }
      resolvedUser = meUser;
      resolvedWallet = normalizeLaravelWallet(meRes.data.wallet, resolvedUser.id) ?? resolvedWallet;
    } else if (meRes.statusCode === 401 || meRes.statusCode === 403) {
      await setStoredAuthToken(null);
      return {
        ok: false,
        error:
          meRes.statusCode === 403
            ? meRes.message || 'Your account has been suspended. Contact support.'
            : meRes.message || 'Your session could not be verified. Please sign in again.',
      };
    }

    // Clear any local DEMO_TRANSACTIONS before hydrating real Laravel ledger records.
    setTransactions([]);
    setWalletTransactionPagination(null);
    usedIdempotencyKeysRef.current = new Set();

    const synced = await fetchLaravelWalletAndTransactions({
      userId: resolvedUser.id,
      fallbackWallet: resolvedWallet,
      bearerToken: issuedToken,
      apiRequest: mobileApiRequest,
    });

    if (synced.authExpired) {
      await setStoredAuthToken(null);
      await clearBiometricSessionCredential();
      return {
        ok: false,
        error: 'Your session has expired or your account is unavailable. Please sign in again.',
      };
    }

    await refreshBiometricTokenIfSameUser(resolvedUser.id, issuedToken, {
      userId: resolvedUser.id,
      maskedIdentifier: maskIdentifierForDisplay(
        resolvedUser.email || resolvedUser.phone || resolvedUser.fullName
      ),
      role: resolvedUser.role,
    });
    await saveRememberedUserProfile(resolvedUser);
    await refreshBiometricStatus();

    setAuthSource('laravel');
    setUser(resolvedUser);
    setWallet(synced.wallet ?? resolvedWallet);
    if (synced.transactionsLoaded) {
      setTransactions(synced.transactions);
      setWalletTransactionPagination(synced.transactionPagination);
    }
    setWalletDataError(synced.error ?? null);
    return { ok: true };
  };

  const signInWithGoogle = async (
    idToken: string,
    state?: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const result = await executeLaravelGoogleSignInFlow({
      isDemoMode,
      googleAuthConfigured,
      idToken,
      state,
      apiRequest: mobileApiRequest,
      persistActiveToken: setStoredAuthToken,
    });

    if (!result.ok || !result.user) {
      return { ok: false, error: result.error || 'Unable to complete Google Sign-In.' };
    }

    usedIdempotencyKeysRef.current = new Set();

    if (result.token) {
      await refreshBiometricTokenIfSameUser(result.user.id, result.token, {
        userId: result.user.id,
        maskedIdentifier: maskIdentifierForDisplay(
          result.user.email || result.user.phone || result.user.fullName
        ),
        role: result.user.role,
      });
      await saveRememberedUserProfile(result.user);
      await refreshBiometricStatus();
    }

    setAuthSource('laravel');
    setUser(result.user);
    setWallet(result.wallet ?? null);
    setTransactions(result.transactions ?? []);
    setWalletTransactionPagination(result.transactionPagination ?? null);
    setWalletDataError(result.walletDataError ?? null);
    return { ok: true };
  };

  const requestPasswordReset = async (
    email: string
  ): Promise<{ ok: boolean; message?: string; error?: string }> => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return { ok: false, error: 'Enter a valid email address.' };
    }

    if (isDemoMode) {
      return {
        ok: false,
        error:
          'Unable to connect to the server. Please check your internet connection and try again.',
      };
    }

    const res = await mobileApiRequest<unknown>(LARAVEL_API_ROUTES.AUTH.FORGOT_PASSWORD, {
      method: 'POST',
      body: JSON.stringify({ email: cleanEmail }),
    });

    if (!res.success) {
      return {
        ok: false,
        error: res.message || 'Could not process password reset request right now.',
      };
    }

    return {
      ok: true,
      message:
        res.message ||
        'If an account with that email address exists, a password reset link has been sent.',
    };
  };

  const confirmPasswordReset = async (input: {
    email: string;
    token: string;
    password: string;
    confirmPassword: string;
  }): Promise<{ ok: boolean; message?: string; error?: string }> => {
    const cleanEmail = input.email.trim().toLowerCase();
    const cleanToken = input.token.replace(/\s+/g, '');

    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return { ok: false, error: 'Enter a valid registered email address.' };
    }
    if (!/^\d{6}$/.test(cleanToken)) {
      return { ok: false, error: 'Enter the 6-digit reset code sent to your email.' };
    }
    if (
      input.password.length < 8 ||
      !/[A-Z]/.test(input.password) ||
      !/[a-z]/.test(input.password) ||
      !/[0-9]/.test(input.password)
    ) {
      return {
        ok: false,
        error: 'Password must be at least 8 characters with uppercase, lowercase, and a number.',
      };
    }
    if (input.password !== input.confirmPassword) {
      return { ok: false, error: 'Passwords do not match.' };
    }

    if (isDemoMode) {
      return {
        ok: false,
        error:
          'Unable to connect to the server. Please check your internet connection and try again.',
      };
    }

    const res = await mobileApiRequest<unknown>(LARAVEL_API_ROUTES.AUTH.RESET_PASSWORD, {
      method: 'POST',
      body: JSON.stringify({
        email: cleanEmail,
        code: cleanToken,
        token: cleanToken,
        password: input.password,
        password_confirmation: input.confirmPassword,
      }),
    });

    if (!res.success) {
      return {
        ok: false,
        error:
          res.message ||
          'The password reset token is invalid or has expired. Please request a new reset link.',
      };
    }

    return {
      ok: true,
      message:
        res.message ||
        'Your password has been reset successfully. Sign in with your new password.',
    };
  };

  const enableBiometricLogin = async (): Promise<BiometricActionResult> => {
    setBiometricBusy(true);
    try {
      const result = await executeBiometricEnrollmentFlow({
        isDemoMode,
        authSource,
        user,
        getActiveToken: getStoredAuthToken,
      });
      if (result.ok) {
        setBiometricEnabled(true);
        setBiometricAccountHint(result.accountHint ?? null);
      }
      await refreshBiometricStatus();
      return result;
    } finally {
      setBiometricBusy(false);
    }
  };

  const disableBiometricLogin = async (): Promise<void> => {
    setBiometricBusy(true);
    try {
      await clearBiometricSessionCredential();
      setBiometricEnabled(false);
      setBiometricAccountHint(null);
      await refreshBiometricStatus();
    } finally {
      setBiometricBusy(false);
    }
  };

  const signInWithBiometrics = async (): Promise<BiometricActionResult> => {
    setBiometricBusy(true);
    try {
      const result = await executeBiometricLoginFlow({
        isDemoMode,
        apiRequest: mobileApiRequest,
        persistActiveToken: setStoredAuthToken,
      });

      if (result.biometricCleared) {
        setBiometricEnabled(false);
        setBiometricAccountHint(null);
      }

      if (result.ok && result.user) {
        setTransactions([]);
        setWalletTransactionPagination(null);
        usedIdempotencyKeysRef.current = new Set();
        const synced = await fetchLaravelWalletAndTransactions({
          userId: result.user.id,
          fallbackWallet: result.wallet ?? null,
          apiRequest: mobileApiRequest,
        });
        if (synced.authExpired) {
          await setStoredAuthToken(null);
          await clearBiometricSessionCredential();
          setBiometricEnabled(false);
          setBiometricAccountHint(null);
          return {
            ok: false,
            errorCode: 'session_expired',
            biometricCleared: true,
            error: 'Your session has expired or your account is unavailable. Please sign in again.',
          };
        }
        setAuthSource('laravel');
        setUser(result.user);
        setWallet(synced.wallet ?? result.wallet ?? null);
        if (synced.transactionsLoaded) {
          setTransactions(synced.transactions);
          setWalletTransactionPagination(synced.transactionPagination);
        }
        setWalletDataError(synced.error ?? null);
      }

      return result;
    } finally {
      setBiometricBusy(false);
    }
  };

  useEffect(() => {
    if (isDemoMode || authSource !== 'laravel' || !user) return;
    const activeUserId = user.id;
    void registerDevicePushTokenWithLaravel();
    void syncUnreadNotificationsToDeviceShade(activeUserId);

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void syncUnreadNotificationsToDeviceShade(activeUserId);
      }
    });

    const intervalId = setInterval(() => {
      void syncUnreadNotificationsToDeviceShade(activeUserId);
    }, 30000);

    return () => {
      appStateSub.remove();
      clearInterval(intervalId);
    };
  }, [authSource, isDemoMode, user?.id]);

  const signOutRef = useRef<() => Promise<void>>(async () => {});
  const lastActivityAtRef = useRef<number>(Date.now());
  const idleLogoutInFlightRef = useRef<boolean>(false);

  const touchActivity = useCallback(() => {
    lastActivityAtRef.current = Date.now();
  }, []);

  const signOut = async () => {
    const hadUser = user !== null;
    const wasLive = !isDemoMode && authSource === 'laravel';
    if (wasLive) {
      await unregisterDevicePushTokenWithLaravel();
    }
    await executeSecureSignOut({
      isDemoMode,
      authSource,
      userId: user?.id ?? null,
      apiRequest: mobileApiRequest,
      persistActiveToken: setStoredAuthToken,
    });
    setAuthSource('none');
    setUser(null);
    setWallet(null);
    setTransactions([]);
    setWalletTransactionPagination(null);
    setWalletDataError(null);
    await refreshBiometricStatus();
    if (hadUser) {
      mobileNotify.info(
        wasLive ? 'You have signed out of your account.' : 'Signed out of demo session.',
        { title: 'Signed Out' }
      );
    }
  };

  signOutRef.current = signOut;

  // 15-minute inactivity auto-logout (foreground timer + background->active resume check).
  useEffect(() => {
    if (!user) {
      idleLogoutInFlightRef.current = false;
      return;
    }

    lastActivityAtRef.current = Date.now();
    idleLogoutInFlightRef.current = false;
    const IDLE_TIMEOUT_MS = 15 * 60 * 1000;

    const checkIdleTimeout = () => {
      if (idleLogoutInFlightRef.current) return;
      if (Date.now() - lastActivityAtRef.current >= IDLE_TIMEOUT_MS) {
        idleLogoutInFlightRef.current = true;
        void signOutRef.current().finally(() => {
          mobileNotify.info(
            'You were signed out after 15 minutes of inactivity for your security.',
            { title: 'Session Timed Out' }
          );
        });
      }
    };

    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        checkIdleTimeout();
      }
    });
    const timer = setInterval(checkIdleTimeout, 15_000);

    return () => {
      sub.remove();
      clearInterval(timer);
    };
  }, [user]);

  const markEmailVerified = () => {
    setUser((prev) => (prev ? { ...prev, emailVerified: true } : prev));
  };

  const markTransactionPinSet = () => {
    setUser((prev) => (prev ? { ...prev, transactionPinSet: true } : prev));
  };

  const markNotificationRead = (id: string) => {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
  };

  const updateLocalPreference = <K extends keyof LocalDemoPreferences>(
    key: K,
    value: LocalDemoPreferences[K]
  ) => {
    setLocalPreferences((prev) => ({ ...prev, [key]: value }));
  };

  const updateUserProfile = async (input: {
    fullName: string;
    phone: string;
    state: string;
    gender?: 'male' | 'female' | null;
    businessName?: string;
  }): Promise<{ ok: boolean; error?: string; user?: User }> => {
    if (!user) {
      return { ok: false, error: 'You must be signed in to update your profile.' };
    }

    const cleanName = input.fullName.trim();
    const normalizedPhone = normalizeNigerianPhone(input.phone) ?? input.phone.trim();
    const cleanState = input.state.trim();
    const cleanBusiness = input.businessName !== undefined ? input.businessName.trim() : undefined;

    if (cleanName.length < 3) {
      return { ok: false, error: 'Full name must be at least 3 characters.' };
    }
    if (!isValidNigerianPhone(normalizedPhone)) {
      return { ok: false, error: 'Enter a valid 11-digit Nigerian phone number.' };
    }
    if (!cleanState) {
      return { ok: false, error: 'Select your state.' };
    }

    if (isDemoMode || authSource !== 'laravel') {
      const nextUser: User = canAccessResellerPortal(user)
        ? ({
            ...user,
            fullName: cleanName,
            phone: normalizedPhone,
            state: cleanState,
            gender: input.gender !== undefined ? input.gender : user.gender,
            businessName: cleanBusiness || user.businessName,
            updatedAt: new Date().toISOString(),
          } as Reseller)
        : {
            ...user,
            fullName: cleanName,
            phone: normalizedPhone,
            state: cleanState,
            gender: input.gender !== undefined ? input.gender : user.gender,
            updatedAt: new Date().toISOString(),
          };
      setUser(nextUser);
      return { ok: true, user: nextUser };
    }

    const payload: Record<string, string | null> = {
      full_name: cleanName,
      phone: normalizedPhone,
      state: cleanState,
    };
    if (input.gender === 'male' || input.gender === 'female') {
      payload.gender = input.gender;
    }
    if (user.role === 'reseller' && cleanBusiness !== undefined) {
      payload.business_name = cleanBusiness !== '' ? cleanBusiness : null;
    }

    const res = await mobileApiRequest<RawLaravelAuthPayload>(LARAVEL_API_ROUTES.AUTH.ME, {
      method: 'PATCH',
      body: JSON.stringify(payload),
      timeoutMs: 10_000,
    });

    if (res.statusCode === 401 || res.statusCode === 403) {
      await clearExpiredLaravelSession();
      return {
        ok: false,
        error:
          res.statusCode === 403
            ? res.message || 'Your account is suspended or unavailable.'
            : 'Your session expired. Please sign in again.',
      };
    }

    if (!res.success || !res.data?.user) {
      return {
        ok: false,
        error: res.message || 'Unable to update profile.',
      };
    }

    const refreshed = normalizeLaravelUser(res.data.user);
    const mergedUser: User = {
      ...refreshed,
      transactionPinSet: refreshed.transactionPinSet || user.transactionPinSet,
    };

    setUser(mergedUser);
    await saveRememberedUserProfile(mergedUser);
    if (res.data.wallet) {
      const syncedWallet = normalizeLaravelWallet(res.data.wallet, mergedUser.id);
      if (syncedWallet) {
        setWallet(syncedWallet);
      }
    }

    return { ok: true, user: mergedUser };
  };

  const updateUserGender = async (
    gender: 'male' | 'female'
  ): Promise<{ ok: boolean; error?: string; user?: User }> => {
    if (!user) {
      return { ok: false, error: 'You must be signed in.' };
    }
    if (isDemoMode || authSource !== 'laravel') {
      const nextUser: User = { ...user, gender, updatedAt: new Date().toISOString() };
      setUser(nextUser);
      await saveRememberedUserProfile(nextUser);
      return { ok: true, user: nextUser };
    }
    const res = await mobileApiRequest<RawLaravelAuthPayload>(LARAVEL_API_ROUTES.AUTH.ME, {
      method: 'PATCH',
      body: JSON.stringify({ gender }),
      timeoutMs: 10_000,
    });
    if (res.statusCode === 401 || res.statusCode === 403) {
      await clearExpiredLaravelSession();
      return { ok: false, error: 'Your session expired. Please sign in again.' };
    }
    if (!res.success || !res.data?.user) {
      return { ok: false, error: res.message || 'Unable to save avatar preference.' };
    }
    const refreshed = normalizeLaravelUser(res.data.user);
    const mergedUser: User = {
      ...refreshed,
      transactionPinSet: refreshed.transactionPinSet || user.transactionPinSet,
    };
    setUser(mergedUser);
    await saveRememberedUserProfile(mergedUser);
    return { ok: true, user: mergedUser };
  };

  const recordDemoTicket = (
    subject: string,
    category: SupportTicket['category'],
    description: string
  ) => {
    if (!user) return;
    const now = new Date().toISOString();
    setTickets((prev) => [
      {
        id: `tkt-${Date.now()}`,
        ticketNumber: `TKT-${Math.floor(1000 + Math.random() * 9000)}`,
        userId: user.id,
        userName: user.fullName,
        userEmail: user.email,
        category,
        subject,
        status: 'Open',
        priority: 'Normal',
        createdAt: now,
        updatedAt: now,
        messages: [
          {
            id: `msg-${Date.now()}`,
            senderName: user.fullName,
            senderRole: user.role,
            message: description,
            createdAt: now,
          },
        ],
      },
      ...prev,
    ]);
  };

  const submitDemoDataOrder = (input: DemoDataOrderInput): DemoDataOrderResult => {
    const result = processDemoDataOrder({
      isDemoMode,
      user,
      wallet,
      products,
      transactions,
      usedIdempotencyKeys: usedIdempotencyKeysRef.current,
      input,
    });

    if (!result.ok || !result.transaction || !result.wallet) {
      return result;
    }

    usedIdempotencyKeysRef.current.add(result.transaction.idempotencyKey);
    setWallet(result.wallet);
    setTransactions((prev) => [result.transaction!, ...prev]);

    return result;
  };

  const submitDemoAirtimeOrder = (input: DemoAirtimeOrderInput): DemoAirtimeOrderResult => {
    const result = processDemoAirtimeOrder({
      isDemoMode,
      user,
      wallet,
      transactions,
      usedIdempotencyKeys: usedIdempotencyKeysRef.current,
      input,
    });

    if (!result.ok || !result.transaction || !result.wallet) {
      return result;
    }

    usedIdempotencyKeysRef.current.add(result.transaction.idempotencyKey);
    setWallet(result.wallet);
    setTransactions((prev) => [result.transaction!, ...prev]);

    return result;
  };

  const submitDemoWalletFunding = (input: DemoWalletFundingInput): DemoWalletFundingResult => {
    const result = processDemoWalletFunding({
      isDemoMode,
      user,
      wallet,
      transactions,
      usedIdempotencyKeys: usedIdempotencyKeysRef.current,
      input,
    });

    if (!result.ok || !result.transaction || !result.wallet) {
      return result;
    }

    usedIdempotencyKeysRef.current.add(result.transaction.idempotencyKey);
    setWallet(result.wallet);
    setTransactions((prev) => [result.transaction!, ...prev]);

    return result;
  };

  const submitDemoElectricityOrder = (
    input: DemoElectricityOrderInput
  ): DemoElectricityOrderResult => {
    const result = processDemoElectricityOrder({
      isDemoMode,
      user,
      wallet,
      transactions,
      usedIdempotencyKeys: usedIdempotencyKeysRef.current,
      input,
    });

    if (!result.ok || !result.transaction || !result.wallet) {
      return result;
    }

    usedIdempotencyKeysRef.current.add(result.transaction.idempotencyKey);
    setWallet(result.wallet);
    setTransactions((prev) => [result.transaction!, ...prev]);

    return result;
  };

  const submitDemoCableTvOrder = (input: DemoCableTvOrderInput): DemoCableTvOrderResult => {
    const result = processDemoCableTvOrder({
      isDemoMode,
      user,
      wallet,
      transactions,
      usedIdempotencyKeys: usedIdempotencyKeysRef.current,
      input,
    });

    if (!result.ok || !result.transaction || !result.wallet) {
      return result;
    }

    usedIdempotencyKeysRef.current.add(result.transaction.idempotencyKey);
    setWallet(result.wallet);
    setTransactions((prev) => [result.transaction!, ...prev]);

    return result;
  };

  const biometricEnabledForCurrentUser = Boolean(
    biometricEnabled && user && biometricAccountHint && biometricAccountHint.userId === user.id
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        wallet,
        transactions,
        walletTransactionPagination,
        walletDataError,
        products,
        notifications,
        tickets,
        isDemoMode,
        restoringSession,
        authSource,
        biometricAvailability,
        biometricEnabled,
        biometricEnabledForCurrentUser,
        biometricAccountHint,
        biometricBusy,
        rememberedUser,
        clearRememberedUser,
        googleAuthConfigured,
        localPreferences,
        signInDemo,
        signInDemoReseller,
        registerWithLaravel,
        signInWithLaravel,
        signInWithGoogle,
        requestPasswordReset,
        confirmPasswordReset,
        refreshLaravelWalletData: () => refreshLaravelWalletData(),
        loadMoreLaravelWalletTransactions,
        signInWithBiometrics,
        enableBiometricLogin,
        disableBiometricLogin,
        refreshBiometricStatus,
        signOut,
        touchActivity,
        markEmailVerified,
        markTransactionPinSet,
        markNotificationRead,
        updateLocalPreference,
        updateUserProfile,
        updateUserGender,
        recordDemoTicket,
        submitDemoDataOrder,
        submitDemoAirtimeOrder,
        submitDemoWalletFunding,
        submitDemoElectricityOrder,
        submitDemoCableTvOrder,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useMobileAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useMobileAuth must be used inside AuthProvider');
  return ctx;
}
