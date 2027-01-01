import * as SecureStore from 'expo-secure-store';
import type { NetworkId } from '../../../shared/types';

export interface MobileFavoritePlanRef {
  planId: string;
  network: NetworkId;
}

const STORAGE_KEY = 'swiftpay_favorite_plans_v1';
const VALID_NETWORKS: readonly NetworkId[] = ['MTN', 'Airtel', 'Glo', '9mobile'];

function isNetworkId(val: unknown): val is NetworkId {
  return typeof val === 'string' && VALID_NETWORKS.includes(val as NetworkId);
}

/**
 * Local-only favorite plan storage on mobile.
 * Stores ONLY planId + network (never phone, PIN, token, balance, or price).
 */
export async function getMobileFavoritePlans(): Promise<MobileFavoritePlanRef[]> {
  try {
    const raw = await SecureStore.getItemAsync(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is MobileFavoritePlanRef =>
          item !== null &&
          typeof item === 'object' &&
          typeof item.planId === 'string' &&
          item.planId.trim().length > 0 &&
          isNetworkId(item.network)
      )
      .slice(0, 20);
  } catch {
    return [];
  }
}

export async function saveMobileFavoritePlans(items: MobileFavoritePlanRef[]): Promise<void> {
  try {
    const sanitized = items
      .filter((i) => i.planId.trim().length > 0 && isNetworkId(i.network))
      .slice(0, 20)
      .map((i) => ({ planId: i.planId.trim(), network: i.network }));
    await SecureStore.setItemAsync(STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // SecureStore unavailable outside native runtime
  }
}

export function maskMobilePhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 7) return phone;
  return `${digits.slice(0, 4)}***${digits.slice(-4)}`;
}
