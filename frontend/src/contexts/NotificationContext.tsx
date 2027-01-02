import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Info, X } from 'lucide-react';
import type { NotificationType } from '../../../shared/constants/notifications';
import {
  dismissNotification,
  subscribeNotifications,
  type NotificationItem,
} from '../services/notify';

const TOAST_STYLES: Record<
  NotificationType,
  { bg: string; border: string; iconBg: string; iconColor: string; title: string }
> = {
  success: {
    bg: '#DCFCE7',
    border: '#BBF7D0',
    iconBg: '#16A34A',
    iconColor: '#FFFFFF',
    title: 'Success',
  },
  error: {
    bg: '#FEE2E2',
    border: '#FECACA',
    iconBg: '#DC2626',
    iconColor: '#FFFFFF',
    title: 'Error',
  },
  warning: {
    bg: '#FEF3C7',
    border: '#FDE68A',
    iconBg: '#F59E0B',
    iconColor: '#071633',
    title: 'Notice',
  },
  info: {
    bg: '#EAF0FF',
    border: '#BFDBFE',
    iconBg: '#0B3CFF',
    iconColor: '#FFFFFF',
    title: 'Info',
  },
};

function ToastStatusIcon({ type }: { type: NotificationType }) {
  const style = TOAST_STYLES[type];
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
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full mt-0.5"
      style={{ backgroundColor: style.iconBg, color: style.iconColor }}
    >
      <Icon className="h-3.5 w-3.5" strokeWidth={2.5} />
    </span>
  );
}

export function NotificationProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());

  const handleDismiss = useCallback((id: string) => {
    const t = timersRef.current.get(id);
    if (t !== undefined) {
      window.clearTimeout(t);
      timersRef.current.delete(id);
    }
    dismissNotification(id);
  }, []);

  useEffect(() => {
    return subscribeNotifications((nextItems) => {
      setItems(nextItems);
    });
  }, []);

  // Max 3 visible stacked toasts on web, each auto-dismissing after 4 seconds
  const visibleItems = items.slice(-3);

  useEffect(() => {
    for (const item of visibleItems) {
      if (!timersRef.current.has(item.id)) {
        const timer = window.setTimeout(() => {
          handleDismiss(item.id);
        }, 4000);
        timersRef.current.set(item.id, timer);
      }
    }
    const activeIds = new Set(visibleItems.map((i) => i.id));
    for (const [id, timer] of timersRef.current.entries()) {
      if (!activeIds.has(id)) {
        window.clearTimeout(timer);
        timersRef.current.delete(id);
      }
    }
  }, [visibleItems, handleDismiss]);

  useEffect(() => {
    if (visibleItems.length === 0) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        const latest = visibleItems[visibleItems.length - 1];
        if (latest) handleDismiss(latest.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visibleItems, handleDismiss]);

  return (
    <>
      {children}

      {visibleItems.length > 0 && (
        <div
          className="pointer-events-none fixed inset-x-4 bottom-20 sm:inset-x-auto sm:right-5 sm:bottom-5 z-[100] flex flex-col gap-2.5 sm:w-[360px]"
          aria-live="polite"
        >
          {visibleItems.map((item) => {
            const st = TOAST_STYLES[item.type];
            return (
              <div
                key={item.id}
                role={item.type === 'error' ? 'alert' : 'status'}
                className="pointer-events-auto flex items-start gap-3 rounded-[14px] border px-3.5 py-3 shadow-[0_8px_24px_rgba(7,22,51,0.12)]"
                style={{ backgroundColor: st.bg, borderColor: st.border }}
              >
                <ToastStatusIcon type={item.type} />
                <div className="min-w-0 flex-1">
                  <p className="font-sans text-[14px] font-semibold text-[#0A1633] leading-tight">
                    {item.title || st.title}
                  </p>
                  <p className="mt-0.5 font-sans text-[13px] text-[#0A1633]/85 leading-snug line-clamp-2">
                    {item.description}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleDismiss(item.id)}
                  aria-label="Close notification"
                  className="h-7 w-7 rounded-[8px] flex items-center justify-center text-[#0A1633]/70 hover:text-[#0A1633] hover:bg-black/5 shrink-0 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
