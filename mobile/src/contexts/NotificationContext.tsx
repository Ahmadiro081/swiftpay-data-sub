import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  dismissMobileNotification,
  subscribeMobileNotifications,
  type MobileNotificationItem,
} from '../services/notify';
import { FeedbackHUD } from '../components/FeedbackHUD';
import { useAppTheme } from './ThemeContext';

export function NotificationProvider({ children }: { children: React.ReactNode }) {
  const { isDark } = useAppTheme();
  const [items, setItems] = useState<MobileNotificationItem[]>([]);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // One HUD at a time: newest replaces previous
  const current = items.length > 0 ? items[items.length - 1] : null;

  const clearAutoTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const handleDismiss = useCallback(
    (id: string) => {
      clearAutoTimer();
      dismissMobileNotification(id);
    },
    [clearAutoTimer]
  );

  useEffect(() => {
    return subscribeMobileNotifications((nextItems) => {
      setItems(nextItems);
    });
  }, []);

  useEffect(() => {
    clearAutoTimer();
    if (!current) return;

    const autoMs =
      current.type === 'error' || current.type === 'warning'
        ? 2200
        : current.type === 'success'
          ? 1400
          : 1600;
    timerRef.current = setTimeout(() => {
      handleDismiss(current.id);
    }, autoMs);

    return clearAutoTimer;
  }, [current, clearAutoTimer, handleDismiss]);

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
    <View style={styles.root}>
      {children}
      <FeedbackHUD
        visible={Boolean(current)}
        variant={current?.type ?? 'info'}
        message={primaryMessage}
        subtitle={optionalSubtitle}
        isDark={isDark}
        onDismiss={() => {
          if (current) handleDismiss(current.id);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});
