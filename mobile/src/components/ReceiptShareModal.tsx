import React, { useRef, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Sharing from 'expo-sharing';
import { captureRef } from 'react-native-view-shot';
import {
  BUSINESS_IDENTITY,
  formatNaira,
  formatShareableReceiptText,
  type ShareableReceiptInput,
} from '../../../shared/constants/vtu';
import { useAppTheme } from '../contexts/ThemeContext';
import { shareBrandedReceiptPdf } from '../services/pdfReceipt';
import { mobileNotify } from '../services/notify';
import { BrandMark, ButtonLoadingContent } from './FintechUI';
import { THEME } from '../theme/tokens';

interface ReceiptShareModalProps {
  visible: boolean;
  receipt: ShareableReceiptInput | null;
  onClose: () => void;
}

export function ReceiptShareModal({ visible, receipt, onClose }: ReceiptShareModalProps) {
  const { colors } = useAppTheme();
  const cardRef = useRef<View>(null);
  const [busyMode, setBusyMode] = useState<'image' | 'pdf' | null>(null);

  if (!receipt) return null;

  const normalizedStatus = receipt.status.trim().toLowerCase();
  const isSuccess =
    normalizedStatus === 'successful' ||
    normalizedStatus === 'approved' ||
    normalizedStatus === 'success';
  const isProcessing = normalizedStatus === 'processing';
  const isPending = normalizedStatus === 'pending' || isProcessing;
  const isFailed = !isSuccess && !isPending;

  const statusLabel = isSuccess
    ? 'Successful'
    : isProcessing
      ? 'Processing'
      : isPending
        ? 'Pending'
        : normalizedStatus === 'reversed'
          ? 'Reversed'
          : 'Failed';

  const statusColor = isSuccess
    ? '#15803D'
    : isProcessing
      ? '#0B3CFF'
      : isPending
        ? '#B45309'
        : '#DC2626';

  const statusBg = isSuccess
    ? '#DCFCE7'
    : isProcessing
      ? '#EAF0FF'
      : isPending
        ? '#FEF3C7'
        : '#FEE2E2';

  const formattedDate = (() => {
    if (!receipt.createdAt) return '—';
    const parsed = new Date(receipt.createdAt);
    if (Number.isNaN(parsed.getTime())) return receipt.createdAt;
    return parsed.toLocaleString('en-NG', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  })();

  const serviceLine = [receipt.networkOrProvider, receipt.service].filter(Boolean).join(' ');
  const footerNote = isPending
    ? 'Confirmation in progress. Keep your reference.'
    : isFailed
      ? 'Transaction did not complete. Keep this reference for support.'
      : 'Keep this reference for support.';

  const handleShareImage = async () => {
    if (busyMode) return;
    setBusyMode('image');
    try {
      const canShare = await Sharing.isAvailableAsync();
      if (!canShare || !cardRef.current) {
        await Share.share({ message: formatShareableReceiptText(receipt) });
        return;
      }
      const uri = await captureRef(cardRef, {
        format: 'png',
        quality: 1,
        result: 'tmpfile',
      });
      await Sharing.shareAsync(uri, {
        mimeType: 'image/png',
        dialogTitle: `SwiftPay Receipt - ${receipt.reference}`,
        UTI: 'public.png',
      });
    } catch {
      try {
        await Share.share({ message: formatShareableReceiptText(receipt) });
      } catch {
        mobileNotify.error('Unable to share receipt right now.');
      }
    } finally {
      setBusyMode(null);
    }
  };

  const handleSharePdf = async () => {
    if (busyMode) return;
    setBusyMode('pdf');
    try {
      await shareBrandedReceiptPdf(receipt);
    } finally {
      setBusyMode(null);
    }
  };

  const handleShareText = async () => {
    if (busyMode) return;
    try {
      await Share.share({ message: formatShareableReceiptText(receipt) });
    } catch {
      mobileNotify.error('Unable to share receipt right now.');
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <View style={styles.sheetHeader}>
            <Text style={[styles.sheetTitle, { color: colors.textPrimary }]}>Transaction Receipt</Text>
            <Pressable onPress={onClose} hitSlop={10}>
              <Ionicons name="close" size={22} color={colors.textSecondary} />
            </Pressable>
          </View>

          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollBody}>
            {/* White shareable receipt card (always white even in dark mode) */}
            <View ref={cardRef} collapsable={false} style={styles.receiptCanvas}>
              {/* Diagonal repeated watermark behind content */}
              <View pointerEvents="none" style={styles.watermarkLayer}>
                {[0, 1, 2, 3, 4].map((row) => (
                  <View key={row} style={styles.watermarkRow}>
                    <Text style={styles.watermarkText}>SwiftPay DataSub</Text>
                    <Text style={styles.watermarkText}>SwiftPay DataSub</Text>
                  </View>
                ))}
              </View>

              <View style={styles.receiptContent}>
                {/* Top Row */}
                <View style={styles.topRow}>
                  <View style={styles.brandRow}>
                    <BrandMark size={26} />
                    <Text style={styles.brandTitle}>SwiftPay DataSub</Text>
                  </View>
                  <View style={[styles.statusPill, { backgroundColor: statusBg }]}>
                    <Text style={[styles.statusPillText, { color: statusColor }]}>
                      {statusLabel}
                    </Text>
                  </View>
                </View>

                {/* Center Amount Block */}
                <View style={styles.amountBlock}>
                  <Text style={styles.amountLabel}>
                    {isFailed ? 'ORDER AMOUNT' : 'AMOUNT'}
                  </Text>
                  <Text
                    style={styles.amountValue}
                    adjustsFontSizeToFit
                    numberOfLines={1}
                  >
                    {formatNaira(receipt.totalNaira)}
                  </Text>
                  <Text style={styles.serviceLine}>{serviceLine}</Text>
                </View>

                {/* Dashed Divider with Side Notch Circles */}
                <View style={styles.dividerWrap}>
                  <View style={[styles.notchLeft, { backgroundColor: colors.surface }]} />
                  <View style={styles.dashedLine} />
                  <View style={[styles.notchRight, { backgroundColor: colors.surface }]} />
                </View>

                {/* Detail Rows */}
                <View style={styles.rowsContainer}>
                  <ReceiptLine label="Recipient" value={receipt.recipient} />
                  {receipt.networkOrProvider ? (
                    <ReceiptLine label="Network / Provider" value={receipt.networkOrProvider} />
                  ) : null}
                  {receipt.productName ? (
                    <ReceiptLine label="Plan / Package" value={receipt.productName} />
                  ) : null}
                  <ReceiptLine label="Reference" value={receipt.reference} />
                  <ReceiptLine label="Date & Time" value={formattedDate} />
                  {typeof receipt.feeNaira === 'number' && receipt.feeNaira > 0 ? (
                    <>
                      <ReceiptLine label="Fee" value={formatNaira(receipt.feeNaira)} />
                      {!isFailed ? (
                        <ReceiptLine label="Total Paid" value={formatNaira(receipt.totalNaira)} />
                      ) : null}
                    </>
                  ) : null}
                  {receipt.token ? (
                    <ReceiptLine label="Meter Token" value={receipt.token} highlight />
                  ) : null}
                  {receipt.pin ? (
                    <ReceiptLine label="PIN / Serial" value={receipt.pin} highlight />
                  ) : null}
                </View>

                {/* Footer Support Note */}
                <View style={styles.receiptFooter}>
                  <Text style={styles.receiptFooterNote}>{footerNote}</Text>
                  <Text style={styles.receiptFooterContact}>
                    {BUSINESS_IDENTITY.supportEmail} · {BUSINESS_IDENTITY.supportPhone}
                  </Text>
                </View>
              </View>
            </View>

            {/* Buttons below receipt (never inside captured image) */}
            <Pressable
              disabled={busyMode !== null}
              onPress={() => void handleShareImage()}
              style={({ pressed }) => [
                styles.primaryShareBtn,
                busyMode !== null && { opacity: 0.65 },
                pressed && { opacity: 0.85 },
              ]}
            >
              {busyMode === 'image' ? (
                <ButtonLoadingContent label="Preparing Image..." color="#FFFFFF" />
              ) : (
                <>
                  <Ionicons name="image-outline" size={18} color="#FFFFFF" />
                  <Text style={styles.primaryShareText}>Share Receipt Image</Text>
                </>
              )}
            </Pressable>

            <View style={styles.secondaryRow}>
              <Pressable
                disabled={busyMode !== null}
                onPress={() => void handleSharePdf()}
                style={({ pressed }) => [
                  styles.secondaryBtn,
                  { borderColor: colors.border, backgroundColor: colors.background },
                  pressed && { opacity: 0.82 },
                ]}
              >
                <Ionicons name="document-text-outline" size={16} color={colors.primary} />
                <Text style={[styles.secondaryBtnText, { color: colors.textPrimary }]}>
                  {busyMode === 'pdf' ? 'Preparing...' : 'Download PDF'}
                </Text>
              </Pressable>

              <Pressable
                disabled={busyMode !== null}
                onPress={() => void handleShareText()}
                style={({ pressed }) => [
                  styles.secondaryBtn,
                  { borderColor: colors.border, backgroundColor: colors.background },
                  pressed && { opacity: 0.82 },
                ]}
              >
                <Ionicons name="share-social-outline" size={16} color={colors.primary} />
                <Text style={[styles.secondaryBtnText, { color: colors.textPrimary }]}>Share Text</Text>
              </Pressable>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function ReceiptLine({
  label,
  value,
  highlight,
}: {
  label: string;
  value: string;
  highlight?: boolean;
}) {
  return (
    <View style={styles.lineRow}>
      <Text style={styles.lineLabel}>{label}</Text>
      <Text
        style={[styles.lineValue, highlight && styles.lineValueHighlight]}
        numberOfLines={2}
      >
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.58)',
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    maxHeight: '92%',
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 28,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  sheetTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 17,
    fontWeight: '700',
  },
  scrollBody: {
    gap: 12,
    paddingBottom: 10,
  },
  receiptCanvas: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 20,
    overflow: 'hidden',
    position: 'relative',
  },
  watermarkLayer: {
    position: 'absolute',
    top: -40,
    left: -60,
    right: -60,
    bottom: -40,
    zIndex: 0,
    justifyContent: 'space-around',
    transform: [{ rotate: '-24deg' }],
  },
  watermarkRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    gap: 28,
  },
  watermarkText: {
    fontFamily: THEME.fonts.extrabold,
    fontSize: 28,
    fontWeight: '800',
    color: 'rgba(11, 60, 255, 0.05)',
  },
  receiptContent: {
    position: 'relative',
    zIndex: 1,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
  },
  brandTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
    fontWeight: '700',
    color: '#071633',
  },
  statusPill: {
    paddingHorizontal: 11,
    paddingVertical: 4,
    borderRadius: 999,
  },
  statusPillText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    fontWeight: '600',
  },
  amountBlock: {
    alignItems: 'center',
    marginTop: 20,
    marginBottom: 16,
  },
  amountLabel: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.8,
    color: '#64748B',
  },
  amountValue: {
    fontFamily: THEME.fonts.extrabold,
    fontSize: 32,
    fontWeight: '800',
    color: '#071633',
    fontVariant: ['tabular-nums'],
    marginTop: 4,
  },
  serviceLine: {
    fontFamily: THEME.fonts.regular,
    fontSize: 14,
    color: '#64748B',
    marginTop: 4,
    textAlign: 'center',
  },
  dividerWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 14,
    position: 'relative',
  },
  dashedLine: {
    flex: 1,
    borderTopWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#CBD5E1',
  },
  notchLeft: {
    position: 'absolute',
    left: -30,
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  notchRight: {
    position: 'absolute',
    right: -30,
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  rowsContainer: {
    gap: 12,
    paddingVertical: 4,
  },
  lineRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
  },
  lineLabel: {
    fontFamily: THEME.fonts.regular,
    fontSize: 13,
    color: '#64748B',
  },
  lineValue: {
    flex: 1,
    textAlign: 'right',
    fontFamily: THEME.fonts.semibold,
    fontSize: 13,
    fontWeight: '600',
    color: '#071633',
    fontVariant: ['tabular-nums'],
  },
  lineValueHighlight: {
    color: '#0B3CFF',
  },
  receiptFooter: {
    marginTop: 18,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    alignItems: 'center',
    gap: 3,
  },
  receiptFooterNote: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
    color: '#64748B',
    textAlign: 'center',
  },
  receiptFooterContact: {
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
    color: '#64748B',
    textAlign: 'center',
  },
  primaryShareBtn: {
    minHeight: 48,
    borderRadius: 14,
    backgroundColor: '#0B3CFF',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryShareText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 15,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  secondaryRow: {
    flexDirection: 'row',
    gap: 10,
  },
  secondaryBtn: {
    flex: 1,
    minHeight: 48,
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  secondaryBtnText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 14,
    fontWeight: '600',
  },
});
