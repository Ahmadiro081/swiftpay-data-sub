import React, { useMemo, useState } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import type { NetworkId, WalletTransaction } from '../../../shared/types';
import {
  formatKobo,
  formatShareableReceiptText,
  koboToNaira,
} from '../../../shared/constants/vtu';
import { shareBrandedReceiptPdf } from '../services/pdfReceipt';
import { ReceiptShareModal } from '../components/ReceiptShareModal';
import type { ShareableReceiptInput } from '../../../shared/constants/vtu';
import type { MainStackParamList } from '../navigation/AppNavigator';
import {
  type TransactionStatusFilter,
  type TransactionTypeFilter,
  filterTransactions,
  getTransactionTypeLabel,
  useMobileAuth,
} from '../contexts/AuthContext';
import { LoadingSpinner, StatusBadge } from '../components/FintechUI';
import {
  MobileEmptyState,
  MobileErrorState,
  MobileListSkeleton,
} from '../components/StateFeedback';
import { useAppTheme } from '../contexts/ThemeContext';
import { THEME } from '../theme/tokens';

const TYPE_FILTERS: readonly TransactionTypeFilter[] = [
  'All',
  'Data',
  'Airtime',
  'Funding',
  'Bills',
  'Commission',
];

const STATUS_FILTERS: readonly TransactionStatusFilter[] = [
  'All',
  'Successful',
  'Pending',
  'Failed',
  'Reversed',
];

function formatTxTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('en-NG', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getDateGroupLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Earlier';
  const now = new Date();
  const todayKey = now.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === todayKey) return 'Today';
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString('en-NG', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function getTxVisual(tx: WalletTransaction, isDark: boolean): {
  icon: keyof typeof Ionicons.glyphMap;
  bg: string;
  fg: string;
} {
  const src = (tx.source || '').toLowerCase();
  if (tx.direction === 'credit' && !src.includes('commission')) {
    return { icon: 'arrow-down-outline', bg: isDark ? '#0D332B' : '#EAF0FF', fg: '#16A34A' };
  }
  if (src.includes('data')) {
    return { icon: 'wifi', bg: isDark ? '#12295E' : '#EAF0FF', fg: '#0B3CFF' };
  }
  if (src.includes('airtime')) {
    return { icon: 'phone-portrait-outline', bg: isDark ? '#0E3342' : '#ECFEFF', fg: '#0891B2' };
  }
  if (src.includes('commission')) {
    return { icon: 'gift-outline', bg: isDark ? '#0D332B' : '#EAF0FF', fg: '#0F766E' };
  }
  return { icon: 'flash-outline', bg: isDark ? '#3B2814' : '#FEF3C7', fg: '#D97706' };
}

function getStatusColor(status: string): string {
  const s = status.toLowerCase();
  if (s === 'successful' || s === 'completed') return '#16A34A';
  if (s === 'pending' || s === 'processing') return '#EA580C';
  if (s === 'failed') return '#DC2626';
  return '#64748B';
}

function formatTxDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('en-NG', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function extractBuyAgainPrefill(tx: WalletTransaction): {
  network?: NetworkId;
  phone?: string;
} {
  const desc = tx.description || '';
  const netMatch = desc.match(/\b(MTN|Airtel|Glo|9mobile)\b/i);
  const rawNet = netMatch?.[1]?.toLowerCase();
  const network: NetworkId | undefined =
    rawNet === 'mtn'
      ? 'MTN'
      : rawNet === 'airtel'
        ? 'Airtel'
        : rawNet === 'glo'
          ? 'Glo'
          : rawNet === '9mobile'
            ? '9mobile'
            : undefined;
  const phoneMatch = desc.match(/\b(0[789][01]\d{8})\b/);
  return { network, phone: phoneMatch?.[1] };
}

export function TransactionsScreen() {
  const {
    transactions,
    isDemoMode,
    authSource,
    walletDataError,
    refreshLaravelWalletData,
  } = useMobileAuth();
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>();
  const { colors, isDark } = useAppTheme();
  const [typeFilter, setTypeFilter] = useState<TransactionTypeFilter>('All');
  const [statusFilter, setStatusFilter] = useState<TransactionStatusFilter>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  const [selectedTx, setSelectedTx] = useState<WalletTransaction | null>(null);
  const [shareReceiptData, setShareReceiptData] = useState<ShareableReceiptInput | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState('');
  const displayedError = refreshError || walletDataError;
  const isLiveSession = !isDemoMode && authSource === 'laravel';
  const isDemoSession = isDemoMode || authSource === 'demo';

  const filtered = useMemo(() => {
    const base = filterTransactions(transactions, { typeFilter, statusFilter });
    const q = searchQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter((tx) => {
      const hay = `${tx.reference || ''} ${tx.description || ''} ${tx.source || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [transactions, typeFilter, statusFilter, searchQuery]);

  const inOutTotals = useMemo(() => {
    let totalIn = 0;
    let totalOut = 0;
    for (const tx of filtered) {
      const st = (tx.status || '').toLowerCase();
      if (st !== 'successful' && st !== 'completed') continue;
      if (tx.direction === 'credit') totalIn += tx.amountKobo;
      else totalOut += tx.amountKobo;
    }
    return { totalIn, totalOut };
  }, [filtered]);

  type ListItem =
    | { kind: 'header'; key: string; label: string }
    | { kind: 'tx'; key: string; tx: WalletTransaction };

  const listItems = useMemo<ListItem[]>(() => {
    const out: ListItem[] = [];
    let lastGroup = '';
    for (const tx of filtered) {
      const group = getDateGroupLabel(tx.createdAt);
      if (group !== lastGroup) {
        out.push({ kind: 'header', key: `hdr-${group}-${tx.id}`, label: group });
        lastGroup = group;
      }
      out.push({ kind: 'tx', key: tx.id, tx });
    }
    return out;
  }, [filtered]);

  const handleRefresh = async () => {
    setRefreshError('');
    if (!isLiveSession) return;
    setRefreshing(true);
    try {
      const result = await refreshLaravelWalletData();
      if (!result.ok) {
        setRefreshError(result.error || 'Could not load wallet transactions.');
      }
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View
        style={[
          styles.opayTopBar,
          { backgroundColor: colors.surface, borderBottomColor: colors.border },
        ]}
      >
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            height: 44,
            borderRadius: 14,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.background,
            paddingHorizontal: 12,
            marginBottom: 8,
            gap: 8,
          }}
        >
          <Ionicons name="search-outline" size={16} color={colors.textSecondary} />
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Search reference, phone, network"
            placeholderTextColor={colors.textSecondary}
            style={{
              flex: 1,
              fontFamily: THEME.fonts.regular,
              fontSize: 14,
              color: colors.textPrimary,
              paddingVertical: 0,
            }}
          />
          {searchQuery ? (
            <Pressable onPress={() => setSearchQuery('')} hitSlop={8} accessibilityLabel="Clear search">
              <Ionicons name="close-circle" size={16} color={colors.textSecondary} />
            </Pressable>
          ) : null}
        </View>

        <View style={styles.opayFilterBar}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterRow}
            style={{ flex: 1 }}
          >
            {TYPE_FILTERS.map((item) => (
              <Pressable
                key={item}
                onPress={() => setTypeFilter(item)}
                style={[
                  styles.chip,
                  { backgroundColor: colors.background, borderColor: colors.border },
                  typeFilter === item && styles.chipActive,
                ]}
              >
                <Text style={[styles.chipText, typeFilter === item && styles.chipTextActive]}>
                  {item}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
          <Pressable
            onPress={() => setStatusMenuOpen(true)}
            style={[
              styles.statusPillBtn,
              { backgroundColor: colors.background, borderColor: colors.border },
              statusFilter !== 'All' && styles.chipActive,
            ]}
          >
            <Text
              style={[
                styles.chipText,
                statusFilter !== 'All' && styles.chipTextActive,
              ]}
            >
              {statusFilter === 'All' ? 'Status' : statusFilter}
            </Text>
            <Ionicons
              name="chevron-down"
              size={12}
              color={statusFilter !== 'All' ? THEME.colors.electricBlue : colors.textSecondary}
            />
          </Pressable>
        </View>

        <View style={styles.inOutStrip}>
          <Text style={[styles.inOutText, { color: colors.textSecondary }]}>
            In:{' '}
            <Text style={{ color: '#16A34A', fontWeight: '700' }}>
              +{formatKobo(inOutTotals.totalIn)}
            </Text>
            {'   '}Out:{' '}
            <Text style={{ color: colors.textPrimary, fontWeight: '700' }}>
              -{formatKobo(inOutTotals.totalOut)}
            </Text>
          </Text>
          <Text style={[styles.inOutCount, { color: colors.textSecondary }]}>
            {filtered.length} {filtered.length === 1 ? 'item' : 'items'}
          </Text>
        </View>
      </View>

      {isLiveSession && displayedError ? (
        <View style={styles.errorBanner} accessibilityRole="alert">
          <Text style={styles.errorText}>{displayedError}</Text>
          <Pressable onPress={() => void handleRefresh()} hitSlop={8}>
            <Text style={styles.retryLink}>Retry</Text>
          </Pressable>
        </View>
      ) : null}

      <FlatList
        data={listItems}
        keyExtractor={(item) => item.key}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void handleRefresh()}
            tintColor={THEME.colors.electricBlue}
            colors={[THEME.colors.electricBlue]}
          />
        }
        ListEmptyComponent={
          refreshing ? (
            <MobileListSkeleton rows={5} />
          ) : isLiveSession && displayedError ? (
            <MobileErrorState
              message={displayedError}
              onRetry={() => void handleRefresh()}
            />
          ) : transactions.length === 0 ? (
            <MobileEmptyState
              icon="receipt-outline"
              title="No transactions yet"
              subtitle="Your data, airtime, bill payments, and wallet funding will appear here."
              actionLabel="Buy Data"
              onAction={() => navigation.navigate('BuyData')}
            />
          ) : (
            <MobileEmptyState
              icon="filter-outline"
              title="No matching transactions"
              subtitle="Try clearing your type or status filter to view all records."
              actionLabel="Clear filter"
              onAction={() => {
                setTypeFilter('All');
                setStatusFilter('All');
                setSearchQuery('');
              }}
            />
          )
        }
        renderItem={({ item }) => {
          if (item.kind === 'header') {
            return (
              <Text style={[styles.dateGroupHeader, { color: colors.textSecondary }]}>
                {item.label}
              </Text>
            );
          }
          const tx = item.tx;
          const visual = getTxVisual(tx, isDark);
          const statusColor = getStatusColor(tx.status);
          const meta = extractBuyAgainPrefill(tx);
          const label = tx.description || getTransactionTypeLabel(tx.source);
          const timeText = formatTxTime(tx.createdAt);
          return (
            <Pressable
              style={({ pressed }) => [
                styles.opayRow,
                { backgroundColor: colors.surface, borderColor: colors.border },
                pressed && { opacity: 0.85 },
              ]}
              onPress={() => setSelectedTx(tx)}
            >
              <View style={[styles.opayIconCircle, { backgroundColor: visual.bg }]}>
                <Ionicons name={visual.icon} size={18} color={visual.fg} />
              </View>
              <View style={styles.opayMiddle}>
                <Text style={[styles.opayTitle, { color: colors.textPrimary }]} numberOfLines={1}>
                  {label}
                </Text>
                <Text style={[styles.opaySub, { color: colors.textSecondary }]}>
                  {meta.phone ? `${meta.phone} · ` : ''}
                  {getTransactionTypeLabel(tx.source)}
                  {timeText ? ` · ${timeText}` : ''}
                </Text>
              </View>
              <View style={styles.opayRight}>
                <Text
                  style={[
                    styles.opayAmount,
                    {
                      color:
                        tx.direction === 'credit' ? '#16A34A' : colors.textPrimary,
                    },
                  ]}
                >
                  {tx.direction === 'credit' ? '+' : '-'}
                  {formatKobo(tx.amountKobo)}
                </Text>
                <Text style={[styles.opayStatusText, { color: statusColor }]}>
                  {tx.status}
                </Text>
              </View>
            </Pressable>
          );
        }}
      />

      <Modal
        visible={statusMenuOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setStatusMenuOpen(false)}
      >
        <Pressable
          style={styles.statusModalBackdrop}
          onPress={() => setStatusMenuOpen(false)}
        >
          <View style={[styles.statusModalCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={[styles.statusModalTitle, { color: colors.textPrimary }]}>
              Filter by Status
            </Text>
            {STATUS_FILTERS.map((st) => (
              <Pressable
                key={st}
                onPress={() => {
                  setStatusFilter(st);
                  setStatusMenuOpen(false);
                }}
                style={[
                  styles.statusModalOption,
                  { borderBottomColor: colors.border },
                ]}
              >
                <Text
                  style={[
                    styles.statusModalOptionText,
                    { color: statusFilter === st ? THEME.colors.electricBlue : colors.textPrimary },
                  ]}
                >
                  {st}
                </Text>
                {statusFilter === st ? (
                  <Ionicons name="checkmark" size={16} color={THEME.colors.electricBlue} />
                ) : null}
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Modal>

      <Modal
        visible={Boolean(selectedTx)}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedTx(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            {selectedTx ? (
              <>
                <View style={styles.modalHeader}>
                  <Text style={styles.modalTitle}>Transaction Receipt</Text>
                  {isDemoMode ? (
                    <View style={styles.demoBadge}>
                      <Text style={styles.demoBadgeText}>DEMO · SIMULATED</Text>
                    </View>
                  ) : null}
                </View>

                {isDemoMode ? (
                  <Text style={styles.modalNotice}>
                    Local simulated ledger entry only. Not a live bank, Paystack, or VTU provider receipt.
                  </Text>
                ) : null}

                <View style={styles.detailRow}>
                  <Text style={styles.detailKey}>Type</Text>
                  <Text style={styles.detailVal}>{getTransactionTypeLabel(selectedTx.source)}</Text>
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailKey}>Reference</Text>
                  <Text style={styles.detailValMono}>{selectedTx.reference}</Text>
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailKey}>Status</Text>
                  <StatusBadge status={selectedTx.status} />
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailKey}>Amount</Text>
                  <Text
                    style={[
                      styles.detailValMono,
                      {
                        color:
                          selectedTx.direction === 'credit'
                            ? THEME.colors.tealDark
                            : THEME.colors.deepNavy,
                      },
                    ]}
                  >
                    {selectedTx.direction === 'credit' ? '+' : '-'}
                    {formatKobo(selectedTx.amountKobo)}
                  </Text>
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailKey}>Balance Before</Text>
                  <Text style={styles.detailValMono}>{formatKobo(selectedTx.balanceBeforeKobo)}</Text>
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailKey}>Balance After</Text>
                  <Text style={styles.detailValMono}>{formatKobo(selectedTx.balanceAfterKobo)}</Text>
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailKey}>Date &amp; Time</Text>
                  <Text style={styles.detailVal}>{formatTxDate(selectedTx.createdAt)}</Text>
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailKey}>Description</Text>
                  <Text style={styles.detailVal}>{selectedTx.description}</Text>
                </View>

                <View style={styles.modalActionsRow}>
                  <Pressable
                    style={styles.shareBtn}
                    onPress={() => {
                      const tx = selectedTx;
                      setSelectedTx(null);
                      setShareReceiptData({
                        reference: tx.reference,
                        service: getTransactionTypeLabel(tx.source),
                        productName: tx.description || getTransactionTypeLabel(tx.source),
                        recipient: tx.reference,
                        amountNaira: koboToNaira(tx.amountKobo),
                        totalNaira: koboToNaira(tx.amountKobo),
                        status: tx.status,
                        createdAt: tx.createdAt,
                        isDemo: isDemoSession,
                      });
                    }}
                  >
                    <Text style={styles.shareBtnText}>Receipt Image</Text>
                  </Pressable>
                  <Pressable
                    style={styles.shareBtn}
                    onPress={() =>
                      void Share.share({
                        message: formatShareableReceiptText({
                          reference: selectedTx.reference,
                          service: getTransactionTypeLabel(selectedTx.source),
                          productName: selectedTx.description || getTransactionTypeLabel(selectedTx.source),
                          recipient: selectedTx.reference,
                          amountNaira: koboToNaira(selectedTx.amountKobo),
                          totalNaira: koboToNaira(selectedTx.amountKobo),
                          status: selectedTx.status,
                          createdAt: selectedTx.createdAt,
                          isDemo: isDemoSession,
                        }),
                      })
                    }
                  >
                    <Text style={styles.shareBtnText}>WhatsApp</Text>
                  </Pressable>
                  <Pressable
                    style={styles.reportBtn}
                    onPress={() => {
                      const tx = selectedTx;
                      setSelectedTx(null);
                      const typeLabel = getTransactionTypeLabel(tx.source);
                      const lower = tx.status.toLowerCase();
                      navigation.navigate('Support', {
                        prefillRef: tx.reference,
                        prefillCategory:
                          lower === 'failed' || lower === 'reversed'
                            ? 'Failed Transaction'
                            : lower === 'pending'
                              ? 'Delayed Delivery'
                              : 'General Enquiry',
                        prefillSubject: `Issue with ${typeLabel} (${tx.reference})`,
                        prefillDescription: `Reporting ${typeLabel} transaction ${tx.reference} (${formatKobo(tx.amountKobo)}, status: ${tx.status}). Please assist.`,
                      });
                    }}
                  >
                    <Text style={styles.reportBtnText}>Report Issue</Text>
                  </Pressable>
                </View>

                {selectedTx.source === 'vtu_data_purchase' ||
                selectedTx.source === 'vtu_airtime_purchase' ? (
                  <Pressable
                    style={styles.buyAgainBtn}
                    onPress={() => {
                      const tx = selectedTx;
                      const prefill = extractBuyAgainPrefill(tx);
                      setSelectedTx(null);
                      if (tx.source === 'vtu_data_purchase') {
                        navigation.navigate('BuyData', {
                          prefillNetwork: prefill.network,
                          prefillPhone: prefill.phone,
                        });
                      } else {
                        navigation.navigate('BuyAirtime', {
                          prefillNetwork: prefill.network,
                          prefillPhone: prefill.phone,
                          prefillAmountNaira: koboToNaira(tx.amountKobo),
                        });
                      }
                    }}
                  >
                    <Text style={styles.buyAgainBtnText}>Buy Again</Text>
                  </Pressable>
                ) : null}

                <Pressable style={styles.closeBtn} onPress={() => setSelectedTx(null)}>
                  <Text style={styles.closeBtnText}>Close Receipt</Text>
                </Pressable>
              </>
            ) : null}
          </View>
        </View>
      </Modal>

      <ReceiptShareModal
        visible={Boolean(shareReceiptData)}
        receipt={shareReceiptData}
        onClose={() => setShareReceiptData(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.colors.background },
  summaryBar: {
    backgroundColor: THEME.colors.deepNavy,
    marginHorizontal: THEME.spacing.md,
    marginTop: THEME.spacing.md,
    borderRadius: THEME.radius.lg,
    paddingHorizontal: 16,
    paddingVertical: 14,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  summaryLabel: {
    fontFamily: THEME.fonts.medium,
    fontSize: 11,
    color: '#CBD5E1',
  },
  summaryBalance: {
    fontFamily: THEME.fonts.mono,
    fontSize: 18,
    fontWeight: '700',
    color: THEME.colors.white,
    marginTop: 2,
  },
  summaryCountPill: {
    backgroundColor: 'rgba(255,255,255,0.14)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: THEME.radius.pill,
  },
  summaryCountText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 11,
    color: THEME.colors.teal,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginHorizontal: THEME.spacing.md,
    marginTop: 10,
    padding: 12,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: '#FECACA',
    backgroundColor: THEME.colors.dangerSoft,
  },
  errorText: {
    flex: 1,
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
    color: THEME.colors.danger,
    lineHeight: 17,
  },
  retryLink: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.electricBlue,
  },
  retryButton: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: THEME.radius.md,
    backgroundColor: THEME.colors.electricBlue,
    marginTop: 12,
  },
  retryButtonText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.white,
  },
  filterBlock: {
    paddingHorizontal: THEME.spacing.md,
    paddingTop: 8,
    paddingBottom: 4,
  },
  filterLabel: {
    fontFamily: THEME.fonts.bold,
    fontSize: 10.5,
    fontWeight: '700',
    color: THEME.colors.secondaryText,
    marginBottom: 4,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  filterRow: {
    flexDirection: 'row',
    gap: 6,
    paddingRight: 8,
  },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: THEME.radius.pill,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.white,
  },
  chipActive: {
    borderColor: THEME.colors.electricBlue,
    backgroundColor: THEME.colors.softBlue,
  },
  chipText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 11,
    fontWeight: '600',
    color: THEME.colors.secondaryText,
  },
  chipTextActive: {
    color: THEME.colors.electricBlue,
  },
  list: { padding: THEME.spacing.md, paddingTop: 8, paddingBottom: 24 },
  emptyBox: {
    backgroundColor: THEME.colors.white,
    borderRadius: THEME.radius.lg,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    padding: 20,
    alignItems: 'center',
    marginTop: 12,
  },
  emptyTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
  },
  empty: {
    fontFamily: THEME.fonts.regular,
    textAlign: 'center',
    color: THEME.colors.secondaryText,
    fontSize: 12,
    marginTop: 6,
    lineHeight: 18,
  },
  card: {
    backgroundColor: THEME.colors.white,
    padding: 11,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    marginBottom: 7,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    ...THEME.shadows.card,
  },
  cardLeft: { flex: 1, paddingRight: 10 },
  typeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 6,
  },
  typeBadge: {
    backgroundColor: THEME.colors.softBlue,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  typeBadgeText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 10,
    fontWeight: '600',
    color: THEME.colors.electricBlue,
  },
  title: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13,
    fontWeight: '600',
    color: THEME.colors.deepNavy,
  },
  ref: {
    fontFamily: THEME.fonts.mono,
    fontSize: 11,
    color: THEME.colors.secondaryText,
    marginTop: 4,
  },
  meta: {
    fontFamily: THEME.fonts.regular,
    fontSize: 11,
    color: THEME.colors.secondaryText,
    marginTop: 3,
  },
  amountCol: {
    alignItems: 'flex-end',
  },
  amount: {
    fontFamily: THEME.fonts.mono,
    fontSize: 14,
    fontWeight: '700',
  },
  tapHint: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 11,
    color: THEME.colors.electricBlue,
    marginTop: 6,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(16, 29, 53, 0.55)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: THEME.colors.white,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    paddingBottom: 28,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  modalTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 17,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
  },
  demoBadge: {
    backgroundColor: THEME.colors.softBlue,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  demoBadgeText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 10,
    fontWeight: '700',
    color: THEME.colors.electricBlue,
  },
  modalNotice: {
    fontFamily: THEME.fonts.regular,
    fontSize: 11,
    color: THEME.colors.secondaryText,
    marginTop: 6,
    marginBottom: 12,
    lineHeight: 16,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: THEME.colors.border,
    gap: 12,
  },
  detailKey: {
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
    color: THEME.colors.secondaryText,
  },
  detailVal: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    fontWeight: '600',
    color: THEME.colors.deepNavy,
    flexShrink: 1,
    textAlign: 'right',
  },
  detailValMono: {
    fontFamily: THEME.fonts.mono,
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
    flexShrink: 1,
    textAlign: 'right',
  },
  modalActionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  shareBtn: {
    flex: 1,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.electricBlue,
    backgroundColor: THEME.colors.softBlue,
    paddingVertical: 11,
    alignItems: 'center',
  },
  shareBtnText: {
    fontFamily: THEME.fonts.bold,
    color: THEME.colors.electricBlue,
    fontSize: 12,
    fontWeight: '700',
  },
  reportBtn: {
    flex: 1,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: '#FECACA',
    backgroundColor: '#FEF2F2',
    paddingVertical: 11,
    alignItems: 'center',
  },
  reportBtnText: {
    fontFamily: THEME.fonts.bold,
    color: THEME.colors.danger,
    fontSize: 12,
    fontWeight: '700',
  },
  buyAgainBtn: {
    backgroundColor: THEME.colors.electricBlue,
    paddingVertical: 13,
    borderRadius: THEME.radius.md,
    alignItems: 'center',
    marginTop: 14,
  },
  buyAgainBtnText: {
    fontFamily: THEME.fonts.bold,
    color: THEME.colors.white,
    fontSize: 14,
    fontWeight: '700',
  },
  closeBtn: {
    backgroundColor: THEME.colors.background,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    paddingVertical: 12,
    borderRadius: THEME.radius.md,
    alignItems: 'center',
    marginTop: 10,
  },
  closeBtnText: {
    fontFamily: THEME.fonts.bold,
    color: THEME.colors.deepNavy,
    fontSize: 13.5,
    fontWeight: '700',
  },
  opayTopBar: {
    paddingHorizontal: THEME.spacing.md,
    paddingTop: 10,
    paddingBottom: 8,
    borderBottomWidth: 1,
    gap: 8,
  },
  opayFilterBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  statusPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: THEME.radius.pill,
    borderWidth: 1,
  },
  inOutStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  inOutText: {
    fontFamily: THEME.fonts.medium,
    fontSize: 11.5,
  },
  inOutCount: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 11,
  },
  dateGroupHeader: {
    fontFamily: THEME.fonts.bold,
    fontSize: 11.5,
    fontWeight: '700',
    marginTop: 10,
    marginBottom: 6,
    paddingHorizontal: 2,
  },
  opayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 6,
  },
  opayIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  opayMiddle: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  opayTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
  },
  opaySub: {
    fontFamily: THEME.fonts.regular,
    fontSize: 11,
  },
  opayRight: {
    alignItems: 'flex-end',
    gap: 2,
  },
  opayAmount: {
    fontFamily: THEME.fonts.mono,
    fontSize: 13,
    fontWeight: '700',
  },
  opayStatusText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 10.5,
    fontWeight: '600',
  },
  statusModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(16, 29, 53, 0.45)',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  statusModalCard: {
    borderRadius: 18,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  statusModalTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
    fontWeight: '700',
    paddingVertical: 8,
  },
  statusModalOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  statusModalOptionText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13.5,
    fontWeight: '600',
  },
});
