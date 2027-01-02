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
  navy: '#071633',
  blue: '#0B3CFF',
  cyan: '#00C2FF',
  lightBlue: '#EAF0FF',
  white: '#FFFFFF',
  background: '#F6F8FF',
  success: '#22C55E',
  error: '#EF4444',
  warning: '#F59E0B',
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
  const text = description.toLowerCase().trim();

  if (type === 'success') {
    if (text === 'copied' || text.includes('copied to clipboard') || text.endsWith('copied.')) {
      return '';
    }
    if (text.includes('welcome back') || text.includes('signed in') || text.includes('logged in')) {
      return 'Signed in';
    }
    if (text.includes('platform settings')) return 'Settings saved';
    if (text.includes('airtime')) return 'Airtime sent';
    if (text.includes('data')) return 'Data sent';
    if (text.includes('wallet') || text.includes('deposit') || text.includes('fund')) {
      return 'Wallet funded';
    }
    if (text.includes('profile') || text.includes('pin')) return 'Account updated';
    if (text.includes('saved') || text.includes('updated')) return 'Saved';
    return 'Done';
  }

  if (type === 'error') {
    if (text.includes('insufficient') || text.includes('balance')) {
      return 'Insufficient balance';
    }
    if (text.includes('payment') || text.includes('paystack') || text.includes('monnify')) {
      return 'Payment failed';
    }
    if (text.includes('network') || text.includes('reach') || text.includes('timeout')) {
      return 'Connection error';
    }
    if (text.includes('unable') || text.includes('could not')) {
      return 'Request failed';
    }
    return 'Action failed';
  }

  if (type === 'warning') {
    if (text.includes('pending') || text.includes('processing')) return 'Transaction pending';
    if (text.includes('session') || text.includes('expired')) return 'Session notice';
    if (text.includes('account') || text.includes('suspended') || text.includes('verify')) {
      return 'Account notice';
    }
    return 'Heads up';
  }

  if (text.includes('processing')) return 'Processing';
  if (text.includes('saved') || text.includes('updated')) return 'Saved';
  return 'Update';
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
