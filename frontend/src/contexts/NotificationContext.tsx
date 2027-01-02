import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  dismissNotification,
  subscribeNotifications,
  type NotificationItem,
} from '../services/notify';
import { FeedbackHUD } from '../components/common/FeedbackHUD';
import { useDashboardTheme } from './ThemeContext';

export function NotificationProvider({ children }: { children: React.ReactNode }) {
  const { isDark } = useDashboardTheme();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [exitingId, setExitingId] = useState<string | null>(null);
  const autoTimerRef = useRef<number | null>(null);
  const exitTimerRef = useRef<number | null>(null);

  // One HUD at a time: newest replaces previous
  const current = items.length > 0 ? items[items.length - 1] : null;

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
      if (autoTimerRef.current !== null) {
        window.clearTimeout(autoTimerRef.current);
        autoTimerRef.current = null;
      }
      setExitingId(id);
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
      }
      exitTimerRef.current = window.setTimeout(() => {
        setExitingId(null);
        dismissNotification(id);
      }, 150);
    },
    []
  );

  useEffect(() => {
    return subscribeNotifications((nextItems) => {
      setItems(nextItems);
    });
  }, []);

  useEffect(() => {
    clearTimers();
    setExitingId(null);
    if (!current) return;

    const autoMs =
      current.type === 'error' || current.type === 'warning'
        ? 2200
        : current.type === 'success'
          ? 1400
          : 1600;
    autoTimerRef.current = window.setTimeout(() => {
      handleDismiss(current.id);
    }, autoMs);

    return clearTimers;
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

  const primaryMessage = current
    ? current.title && current.title.trim()
      ? current.title.trim()
      : current.description
    : '';
  const optionalSubtitle = current
    ? current.title && current.title.trim()
      ? current.description
      : undefined
    : undefined;

  return (
    <>
      {children}
      <FeedbackHUD
        visible={Boolean(current)}
        exiting={Boolean(current && exitingId === current.id)}
        variant={current?.type ?? 'info'}
        message={primaryMessage}
        subtitle={optionalSubtitle}
        isDark={isDark}
        onDismiss={() => {
          if (current) handleDismiss(current.id);
        }}
      />
    </>
  );
}
