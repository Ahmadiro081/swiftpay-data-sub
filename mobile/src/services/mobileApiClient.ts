import * as SecureStore from 'expo-secure-store';
import type { ApiResponse } from '../../../shared/types';
import { HTTP_IDEMPOTENCY_HEADER } from '../../../shared/constants/api';

const TOKEN_STORAGE_KEY = 'dds_sanctum_token_v1';

export interface MobileRequestOptions extends RequestInit {
  idempotencyKey?: string;
  bearerToken?: string;
  timeoutMs?: number;
  cacheTtlMs?: number;
}

export interface MobileApiResponse<T> extends ApiResponse<T> {
  statusCode?: number;
  errorData?: T | null;
}

export function extractLaravelErrorMessage<T>(
  payload: Partial<ApiResponse<T>> | null | undefined,
  statusCode: number
): string {
  const errors = payload?.errors;
  if (errors && typeof errors === 'object') {
    if (Array.isArray(errors)) {
      for (const item of errors) {
        if (item && typeof item.message === 'string' && item.message.trim() !== '') {
          return item.message.trim();
        }
      }
    } else {
      for (const value of Object.values(errors as Record<string, unknown>)) {
        if (Array.isArray(value)) {
          const first = value.find((m): m is string => typeof m === 'string' && m.trim() !== '');
          if (first) return first.trim();
        } else if (typeof value === 'string' && value.trim() !== '') {
          return value.trim();
        }
      }
    }
  }

  if (typeof payload?.message === 'string' && payload.message.trim() !== '') {
    return payload.message.trim();
  }

  return `HTTP ${statusCode}`;
}

export async function getStoredAuthToken(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

const mobileGetCache = new Map<string, { expiresAt: number; result: MobileApiResponse<unknown> }>();

export function invalidateMobileApiCache(prefix?: string): void {
  if (!prefix) {
    mobileGetCache.clear();
    return;
  }
  for (const key of mobileGetCache.keys()) {
    if (key.includes(prefix)) {
      mobileGetCache.delete(key);
    }
  }
}

export async function setStoredAuthToken(token: string | null): Promise<void> {
  try {
    if (token) {
      await SecureStore.setItemAsync(TOKEN_STORAGE_KEY, token);
    } else {
      await SecureStore.deleteItemAsync(TOKEN_STORAGE_KEY);
      mobileGetCache.clear();
    }
  } catch {
    // SecureStore unavailable outside native runtime
  }
}

export async function mobileApiRequest<T>(
  endpoint: string,
  options: MobileRequestOptions = {}
): Promise<MobileApiResponse<T>> {
  const baseUrl = (process.env.EXPO_PUBLIC_API_BASE_URL || '').trim();
  if (!baseUrl) {
    return {
      success: false,
      message: 'SwiftPay Laravel API URL is not configured. Set EXPO_PUBLIC_API_BASE_URL in mobile/.env.',
      data: null,
    };
  }

  const normalizedBase = baseUrl.replace(/\/+$/, '');
  const normalizedPath = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const { idempotencyKey, bearerToken, timeoutMs, cacheTtlMs, ...fetchOptions } = options;
  const token = bearerToken !== undefined ? bearerToken : await getStoredAuthToken();
  const method = (fetchOptions.method ?? 'GET').toUpperCase();
  const cacheKey = `${token ? token.slice(-12) : 'anon'}:${normalizedPath}`;

  if (method === 'GET' && cacheTtlMs && cacheTtlMs > 0) {
    const cached = mobileGetCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.result as MobileApiResponse<T>;
    }
  }
  const timeoutController = timeoutMs ? new AbortController() : null;
  const timeoutSignal = timeoutController?.signal;
  const originalSignal = fetchOptions.signal;
  const abortWithOriginalSignal = () => timeoutController?.abort();

  if (timeoutController && originalSignal) {
    if (originalSignal.aborted) {
      timeoutController.abort();
    } else {
      originalSignal.addEventListener('abort', abortWithOriginalSignal, { once: true });
    }
  }

  const timeout = timeoutMs && timeoutController
    ? setTimeout(() => timeoutController.abort(), timeoutMs)
    : undefined;

  try {
    const response = await fetch(`${normalizedBase}${normalizedPath}`, {
      ...fetchOptions,
      ...(timeoutSignal ? { signal: timeoutSignal } : {}),
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(idempotencyKey ? { [HTTP_IDEMPOTENCY_HEADER]: idempotencyKey } : {}),
        ...(fetchOptions.headers || {}),
      },
    });

    let payload: ApiResponse<T> | null = null;
    try {
      payload = (await response.json()) as ApiResponse<T>;
    } catch {
      payload = null;
    }

    if (!response.ok) {
      return {
        success: false,
        statusCode: response.status,
        message: extractLaravelErrorMessage(payload, response.status),
        data: null,
        errorData: payload?.data ?? null,
        errors: payload?.errors,
      };
    }

    if (!payload) {
      return {
        success: false,
        statusCode: response.status,
        message: 'Unexpected empty response from server.',
        data: null,
      };
    }

    const result: MobileApiResponse<T> = {
      ...payload,
      statusCode: response.status,
    };
    if (method === 'GET' && cacheTtlMs && cacheTtlMs > 0 && result.success) {
      mobileGetCache.set(cacheKey, {
        expiresAt: Date.now() + cacheTtlMs,
        result: result as MobileApiResponse<unknown>,
      });
    }
    return result;
  } catch (err) {
    return {
      success: false,
      message: timeoutSignal?.aborted
        ? `Request timed out after ${timeoutMs} ms. Check your connection and try again.`
        : err instanceof Error
        ? err.message
        : 'Network connection error',
      data: null,
    };
  } finally {
    if (timeout) clearTimeout(timeout);
    if (timeoutController && originalSignal) {
      originalSignal.removeEventListener('abort', abortWithOriginalSignal);
    }
  }
}
