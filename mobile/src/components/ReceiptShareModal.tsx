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
  const statusColor =
    normalizedStatus === 'successful' || normalizedStatus === 'approved' || normalizedStatus === 'success'
      ? '#15803D'
      : normalizedStatus === 'pending' || normalizedStatus === 'processing'
        ? '#C2410C'
        : '#DC2626';
  const statusBg =
    normalizedStatus === 'successful' || normalizedStatus === 'approved' || normalizedStatus === 'success'
      ? '#DCFCE7'
      : normalizedStatus === 'pending' || normalizedStatus === 'processing'
        ? '#FFEDD5'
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
            <View ref={cardRef} collapsable={false} style={styles.receiptCanvas}>
              <View style={styles.receiptHero}>
                <View style={styles.brandRow}>
                  <BrandMark size={26} />
                  <View>
                    <Text style={styles.brandTitle}>{BUSINESS_IDENTITY.name}</Text>
                    <Text style={styles.brandSub}>Official Transaction Receipt</Text>
                  </View>
                </View>

                <Text style={styles.amountValue}>{formatNaira(receipt.totalNaira)}</Text>
                <View style={[styles.statusPill, { backgroundColor: statusBg }]}>
                  <Text style={[styles.statusPillText, { color: statusColor }]}>
                    {receipt.status.toUpperCase()}
                  </Text>
                </View>
              </View>

              <View style={styles.rowsContainer}>
                <ReceiptLine label="Service" value={receipt.service} />
                <ReceiptLine label="Package" value={receipt.productName} />
                {receipt.networkOrProvider ? (
                  <ReceiptLine label="Provider" value={receipt.networkOrProvider} />
                ) : null}
                <ReceiptLine label="Recipient" value={receipt.recipient} mono />
                {typeof receipt.feeNaira === 'number' && receipt.feeNaira > 0 ? (
                  <>
                    <ReceiptLine label="Amount" value={formatNaira(receipt.amountNaira)} mono />
                    <ReceiptLine label="Fee" value={formatNaira(receipt.feeNaira)} mono />
                  </>
                ) : null}
                {receipt.token ? <ReceiptLine label="Meter Token" value={receipt.token} mono /> : null}
                {receipt.pin ? <ReceiptLine label="PIN / Serial" value={receipt.pin} mono /> : null}
                <ReceiptLine label="Reference" value={receipt.reference} mono />
                <ReceiptLine label="Date" value={formattedDate} last />
              </View>

              <View style={styles.receiptFooter}>
                <Text style={styles.receiptFooterText}>
                  {BUSINESS_IDENTITY.supportEmail} · {BUSINESS_IDENTITY.supportPhone}
                </Text>
              </View>
            </View>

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
                  <Text style={styles.primaryShareText}>Share Receipt as Image</Text>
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
                  {busyMode === 'pdf' ? 'Preparing...' : 'PDF'}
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
                <Text style={[styles.secondaryBtnText, { color: colors.textPrimary }]}>Text</Text>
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
  mono,
  last,
}: {
  label: string;
  value: string;
  mono?: boolean;
  last?: boolean;
}) {
  return (
    <View style={[styles.lineRow, !last && styles.lineRowBorder]}>
      <Text style={styles.lineLabel}>{label}</Text>
      <Text style={[styles.lineValue, mono && styles.lineValueMono]} numberOfLines={2}>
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
    maxHeight: '90%',
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 24,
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
    paddingBottom: 8,
  },
  receiptCanvas: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  receiptHero: {
    backgroundColor: '#101D35',
    padding: 18,
    alignItems: 'center',
    gap: 8,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    alignSelf: 'flex-start',
    marginBottom: 6,
  },
  brandTitle: {
    fontFamily: THEME.fonts.extrabold,
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  brandSub: {
    fontFamily: THEME.fonts.regular,
    fontSize: 11,
    color: '#CBD5E1',
  },
  amountValue: {
    fontFamily: THEME.fonts.extrabold,
    fontSize: 28,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  statusPill: {
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 999,
  },
  statusPillText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 11,
    fontWeight: '700',
  },
  rowsContainer: {
    paddingHorizontal: 16,
    paddingVertical: 6,
    backgroundColor: '#FFFFFF',
  },
  lineRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
    paddingVertical: 9,
  },
  lineRowBorder: {
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  lineLabel: {
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
    color: '#64748B',
  },
  lineValue: {
    flex: 1,
    textAlign: 'right',
    fontFamily: THEME.fonts.semibold,
    fontSize: 12.5,
    fontWeight: '600',
    color: '#101D35',
  },
  lineValueMono: {
    fontFamily: THEME.fonts.mono,
    fontSize: 12,
  },
  receiptFooter: {
    backgroundColor: '#F8FAFC',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingVertical: 10,
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  receiptFooterText: {
    fontFamily: THEME.fonts.medium,
    fontSize: 11,
    color: '#64748B',
  },
  primaryShareBtn: {
    minHeight: 48,
    borderRadius: 14,
    backgroundColor: THEME.colors.electricBlue,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    ...THEME.shadows.primaryButton,
  },
  primaryShareText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  secondaryRow: {
    flexDirection: 'row',
    gap: 10,
  },
  secondaryBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  secondaryBtnText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13,
    fontWeight: '600',
  },
});
