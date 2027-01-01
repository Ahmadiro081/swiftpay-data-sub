import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  INITIAL_AUDIT_LOGS,
  INITIAL_COMMISSIONS,
  INITIAL_DATA_PLANS,
  INITIAL_DEPOSITS,
  INITIAL_PLATFORM_SETTINGS,
  INITIAL_REFERRALS,
  INITIAL_RESELLER_CUSTOMERS,
  INITIAL_SERVICE_PROVIDERS,
  INITIAL_SESSIONS,
  INITIAL_STAFF,
  INITIAL_TICKETS,
  INITIAL_TRANSACTIONS,
  INITIAL_USERS,
  INITIAL_WALLET_ACTIVITIES,
  INITIAL_WITHDRAWALS,
} from '../data/demoData';
import { isAdminRole } from '../../../shared/types';
import {
  apiRequest,
  DEMO_STORAGE_KEYS,
  getStoredWebAuthToken,
  integrationConfig,
  LARAVEL_API_ROUTES,
  setStoredWebAuthToken,
} from '../services/apiClient';
import type {
  AccountStatus,
  ActiveSession,
  AuditLog,
  CommissionRecord,
  DataPlan,
  DepositRequest,
  NetworkId,
  PlatformSettings,
  ReferralRecord,
  ResellerCustomer,
  ResellerLevel,
  ServiceProviderConfig,
  ServiceType,
  StaffMember,
  SupportTicket,
  TicketCategory,
  TicketStatus,
  Transaction,
  TransactionStatus,
  UserProfile,
  UserRole,
  WalletActivity,
  WithdrawalRequest,
} from '../types';
import { generateReference } from '../utils/formatters';

interface DemoDatabaseState {
  users: UserProfile[];
  dataPlans: DataPlan[];
  transactions: Transaction[];
  walletActivities: WalletActivity[];
  deposits: DepositRequest[];
  withdrawals: WithdrawalRequest[];
  resellerCustomers: ResellerCustomer[];
  referrals: ReferralRecord[];
  commissions: CommissionRecord[];
  tickets: SupportTicket[];
  auditLogs: AuditLog[];
  serviceProviders: ServiceProviderConfig[];
  staff: StaffMember[];
  settings: PlatformSettings;
  sessions: ActiveSession[];
}

function getDefaultDatabaseState(): DemoDatabaseState {
  return {
    users: INITIAL_USERS,
    dataPlans: INITIAL_DATA_PLANS,
    transactions: INITIAL_TRANSACTIONS,
    walletActivities: INITIAL_WALLET_ACTIVITIES,
    deposits: INITIAL_DEPOSITS,
    withdrawals: INITIAL_WITHDRAWALS,
    resellerCustomers: INITIAL_RESELLER_CUSTOMERS,
    referrals: INITIAL_REFERRALS,
    commissions: INITIAL_COMMISSIONS,
    tickets: INITIAL_TICKETS,
    auditLogs: INITIAL_AUDIT_LOGS,
    serviceProviders: INITIAL_SERVICE_PROVIDERS,
    staff: INITIAL_STAFF,
    settings: INITIAL_PLATFORM_SETTINGS,
    sessions: INITIAL_SESSIONS,
  };
}

let idSequence = 0;

function createUniqueId(prefix: string): string {
  idSequence = (idSequence + 1) % 100000;
  const rand = Math.random().toString(36).slice(2, 6);
  return `${prefix}-${Date.now()}-${idSequence}-${rand}`;
}

const VALID_ROLES: UserRole[] = ['customer', 'reseller', 'admin', 'super_admin'];

function sanitizePersistedUsers(rawUsers: unknown, fallback: UserProfile[]): UserProfile[] {
  if (!Array.isArray(rawUsers) || rawUsers.length === 0) return fallback;
  const valid = rawUsers.filter((item): item is UserProfile => {
    if (!item || typeof item !== 'object') return false;
    const u = item as Partial<UserProfile>;
    return (
      typeof u.id === 'string' &&
      typeof u.email === 'string' &&
      typeof u.fullName === 'string' &&
      VALID_ROLES.includes(u.role as UserRole) &&
      typeof u.walletBalance === 'number' &&
      Number.isFinite(u.walletBalance) &&
      u.walletBalance >= 0
    );
  });
  return valid.length > 0 ? valid : fallback;
}

function loadPersistedState(): DemoDatabaseState {
  const defaults = getDefaultDatabaseState();
  try {
    const raw = localStorage.getItem(DEMO_STORAGE_KEYS.STATE);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<DemoDatabaseState>;
    if (!parsed || typeof parsed !== 'object') return defaults;
    return {
      users: sanitizePersistedUsers(parsed.users, defaults.users),
      dataPlans: Array.isArray(parsed.dataPlans) && parsed.dataPlans.length > 0 ? parsed.dataPlans : defaults.dataPlans,
      transactions: Array.isArray(parsed.transactions) ? parsed.transactions : defaults.transactions,
      walletActivities: Array.isArray(parsed.walletActivities) ? parsed.walletActivities : defaults.walletActivities,
      deposits: Array.isArray(parsed.deposits) ? parsed.deposits : defaults.deposits,
      withdrawals: Array.isArray(parsed.withdrawals) ? parsed.withdrawals : defaults.withdrawals,
      resellerCustomers: Array.isArray(parsed.resellerCustomers) ? parsed.resellerCustomers : defaults.resellerCustomers,
      referrals: Array.isArray(parsed.referrals) ? parsed.referrals : defaults.referrals,
      commissions: Array.isArray(parsed.commissions) ? parsed.commissions : defaults.commissions,
      tickets: Array.isArray(parsed.tickets) ? parsed.tickets : defaults.tickets,
      auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : defaults.auditLogs,
      serviceProviders: Array.isArray(parsed.serviceProviders) && parsed.serviceProviders.length > 0 ? parsed.serviceProviders : defaults.serviceProviders,
      staff: Array.isArray(parsed.staff) && parsed.staff.length > 0 ? parsed.staff : defaults.staff,
      settings: parsed.settings && typeof parsed.settings === 'object' ? { ...defaults.settings, ...parsed.settings } : defaults.settings,
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : defaults.sessions,
    };
  } catch {
    return defaults;
  }
}

export interface PurchaseInput {
  service: ServiceType;
  network?: NetworkId;
  provider?: string;
  recipient: string;
  planName: string;
  amount: number;
  fee: number;
  profit?: number;
  simulatedOutcome?: 'Successful' | 'Pending' | 'Failed';
  metadata?: Transaction['metadata'];
}

export interface RegisterUserInput {
  fullName: string;
  email: string;
  phone: string;
  state: string;
  accountType: 'customer' | 'reseller';
  referralCode?: string;
}

export interface RegisterLaravelInput {
  fullName: string;
  email: string;
  phone?: string;
  password: string;
  confirmPassword: string;
  state: string;
  gender?: 'male' | 'female';
  referralCode?: string;
}

export interface GoogleAuthActionResult {
  ok: boolean;
  user?: UserProfile;
  isNewUser?: boolean;
  error?: string;
}

interface LaravelGoogleUserPayload {
  id: string | number;
  full_name?: string;
  fullName?: string;
  email: string;
  phone?: string | null;
  gender?: string | null;
  role?: string;
  status?: string;
  state?: string | null;
  referral_code?: string | null;
  referralCode?: string | null;
  referred_by?: string | null;
  email_verified?: boolean;
  email_verified_at?: string | null;
  kyc_verified_at?: string | null;
  two_factor_enabled?: boolean;
  transaction_pin_set?: boolean;
  reseller_level?: ResellerLevel | null;
  business_name?: string | null;
  api_access_enabled?: boolean;
  last_login_at?: string | null;
  created_at?: string | null;
}

interface LaravelGoogleAuthResponse {
  success?: boolean;
  message?: string;
  data?: {
    user?: LaravelGoogleUserPayload;
    wallet?: {
      available_balance_kobo?: number;
      ledger_balance_kobo?: number;
    } | null;
    token?: string;
    accessToken?: string;
    is_new_user?: boolean;
  };
}

function isDemoAccountId(userId: string | null | undefined): boolean {
  return Boolean(userId && userId.startsWith('usr-'));
}

export function resolveInitialSessionUserId(
  rawSessionUserId: string | null,
  hasLiveToken: boolean,
  laravelApiConfigured: boolean
): string | null {
  if (!rawSessionUserId) return null;
  if (laravelApiConfigured && hasLiveToken) {
    return rawSessionUserId;
  }
  if (!hasLiveToken && !isDemoAccountId(rawSessionUserId)) {
    return null;
  }
  return rawSessionUserId;
}

export type StartupSessionValidationResult =
  | { status: 'no-token' }
  | { status: 'authenticated'; user: UserProfile }
  | { status: 'invalid'; clearToken: boolean };

export async function validateStoredWebSession(params: {
  laravelApiConfigured: boolean;
  storedToken: string | null;
  requestMe: (token: string) => Promise<{
    ok: boolean;
    statusCode?: number;
    data?: LaravelGoogleAuthResponse;
  }>;
}): Promise<StartupSessionValidationResult> {
  const cleanToken = params.storedToken?.trim() || '';
  if (!params.laravelApiConfigured || !cleanToken) {
    return { status: 'no-token' };
  }

  const meRes = await params.requestMe(cleanToken);
  const rawUser = meRes.data?.data?.user;

  if (!meRes.ok || !meRes.data?.success || !rawUser) {
    const isClientAuthRejection =
      meRes.statusCode === 401 ||
      meRes.statusCode === 403 ||
      (typeof meRes.statusCode === 'number' && meRes.statusCode >= 400 && meRes.statusCode < 500) ||
      Boolean(meRes.ok && !rawUser);
    return { status: 'invalid', clearToken: isClientAuthRejection };
  }

  const resolvedStatus = normalizeLaravelStatus(rawUser.status);
  if (resolvedStatus === 'Suspended') {
    return { status: 'invalid', clearToken: true };
  }

  const walletKobo = Number(meRes.data.data?.wallet?.available_balance_kobo ?? 0);
  const normalizedUser = buildProfileFromLaravelUser(rawUser, resolvedStatus, walletKobo);
  return { status: 'authenticated', user: normalizedUser };
}

function normalizeLaravelRole(role?: string): UserRole {
  const normalized = (role || '').trim().toLowerCase();
  if (normalized === 'super_admin') return 'super_admin';
  if (normalized === 'admin') return 'admin';
  if (normalized === 'reseller') return 'reseller';
  return 'customer';
}

function normalizeLaravelStatus(status?: string): AccountStatus {
  const normalized = (status || '').trim().toLowerCase();
  if (normalized === 'suspended') return 'Suspended';
  if (normalized === 'pending verification' || normalized === 'pending') {
    return 'Pending Verification';
  }
  return 'Active';
}

function buildProfileFromLaravelUser(
  rawUser: LaravelGoogleUserPayload,
  status: AccountStatus,
  walletKobo: number
): UserProfile {
  const walletNaira = Math.round(Number.isFinite(walletKobo) ? walletKobo : 0) / 100;
  const now = new Date().toISOString();
  const role = normalizeLaravelRole(rawUser.role);
  return {
    id: String(rawUser.id),
    fullName: (rawUser.full_name || rawUser.fullName || rawUser.email).trim(),
    email: rawUser.email.trim().toLowerCase(),
    phone: rawUser.phone ? String(rawUser.phone) : '',
    gender:
      rawUser.gender === 'female' || rawUser.gender === 'male'
        ? rawUser.gender
        : null,
    role,
    status,
    emailVerified: Boolean(rawUser.email_verified ?? rawUser.email_verified_at),
    kycVerified: Boolean(rawUser.kyc_verified_at),
    walletBalance: walletNaira,
    totalDeposits: walletNaira,
    totalSpending: 0,
    referralCode:
      rawUser.referral_code ||
      rawUser.referralCode ||
      `DMS-${String(rawUser.id).slice(0, 6).toUpperCase()}`,
    referredBy: rawUser.referred_by || undefined,
    resellerLevel:
      role === 'reseller' ? rawUser.reseller_level || 'Standard' : undefined,
    businessName:
      role === 'reseller' ? rawUser.business_name?.trim() || undefined : undefined,
    state: rawUser.state?.trim() || '',
    createdAt: rawUser.created_at || now,
    lastLoginAt: rawUser.last_login_at || now,
    notificationPrefs: {
      emailReceipts: true,
      smsAlerts: true,
      promoUpdates: false,
      securityAlerts: true,
    },
    twoFactorEnabled: Boolean(rawUser.two_factor_enabled),
    transactionPinSet: Boolean(rawUser.transaction_pin_set),
  };
}

interface AppStateContextValue {
  state: DemoDatabaseState;
  currentUser: UserProfile | null;
  isAuthenticated: boolean;
  restoringSession: boolean;
  isLiveSession: boolean;
  // Auth actions (Demo Mode + Laravel Google OAuth)
  loginWithIdentifier: (identifier: string) => { ok: boolean; user?: UserProfile; error?: string };
  loginAsDemoPersona: (role: UserRole) => UserProfile;
  loginWithGoogleIdToken: (idToken: string, stateName?: string) => Promise<GoogleAuthActionResult>;
  loginWithLaravel: (identifier: string, password: string) => Promise<GoogleAuthActionResult>;
  registerWithLaravel: (input: RegisterLaravelInput) => Promise<GoogleAuthActionResult>;
  registerDemoUser: (input: RegisterUserInput) => { ok: boolean; user?: UserProfile; error?: string };
  verifyCurrentUserEmail: () => void;
  completeCurrentUserKyc: (stateName?: string) => void;
  logout: () => void;
  resetDemoData: () => void;
  refreshLaravelWalletBalance: () => Promise<{ ok: boolean; balanceKobo?: number; error?: string }>;
  syncLaravelWalletBalanceKobo: (availableBalanceKobo: number) => void;

  // Customer & Reseller actions
  executeSimulatedPurchase: (input: PurchaseInput) => { ok: boolean; transaction?: Transaction; error?: string };
  simulateWalletFunding: (amount: number, method: 'Bank Transfer' | 'Paystack') => { ok: boolean; reference: string; error?: string };
  updateUserProfile: (patch: Partial<Pick<UserProfile, 'fullName' | 'phone' | 'state' | 'businessName' | 'notificationPrefs' | 'twoFactorEnabled' | 'transactionPinSet'>>) => void;
  saveUserProfile: (input: {
    fullName: string;
    phone: string;
    state: string;
    businessName?: string;
  }) => Promise<{ ok: boolean; error?: string; user?: UserProfile }>;
  saveUserGender: (gender: 'male' | 'female') => Promise<{ ok: boolean; error?: string; user?: UserProfile }>;
  revokeSession: (sessionId: string) => void;
  createSupportTicket: (input: {
    category: TicketCategory;
    transactionRef?: string;
    subject: string;
    description: string;
    attachmentName?: string;
  }) => SupportTicket;
  replyToTicket: (ticketId: string, message: string, newStatus?: TicketStatus) => void;

  // Reseller actions
  addResellerCustomer: (input: {
    fullName: string;
    phone: string;
    email?: string;
    preferredNetwork: NetworkId;
  }) => ResellerCustomer | null;
  claimPendingCommissions: () => { ok: boolean; amount: number; error?: string };

  // Admin actions (all sensitive actions append to AuditLog and verify admin role)
  adminUpdateTransactionStatus: (txId: string, status: TransactionStatus, reason: string) => void;
  adminAdjustWallet: (userId: string, type: 'Credit' | 'Debit', amount: number, reason: string) => { ok: boolean; error?: string };
  adminUpdateUserStatus: (userId: string, status: AccountStatus, reason: string) => void;
  adminUpdateResellerLevel: (userId: string, level: ResellerLevel, reason: string) => void;
  adminReviewDeposit: (depositId: string, decision: 'Approved' | 'Rejected', reason: string) => void;
  adminReviewWithdrawal: (withdrawalId: string, decision: 'Approved' | 'Rejected', reason: string) => { ok: boolean; error?: string };
  adminUpdateDataPlan: (planId: string, patch: Partial<DataPlan>, reason: string) => void;
  adminUpdateServiceProvider: (providerId: string, status: ServiceProviderConfig['status'], reason: string) => void;
  adminUpdatePlatformSettings: (patch: Partial<PlatformSettings>, reason: string) => void;
}

const AppStateContext = createContext<AppStateContextValue | null>(null);

export function AppStateProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<DemoDatabaseState>(() => loadPersistedState());
  const initialWebToken = getStoredWebAuthToken();
  const [hasLiveToken, setHasLiveToken] = useState<boolean>(() =>
    Boolean(integrationConfig.laravelApiConfigured && initialWebToken)
  );
  const [restoringSession, setRestoringSession] = useState<boolean>(() =>
    Boolean(integrationConfig.laravelApiConfigured && initialWebToken)
  );
  const [sessionUserId, setSessionUserId] = useState<string | null>(() => {
    try {
      return resolveInitialSessionUserId(
        localStorage.getItem(DEMO_STORAGE_KEYS.SESSION_USER_ID),
        Boolean(initialWebToken),
        integrationConfig.laravelApiConfigured
      );
    } catch {
      return null;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(DEMO_STORAGE_KEYS.STATE, JSON.stringify(state));
    } catch {
      // Ignore quota errors in restricted sandboxes
    }
  }, [state]);

  useEffect(() => {
    try {
      if (sessionUserId) {
        localStorage.setItem(DEMO_STORAGE_KEYS.SESSION_USER_ID, sessionUserId);
      } else {
        localStorage.removeItem(DEMO_STORAGE_KEYS.SESSION_USER_ID);
      }
    } catch {
      // Ignore storage errors
    }
  }, [sessionUserId]);

  const stateRef = useRef<DemoDatabaseState>(state);
  stateRef.current = state;
  const recentPurchaseRef = useRef<Map<string, number>>(new Map());
  const claimedCommissionIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!integrationConfig.laravelApiConfigured || !initialWebToken) {
      setRestoringSession(false);
      return;
    }

    let cancelled = false;

    const restoreSession = async () => {
      try {
        const result = await validateStoredWebSession({
          laravelApiConfigured: integrationConfig.laravelApiConfigured,
          storedToken: initialWebToken,
          requestMe: (token) =>
            apiRequest<LaravelGoogleAuthResponse>(LARAVEL_API_ROUTES.AUTH.ME, {
              method: 'GET',
              bearerToken: token,
            }),
        });

        if (cancelled || getStoredWebAuthToken() !== initialWebToken) return;

        if (result.status === 'authenticated') {
          const verifiedUser = result.user;
          setState((prev) => {
            const exists = prev.users.some((u) => u.id === verifiedUser.id);
            const nextUsers = exists
              ? prev.users.map((u) =>
                  u.id === verifiedUser.id
                    ? {
                        ...u,
                        ...verifiedUser,
                        resellerLevel:
                          verifiedUser.role === 'reseller'
                            ? u.resellerLevel ?? verifiedUser.resellerLevel
                            : undefined,
                      }
                    : u
                )
              : [verifiedUser, ...prev.users];
            const next: DemoDatabaseState = { ...prev, users: nextUsers };
            stateRef.current = next;
            return next;
          });
          setHasLiveToken(true);
          setSessionUserId(verifiedUser.id);
        } else if (result.status === 'invalid') {
          if (result.clearToken) {
            setStoredWebAuthToken(null);
          }
          setHasLiveToken(false);
          setSessionUserId(null);
        }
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
    // Run once on startup to validate any stored Sanctum web token.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentUser = useMemo(
    () => state.users.find((u) => u.id === sessionUserId) ?? null,
    [state.users, sessionUserId]
  );

  const appendAuditLog = useCallback(
    (prev: DemoDatabaseState, action: string, target: string, reason: string, amount?: number): AuditLog[] => {
      const actor = prev.users.find((u) => u.id === sessionUserId);
      const entry: AuditLog = {
        id: createUniqueId('aud'),
        actorName: actor?.fullName ?? 'System Admin (Demo)',
        actorRole:
          actor?.role === 'super_admin'
            ? 'Super Admin'
            : actor?.role === 'admin'
            ? 'Administrator'
            : 'Demo Operator',
        action,
        target,
        reason,
        amount,
        createdAt: new Date().toISOString(),
        environment: 'Demo Simulation',
      };
      return [entry, ...prev.auditLogs];
    },
    [sessionUserId]
  );

  const loginWithIdentifier = useCallback(
    (identifier: string) => {
      const normalized = identifier.trim().toLowerCase();
      const digits = identifier.replace(/\D/g, '');
      const matched = state.users.find(
        (u) =>
          u.email.toLowerCase() === normalized ||
          (digits.length >= 10 && u.phone.replace(/\D/g, '') === digits)
      );
      if (!matched) {
        return {
          ok: false,
          error: 'No demo account matched that email or phone number. Use a quick demo account below or register a new demo profile.',
        };
      }
      if (matched.status === 'Suspended') {
        return {
          ok: false,
          error: 'This demo account is currently suspended. Contact platform administration.',
        };
      }
      setStoredWebAuthToken(null);
      setHasLiveToken(false);
      setSessionUserId(matched.id);
      setState((prev) => ({
        ...prev,
        users: prev.users.map((u) =>
          u.id === matched.id ? { ...u, lastLoginAt: new Date().toISOString() } : u
        ),
      }));
      return { ok: true, user: matched };
    },
    [state.users]
  );

  const loginWithLaravel = useCallback(
    async (identifier: string, password: string): Promise<GoogleAuthActionResult> => {
      if (!integrationConfig.laravelApiConfigured) {
        return {
          ok: false,
          error: 'Laravel API base URL (VITE_API_BASE_URL) is not configured.',
        };
      }

      const cleanIdentifier = identifier.trim();
      if (!cleanIdentifier || !password) {
        return { ok: false, error: 'Enter your email or phone number and password.' };
      }

      // Never send a stale token with a fresh credential login.
      setStoredWebAuthToken(null);
      setHasLiveToken(false);

      const res = await apiRequest<LaravelGoogleAuthResponse>(LARAVEL_API_ROUTES.AUTH.LOGIN, {
        method: 'POST',
        bearerToken: '',
        body: JSON.stringify({ identifier: cleanIdentifier, password }),
      });

      if (!res.ok || !res.data?.success || !res.data?.data?.user) {
        return {
          ok: false,
          error: res.error || res.data?.message || 'Unable to sign in. Please check your credentials.',
        };
      }

      const rawUser = res.data.data.user;
      const resolvedStatus = normalizeLaravelStatus(rawUser.status);
      if (resolvedStatus === 'Suspended') {
        setStoredWebAuthToken(null);
        return { ok: false, error: 'Your account has been suspended. Contact support.' };
      }

      const issuedToken = res.data.data.token ?? res.data.data.accessToken ?? null;
      if (!issuedToken) {
        return { ok: false, error: 'The server did not issue a session. Please try again.' };
      }
      setStoredWebAuthToken(issuedToken);
      setHasLiveToken(true);

      // Hydrate wallet balance and reseller profile from the authenticated profile endpoint (best effort).
      let walletKobo = Number(res.data.data.wallet?.available_balance_kobo ?? 0);
      let effectiveRawUser = rawUser;
      const meRes = await apiRequest<LaravelGoogleAuthResponse>(LARAVEL_API_ROUTES.AUTH.ME, {
        method: 'GET',
        bearerToken: issuedToken,
      });
      if (meRes.ok && meRes.data?.data?.user) {
        effectiveRawUser = meRes.data.data.user;
      }
      if (meRes.ok && meRes.data?.data?.wallet) {
        walletKobo = Number(meRes.data.data.wallet.available_balance_kobo ?? walletKobo);
      }

      const normalizedUser = buildProfileFromLaravelUser(effectiveRawUser, resolvedStatus, walletKobo);

      setState((prev) => {
        const exists = prev.users.some((u) => u.id === normalizedUser.id);
        const nextUsers = exists
          ? prev.users.map((u) => (u.id === normalizedUser.id ? { ...u, ...normalizedUser } : u))
          : [normalizedUser, ...prev.users];
        const next: DemoDatabaseState = { ...prev, users: nextUsers };
        stateRef.current = next;
        return next;
      });
      setSessionUserId(normalizedUser.id);

      return { ok: true, user: normalizedUser, isNewUser: false };
    },
    []
  );

  const registerWithLaravel = useCallback(
    async (input: RegisterLaravelInput): Promise<GoogleAuthActionResult> => {
      if (!integrationConfig.laravelApiConfigured) {
        return {
          ok: false,
          error: 'Laravel API base URL (VITE_API_BASE_URL) is not configured.',
        };
      }

      setStoredWebAuthToken(null);
      setHasLiveToken(false);

      const payload: Record<string, string> = {
        full_name: input.fullName.trim(),
        email: input.email.trim().toLowerCase(),
        password: input.password,
        password_confirmation: input.confirmPassword,
        state: input.state.trim(),
      };
      if (input.phone && input.phone.trim()) {
        payload.phone = input.phone.trim();
      }
      if (input.gender === 'male' || input.gender === 'female') {
        payload.gender = input.gender;
      }
      if (input.referralCode && input.referralCode.trim()) {
        payload.referral_code = input.referralCode.trim().toUpperCase();
      }

      const res = await apiRequest<LaravelGoogleAuthResponse>(LARAVEL_API_ROUTES.AUTH.REGISTER, {
        method: 'POST',
        bearerToken: '',
        body: JSON.stringify(payload),
      });

      if (!res.ok || !res.data?.success || !res.data?.data?.user) {
        return {
          ok: false,
          error: res.error || res.data?.message || 'Could not create account.',
        };
      }

      const rawUser = res.data.data.user;
      const resolvedStatus = normalizeLaravelStatus(rawUser.status);
      const issuedToken = res.data.data.token ?? res.data.data.accessToken ?? null;
      if (issuedToken) {
        setStoredWebAuthToken(issuedToken);
        setHasLiveToken(true);
      }

      const walletKobo = Number(res.data.data.wallet?.available_balance_kobo ?? 0);
      const normalizedUser = buildProfileFromLaravelUser(rawUser, resolvedStatus, walletKobo);

      setState((prev) => {
        const exists = prev.users.some((u) => u.id === normalizedUser.id);
        const nextUsers = exists
          ? prev.users.map((u) => (u.id === normalizedUser.id ? { ...u, ...normalizedUser } : u))
          : [normalizedUser, ...prev.users];
        const next: DemoDatabaseState = { ...prev, users: nextUsers };
        stateRef.current = next;
        return next;
      });
      setSessionUserId(normalizedUser.id);

      return { ok: true, user: normalizedUser, isNewUser: true };
    },
    []
  );

  const loginAsDemoPersona = useCallback(
    (role: UserRole) => {
      const target =
        state.users.find((u) => u.role === role && u.status === 'Active') ??
        state.users.find((u) => u.role === role) ??
        state.users[0];
      setStoredWebAuthToken(null);
      setHasLiveToken(false);
      setSessionUserId(target.id);
      setState((prev) => ({
        ...prev,
        users: prev.users.map((u) =>
          u.id === target.id ? { ...u, lastLoginAt: new Date().toISOString() } : u
        ),
      }));
      return target;
    },
    [state.users]
  );

  const registerDemoUser = useCallback(
    (input: RegisterUserInput) => {
      const emailExists = state.users.some(
        (u) => u.email.toLowerCase() === input.email.trim().toLowerCase()
      );
      if (emailExists) {
        return { ok: false, error: 'An account with this email already exists in demo storage.' };
      }

      const firstNameCode = input.fullName.trim().split(/\s+/)[0].toUpperCase().slice(0, 6);
      const now = new Date().toISOString();
      const enteredRefCode = input.referralCode?.trim().toUpperCase() || undefined;
      const referrer = enteredRefCode
        ? stateRef.current.users.find((u) => u.referralCode.toUpperCase() === enteredRefCode)
        : undefined;

      const newUser: UserProfile = {
        id: createUniqueId('usr'),
        fullName: input.fullName.trim(),
        email: input.email.trim().toLowerCase(),
        phone: input.phone.replace(/\D/g, ''),
        role: input.accountType,
        status: 'Active',
        emailVerified: false,
        kycVerified: false,
        walletBalance: input.accountType === 'reseller' ? 50000 : 10000,
        totalDeposits: input.accountType === 'reseller' ? 50000 : 10000,
        totalSpending: 0,
        referralCode: `${firstNameCode}-${Math.floor(100 + Math.random() * 900)}`,
        referredBy: referrer?.referralCode || enteredRefCode,
        resellerLevel: input.accountType === 'reseller' ? 'Standard' : undefined,
        businessName: input.accountType === 'reseller' ? `${input.fullName.trim()} Digital Ventures` : undefined,
        state: input.state.trim(),
        createdAt: now,
        lastLoginAt: now,
        notificationPrefs: {
          emailReceipts: true,
          smsAlerts: true,
          promoUpdates: false,
          securityAlerts: true,
        },
        twoFactorEnabled: false,
        transactionPinSet: false,
      };

      const welcomeActivity: WalletActivity = {
        id: createUniqueId('wa'),
        reference: generateReference('DEMO'),
        userId: newUser.id,
        type: 'Credit',
        method: 'Bank Transfer (Demo)',
        amount: newUser.walletBalance,
        balanceAfter: newUser.walletBalance,
        status: 'Successful',
        description: 'Initial simulated demo wallet allowance (not real funds)',
        createdAt: now,
        isDemo: true,
      };

      const referralRecord: ReferralRecord | null = referrer
        ? {
            id: createUniqueId('ref'),
            referrerId: referrer.id,
            referredName: newUser.fullName,
            referredEmail: newUser.email,
            accountType: input.accountType === 'reseller' ? 'Reseller' : 'Customer',
            status: 'Pending',
            totalTransactions: 0,
            commissionEarned: stateRef.current.settings.referralBonusNgn,
            joinedAt: now,
          }
        : null;

      const referralCommission: CommissionRecord | null = referrer
        ? {
            id: createUniqueId('com'),
            userId: referrer.id,
            source: 'New Account Activation Bonus',
            referredUser: newUser.fullName,
            amount: stateRef.current.settings.referralBonusNgn,
            status: 'Pending',
            createdAt: now,
          }
        : null;

      setState((prev) => {
        const next: DemoDatabaseState = {
          ...prev,
          users: [newUser, ...prev.users],
          walletActivities: [welcomeActivity, ...prev.walletActivities],
          referrals: referralRecord ? [referralRecord, ...prev.referrals] : prev.referrals,
          commissions: referralCommission ? [referralCommission, ...prev.commissions] : prev.commissions,
        };
        stateRef.current = next;
        return next;
      });
      setStoredWebAuthToken(null);
      setHasLiveToken(false);
      setSessionUserId(newUser.id);
      return { ok: true, user: newUser };
    },
    [state.users]
  );

  const verifyCurrentUserEmail = useCallback(() => {
    if (!sessionUserId) return;
    setState((prev) => ({
      ...prev,
      users: prev.users.map((u) =>
        u.id === sessionUserId ? { ...u, emailVerified: true, status: 'Active' } : u
      ),
    }));
  }, [sessionUserId]);

  const completeCurrentUserKyc = useCallback((stateName?: string) => {
    if (!sessionUserId) return;
    setState((prev) => ({
      ...prev,
      users: prev.users.map((u) =>
        u.id === sessionUserId
          ? {
              ...u,
              kycVerified: true,
              emailVerified: true,
              status: 'Active',
              state: stateName?.trim() || u.state,
            }
          : u
      ),
    }));
  }, [sessionUserId]);

  const loginWithGoogleIdToken = useCallback(
    async (idToken: string, stateName?: string): Promise<GoogleAuthActionResult> => {
      if (!integrationConfig.laravelApiConfigured) {
        return {
          ok: false,
          error:
            'Laravel API base URL (VITE_API_BASE_URL) is not configured in frontend/.env.local. Configure it before signing in with Google.',
        };
      }

      const cleanToken = idToken.trim();
      if (!cleanToken) {
        return { ok: false, error: 'Google did not return a valid identity token.' };
      }

      const res = await apiRequest<LaravelGoogleAuthResponse>(LARAVEL_API_ROUTES.AUTH.GOOGLE, {
        method: 'POST',
        body: JSON.stringify({
          id_token: cleanToken,
          ...(stateName && stateName.trim() ? { state: stateName.trim() } : {}),
        }),
      });

      if (!res.ok || !res.data?.success || !res.data?.data?.user) {
        return {
          ok: false,
          error:
            res.error ||
            res.data?.message ||
            'Unable to verify your Google account with the server.',
        };
      }

      const rawUser = res.data.data.user;
      const resolvedStatus = normalizeLaravelStatus(rawUser.status);
      if (resolvedStatus === 'Suspended') {
        setStoredWebAuthToken(null);
        setHasLiveToken(false);
        return {
          ok: false,
          error: 'Your account has been suspended. Contact support.',
        };
      }

      const issuedToken = res.data.data.token ?? res.data.data.accessToken ?? null;
      if (issuedToken) {
        setStoredWebAuthToken(issuedToken);
        setHasLiveToken(true);
      }

      const walletKobo = Number(res.data.data.wallet?.available_balance_kobo ?? 0);
      const walletNaira = Math.round(walletKobo) / 100;
      const now = new Date().toISOString();
      const normalizedRole = normalizeLaravelRole(rawUser.role);
      const normalizedUser: UserProfile = {
        id: String(rawUser.id),
        fullName: (rawUser.full_name || rawUser.fullName || rawUser.email).trim(),
        email: rawUser.email.trim().toLowerCase(),
        phone: rawUser.phone ? String(rawUser.phone) : '',
        role: normalizedRole,
        status: resolvedStatus,
        emailVerified: Boolean(rawUser.email_verified_at) || true,
        kycVerified: Boolean(rawUser.kyc_verified_at),
        walletBalance: walletNaira,
        totalDeposits: walletNaira,
        totalSpending: 0,
        referralCode:
          rawUser.referral_code ||
          rawUser.referralCode ||
          `DMS-${String(rawUser.id).slice(0, 6).toUpperCase()}`,
        referredBy: rawUser.referred_by || undefined,
        resellerLevel: normalizedRole === 'reseller' ? 'Standard' : undefined,
        state: rawUser.state?.trim() || '',
        createdAt: rawUser.created_at || now,
        lastLoginAt: rawUser.last_login_at || now,
        notificationPrefs: {
          emailReceipts: true,
          smsAlerts: true,
          promoUpdates: false,
          securityAlerts: true,
        },
        twoFactorEnabled: Boolean(rawUser.two_factor_enabled),
        transactionPinSet: Boolean((rawUser as { transaction_pin_set?: boolean }).transaction_pin_set),
      };

      setState((prev) => {
        const exists = prev.users.some((u) => u.id === normalizedUser.id);
        const nextUsers = exists
          ? prev.users.map((u) => (u.id === normalizedUser.id ? { ...u, ...normalizedUser } : u))
          : [normalizedUser, ...prev.users];
        const next: DemoDatabaseState = { ...prev, users: nextUsers };
        stateRef.current = next;
        return next;
      });
      setSessionUserId(normalizedUser.id);

      return {
        ok: true,
        user: normalizedUser,
        isNewUser: Boolean(res.data.data.is_new_user),
      };
    },
    []
  );

  const logout = useCallback(() => {
    const activeToken = getStoredWebAuthToken();
    if (activeToken && integrationConfig.laravelApiConfigured) {
      void apiRequest(LARAVEL_API_ROUTES.AUTH.LOGOUT, {
        method: 'POST',
        bearerToken: activeToken,
      });
    }
    setStoredWebAuthToken(null);
    setHasLiveToken(false);
    setSessionUserId(null);
  }, []);

  const resetDemoData = useCallback(() => {
    const fresh = getDefaultDatabaseState();
    setStoredWebAuthToken(null);
    setHasLiveToken(false);
    setState(fresh);
    setSessionUserId(null);
    try {
      localStorage.removeItem(DEMO_STORAGE_KEYS.STATE);
      localStorage.removeItem(DEMO_STORAGE_KEYS.SESSION_USER_ID);
    } catch {
      // ignore
    }
  }, []);

  const syncLaravelWalletBalanceKobo = useCallback(
    (availableBalanceKobo: number) => {
      if (!sessionUserId || !Number.isFinite(availableBalanceKobo)) return;
      const naira = Math.round(availableBalanceKobo) / 100;
      setState((prev) => ({
        ...prev,
        users: prev.users.map((u) =>
          u.id === sessionUserId ? { ...u, walletBalance: naira } : u
        ),
      }));
    },
    [sessionUserId]
  );

  const refreshLaravelWalletBalance = useCallback(async (): Promise<{
    ok: boolean;
    balanceKobo?: number;
    error?: string;
  }> => {
    const token = getStoredWebAuthToken();
    if (!integrationConfig.laravelApiConfigured || !token || !sessionUserId || isDemoAccountId(sessionUserId)) {
      return { ok: false, error: 'Live Laravel session is not active.' };
    }

    const res = await apiRequest<{
      success?: boolean;
      message?: string;
      data?: {
        available_balance_kobo?: number;
        ledger_balance_kobo?: number;
        locked_balance_kobo?: number;
        status?: string;
      };
    }>(LARAVEL_API_ROUTES.WALLET.SUMMARY, {
      method: 'GET',
      bearerToken: token,
    });

    if (res.statusCode === 401 || res.statusCode === 403) {
      setStoredWebAuthToken(null);
      setHasLiveToken(false);
      setSessionUserId(null);
      return {
        ok: false,
        error: res.error || 'Your session expired or your account is unavailable.',
      };
    }

    if (!res.ok || !res.data?.success || res.data?.data?.available_balance_kobo === undefined) {
      return {
        ok: false,
        error: res.error || res.data?.message || 'Unable to refresh wallet balance.',
      };
    }

    const availableKobo = Number(res.data.data.available_balance_kobo);
    syncLaravelWalletBalanceKobo(availableKobo);
    return { ok: true, balanceKobo: availableKobo };
  }, [sessionUserId, syncLaravelWalletBalanceKobo]);

  const executeSimulatedPurchase = useCallback(
    (input: PurchaseInput) => {
      const liveUser = stateRef.current.users.find((u) => u.id === sessionUserId);
      if (!liveUser) {
        return { ok: false, error: 'Sign in to complete this simulated transaction.' };
      }
      if (liveUser.status === 'Suspended') {
        return { ok: false, error: 'Suspended accounts cannot perform transactions.' };
      }
      if (!Number.isFinite(input.amount) || input.amount <= 0 || !Number.isFinite(input.fee) || input.fee < 0) {
        return { ok: false, error: 'Invalid transaction amount or fee.' };
      }

      const totalCost = Math.round((input.amount + input.fee) * 100) / 100;
      if (totalCost <= 0 || liveUser.walletBalance < totalCost) {
        return {
          ok: false,
          error: 'Insufficient simulated wallet balance. Add demo funds in your Wallet first.',
        };
      }

      // Duplicate submission protection (3-second idempotency window)
      const fingerprint = `${liveUser.id}|${input.service}|${input.recipient}|${input.planName}|${totalCost}`;
      const nowMs = Date.now();
      const lastSeen = recentPurchaseRef.current.get(fingerprint);
      if (lastSeen && nowMs - lastSeen < 3000) {
        return {
          ok: false,
          error: 'Duplicate order detected. Please wait a moment before submitting the exact same transaction again.',
        };
      }
      recentPurchaseRef.current.set(fingerprint, nowMs);

      const outcome: TransactionStatus = input.simulatedOutcome ?? 'Successful';
      const ref = generateReference('DDS');
      const now = new Date().toISOString();

      const tx: Transaction = {
        id: createUniqueId('tx'),
        reference: ref,
        userId: liveUser.id,
        userName: liveUser.fullName,
        userRole: liveUser.role,
        service: input.service,
        network: input.network,
        provider: input.provider,
        recipient: input.recipient,
        planName: input.planName,
        amount: input.amount,
        fee: input.fee,
        totalCost,
        profit: input.profit,
        status: outcome,
        createdAt: now,
        isDemo: true,
        metadata: input.metadata,
      };

      const shouldDebit = outcome !== 'Failed';
      const newBalance = shouldDebit
        ? Math.max(0, Math.round((liveUser.walletBalance - totalCost) * 100) / 100)
        : liveUser.walletBalance;

      const activity: WalletActivity | null = shouldDebit
        ? {
            id: createUniqueId('wa'),
            reference: ref,
            userId: liveUser.id,
            type: 'Debit',
            method: 'Service Purchase',
            amount: totalCost,
            balanceAfter: newBalance,
            status: outcome,
            description: `${input.planName} to ${input.recipient}`,
            createdAt: now,
            isDemo: true,
          }
        : null;

      const normalizedRecipientDigits = input.recipient.replace(/\D/g, '');

      setState((prev) => {
        const next: DemoDatabaseState = {
          ...prev,
          users: prev.users.map((u) =>
            u.id === liveUser.id
              ? {
                  ...u,
                  walletBalance: newBalance,
                  totalSpending: shouldDebit ? u.totalSpending + totalCost : u.totalSpending,
                }
              : u
          ),
          resellerCustomers:
            liveUser.role === 'reseller' && shouldDebit
              ? prev.resellerCustomers.map((rc) =>
                  rc.resellerId === liveUser.id && rc.phone.replace(/\D/g, '') === normalizedRecipientDigits
                    ? {
                        ...rc,
                        totalOrders: rc.totalOrders + 1,
                        totalSpent: rc.totalSpent + totalCost,
                        lastOrderAt: now,
                      }
                    : rc
                )
              : prev.resellerCustomers,
          transactions: [tx, ...prev.transactions],
          walletActivities: activity ? [activity, ...prev.walletActivities] : prev.walletActivities,
        };
        stateRef.current = next;
        return next;
      });

      return { ok: true, transaction: tx };
    },
    [sessionUserId]
  );

  const simulateWalletFunding = useCallback(
    (amount: number, method: 'Bank Transfer' | 'Paystack') => {
      const ref = generateReference('DEP');
      const liveUser = stateRef.current.users.find((u) => u.id === sessionUserId);
      if (!liveUser) return { ok: false, reference: ref, error: 'Sign in required.' };
      if (liveUser.status === 'Suspended') {
        return { ok: false, reference: ref, error: 'Suspended accounts cannot fund wallets.' };
      }
      if (!Number.isFinite(amount) || amount < 500 || amount > 2000000) {
        return { ok: false, reference: ref, error: 'Funding amount must be between ₦500 and ₦2,000,000.' };
      }

      const now = new Date().toISOString();
      const newBalance = Math.round((liveUser.walletBalance + amount) * 100) / 100;

      const activity: WalletActivity = {
        id: createUniqueId('wa'),
        reference: ref,
        userId: liveUser.id,
        type: 'Credit',
        method: method === 'Paystack' ? 'Paystack (Demo)' : 'Bank Transfer (Demo)',
        amount,
        balanceAfter: newBalance,
        status: 'Successful',
        description: `Simulated ${method} demo wallet funding (no real money received)`,
        createdAt: now,
        isDemo: true,
      };

      const depositRecord: DepositRequest = {
        id: createUniqueId('dep'),
        reference: ref,
        userId: liveUser.id,
        userName: liveUser.fullName,
        amount,
        method,
        status: 'Approved',
        createdAt: now,
        note: 'Instant simulated demo wallet funding',
      };

      const tx: Transaction = {
        id: createUniqueId('tx'),
        reference: ref,
        userId: liveUser.id,
        userName: liveUser.fullName,
        userRole: liveUser.role,
        service: 'Wallet Funding',
        provider: method,
        recipient: liveUser.email,
        planName: `${method} Simulated Funding`,
        amount,
        fee: 0,
        totalCost: amount,
        status: 'Successful',
        createdAt: now,
        isDemo: true,
        metadata: { paymentMethod: method },
      };

      setState((prev) => {
        const next: DemoDatabaseState = {
          ...prev,
          users: prev.users.map((u) =>
            u.id === liveUser.id
              ? {
                  ...u,
                  walletBalance: newBalance,
                  totalDeposits: u.totalDeposits + amount,
                }
              : u
          ),
          walletActivities: [activity, ...prev.walletActivities],
          deposits: [depositRecord, ...prev.deposits],
          transactions: [tx, ...prev.transactions],
        };
        stateRef.current = next;
        return next;
      });

      return { ok: true, reference: ref };
    },
    [sessionUserId]
  );

  const updateUserProfile = useCallback(
    (
      patch: Partial<
        Pick<
          UserProfile,
          | 'fullName'
          | 'phone'
          | 'state'
          | 'businessName'
          | 'notificationPrefs'
          | 'twoFactorEnabled'
          | 'transactionPinSet'
        >
      >
    ) => {
      if (!sessionUserId) return;
      setState((prev) => ({
        ...prev,
        users: prev.users.map((u) => (u.id === sessionUserId ? { ...u, ...patch } : u)),
      }));
    },
    [sessionUserId]
  );

  const saveUserProfile = useCallback(
    async (input: {
      fullName: string;
      phone: string;
      state: string;
      businessName?: string;
    }): Promise<{ ok: boolean; error?: string; user?: UserProfile }> => {
      if (!sessionUserId) {
        return { ok: false, error: 'You must be signed in to update your profile.' };
      }

      const liveToken = getStoredWebAuthToken();
      const isLiveUser = Boolean(
        integrationConfig.laravelApiConfigured &&
          liveToken &&
          !isDemoAccountId(sessionUserId)
      );

      if (!isLiveUser) {
        const cleanPatch = {
          fullName: input.fullName.trim(),
          phone: input.phone.trim(),
          state: input.state.trim(),
          ...(input.businessName !== undefined
            ? { businessName: input.businessName.trim() || undefined }
            : {}),
        };
        let updatedUser: UserProfile | undefined;
        setState((prev) => {
          const nextUsers = prev.users.map((u) => {
            if (u.id !== sessionUserId) return u;
            updatedUser = { ...u, ...cleanPatch };
            return updatedUser;
          });
          return { ...prev, users: nextUsers };
        });
        return { ok: true, user: updatedUser };
      }

      const existing = stateRef.current.users.find((u) => u.id === sessionUserId);
      const payload: Record<string, string | null> = {
        full_name: input.fullName.trim(),
        phone: input.phone.trim(),
        state: input.state.trim(),
      };
      if (existing?.role === 'reseller' && input.businessName !== undefined) {
        payload.business_name = input.businessName.trim() || null;
      }

      const res = await apiRequest<LaravelGoogleAuthResponse>(LARAVEL_API_ROUTES.AUTH.ME, {
        method: 'PATCH',
        bearerToken: liveToken ?? undefined,
        body: JSON.stringify(payload),
      });

      if (res.statusCode === 401) {
        setStoredWebAuthToken(null);
        setHasLiveToken(false);
        setSessionUserId(null);
        return { ok: false, error: 'Your session expired. Please sign in again.' };
      }

      if (!res.ok || !res.data?.success || !res.data?.data?.user) {
        return {
          ok: false,
          error: res.error || res.data?.message || 'Unable to update profile.',
        };
      }

      const rawUser = res.data.data.user;
      const resolvedStatus = normalizeLaravelStatus(rawUser.status);
      if (resolvedStatus === 'Suspended') {
        setStoredWebAuthToken(null);
        setHasLiveToken(false);
        setSessionUserId(null);
        return { ok: false, error: 'Your account has been suspended. Contact support.' };
      }

      const walletKobo = Number(res.data.data.wallet?.available_balance_kobo ?? 0);
      const freshProfile = buildProfileFromLaravelUser(rawUser, resolvedStatus, walletKobo);

      let mergedUser: UserProfile = freshProfile;
      setState((prev) => {
        const prevUser = prev.users.find((u) => u.id === freshProfile.id);
        mergedUser = prevUser
          ? {
              ...prevUser,
              ...freshProfile,
              notificationPrefs: prevUser.notificationPrefs,
              transactionPinSet:
                typeof rawUser.transaction_pin_set === 'boolean'
                  ? rawUser.transaction_pin_set
                  : prevUser.transactionPinSet,
            }
          : freshProfile;
        const exists = Boolean(prevUser);
        const nextUsers = exists
          ? prev.users.map((u) => (u.id === freshProfile.id ? mergedUser : u))
          : [mergedUser, ...prev.users];
        const next: DemoDatabaseState = { ...prev, users: nextUsers };
        stateRef.current = next;
        return next;
      });
      setSessionUserId(freshProfile.id);

      return { ok: true, user: mergedUser };
    },
    [sessionUserId]
  );

  const saveUserGender = useCallback(
    async (
      gender: 'male' | 'female'
    ): Promise<{ ok: boolean; error?: string; user?: UserProfile }> => {
      if (!sessionUserId) {
        return { ok: false, error: 'You must be signed in.' };
      }

      const liveToken = getStoredWebAuthToken();
      const isLiveUser = Boolean(
        integrationConfig.laravelApiConfigured &&
          liveToken &&
          !isDemoAccountId(sessionUserId)
      );

      if (!isLiveUser) {
        let updatedUser: UserProfile | undefined;
        setState((prev) => {
          const nextUsers = prev.users.map((u) => {
            if (u.id !== sessionUserId) return u;
            updatedUser = { ...u, gender };
            return updatedUser;
          });
          return { ...prev, users: nextUsers };
        });
        return { ok: true, user: updatedUser };
      }

      const res = await apiRequest<LaravelGoogleAuthResponse>(LARAVEL_API_ROUTES.AUTH.ME, {
        method: 'PATCH',
        bearerToken: liveToken ?? undefined,
        body: JSON.stringify({ gender }),
      });

      if (res.statusCode === 401) {
        setStoredWebAuthToken(null);
        setHasLiveToken(false);
        setSessionUserId(null);
        return { ok: false, error: 'Your session expired. Please sign in again.' };
      }

      if (!res.ok || !res.data?.success || !res.data?.data?.user) {
        return {
          ok: false,
          error: res.error || res.data?.message || 'Unable to save avatar preference.',
        };
      }

      const rawUser = res.data.data.user;
      const resolvedStatus = normalizeLaravelStatus(rawUser.status);
      const walletKobo = Number(res.data.data.wallet?.available_balance_kobo ?? 0);
      const freshProfile = buildProfileFromLaravelUser(rawUser, resolvedStatus, walletKobo);

      setState((prev) => ({
        ...prev,
        users: prev.users.some((u) => u.id === freshProfile.id)
          ? prev.users.map((u) => (u.id === freshProfile.id ? { ...u, ...freshProfile } : u))
          : [freshProfile, ...prev.users],
      }));
      return { ok: true, user: freshProfile };
    },
    [sessionUserId]
  );

  const revokeSession = useCallback((sessionId: string) => {
    setState((prev) => ({
      ...prev,
      sessions: prev.sessions.filter((s) => s.id !== sessionId),
    }));
  }, []);

  const createSupportTicket = useCallback(
    (input: {
      category: TicketCategory;
      transactionRef?: string;
      subject: string;
      description: string;
      attachmentName?: string;
    }) => {
      const now = new Date().toISOString();
      const ticket: SupportTicket = {
        id: `tkt-${Date.now()}`,
        ticketNumber: `TKT-2026-${Math.floor(4100 + Math.random() * 5800)}`,
        userId: currentUser?.id ?? 'guest',
        userName: currentUser?.fullName ?? 'Guest Customer',
        userEmail: currentUser?.email ?? 'guest@demo.swiftpaydatasub.com.ng',
        category: input.category,
        transactionRef: input.transactionRef || undefined,
        subject: input.subject,
        status: 'Open',
        priority: input.category === 'Failed Transaction' || input.category === 'Wallet Funding' ? 'High' : 'Normal',
        createdAt: now,
        updatedAt: now,
        messages: [
          {
            id: `msg-${Date.now()}`,
            senderName: currentUser?.fullName ?? 'Customer',
            senderRole: currentUser?.role ?? 'customer',
            message: input.description,
            createdAt: now,
            attachmentName: input.attachmentName || undefined,
          },
        ],
      };

      setState((prev) => ({
        ...prev,
        tickets: [ticket, ...prev.tickets],
      }));
      return ticket;
    },
    [currentUser]
  );

  const replyToTicket = useCallback(
    (ticketId: string, message: string, newStatus?: TicketStatus) => {
      if (!currentUser || !message.trim()) return;
      const now = new Date().toISOString();
      setState((prev) => ({
        ...prev,
        tickets: prev.tickets.map((t) => {
          if (t.id !== ticketId) return t;
          // Enforce ownership or admin role before mutating ticket thread
          if (!isAdminRole(currentUser.role) && t.userId !== currentUser.id) return t;
          return {
            ...t,
            status: isAdminRole(currentUser.role) && newStatus ? newStatus : t.status,
            updatedAt: now,
            messages: [
              ...t.messages,
              {
                id: createUniqueId('msg'),
                senderName: currentUser.fullName,
                senderRole: currentUser.role,
                message: message.trim(),
                createdAt: now,
              },
            ],
          };
        }),
      }));
    },
    [currentUser]
  );

  const addResellerCustomer = useCallback(
    (input: { fullName: string; phone: string; email?: string; preferredNetwork: NetworkId }) => {
      if (!currentUser || currentUser.role !== 'reseller') return null;
      const now = new Date().toISOString();
      const rec: ResellerCustomer = {
        id: createUniqueId('rc'),
        resellerId: currentUser.id,
        fullName: input.fullName.trim(),
        phone: input.phone.replace(/\D/g, ''),
        email: input.email?.trim() || undefined,
        preferredNetwork: input.preferredNetwork,
        totalOrders: 0,
        totalSpent: 0,
        lastOrderAt: now,
        createdAt: now,
      };
      setState((prev) => ({
        ...prev,
        resellerCustomers: [rec, ...prev.resellerCustomers],
      }));
      return rec;
    },
    [currentUser]
  );

  const claimPendingCommissions = useCallback(() => {
    const liveUser = stateRef.current.users.find((u) => u.id === sessionUserId);
    if (!liveUser) return { ok: false, amount: 0, error: 'Not signed in.' };
    if (isAdminRole(liveUser.role)) {
      return { ok: false, amount: 0, error: 'Admin accounts do not claim referral commissions.' };
    }
    const pending = stateRef.current.commissions.filter(
      (c) =>
        c.userId === liveUser.id &&
        c.status === 'Pending' &&
        !claimedCommissionIdsRef.current.has(c.id)
    );
    const total = pending.reduce((sum, c) => sum + c.amount, 0);
    if (total <= 0) {
      return { ok: false, amount: 0, error: 'No pending demo commissions available to claim.' };
    }

    // Synchronous idempotency lock preventing duplicate payouts on rapid double-click
    const claimingIds = new Set(pending.map((c) => c.id));
    claimingIds.forEach((id) => claimedCommissionIdsRef.current.add(id));

    const now = new Date().toISOString();
    const ref = generateReference('COM');
    const newBalance = Math.round((liveUser.walletBalance + total) * 100) / 100;

    const activity: WalletActivity = {
      id: createUniqueId('wa'),
      reference: ref,
      userId: liveUser.id,
      type: 'Credit',
      method: 'Commission',
      amount: total,
      balanceAfter: newBalance,
      status: 'Successful',
      description: 'Simulated referral & reseller commission payout to wallet',
      createdAt: now,
      isDemo: true,
    };

    const tx: Transaction = {
      id: createUniqueId('tx'),
      reference: ref,
      userId: liveUser.id,
      userName: liveUser.fullName,
      userRole: liveUser.role,
      service: 'Commission Payout',
      provider: 'Referral Program',
      recipient: liveUser.email,
      planName: `Commission Payout (${pending.length} item${pending.length > 1 ? 's' : ''})`,
      amount: total,
      fee: 0,
      totalCost: total,
      status: 'Successful',
      createdAt: now,
      isDemo: true,
    };

    setState((prev) => {
      const next: DemoDatabaseState = {
        ...prev,
        users: prev.users.map((u) =>
          u.id === liveUser.id ? { ...u, walletBalance: newBalance } : u
        ),
        commissions: prev.commissions.map((c) =>
          claimingIds.has(c.id) ? { ...c, status: 'Paid' } : c
        ),
        walletActivities: [activity, ...prev.walletActivities],
        transactions: [tx, ...prev.transactions],
      };
      stateRef.current = next;
      return next;
    });

    return { ok: true, amount: total };
  }, [sessionUserId]);

  const adminUpdateTransactionStatus = useCallback(
    (txId: string, status: TransactionStatus, reason: string) => {
      if (!isAdminRole(currentUser?.role)) return;
      setState((prev) => {
        const tx = prev.transactions.find((t) => t.id === txId);
        if (!tx) return prev;
        const shouldRefund = status === 'Reversed' && tx.status !== 'Reversed' && tx.status !== 'Failed';
        let updatedUsers = prev.users;
        let updatedActivities = prev.walletActivities;

        if (shouldRefund) {
          const targetUser = prev.users.find((u) => u.id === tx.userId);
          if (targetUser) {
            const newBalance = Math.round((targetUser.walletBalance + tx.totalCost) * 100) / 100;
            updatedUsers = prev.users.map((u) =>
              u.id === tx.userId ? { ...u, walletBalance: newBalance } : u
            );
            updatedActivities = [
              {
                id: createUniqueId('wa'),
                reference: tx.reference,
                userId: tx.userId,
                type: 'Credit',
                method: 'Reversal',
                amount: tx.totalCost,
                balanceAfter: newBalance,
                status: 'Reversed',
                description: `Admin reversal: ${reason}`,
                createdAt: new Date().toISOString(),
                isDemo: true,
              },
              ...prev.walletActivities,
            ];
          }
        }

        const next: DemoDatabaseState = {
          ...prev,
          users: updatedUsers,
          walletActivities: updatedActivities,
          transactions: prev.transactions.map((t) =>
            t.id === txId
              ? { ...t, status, metadata: { ...t.metadata, adminNote: reason } }
              : t
          ),
          auditLogs: appendAuditLog(
            prev,
            `Transaction Marked ${status}`,
            `${tx.reference} (${tx.userName})`,
            reason,
            tx.totalCost
          ),
        };
        stateRef.current = next;
        return next;
      });
    },
    [currentUser?.role, appendAuditLog]
  );

  const adminAdjustWallet = useCallback(
    (userId: string, type: 'Credit' | 'Debit', amount: number, reason: string) => {
      if (!isAdminRole(currentUser?.role)) {
        return { ok: false, error: 'Administrator privileges required.' };
      }
      if (!Number.isFinite(amount) || amount <= 0) {
        return { ok: false, error: 'Adjustment amount must be greater than zero.' };
      }
      if (reason.trim().length < 8) {
        return { ok: false, error: 'A clear audit reason (min. 8 characters) is required.' };
      }
      const targetUser = stateRef.current.users.find((u) => u.id === userId);
      if (!targetUser) return { ok: false, error: 'User not found.' };
      if (type === 'Debit' && targetUser.walletBalance < amount) {
        return { ok: false, error: 'Debit exceeds current user demo wallet balance.' };
      }

      const newBalance =
        type === 'Credit'
          ? Math.round((targetUser.walletBalance + amount) * 100) / 100
          : Math.round((targetUser.walletBalance - amount) * 100) / 100;
      const ref = generateReference('ADJ');
      const now = new Date().toISOString();

      setState((prev) => {
        const next: DemoDatabaseState = {
          ...prev,
          users: prev.users.map((u) =>
            u.id === userId ? { ...u, walletBalance: newBalance } : u
          ),
          walletActivities: [
            {
              id: createUniqueId('wa'),
              reference: ref,
              userId,
              type,
              method: 'Admin Adjustment',
              amount,
              balanceAfter: newBalance,
              status: 'Successful',
              description: `Admin ${type}: ${reason.trim()}`,
              createdAt: now,
              isDemo: true,
            },
            ...prev.walletActivities,
          ],
          auditLogs: appendAuditLog(
            prev,
            `Wallet ${type} Adjustment`,
            `${targetUser.fullName} (${targetUser.email})`,
            reason.trim(),
            amount
          ),
        };
        stateRef.current = next;
        return next;
      });

      return { ok: true };
    },
    [currentUser?.role, appendAuditLog]
  );

  const adminUpdateUserStatus = useCallback(
    (userId: string, status: AccountStatus, reason: string) => {
      if (!isAdminRole(currentUser?.role)) return;
      setState((prev) => {
        const target = prev.users.find((u) => u.id === userId);
        if (!target) return prev;
        return {
          ...prev,
          users: prev.users.map((u) => (u.id === userId ? { ...u, status } : u)),
          auditLogs: appendAuditLog(
            prev,
            `Account Status -> ${status}`,
            `${target.fullName} (${target.role})`,
            reason
          ),
        };
      });
    },
    [currentUser?.role, appendAuditLog]
  );

  const adminUpdateResellerLevel = useCallback(
    (userId: string, level: ResellerLevel, reason: string) => {
      if (!isAdminRole(currentUser?.role)) return;
      setState((prev) => {
        const target = prev.users.find((u) => u.id === userId);
        if (!target) return prev;
        return {
          ...prev,
          users: prev.users.map((u) => (u.id === userId ? { ...u, resellerLevel: level } : u)),
          auditLogs: appendAuditLog(
            prev,
            `Reseller Tier -> ${level}`,
            `${target.fullName} (${target.businessName || target.email})`,
            reason
          ),
        };
      });
    },
    [currentUser?.role, appendAuditLog]
  );

  const adminReviewDeposit = useCallback(
    (depositId: string, decision: 'Approved' | 'Rejected', reason: string) => {
      if (!isAdminRole(currentUser?.role)) return;
      setState((prev) => {
        const dep = prev.deposits.find((d) => d.id === depositId);
        if (!dep || dep.status !== 'Pending') return prev;
        let users = prev.users;
        let walletActivities = prev.walletActivities;

        if (decision === 'Approved') {
          const user = prev.users.find((u) => u.id === dep.userId);
          if (user) {
            const newBal = Math.round((user.walletBalance + dep.amount) * 100) / 100;
            users = prev.users.map((u) =>
              u.id === dep.userId
                ? { ...u, walletBalance: newBal, totalDeposits: u.totalDeposits + dep.amount }
                : u
            );
            walletActivities = [
              {
                id: createUniqueId('wa'),
                reference: dep.reference,
                userId: dep.userId,
                type: 'Credit',
                method: dep.method === 'Paystack' ? 'Paystack (Demo)' : 'Bank Transfer (Demo)',
                amount: dep.amount,
                balanceAfter: newBal,
                status: 'Successful',
                description: `Admin approved demo deposit: ${reason}`,
                createdAt: new Date().toISOString(),
                isDemo: true,
              },
              ...prev.walletActivities,
            ];
          }
        }

        const next: DemoDatabaseState = {
          ...prev,
          users,
          walletActivities,
          deposits: prev.deposits.map((d) =>
            d.id === depositId ? { ...d, status: decision, note: reason } : d
          ),
          auditLogs: appendAuditLog(
            prev,
            `Deposit ${decision}`,
            `${dep.reference} (${dep.userName})`,
            reason,
            dep.amount
          ),
        };
        stateRef.current = next;
        return next;
      });
    },
    [currentUser?.role, appendAuditLog]
  );

  const adminReviewWithdrawal = useCallback(
    (withdrawalId: string, decision: 'Approved' | 'Rejected', reason: string) => {
      if (!isAdminRole(currentUser?.role)) {
        return { ok: false, error: 'Administrator privileges required.' };
      }
      const wd = stateRef.current.withdrawals.find((w) => w.id === withdrawalId);
      if (!wd || wd.status !== 'Pending') {
        return { ok: false, error: 'Withdrawal request is no longer pending.' };
      }
      const targetUser = stateRef.current.users.find((u) => u.id === wd.userId);
      if (decision === 'Approved' && targetUser && targetUser.walletBalance < wd.amount) {
        return {
          ok: false,
          error: `Insufficient demo wallet balance for ${wd.userName} to settle this withdrawal.`,
        };
      }

      setState((prev) => {
        let users = prev.users;
        let walletActivities = prev.walletActivities;

        if (decision === 'Approved' && targetUser) {
          const liveTarget = prev.users.find((u) => u.id === wd.userId);
          if (liveTarget && liveTarget.walletBalance >= wd.amount) {
            const newBal = Math.round((liveTarget.walletBalance - wd.amount) * 100) / 100;
            users = prev.users.map((u) =>
              u.id === wd.userId ? { ...u, walletBalance: newBal } : u
            );
            walletActivities = [
              {
                id: createUniqueId('wa'),
                reference: wd.reference,
                userId: wd.userId,
                type: 'Debit',
                method: 'Admin Adjustment',
                amount: wd.amount,
                balanceAfter: newBal,
                status: 'Successful',
                description: `Approved demo withdrawal to ${wd.bankName} (${wd.accountNumber})`,
                createdAt: new Date().toISOString(),
                isDemo: true,
              },
              ...prev.walletActivities,
            ];
          }
        }

        const next: DemoDatabaseState = {
          ...prev,
          users,
          walletActivities,
          withdrawals: prev.withdrawals.map((w) =>
            w.id === withdrawalId ? { ...w, status: decision } : w
          ),
          auditLogs: appendAuditLog(
            prev,
            `Withdrawal ${decision}`,
            `${wd.reference} (${wd.userName})`,
            reason,
            wd.amount
          ),
        };
        stateRef.current = next;
        return next;
      });
      return { ok: true };
    },
    [currentUser?.role, appendAuditLog]
  );

  const adminUpdateDataPlan = useCallback(
    (planId: string, patch: Partial<DataPlan>, reason: string) => {
      if (!isAdminRole(currentUser?.role)) return;
      setState((prev) => {
        const plan = prev.dataPlans.find((p) => p.id === planId);
        if (!plan) return prev;
        return {
          ...prev,
          dataPlans: prev.dataPlans.map((p) => (p.id === planId ? { ...p, ...patch } : p)),
          auditLogs: appendAuditLog(prev, 'Data Plan Updated', plan.name, reason, patch.customerPrice),
        };
      });
    },
    [currentUser?.role, appendAuditLog]
  );

  const adminUpdateServiceProvider = useCallback(
    (providerId: string, status: ServiceProviderConfig['status'], reason: string) => {
      if (!isAdminRole(currentUser?.role)) return;
      setState((prev) => {
        const sp = prev.serviceProviders.find((s) => s.id === providerId);
        if (!sp) return prev;
        return {
          ...prev,
          serviceProviders: prev.serviceProviders.map((s) =>
            s.id === providerId ? { ...s, status } : s
          ),
          auditLogs: appendAuditLog(prev, `Provider Status -> ${status}`, sp.name, reason),
        };
      });
    },
    [currentUser?.role, appendAuditLog]
  );

  const adminUpdatePlatformSettings = useCallback(
    (patch: Partial<PlatformSettings>, reason: string) => {
      if (!isAdminRole(currentUser?.role)) return;
      setState((prev) => ({
        ...prev,
        settings: { ...prev.settings, ...patch },
        auditLogs: appendAuditLog(prev, 'Platform Settings Updated', 'Global Configuration', reason),
      }));
    },
    [currentUser?.role, appendAuditLog]
  );

  const isLiveSession = Boolean(
    integrationConfig.laravelApiConfigured &&
      hasLiveToken &&
      currentUser &&
      !isDemoAccountId(currentUser.id)
  );

  const value = useMemo<AppStateContextValue>(
    () => ({
      state,
      currentUser,
      isAuthenticated: Boolean(currentUser),
      restoringSession,
      isLiveSession,
      loginWithIdentifier,
      loginAsDemoPersona,
      loginWithGoogleIdToken,
      loginWithLaravel,
      registerWithLaravel,
      registerDemoUser,
      verifyCurrentUserEmail,
      completeCurrentUserKyc,
      logout,
      resetDemoData,
      refreshLaravelWalletBalance,
      syncLaravelWalletBalanceKobo,
      executeSimulatedPurchase,
      simulateWalletFunding,
      updateUserProfile,
      saveUserProfile,
      saveUserGender,
      revokeSession,
      createSupportTicket,
      replyToTicket,
      addResellerCustomer,
      claimPendingCommissions,
      adminUpdateTransactionStatus,
      adminAdjustWallet,
      adminUpdateUserStatus,
      adminUpdateResellerLevel,
      adminReviewDeposit,
      adminReviewWithdrawal,
      adminUpdateDataPlan,
      adminUpdateServiceProvider,
      adminUpdatePlatformSettings,
    }),
    [
      state,
      currentUser,
      restoringSession,
      isLiveSession,
      loginWithIdentifier,
      loginAsDemoPersona,
      loginWithGoogleIdToken,
      loginWithLaravel,
      registerWithLaravel,
      registerDemoUser,
      verifyCurrentUserEmail,
      completeCurrentUserKyc,
      logout,
      resetDemoData,
      refreshLaravelWalletBalance,
      syncLaravelWalletBalanceKobo,
      executeSimulatedPurchase,
      simulateWalletFunding,
      updateUserProfile,
      saveUserProfile,
      saveUserGender,
      revokeSession,
      createSupportTicket,
      replyToTicket,
      addResellerCustomer,
      claimPendingCommissions,
      adminUpdateTransactionStatus,
      adminAdjustWallet,
      adminUpdateUserStatus,
      adminUpdateResellerLevel,
      adminReviewDeposit,
      adminReviewWithdrawal,
      adminUpdateDataPlan,
      adminUpdateServiceProvider,
      adminUpdatePlatformSettings,
    ]
  );

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}

export function useAppState(): AppStateContextValue {
  const ctx = useContext(AppStateContext);
  if (!ctx) {
    throw new Error('useAppState must be used within AppStateProvider');
  }
  return ctx;
}
