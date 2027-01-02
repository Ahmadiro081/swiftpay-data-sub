import {
  resolveNotificationPayload,
  type NotificationType,
  type ResolvedNotification,
} from '../../../shared/constants/notifications';
import { sanitizeUserError } from '../components/common/StateFeedback';

export interface NotificationItem extends ResolvedNotification {
  id: string;
}

export interface NotifyOptions {
  title?: string;
  description?: string;
  duration?: number;
}

type Listener = (items: NotificationItem[]) => void;

let queue: NotificationItem[] = [];
let seq = 0;
const listeners = new Set<Listener>();

function emit() {
  const snapshot = [...queue];
  listeners.forEach((listener) => listener(snapshot));
}

function enqueue(type: NotificationType, message: string, options?: NotifyOptions): string {
  const rawMessage = options?.description ? `${message} ${options.description}`.trim() : message;
  const safeMessage =
    type === 'error'
      ? sanitizeUserError(rawMessage, 'Action could not be completed. Please try again.')
      : rawMessage;
  const resolved = resolveNotificationPayload(
    type,
    safeMessage,
    options?.title,
    options?.duration ?? 4000
  );

  const id = `dds-notif-${Date.now()}-${++seq}`;

  // Avoid queuing consecutive identical messages back-to-back.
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

export function dismissNotification(id?: string): void {
  if (!id) {
    queue = queue.slice(1);
  } else {
    queue = queue.filter((item) => item.id !== id);
  }
  emit();
}

export function subscribeNotifications(listener: Listener): () => void {
  listeners.add(listener);
  listener([...queue]);
  return () => {
    listeners.delete(listener);
  };
}

export const notify = {
  success: (message: string, options?: NotifyOptions) => enqueue('success', message, options),
  error: (message: string, options?: NotifyOptions) => enqueue('error', message, options),
  warning: (message: string, options?: NotifyOptions) => enqueue('warning', message, options),
  info: (message: string, options?: NotifyOptions) => enqueue('info', message, options),
  dismiss: (id?: string) => dismissNotification(id),
};

type ToastCallable = ((message: string, options?: NotifyOptions) => string) & {
  success: (message: string, options?: NotifyOptions) => string;
  error: (message: string, options?: NotifyOptions) => string;
  warning: (message: string, options?: NotifyOptions) => string;
  info: (message: string, options?: NotifyOptions) => string;
  message: (message: string, options?: NotifyOptions) => string;
  dismiss: (id?: string) => void;
};

export const toast: ToastCallable = Object.assign(
  (message: string, options?: NotifyOptions) => enqueue('info', message, options),
  {
    success: notify.success,
    error: notify.error,
    warning: notify.warning,
    info: notify.info,
    message: notify.info,
    dismiss: notify.dismiss,
  }
);
