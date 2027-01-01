/**
 * SWIFTPAY DATA SUB — Unified Notification Design Tokens & Taxonomy
 * Shared across React Web and React Native Android so headings,
 * colors, durations, and status badges remain consistent.
 */

export type NotificationType = 'success' | 'error' | 'warning' | 'info';

export interface NotificationThemeSpec {
  accent: string;
  softBg: string;
  border: string;
  badgeText: string;
  statusLabel: string;
}

export const NOTIFICATION_COLORS = {
  navy: '#101D35',
  blue: '#2474E8',
  lightBlue: '#EAF2FF',
  white: '#FFFFFF',
  background: '#F8FAFC',
  success: '#16A34A',
  error: '#DC2626',
  warning: '#D97706',
} as const;

export const NOTIFICATION_SPECS: Record<NotificationType, NotificationThemeSpec> = {
  success: {
    accent: NOTIFICATION_COLORS.success,
    softBg: '#DCFCE7',
    border: '#BBF7D0',
    badgeText: '#15803D',
    statusLabel: 'SUCCESS',
  },
  error: {
    accent: NOTIFICATION_COLORS.error,
    softBg: '#FEE2E2',
    border: '#FECACA',
    badgeText: '#B91C1C',
    statusLabel: 'ERROR',
  },
  warning: {
    accent: NOTIFICATION_COLORS.warning,
    softBg: '#FEF3C7',
    border: '#FDE68A',
    badgeText: '#B45309',
    statusLabel: 'NOTICE',
  },
  info: {
    accent: NOTIFICATION_COLORS.blue,
    softBg: NOTIFICATION_COLORS.lightBlue,
    border: '#BFDBFE',
    badgeText: '#1D4ED8',
    statusLabel: 'INFO',
  },
};

export interface ResolvedNotification {
  type: NotificationType;
  title: string;
  description: string;
  durationMs: number;
  statusLabel: string;
}

function sanitizeDescription(raw: string): string {
  const normalized = raw.replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return 'Action completed.';
  }
  if (normalized.length <= 220) {
    return normalized;
  }
  return `${normalized.slice(0, 217).trimEnd()}...`;
}

export function inferNotificationTitle(type: NotificationType, description: string): string {
  const text = description.toLowerCase();

  if (type === 'success') {
    if (text.includes('platform settings')) return 'Platform Settings Saved';
    if (text.includes('airtime')) return 'Airtime Purchase Successful';
    if (text.includes('data')) return 'Data Purchase Successful';
    if (text.includes('wallet') || text.includes('deposit') || text.includes('fund')) {
      return 'Wallet Funded Successfully';
    }
    if (text.includes('profile') || text.includes('pin')) return 'Profile Updated Successfully';
    return 'Operation Successful';
  }

  if (type === 'error') {
    if (text.includes('insufficient') || text.includes('balance')) {
      return 'Insufficient Wallet Balance';
    }
    if (text.includes('payment') || text.includes('paystack') || text.includes('monnify')) {
      return 'Payment Failed';
    }
    if (text.includes('network') || text.includes('reach') || text.includes('timeout')) {
      return 'Network Error';
    }
    if (text.includes('unable') || text.includes('could not')) {
      return 'Unable to Complete Request';
    }
    return 'Operation Failed';
  }

  if (type === 'warning') {
    if (text.includes('pending') || text.includes('processing')) return 'Pending Transaction';
    if (text.includes('session') || text.includes('expired')) return 'Session Expiring';
    if (text.includes('account') || text.includes('suspended') || text.includes('verify')) {
      return 'Important Account Notice';
    }
    return 'Action Requires Attention';
  }

  if (text.includes('processing')) return 'Processing Request';
  if (text.includes('saved') || text.includes('updated')) return 'Changes Saved';
  return 'New Information Available';
}

export function resolveNotificationPayload(
  type: NotificationType,
  description: string,
  explicitTitle?: string,
  durationMs?: number
): ResolvedNotification {
  const cleanDescription = sanitizeDescription(description);
  const title = explicitTitle?.trim() || inferNotificationTitle(type, cleanDescription);
  const isImportant =
    type === 'error' ||
    type === 'warning' ||
    title.includes('Purchase') ||
    title.includes('Wallet') ||
    title.includes('Platform Settings');

  return {
    type,
    title,
    description: cleanDescription,
    durationMs: durationMs ?? (isImportant ? 4600 : 3400),
    statusLabel: NOTIFICATION_SPECS[type].statusLabel,
  };
}
