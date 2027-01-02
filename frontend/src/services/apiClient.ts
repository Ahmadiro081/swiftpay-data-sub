/**
 * SWIFTPAY DATA SUB — PHP Laravel API Integration Boundary & HTTP Client Layer
 *
 * SECURITY ARCHITECTURE NOTE:
 * - Frontend demo stage uses browser localStorage for simulated persistence.
 * - Never store private API secrets (Paystack secret key, Laravel app keys,
 *   database credentials, or VTU provider tokens) in VITE_* variables or frontend code.
 * - In production, authentication, wallet balance updates, Paystack webhook
 *   verification, and VTU order fulfillment MUST run server-side on the PHP Laravel
 *   backend backed by MySQL/MariaDB with atomic database transactions.
 */

import { HTTP_IDEMPOTENCY_HEADER, LARAVEL_API_ROUTES } from '../../../shared/constants/api';

export { HTTP_IDEMPOTENCY_HEADER, LARAVEL_API_ROUTES };

export interface IntegrationConfig {
  mode: 'demo' | 'production';
  laravelApiConfigured: boolean;
  paystackConfigured: boolean;
  googleAuthConfigured: boolean;
  sanctumStateful: boolean;
}

export const integrationConfig: IntegrationConfig = {
  mode: (import.meta.env.VITE_APP_ENV as 'demo' | 'production') || 'production',
  laravelApiConfigured: Boolean(import.meta.env.VITE_API_BASE_URL),
  paystackConfigured: Boolean(import.meta.env.VITE_PAYSTACK_PUBLIC_KEY),
  googleAuthConfigured: Boolean(import.meta.env.VITE_GOOGLE_CLIENT_ID),
  sanctumStateful: import.meta.env.VITE_LARAVEL_SANCTUM_STATEFUL === 'true',
};

export interface ApiResult<T> {
  ok: boolean;
  data?: T;
  error?: string;
  errorData?: unknown;
  reason?: string;
  statusCode?: number;
  simulated: boolean;
}

const WEB_AUTH_TOKEN_STORAGE_KEY = 'swiftpay_web_sanctum_token';

export function getStoredWebAuthToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage.getItem(WEB_AUTH_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredWebAuthToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (token && token.trim()) {
      window.sessionStorage.setItem(WEB_AUTH_TOKEN_STORAGE_KEY, token.trim());
    } else {
      window.sessionStorage.removeItem(WEB_AUTH_TOKEN_STORAGE_KEY);
      webGetCache.clear();
    }
  } catch {
    // Ignore storage errors in restricted browsing modes
  }
}

const webGetCache = new Map<string, { expiresAt: number; result: ApiResult<unknown> }>();

export function invalidateWebApiCache(prefix?: string): void {
  if (!prefix) {
    webGetCache.clear();
    return;
  }
  for (const key of webGetCache.keys()) {
    if (key.includes(prefix)) {
      webGetCache.delete(key);
    }
  }
}

export interface LaravelRequestOptions extends RequestInit {
  idempotencyKey?: string;
  bearerToken?: string;
  cacheTtlMs?: number;
  timeoutMs?: number;
}

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

/**
 * Reusable HTTP client abstraction for PHP Laravel REST API endpoints
 * (e.g. /api/v1/auth/login, /api/v1/vtu/orders/data, /api/v1/wallet/fund/paystack/initialize,
 * /api/v1/payments/paystack/verify/:ref, /api/v1/admin/audit-logs).
 */
export async function apiRequest<T>(
  endpoint: string,
  options: LaravelRequestOptions = {}
): Promise<ApiResult<T>> {
  const baseUrl = import.meta.env.VITE_API_BASE_URL;
  if (!baseUrl) {
    return {
      ok: false,
      error: 'SwiftPay Laravel API is not configured. Set VITE_API_BASE_URL in frontend/.env.local.',
      simulated: false,
    };
  }

  const normalizedBase = baseUrl.replace(/\/+$/, '');
  const normalizedPath = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const { idempotencyKey, bearerToken, cacheTtlMs, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS, ...fetchOptions } = options;
  const activeToken = bearerToken ?? getStoredWebAuthToken();
  const method = (fetchOptions.method ?? 'GET').toUpperCase();
  const cacheKey = `${activeToken ? activeToken.slice(-12) : 'anon'}:${normalizedPath}`;

  if (method === 'GET' && cacheTtlMs && cacheTtlMs > 0) {
    const cached = webGetCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.result as ApiResult<T>;
    }
  }

  const timeoutController = timeoutMs > 0 ? new AbortController() : null;
  const originalSignal = fetchOptions.signal;
  const abortFromCaller = () => timeoutController?.abort();
  if (timeoutController && originalSignal) {
    if (originalSignal.aborted) {
      timeoutController.abort();
    } else {
      originalSignal.addEventListener('abort', abortFromCaller, { once: true });
    }
  }
  const timeoutId = timeoutController
    ? setTimeout(() => timeoutController.abort(), timeoutMs)
    : undefined;

  const isFormData = typeof FormData !== 'undefined' && fetchOptions.body instanceof FormData;

  try {
    const response = await fetch(`${normalizedBase}${normalizedPath}`, {
      credentials: integrationConfig.sanctumStateful ? 'include' : 'same-origin',
      ...fetchOptions,
      ...(timeoutController ? { signal: timeoutController.signal } : {}),
      headers: {
        Accept: 'application/json',
        ...(!isFormData ? { 'Content-Type': 'application/json' } : {}),
        'X-Requested-With': 'XMLHttpRequest',
        ...(activeToken ? { Authorization: `Bearer ${activeToken}` } : {}),
        ...(idempotencyKey ? { [HTTP_IDEMPOTENCY_HEADER]: idempotencyKey } : {}),
        ...(fetchOptions.headers || {}),
      },
    });

    const rawText = await response.text();
    let parsedBody: unknown = null;
    if (rawText) {
      try {
        parsedBody = JSON.parse(rawText);
      } catch {
        parsedBody = null;
      }
    }

    if (!response.ok) {
      let errorMessage = `Request failed with status ${response.status}`;
      let errorData: unknown = undefined;
      let reason: string | undefined = undefined;

      if (parsedBody && typeof parsedBody === 'object') {
        const errBody = parsedBody as {
          message?: string;
          reason?: string;
          data?: unknown;
          errors?: Record<string, string[] | string>;
        };
        if ('data' in errBody) errorData = errBody.data;
        if (typeof errBody.reason === 'string') reason = errBody.reason;
        if (errBody.errors && typeof errBody.errors === 'object') {
          const firstFieldErrors = Object.values(errBody.errors)[0];
          const firstMsg = Array.isArray(firstFieldErrors) ? firstFieldErrors[0] : firstFieldErrors;
          if (firstMsg) {
            errorMessage = firstMsg;
          } else if (errBody.message) {
            errorMessage = errBody.message;
          }
        } else if (errBody.message) {
          errorMessage = errBody.message;
        }
      } else if (rawText.trim()) {
        errorMessage = rawText.trim().slice(0, 240);
      }

      return {
        ok: false,
        error: errorMessage,
        errorData,
        reason,
        statusCode: response.status,
        simulated: false,
      };
    }

    const data = (parsedBody ?? {}) as T;
    const result: ApiResult<T> = { ok: true, data, statusCode: response.status, simulated: false };
    if (method === 'GET' && cacheTtlMs && cacheTtlMs > 0) {
      webGetCache.set(cacheKey, {
        expiresAt: Date.now() + cacheTtlMs,
        result: result as ApiResult<unknown>,
      });
    }
    return result;
  } catch (err) {
    const timedOut = timeoutController?.signal.aborted && !originalSignal?.aborted;
    return {
      ok: false,
      error: timedOut
        ? `Request timed out after ${Math.round(timeoutMs / 1000)}s. Please try again.`
        : err instanceof Error
          ? err.message
          : 'Network error',
      simulated: false,
    };
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    if (timeoutController && originalSignal) {
      originalSignal.removeEventListener('abort', abortFromCaller);
    }
  }
}

export const DEMO_STORAGE_KEYS = {
  STATE: 'dds_demo_state_v1',
  SESSION_USER_ID: 'dds_demo_session_user_id_v1',
} as const;

export const PRODUCTION_INTEGRATION_BOUNDARIES = [
  {
    name: 'Laravel Sanctum / Token Auth',
    layer: 'Identity & Role Authorization',
    status: 'Boundary Ready (Demo Auth Active)',
    requirement:
      'Replace local demo session with POST /api/v1/auth/login and server-enforced Laravel policy & middleware roles.',
  },
  {
    name: 'MySQL / MariaDB Atomic Ledger',
    layer: 'Wallets, Deposits & Audit Trail',
    status: 'Boundary Ready (Local State Active)',
    requirement:
      'Execute all wallet credits, debits, reversals, and admin adjustments inside DB::transaction() with row locking (lockForUpdate).',
  },
  {
    name: 'Paystack Payment Verification',
    layer: 'Wallet Funding & Webhooks',
    status: 'Simulated Checkout Active',
    requirement:
      'Initialize Paystack transactions via Laravel backend and verify HMAC SHA-512 webhook signatures before crediting wallets.',
  },
  {
    name: 'Nigerian VTU Provider APIs',
    layer: 'MTN / Airtel / Glo / 9mobile Fulfillment',
    status: 'Simulated Delivery Active',
    requirement:
      'Dispatch orders from Laravel queued jobs with idempotency keys, provider status reconciliation, and automatic refund on failure.',
  },
];
