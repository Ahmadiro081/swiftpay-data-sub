import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Info, X } from 'lucide-react';
import {
  NOTIFICATION_SPECS,
  type NotificationType,
} from '../../../shared/constants/notifications';
import {
  dismissNotification,
  subscribeNotifications,
  type NotificationItem,
} from '../services/notify';
import { cn } from '../utils/cn';

function StatusIcon({ type }: { type: NotificationType }) {
  const spec = NOTIFICATION_SPECS[type];
  const Icon =
    type === 'success'
      ? Check
      : type === 'error'
        ? X
        : type === 'warning'
          ? AlertTriangle
          : Info;

  return (
    <span
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-white"
      style={{ backgroundColor: spec.accent }}
    >
      <Icon className="h-3.5 w-3.5" strokeWidth={2.8} />
    </span>
  );
}

export function NotificationProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [visible, setVisible] = useState(false);
  const autoTimerRef = useRef<number | null>(null);
  const exitTimerRef = useRef<number | null>(null);

  const current = items[0] ?? null;

  const clearTimers = useCallback(() => {
    if (autoTimerRef.current !== null) {
      window.clearTimeout(autoTimerRef.current);
      autoTimerRef.current = null;
    }
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
  }, []);

  const handleDismiss = useCallback(
    (id: string) => {
      clearTimers();
      setVisible(false);
      exitTimerRef.current = window.setTimeout(() => {
        dismissNotification(id);
      }, 170);
    },
    [clearTimers]
  );

  useEffect(() => {
    return subscribeNotifications((nextItems) => {
      setItems(nextItems);
    });
  }, []);

  useEffect(() => {
    clearTimers();
    if (!current) {
      setVisible(false);
      return;
    }

    const frame = window.requestAnimationFrame(() => {
      setVisible(true);
    });

    const autoDuration = Math.min(current.durationMs, current.type === 'error' ? 4000 : 2500);
    autoTimerRef.current = window.setTimeout(() => {
      handleDismiss(current.id);
    }, autoDuration);

    return () => {
      window.cancelAnimationFrame(frame);
      clearTimers();
    };
  }, [current, clearTimers, handleDismiss]);

  useEffect(() => {
    if (!current) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        handleDismiss(current.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [current, handleDismiss]);

  const spec = current ? NOTIFICATION_SPECS[current.type] : null;

  return (
    <>
      {children}

      {current && spec && (
        <div
          className="pointer-events-none fixed inset-x-0 top-4 z-[100] flex justify-center px-4"
          role="status"
          aria-live={current.type === 'error' ? 'assertive' : 'polite'}
        >
          <button
            type="button"
            onClick={() => handleDismiss(current.id)}
            className={cn(
              'pointer-events-auto inline-flex max-w-[360px] items-center gap-2.5 rounded-full border bg-white py-2 pl-2.5 pr-4 text-left shadow-[0_10px_28px_rgba(16,29,53,0.14)] transition-all duration-200 cursor-pointer',
              visible ? 'scale-100 translate-y-0 opacity-100' : 'scale-95 -translate-y-2 opacity-0'
            )}
            style={{ borderColor: spec.border }}
            aria-label={current.description}
          >
            <StatusIcon type={current.type} />
            <span className="text-[13px] font-semibold leading-snug text-[#101D35] line-clamp-2">
              {current.description}
            </span>
          </button>
        </div>
      )}
    </>
  );
}
