import {
  resolveNotificationPayload,
  type NotificationType,
  type ResolvedNotification,
} from '../../../shared/constants/notifications';
import { sanitizeMobileError } from '../components/StateFeedback';

export interface MobileNotificationItem extends ResolvedNotification {
  id: string;
}

export interface MobileNotifyOptions {
  title?: string;
  description?: string;
  duration?: number;
}

type Listener = (items: MobileNotificationItem[]) => void;

let queue: MobileNotificationItem[] = [];
let seq = 0;
const listeners = new Set<Listener>();

function emit() {
  const snapshot = [...queue];
  listeners.forEach((listener) => listener(snapshot));
}

function enqueue(type: NotificationType, message: string, options?: MobileNotifyOptions): string {
  const rawMessage = options?.description ? `${message} ${options.description}`.trim() : message;
  const safeMessage =
    type === 'error'
      ? sanitizeMobileError(rawMessage, 'Action could not be completed. Please try again.')
      : rawMessage;
  const resolved = resolveNotificationPayload(
    type,
    safeMessage,
    options?.title,
    options?.duration ?? 4000
  );

  const id = `dds-mob-notif-${Date.now()}-${++seq}`;

  const latest = queue[queue.length - 1];
  if (
    latest &&
    latest.type === resolved.type &&
    latest.title === resolved.title &&
    latest.description === resolved.description
  ) {
    return latest.id;
  }

  queue = [...queue, { ...resolved, id }];
  emit();
  return id;
}

export function dismissMobileNotification(id?: string): void {
  if (!id) {
    queue = queue.slice(1);
  } else {
    queue = queue.filter((item) => item.id !== id);
  }
  emit();
}

export function subscribeMobileNotifications(listener: Listener): () => void {
  listeners.add(listener);
  listener([...queue]);
  return () => {
    listeners.delete(listener);
  };
}

export const mobileNotify = {
  success: (message: string, options?: MobileNotifyOptions) => enqueue('success', message, options),
  error: (message: string, options?: MobileNotifyOptions) => enqueue('error', message, options),
  warning: (message: string, options?: MobileNotifyOptions) => enqueue('warning', message, options),
  info: (message: string, options?: MobileNotifyOptions) => enqueue('info', message, options),
  dismiss: (id?: string) => dismissMobileNotification(id),
};
