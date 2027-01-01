import React from 'react';
import {
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { canAccessAdminPortal, useMobileAuth } from '../../contexts/AuthContext';
import { useAppTheme } from '../../contexts/ThemeContext';
import { FintechInput } from '../../components/FintechUI';
import { THEME } from '../../theme/tokens';

export type AdminSectionRoute =
  | 'AdminCustomers'
  | 'AdminResellers'
  | 'AdminTransactions'
  | 'AdminWalletManagement'
  | 'AdminDeposits'
  | 'AdminWithdrawals'
  | 'AdminDataPlans'
  | 'AdminServiceProviders'
  | 'AdminPricingMargins'
  | 'AdminReferrals'
  | 'AdminSupportTickets'
  | 'AdminReports'
  | 'AdminAuditLogs'
  | 'AdminNotificationCentre'
  | 'AdminStaffManagement'
  | 'AdminPlatformSettings'
  | 'AdminSecurityMonitoring';

export type AdminIntegrationState = 'live-read' | 'partial' | 'awaiting-backend';

export interface AdminSectionMeta {
  id: string;
  route: AdminSectionRoute | 'Admin';
  title: string;
  shortTitle: string;
  subtitle: string;
  group: 'Overview & Users' | 'Finance & Treasury' | 'Catalog & Gateways' | 'Governance & System';
  integration: AdminIntegrationState;
  code: string;
}

export const ADMIN_SECTIONS: readonly AdminSectionMeta[] = [
  {
    id: 'dashboard',
    route: 'Admin',
    title: 'Dashboard & Analytics',
    shortTitle: 'Dashboard',
    subtitle: 'Executive KPIs, live ledger totals & queues',
    group: 'Overview & Users',
    integration: 'partial',
    code: '01',
  },
  {
    id: 'customers',
    route: 'AdminCustomers',
    title: 'Customers',
    shortTitle: 'Customers',
    subtitle: 'Live customer directory, verification & wallets',
    group: 'Overview & Users',
    integration: 'live-read',
    code: '02',
  },
  {
    id: 'resellers',
    route: 'AdminResellers',
    title: 'Resellers',
    shortTitle: 'Resellers',
    subtitle: 'Live partner tiers, profiles & wallets',
    group: 'Overview & Users',
    integration: 'live-read',
    code: '03',
  },
  {
    id: 'transactions',
    route: 'AdminTransactions',
    title: 'Transactions',
    shortTitle: 'Transactions',
    subtitle: 'Live platform wallet ledger & order monitoring',
    group: 'Finance & Treasury',
    integration: 'live-read',
    code: '04',
  },
  {
    id: 'wallet-management',
    route: 'AdminWalletManagement',
    title: 'Wallet Management',
    shortTitle: 'Wallets',
    subtitle: 'Float overview & audited adjustment controls',
    group: 'Finance & Treasury',
    integration: 'partial',
    code: '05',
  },
  {
    id: 'deposits',
    route: 'AdminDeposits',
    title: 'Deposits',
    shortTitle: 'Deposits',
    subtitle: 'Paystack & bank transfer reconciliation queue',
    group: 'Finance & Treasury',
    integration: 'live-read',
    code: '06',
  },
  {
    id: 'withdrawals',
    route: 'AdminWithdrawals',
    title: 'Withdrawals',
    shortTitle: 'Withdrawals',
    subtitle: 'Reseller payout requests & bank settlements',
    group: 'Finance & Treasury',
    integration: 'live-read',
    code: '07',
  },
  {
    id: 'data-plans',
    route: 'AdminDataPlans',
    title: 'Data Plans',
    shortTitle: 'Data Plans',
    subtitle: 'Live MTN, Airtel, Glo & 9mobile catalog',
    group: 'Catalog & Gateways',
    integration: 'live-read',
    code: '08',
  },
  {
    id: 'service-providers',
    route: 'AdminServiceProviders',
    title: 'Service Providers',
    shortTitle: 'Providers',
    subtitle: 'Telecom, DisCo, Cable TV & Exam gateways',
    group: 'Catalog & Gateways',
    integration: 'live-read',
    code: '09',
  },
  {
    id: 'pricing-margins',
    route: 'AdminPricingMargins',
    title: 'Pricing & Profit Margins',
    shortTitle: 'Pricing',
    subtitle: 'Retail vs reseller tier spread & validation',
    group: 'Catalog & Gateways',
    integration: 'partial',
    code: '10',
  },
  {
    id: 'referrals',
    route: 'AdminReferrals',
    title: 'Referral Management',
    shortTitle: 'Referrals',
    subtitle: 'Signup bonus rules & commission ledger',
    group: 'Governance & System',
    integration: 'live-read',
    code: '11',
  },
  {
    id: 'support-tickets',
    route: 'AdminSupportTickets',
    title: 'Support Tickets',
    shortTitle: 'Support',
    subtitle: 'Live ticket queue, threads & status updates',
    group: 'Governance & System',
    integration: 'live-read',
    code: '12',
  },
  {
    id: 'notification-centre',
    route: 'AdminNotificationCentre',
    title: 'Notification Centre',
    shortTitle: 'Alerts',
    subtitle: 'Send in-app, Android push & email notices',
    group: 'Governance & System',
    integration: 'live-read',
    code: '12B',
  },
  {
    id: 'reports',
    route: 'AdminReports',
    title: 'Reports',
    shortTitle: 'Reports',
    subtitle: 'Financial throughput & ledger summaries',
    group: 'Governance & System',
    integration: 'partial',
    code: '13',
  },
  {
    id: 'audit-logs',
    route: 'AdminAuditLogs',
    title: 'Audit Logs',
    shortTitle: 'Audit Logs',
    subtitle: 'Live immutable compliance & operator trail',
    group: 'Governance & System',
    integration: 'live-read',
    code: '14',
  },
  {
    id: 'staff-management',
    route: 'AdminStaffManagement',
    title: 'User & Role Management',
    shortTitle: 'Users & Roles',
    subtitle: 'Manage all user roles (customer, reseller, admin, super_admin) and account status',
    group: 'Governance & System',
    integration: 'live-read',
    code: '15',
  },
  {
    id: 'platform-settings',
    route: 'AdminPlatformSettings',
    title: 'Platform Settings',
    shortTitle: 'Settings',
    subtitle: 'Global fees, support contacts & boundaries',
    group: 'Governance & System',
    integration: 'live-read',
    code: '16',
  },
  {
    id: 'security-monitoring',
    route: 'AdminSecurityMonitoring',
    title: 'Security & Performance',
    shortTitle: 'Security',
    subtitle: 'Threat monitoring, gateway speeds, sessions & IP blocks',
    group: 'Governance & System',
    integration: 'live-read',
    code: '17',
  },
];

export function formatAdminDate(iso?: string | null): string {
  if (!iso) return '—';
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

export function AdminGuard({ children }: { children: React.ReactNode }) {
  const { user } = useMobileAuth();
  const { colors } = useAppTheme();

  if (!canAccessAdminPortal(user)) {
    return (
      <ScrollView
        style={[styles.container, { backgroundColor: colors.background }]}
        contentContainerStyle={styles.content}
      >
        <View
          style={[
            styles.restrictedCard,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <View style={styles.restrictedBadge}>
            <Text style={styles.restrictedBadgeText}>ACCESS RESTRICTED</Text>
          </View>
          <Text style={[styles.restrictedTitle, { color: colors.textPrimary }]}>
            Administrator Account Required
          </Text>
          <Text style={[styles.restrictedText, { color: colors.textSecondary }]}>
            This administrative section is restricted to authenticated Laravel administrator
            accounts. Customer and reseller sessions cannot access or modify admin resources.
          </Text>
        </View>
      </ScrollView>
    );
  }

  return <>{children}</>;
}

export function AdminSectionShell({
  eyebrow,
  title,
  subtitle,
  refreshing = false,
  onRefresh,
  children,
}: {
  eyebrow: string;
  title: string;
  subtitle: string;
  refreshing?: boolean;
  onRefresh?: () => void;
  children: React.ReactNode;
}) {
  const { colors } = useAppTheme();

  return (
    <AdminGuard>
      <ScrollView
        style={[styles.container, { backgroundColor: colors.background }]}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          onRefresh ? (
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={colors.primary}
              colors={[colors.primary]}
            />
          ) : undefined
        }
      >
        <View style={styles.headerBlock}>
          <Text style={[styles.eyebrow, { color: colors.primary }]}>{eyebrow}</Text>
          <Text style={[styles.title, { color: colors.textPrimary }]}>{title}</Text>
          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>{subtitle}</Text>
        </View>
        {children}
      </ScrollView>
    </AdminGuard>
  );
}

export function BackendStatusBanner({
  state,
  title,
  message,
  endpointHint,
}: {
  state: AdminIntegrationState;
  title: string;
  message: string;
  endpointHint?: string;
}) {
  const isLive = state === 'live-read';
  const isPartial = state === 'partial';

  const bg = isLive ? '#F0FDFA' : isPartial ? '#EFF6FF' : '#FFFBEB';
  const border = isLive ? '#99F6E4' : isPartial ? '#BFDBFE' : '#FDE68A';
  const badgeBg = isLive ? '#0F766E' : isPartial ? '#1D4ED8' : '#B45309';
  const label = isLive
    ? 'LIVE'
    : isPartial
    ? 'PARTIAL'
    : 'COMING SOON';

  return (
    <View style={[styles.statusBanner, { backgroundColor: bg, borderColor: border }]}>
      <View style={styles.statusBannerHeader}>
        <View style={[styles.statusBannerPill, { backgroundColor: badgeBg }]}>
          <Text style={styles.statusBannerPillText}>{label}</Text>
        </View>
      </View>
      <Text style={styles.statusBannerTitle}>{title}</Text>
      <Text style={styles.statusBannerMessage}>{message}</Text>
    </View>
  );
}

export function AdminKpiGrid({
  items,
}: {
  items: { label: string; value: string; hint?: string; accent?: string }[];
}) {
  const { colors } = useAppTheme();
  return (
    <View style={styles.kpiGrid}>
      {items.map((item) => (
        <View
          key={item.label}
          style={[
            styles.kpiCard,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <Text style={[styles.kpiLabel, { color: colors.textSecondary }]} numberOfLines={1}>
            {item.label}
          </Text>
          <Text
            style={[
              styles.kpiValue,
              { color: item.accent || colors.textPrimary },
            ]}
            numberOfLines={1}
          >
            {item.value}
          </Text>
          {item.hint ? (
            <Text style={[styles.kpiHint, { color: colors.textSecondary }]} numberOfLines={1}>
              {item.hint}
            </Text>
          ) : null}
        </View>
      ))}
    </View>
  );
}

export function AdminSearchBar({
  value,
  onChangeText,
  placeholder,
}: {
  value: string;
  onChangeText: (text: string) => void;
  placeholder: string;
}) {
  const { colors } = useAppTheme();
  return (
    <View style={styles.searchWrap}>
      <FintechInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        autoCapitalize="none"
        autoCorrect={false}
        style={[
          styles.searchInput,
          { backgroundColor: colors.surface, borderColor: colors.border, color: colors.textPrimary },
        ]}
      />
      {value.trim().length > 0 ? (
        <Pressable
          onPress={() => onChangeText('')}
          style={styles.searchClearBtn}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Clear search"
        >
          <Text style={styles.searchClearText}>Clear</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function AdminFilterChips<T extends string>({
  options,
  selected,
  onSelect,
  formatLabel,
}: {
  options: readonly T[];
  selected: T;
  onSelect: (value: T) => void;
  formatLabel?: (value: T) => string;
}) {
  const { colors } = useAppTheme();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.chipsRow}
    >
      {options.map((opt) => {
        const active = opt === selected;
        return (
          <Pressable
            key={opt}
            onPress={() => onSelect(opt)}
            style={[
              styles.chip,
              active
                ? styles.chipActive
                : { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
          >
            <Text
              style={[
                styles.chipText,
                active ? styles.chipTextActive : { color: colors.textSecondary },
              ]}
            >
              {formatLabel ? formatLabel(opt) : opt}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export function AdminEmptyState({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  const { colors } = useAppTheme();
  return (
    <View
      style={[
        styles.emptyCard,
        { backgroundColor: colors.surface, borderColor: colors.border },
      ]}
    >
      <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>{title}</Text>
      <Text style={[styles.emptyDesc, { color: colors.textSecondary }]}>{description}</Text>
    </View>
  );
}

export function AdminDetailModal({
  visible,
  title,
  subtitle,
  onClose,
  children,
}: {
  visible: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const { colors } = useAppTheme();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <SafeAreaView
          style={[styles.modalSheet, { backgroundColor: colors.surface }]}
          edges={['bottom']}
        >
          <View style={[styles.modalHeader, { borderBottomColor: colors.border }]}>
            <View style={styles.modalTitleCol}>
              <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>{title}</Text>
              {subtitle ? (
                <Text style={[styles.modalSubtitle, { color: colors.textSecondary }]}>
                  {subtitle}
                </Text>
              ) : null}
            </View>
            <Pressable
              onPress={onClose}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Close details"
            >
              <Text style={styles.modalClose}>Close</Text>
            </Pressable>
          </View>
          <ScrollView
            style={styles.modalBody}
            contentContainerStyle={styles.modalBodyContent}
            keyboardShouldPersistTaps="handled"
          >
            {children}
          </ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

export function AdminDetailRow({
  label,
  value,
  mono = false,
  last = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
  last?: boolean;
}) {
  const { colors } = useAppTheme();
  return (
    <View
      style={[
        styles.detailRow,
        !last && { borderBottomWidth: 1, borderBottomColor: colors.border },
      ]}
    >
      <Text style={[styles.detailKey, { color: colors.textSecondary }]}>{label}</Text>
      <Text
        style={[
          styles.detailVal,
          mono && styles.monoText,
          { color: colors.textPrimary },
        ]}
      >
        {value}
      </Text>
    </View>
  );
}

export function AwaitingBackendActionNote({
  actionLabel,
  endpoint: _endpoint,
}: {
  actionLabel: string;
  endpoint: string;
}) {
  return (
    <View style={styles.awaitingActionBox}>
      <Text style={styles.awaitingActionTitle}>{actionLabel} — Coming Soon</Text>
      <Text style={styles.awaitingActionBody}>
        This action is not yet enabled in the live portal. No financial or account change is
        simulated locally.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    padding: 16,
    paddingBottom: 36,
    gap: 14,
  },
  headerBlock: {
    gap: 3,
  },
  eyebrow: {
    fontFamily: THEME.fonts.bold,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    textTransform: 'uppercase',
  },
  title: {
    fontFamily: THEME.fonts.extrabold,
    fontSize: 21,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  subtitle: {
    fontFamily: THEME.fonts.regular,
    fontSize: 13,
    lineHeight: 18,
  },
  restrictedCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 20,
    gap: 10,
  },
  restrictedBadge: {
    alignSelf: 'flex-start',
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  restrictedBadgeText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 11,
    fontWeight: '700',
    color: '#B91C1C',
  },
  restrictedTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 18,
    fontWeight: '700',
  },
  restrictedText: {
    fontFamily: THEME.fonts.regular,
    fontSize: 14,
    lineHeight: 20,
  },
  statusBanner: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 13,
    gap: 5,
  },
  statusBannerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
  },
  statusBannerPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  statusBannerPillText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 10,
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: 0.4,
  },
  statusBannerEndpoint: {
    fontFamily: THEME.fonts.mono,
    fontSize: 11,
    color: '#475569',
  },
  statusBannerTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  statusBannerMessage: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
    lineHeight: 17,
    color: '#334155',
  },
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  kpiCard: {
    flexBasis: '47%',
    flexGrow: 1,
    minWidth: 140,
    borderRadius: 16,
    borderWidth: 1,
    padding: 13,
    gap: 4,
  },
  kpiLabel: {
    fontFamily: THEME.fonts.medium,
    fontSize: 11,
  },
  kpiValue: {
    fontFamily: THEME.fonts.extrabold,
    fontSize: 18,
    fontWeight: '800',
  },
  kpiHint: {
    fontFamily: THEME.fonts.regular,
    fontSize: 11,
  },
  searchWrap: {
    position: 'relative',
    justifyContent: 'center',
  },
  searchInput: {
    paddingRight: 60,
  },
  searchClearBtn: {
    position: 'absolute',
    right: 14,
  },
  searchClearText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    fontWeight: '600',
    color: THEME.colors.electricBlue,
  },
  chipsRow: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 2,
  },
  chip: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  chipActive: {
    backgroundColor: THEME.colors.electricBlue,
    borderColor: THEME.colors.electricBlue,
  },
  chipText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    fontWeight: '600',
  },
  chipTextActive: {
    color: '#FFFFFF',
  },
  emptyCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 20,
    alignItems: 'center',
    gap: 6,
  },
  emptyTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
  },
  emptyDesc: {
    fontFamily: THEME.fonts.regular,
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '86%',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 15,
    borderBottomWidth: 1,
    gap: 12,
  },
  modalTitleCol: {
    flex: 1,
    gap: 2,
  },
  modalTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 16,
    fontWeight: '700',
  },
  modalSubtitle: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
  },
  modalClose: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
    fontWeight: '700',
    color: THEME.colors.electricBlue,
  },
  modalBody: {
    maxHeight: 520,
  },
  modalBodyContent: {
    padding: 18,
    gap: 12,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    gap: 12,
  },
  detailKey: {
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
    flexShrink: 0,
  },
  detailVal: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'right',
    flex: 1,
  },
  monoText: {
    fontFamily: THEME.fonts.mono,
  },
  awaitingActionBox: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    gap: 4,
  },
  awaitingActionTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
    color: '#92400E',
  },
  awaitingActionBody: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
    lineHeight: 17,
    color: '#78350F',
  },
});
