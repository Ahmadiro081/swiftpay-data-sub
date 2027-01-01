import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { LARAVEL_API_ROUTES } from '../../../shared/constants/api';
import { mobileApiRequest } from './mobileApiClient';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

let lastRegisteredExpoPushToken: string | null = null;
const presentedNotificationIds = new Set<string>();
let syncInFlight = false;

const SHADE_STORE_PREFIX = 'swiftpay_shade_notifs_';
const MAX_STORED_SHADE_IDS = 80;

function sanitizeStoreKey(userId: string): string {
  return `${SHADE_STORE_PREFIX}${userId.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
}

async function loadPresentedIds(userId: string): Promise<Set<string>> {
  const merged = new Set<string>(presentedNotificationIds);
  try {
    const raw = await SecureStore.getItemAsync(sanitizeStoreKey(userId));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const id of parsed) {
          if (typeof id === 'string' && id.trim()) {
            merged.add(id);
            presentedNotificationIds.add(id);
          }
        }
      }
    }
  } catch {
    // Ignore SecureStore read failures; in-memory set still protects this session.
  }
  return merged;
}

async function savePresentedIds(userId: string, ids: Set<string>): Promise<void> {
  try {
    const trimmed = Array.from(ids).slice(-MAX_STORED_SHADE_IDS);
    await SecureStore.setItemAsync(sanitizeStoreKey(userId), JSON.stringify(trimmed));
  } catch {
    // Best-effort persistence.
  }
}

// Track remote push notifications that arrive while the app is running so we don't duplicate them.
Notifications.addNotificationReceivedListener((notification) => {
  const notifId = notification.request.content.data?.notification_id;
  if (typeof notifId === 'string' && notifId.trim()) {
    presentedNotificationIds.add(notifId.trim());
  }
});

async function ensureAndroidChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync('swiftpay_default', {
    name: 'SwiftPay Alerts & Announcements',
    importance: Notifications.AndroidImportance.MAX,
    vibrationPattern: [0, 250, 150, 250],
    lightColor: '#2474E8',
    sound: 'default',
    showBadge: true,
    enableVibrate: true,
    enableLights: true,
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });
}

export async function registerDevicePushTokenWithLaravel(): Promise<{
  registered: boolean;
  reason?: string;
}> {
  try {
    await ensureAndroidChannel();

    const existing = await Notifications.getPermissionsAsync();
    let finalStatus = existing.status;
    if (finalStatus !== 'granted') {
      const requested = await Notifications.requestPermissionsAsync();
      finalStatus = requested.status;
    }

    if (finalStatus !== 'granted') {
      return { registered: false, reason: 'notification_permission_denied' };
    }

    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ??
      (Constants as unknown as { easConfig?: { projectId?: string } }).easConfig?.projectId;

    const tokenResult = projectId
      ? await Notifications.getExpoPushTokenAsync({ projectId })
      : await Notifications.getExpoPushTokenAsync();

    const expoPushToken = tokenResult?.data?.trim();
    if (!expoPushToken) {
      return { registered: false, reason: 'push_token_unavailable' };
    }

    const res = await mobileApiRequest<Record<string, unknown>>(
      LARAVEL_API_ROUTES.NOTIFICATIONS.PUSH_TOKEN,
      {
        method: 'POST',
        body: JSON.stringify({
          expo_push_token: expoPushToken,
          platform: Platform.OS === 'ios' ? 'ios' : 'android',
          device_name: `${Platform.OS.toUpperCase()} Device`,
        }),
      }
    );

    if (!res.success) {
      return { registered: false, reason: res.message || 'push_token_registration_failed' };
    }

    lastRegisteredExpoPushToken = expoPushToken;
    return { registered: true };
  } catch {
    // Gracefully skip in Expo Go / emulators without Google Play Services or EAS projectId.
    return { registered: false, reason: 'push_setup_unavailable' };
  }
}

export async function unregisterDevicePushTokenWithLaravel(): Promise<void> {
  if (!lastRegisteredExpoPushToken) return;
  const token = lastRegisteredExpoPushToken;
  lastRegisteredExpoPushToken = null;
  try {
    await mobileApiRequest<Record<string, unknown>>(
      LARAVEL_API_ROUTES.NOTIFICATIONS.PUSH_TOKEN,
      {
        method: 'DELETE',
        body: JSON.stringify({ expo_push_token: token }),
      }
    );
  } catch {
    // Best-effort cleanup on sign-out
  }
}

interface ShadeNotificationItem {
  id: string;
  title: string;
  message: string;
  action_url?: string | null;
  read?: boolean;
}

/**
 * Surfaces newly arrived unread Laravel notifications directly in the Android
 * system notification shade so users see them when sliding down the drawer,
 * even in Expo Go or local development where remote FCM/EAS push is not yet active.
 */
export async function syncUnreadNotificationsToDeviceShade(userId: string): Promise<void> {
  if (!userId || syncInFlight) return;
  syncInFlight = true;
  try {
    await ensureAndroidChannel();
    const existing = await Notifications.getPermissionsAsync();
    let finalStatus = existing.status;
    if (finalStatus !== 'granted') {
      const requested = await Notifications.requestPermissionsAsync();
      finalStatus = requested.status;
    }
    if (finalStatus !== 'granted') return;

    const res = await mobileApiRequest<{
      notifications?: ShadeNotificationItem[];
    }>(`${LARAVEL_API_ROUTES.NOTIFICATIONS.LIST}?per_page=15`, { method: 'GET' });

    if (!res.success || !res.data?.notifications?.length) return;

    const seenIds = await loadPresentedIds(userId);
    const newlyArrived = res.data.notifications.filter(
      (n) => !n.read && typeof n.id === 'string' && n.id.trim() !== '' && !seenIds.has(n.id)
    );
    if (newlyArrived.length === 0) return;

    for (const item of newlyArrived) {
      seenIds.add(item.id);
      presentedNotificationIds.add(item.id);
      await Notifications.scheduleNotificationAsync({
        content: {
          title: item.title || 'SWIFTPAY DATA SUB',
          body: item.message || '',
          sound: 'default',
          priority: Notifications.AndroidNotificationPriority.MAX,
          data: {
            notification_id: item.id,
            action_url: item.action_url ?? null,
          },
        },
        trigger: null,
      });
    }

    await savePresentedIds(userId, seenIds);
  } catch {
    // Never interrupt app flow if notification scheduling fails.
  } finally {
    syncInFlight = false;
  }
}

export function subscribeToNotificationTap(onOpenNotifications: () => void): () => void {
  const subscription = Notifications.addNotificationResponseReceivedListener(() => {
    onOpenNotifications();
  });
  return () => subscription.remove();
}
