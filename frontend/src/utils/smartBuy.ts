import type { DataPlan, NetworkId, Transaction } from '../types';

export interface FavoritePlanRef {
  planId: string;
  network: NetworkId;
}

const FAVORITE_PLANS_KEY = 'swiftpay_favorite_plans_v1';
const ONE_TIME_PHONE_PREFILL_KEY = 'swiftpay_onetime_phone_prefill';
const VALID_NETWORKS: readonly NetworkId[] = ['MTN', 'Airtel', 'Glo', '9mobile'];

/**
 * One-time sessionStorage prefill for recipient phone so phone numbers
 * never appear in browser URL query strings or history.
 */
export function setOneTimePhonePrefill(phone: string): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = phone.trim();
    if (clean) {
      window.sessionStorage.setItem(ONE_TIME_PHONE_PREFILL_KEY, clean);
    }
  } catch {
    // Ignore storage errors in private browsing.
  }
}

export function consumeOneTimePhonePrefill(): string {
  if (typeof window === 'undefined') return '';
  try {
    const val = window.sessionStorage.getItem(ONE_TIME_PHONE_PREFILL_KEY) || '';
    if (val) {
      window.sessionStorage.removeItem(ONE_TIME_PHONE_PREFILL_KEY);
    }
    return val.trim();
  } catch {
    return '';
  }
}

function isNetworkId(val: unknown): val is NetworkId {
  return typeof val === 'string' && VALID_NETWORKS.includes(val as NetworkId);
}

/**
 * Local-only favorite plan storage.
 * Stores ONLY planId + network (never phone, PIN, token, balance, or price).
 */
export function readFavoritePlans(): FavoritePlanRef[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(FAVORITE_PLANS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is FavoritePlanRef =>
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

export function writeFavoritePlans(items: FavoritePlanRef[]): void {
  if (typeof window === 'undefined') return;
  try {
    const sanitized = items
      .filter((i) => i.planId.trim().length > 0 && isNetworkId(i.network))
      .slice(0, 20)
      .map((i) => ({ planId: i.planId.trim(), network: i.network }));
    window.localStorage.setItem(FAVORITE_PLANS_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota / private mode errors.
  }
}

export function toggleFavoritePlanRef(
  current: FavoritePlanRef[],
  planId: string,
  network: NetworkId
): FavoritePlanRef[] {
  const exists = current.some((f) => f.planId === planId);
  const next = exists
    ? current.filter((f) => f.planId !== planId)
    : [{ planId, network }, ...current].slice(0, 20);
  writeFavoritePlans(next);
  return next;
}

export function removeFavoritePlanRef(
  current: FavoritePlanRef[],
  planId: string
): FavoritePlanRef[] {
  const next = current.filter((f) => f.planId !== planId);
  writeFavoritePlans(next);
  return next;
}

export type PlanValidityBucket = 'all' | 'daily' | 'weekly' | 'monthly';

export function parseDataSizeGb(name: string, allowanceLabel?: string, fallbackSizeGb = 0): number {
  if (fallbackSizeGb > 0) return fallbackSizeGb;
  const source = `${allowanceLabel || ''} ${name || ''}`;
  const match = source.match(/(\d+(?:\.\d+)?)\s*(TB|GB|MB)/i);
  if (!match) return 0;
  const num = Number(match[1]);
  if (!Number.isFinite(num) || num <= 0) return 0;
  const unit = match[2].toUpperCase();
  if (unit === 'TB') return num * 1024;
  if (unit === 'GB') return num;
  return num / 1024;
}

export function findBestMatchingPlans(
  plans: DataPlan[],
  opts: {
    network: NetworkId;
    maxBudget: number | null;
    validity: PlanValidityBucket;
  }
): DataPlan[] {
  const filtered = plans.filter((plan) => {
    if (!plan.active || plan.network !== opts.network) return false;
    if (opts.maxBudget !== null && opts.maxBudget > 0 && plan.customerPrice > opts.maxBudget) {
      return false;
    }
    if (opts.validity !== 'all') {
      const days = plan.validityDays;
      if (!Number.isFinite(days) || days <= 0) return false;
      if (opts.validity === 'daily' && days > 2) return false;
      if (opts.validity === 'weekly' && (days < 3 || days > 14)) return false;
      if (opts.validity === 'monthly' && days < 28) return false;
    }
    return true;
  });

  return [...filtered]
    .sort((a, b) => {
      const sizeA = parseDataSizeGb(a.name, a.allowanceLabel, a.sizeGb);
      const sizeB = parseDataSizeGb(b.name, b.allowanceLabel, b.sizeGb);
      if (sizeB !== sizeA) return sizeB - sizeA;
      return a.customerPrice - b.customerPrice;
    })
    .slice(0, 3);
}

export function maskPhoneNumber(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 7) return phone;
  return `${digits.slice(0, 4)}***${digits.slice(-4)}`;
}

export interface RepeatablePurchase {
  service: 'Data' | 'Airtime';
  network: NetworkId;
  phone: string;
  maskedPhone: string;
  label: string;
  amount: number;
  planName?: string;
}

export function extractLastRepeatableTx(transactions: Transaction[]): RepeatablePurchase | null {
  for (const tx of transactions) {
    if (tx.status !== 'Successful') continue;
    if (tx.service !== 'Data' && tx.service !== 'Airtime') continue;

    const textBlob = `${tx.network || ''} ${tx.planName || ''} ${tx.provider || ''} ${tx.recipient || ''}`;
    let network: NetworkId | null = isNetworkId(tx.network) ? tx.network : null;
    if (!network) {
      const netMatch = textBlob.match(/\b(MTN|Airtel|Glo|9mobile)\b/i);
      if (netMatch) {
        const raw = netMatch[1].toLowerCase();
        network =
          raw === 'mtn'
            ? 'MTN'
            : raw === 'airtel'
              ? 'Airtel'
              : raw === 'glo'
                ? 'Glo'
                : '9mobile';
      }
    }

    const phoneSource = `${tx.recipient || ''} ${tx.planName || ''}`;
    const phoneMatch = phoneSource.match(/\b(0[789][01]\d{8})\b/);
    const phone = phoneMatch ? phoneMatch[1] : '';

    if (!network || !phone) continue;

    return {
      service: tx.service,
      network,
      phone,
      maskedPhone: maskPhoneNumber(phone),
      label: tx.service === 'Data' ? tx.planName || `${network} Data` : `${network} Airtime`,
      amount: tx.totalCost > 0 ? tx.totalCost : tx.amount,
      planName: tx.service === 'Data' ? tx.planName : undefined,
    };
  }
  return null;
}
