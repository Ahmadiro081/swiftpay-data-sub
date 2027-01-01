import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NOTIFICATION_COLORS } from '../../../shared/constants/notifications';
import {
  closeConfirmDialog,
  subscribeConfirmDialog,
  type ConfirmDialogState,
} from '../services/confirmDialog';
import { THEME } from '../theme/tokens';

export function ConfirmDialogProvider({ children }: { children: React.ReactNode }) {
  const [dialog, setDialog] = useState<ConfirmDialogState | null>(null);
  const { width } = useWindowDimensions();
  const opacity = useRef(new Animated.Value(0)).current;
  const scale = useRef(new Animated.Value(0.92)).current;
  const closingRef = useRef(false);

  useEffect(() => {
    return subscribeConfirmDialog((nextDialog) => {
      setDialog(nextDialog);
    });
  }, []);

  useEffect(() => {
    closingRef.current = false;
    if (!dialog) {
      opacity.setValue(0);
      scale.setValue(0.92);
      return;
    }

    opacity.setValue(0);
    scale.setValue(0.92);
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 180,
        useNativeDriver: true,
      }),
      Animated.spring(scale, {
        toValue: 1,
        friction: 8,
        tension: 90,
        useNativeDriver: true,
      }),
    ]).start();
  }, [dialog, opacity, scale]);

  const dismissWith = useCallback(
    (after?: () => void | Promise<void>) => {
      if (closingRef.current) return;
      closingRef.current = true;
      Animated.parallel([
        Animated.timing(opacity, {
          toValue: 0,
          duration: 140,
          useNativeDriver: true,
        }),
        Animated.timing(scale, {
          toValue: 0.94,
          duration: 140,
          useNativeDriver: true,
        }),
      ]).start(() => {
        closingRef.current = false;
        closeConfirmDialog();
        if (after) {
          void after();
        }
      });
    },
    [opacity, scale]
  );

  const isDanger = dialog?.variant === 'danger';
  const accent = isDanger ? THEME.colors.danger : THEME.colors.primary;
  const softBg = isDanger ? THEME.colors.dangerSoft : THEME.colors.softBlue;
  const borderColor = isDanger ? THEME.colors.dangerBorder : THEME.colors.softBlueBorder;
  const badgeTextColor = isDanger ? THEME.colors.dangerDark : THEME.colors.info;
  const cardWidth = Math.min(340, Math.max(272, width - 40));

  return (
    <>
      {children}

      <Modal
        transparent
        visible={Boolean(dialog)}
        animationType="none"
        statusBarTranslucent
        onRequestClose={() => {
          if (dialog) dismissWith(dialog.onCancel);
        }}
      >
        {dialog ? (
          <SafeAreaView style={styles.safeOverlay} edges={['top', 'bottom', 'left', 'right']}>
            <Pressable
              style={styles.backdrop}
              onPress={() => dismissWith(dialog.onCancel)}
              accessibilityRole="button"
              accessibilityLabel="Cancel confirmation"
            />

            <Animated.View
              style={[
                styles.card,
                {
                  width: cardWidth,
                  borderColor,
                  opacity,
                  transform: [{ scale }],
                },
              ]}
            >
              <View style={styles.headerRow}>
                <View style={[styles.iconCircle, { backgroundColor: softBg, borderColor }]}>
                  <Text style={[styles.iconSymbol, { color: accent }]}>
                    {isDanger ? '!' : '✓'}
                  </Text>
                </View>

                <View style={styles.headerTextCol}>
                  <View style={[styles.badge, { backgroundColor: softBg }]}>
                    <View style={[styles.badgeDot, { backgroundColor: accent }]} />
                    <Text style={[styles.badgeText, { color: badgeTextColor }]}>
                      {dialog.badgeLabel || (isDanger ? 'CONFIRM ACTION' : 'CONFIRM ORDER')}
                    </Text>
                  </View>
                  <Text style={styles.title}>{dialog.title}</Text>
                </View>

                <Pressable
                  onPress={() => dismissWith(dialog.onCancel)}
                  hitSlop={10}
                  style={styles.closeBtn}
                  accessibilityRole="button"
                  accessibilityLabel="Close dialog"
                >
                  <Text style={styles.closeBtnText}>✕</Text>
                </Pressable>
              </View>

              {dialog.description ? (
                <Text style={styles.description}>{dialog.description}</Text>
              ) : null}

              {dialog.rows && dialog.rows.length > 0 ? (
                <View style={styles.summaryBox}>
                  {dialog.rows.map((row, idx) => (
                    <View
                      key={`${row.label}-${idx}`}
                      style={[
                        styles.summaryRow,
                        idx === dialog.rows!.length - 1 && styles.summaryRowLast,
                      ]}
                    >
                      <Text style={styles.summaryKey}>{row.label}</Text>
                      <Text
                        style={[
                          styles.summaryVal,
                          row.mono && styles.summaryValMono,
                        ]}
                      >
                        {row.value}
                      </Text>
                    </View>
                  ))}
                </View>
              ) : null}

              {dialog.note ? <Text style={styles.note}>{dialog.note}</Text> : null}

              <View style={styles.actionsRow}>
                <Pressable
                  style={styles.cancelBtn}
                  onPress={() => dismissWith(dialog.onCancel)}
                >
                  <Text style={styles.cancelBtnText}>{dialog.cancelLabel || 'Cancel'}</Text>
                </Pressable>
                <Pressable
                  style={[styles.confirmBtn, { backgroundColor: accent }]}
                  onPress={() => dismissWith(dialog.onConfirm)}
                >
                  <Text style={styles.confirmBtnText}>{dialog.confirmLabel || 'Confirm'}</Text>
                </Pressable>
              </View>
            </Animated.View>
          </SafeAreaView>
        ) : null}
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  safeOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(16, 29, 53, 0.42)',
  },
  card: {
    backgroundColor: NOTIFICATION_COLORS.white,
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
    shadowColor: NOTIFICATION_COLORS.navy,
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.2,
    shadowRadius: 24,
    elevation: 12,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  iconCircle: {
    width: 36,
    height: 36,
    borderRadius: 11,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconSymbol: {
    fontSize: 16,
    fontWeight: '800',
    includeFontPadding: false,
  },
  headerTextCol: {
    flex: 1,
    paddingRight: 20,
  },
  badge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  badgeDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  badgeText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  closeBtn: {
    position: 'absolute',
    right: 0,
    top: 0,
    width: 24,
    height: 24,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: NOTIFICATION_COLORS.background,
  },
  closeBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: THEME.colors.textMuted,
  },
  title: {
    marginTop: 5,
    fontFamily: THEME.fonts.bold,
    fontSize: 15,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
  },
  description: {
    marginTop: 10,
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
    color: THEME.colors.textSecondary,
    lineHeight: 17,
  },
  summaryBox: {
    marginTop: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.background,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: THEME.colors.border,
  },
  summaryRowLast: {
    borderBottomWidth: 0,
  },
  summaryKey: {
    fontFamily: THEME.fonts.medium,
    fontSize: 11,
    color: THEME.colors.textMuted,
  },
  summaryVal: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    fontWeight: '600',
    color: THEME.colors.deepNavy,
    flexShrink: 1,
    textAlign: 'right',
  },
  summaryValMono: {
    fontFamily: THEME.fonts.mono,
    fontWeight: '700',
  },
  note: {
    marginTop: 10,
    fontFamily: THEME.fonts.regular,
    fontSize: 11,
    color: THEME.colors.textMuted,
    lineHeight: 16,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  cancelBtn: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.white,
    paddingVertical: 10,
    alignItems: 'center',
  },
  cancelBtnText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    fontWeight: '600',
    color: THEME.colors.textSecondary,
  },
  confirmBtn: {
    flex: 1,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  confirmBtnText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.white,
  },
});
