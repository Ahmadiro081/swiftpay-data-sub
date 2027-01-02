import React, { useEffect, useRef } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { THEME } from '../theme/tokens';

interface MobilePinAuthorizeModalProps {
  visible: boolean;
  onClose: () => void;
  title: string;
  amountLabel: string;
  summaryText: string;
  pin: string;
  onChangePin: (next: string) => void;
  onConfirm: () => void;
  submitting: boolean;
  warning?: string | null;
}

/**
 * Compact OPay/Moniepoint-style 4-digit PIN authorization bottom sheet.
 */
export function MobilePinAuthorizeModal({
  visible,
  onClose,
  title,
  amountLabel,
  summaryText,
  pin,
  onChangePin,
  onConfirm,
  submitting,
  warning = null,
}: MobilePinAuthorizeModalProps) {
  const hiddenInputRef = useRef<TextInput | null>(null);
  const digits = pin.slice(0, 4);

  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(() => {
      hiddenInputRef.current?.focus();
    }, 150);
    return () => clearTimeout(timer);
  }, [visible]);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onShow={() => {
        setTimeout(() => hiddenInputRef.current?.focus(), 80);
      }}
      onRequestClose={() => {
        if (!submitting) onClose();
      }}
    >
      <KeyboardAvoidingView
        style={styles.modalBackdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <View style={styles.pinModalSheet}>
          <View style={styles.pinModalTopRow}>
            <Text style={styles.modalTitle}>{title}</Text>
            {!submitting ? (
              <Pressable
                onPress={() => {
                  if (!submitting) onClose();
                }}
                hitSlop={8}
                accessibilityLabel="Close PIN modal"
              >
                <Ionicons name="close" size={22} color={THEME.colors.deepNavy} />
              </Pressable>
            ) : null}
          </View>

          <View style={styles.pinAmountBlock}>
            <Text style={styles.pinAmountText}>{amountLabel}</Text>
            <View style={styles.pinSummaryPill}>
              <Text style={styles.pinSummaryText} numberOfLines={1}>
                {summaryText}
              </Text>
            </View>
          </View>

          <Text style={styles.pinPromptLabel}>Enter 4-Digit Payment PIN</Text>

          {warning ? (
            <View style={styles.warningBox}>
              <Text style={styles.warningText}>{warning}</Text>
            </View>
          ) : null}

          <Pressable
            onPress={() => hiddenInputRef.current?.focus()}
            style={styles.pinBoxRow}
          >
            <TextInput
              ref={hiddenInputRef}
              value={digits}
              onChangeText={(val) => onChangePin(val.replace(/\D/g, '').slice(0, 4))}
              keyboardType="number-pad"
              maxLength={4}
              secureTextEntry
              caretHidden
              autoFocus
              editable={!submitting}
              style={styles.pinHiddenInput}
            />
            {[0, 1, 2, 3].map((idx) => {
              const filled = idx < digits.length;
              const active = idx === digits.length && !submitting;
              return (
                <View
                  key={idx}
                  style={[
                    styles.pinDigitBox,
                    filled && styles.pinDigitBoxFilled,
                    active && styles.pinDigitBoxActive,
                  ]}
                >
                  {filled ? <View style={styles.pinDigitDot} /> : null}
                </View>
              );
            })}
          </Pressable>

          <Pressable
            disabled={submitting || !/^\d{4}$/.test(digits)}
            style={[
              styles.primaryBtn,
              (submitting || !/^\d{4}$/.test(digits)) && styles.disabledControl,
            ]}
            onPress={() => {
              if (!submitting && /^\d{4}$/.test(digits)) {
                onConfirm();
              }
            }}
          >
            {submitting ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <ActivityIndicator size="small" color="#FFFFFF" />
                <Text style={styles.primaryBtnText}>Processing...</Text>
              </View>
            ) : (
              <Text style={styles.primaryBtnText}>{`Pay ${amountLabel}`}</Text>
            )}
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'flex-end',
  },
  pinModalSheet: {
    backgroundColor: THEME.colors.white,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 24,
  },
  pinModalTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 10,
  },
  modalTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 16,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
  },
  pinAmountBlock: {
    alignItems: 'center',
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: THEME.colors.border,
    gap: 6,
  },
  pinAmountText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 26,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    color: THEME.colors.deepNavy,
  },
  pinSummaryPill: {
    backgroundColor: THEME.colors.softBlue,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 999,
    maxWidth: '100%',
  },
  pinSummaryText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 11.5,
    fontWeight: '600',
    color: THEME.colors.electricBlue,
  },
  pinPromptLabel: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    fontWeight: '600',
    color: THEME.colors.secondaryText,
    textAlign: 'center',
    marginTop: 14,
    marginBottom: 10,
  },
  pinBoxRow: {
    position: 'relative',
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 12,
    paddingVertical: 4,
  },
  pinHiddenInput: {
    position: 'absolute',
    opacity: 0.01,
    zIndex: 2,
    width: '100%',
    height: '100%',
  },
  pinDigitBox: {
    width: 56,
    height: 56,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinDigitBoxFilled: {
    borderColor: THEME.colors.deepNavy,
    backgroundColor: THEME.colors.background,
  },
  pinDigitBoxActive: {
    borderColor: THEME.colors.electricBlue,
    backgroundColor: THEME.colors.softBlue,
  },
  pinDigitDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: THEME.colors.deepNavy,
  },
  primaryBtn: {
    marginTop: 14,
    minHeight: 48,
    justifyContent: 'center',
    backgroundColor: THEME.colors.electricBlue,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
  },
  primaryBtnText: {
    fontFamily: THEME.fonts.bold,
    color: THEME.colors.white,
    fontSize: 14.5,
    fontWeight: '700',
  },
  disabledControl: {
    opacity: 0.55,
  },
  warningBox: {
    backgroundColor: THEME.colors.warningSoft,
    borderWidth: 1,
    borderColor: THEME.colors.warningBorder,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 10,
  },
  warningText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 11.5,
    fontWeight: '600',
    color: THEME.colors.warning,
    textAlign: 'center',
  },
});
