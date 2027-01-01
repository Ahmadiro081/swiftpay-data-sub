import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { LARAVEL_API_ROUTES } from '../../../../shared/constants/api';
import { BUSINESS_IDENTITY, formatKobo } from '../../../../shared/constants/vtu';
import type { SupportTicket, TicketStatus } from '../../../../shared/types';
import {
  canAccessAdminPortal,
  canAccessSuperAdminPortal,
  useMobileAuth,
} from '../../contexts/AuthContext';
import { useAppTheme } from '../../contexts/ThemeContext';
import type { MainStackParamList } from '../../navigation/AppNavigator';
import { mobileApiRequest } from '../../services/mobileApiClient';
import { showConfirmDialog } from '../../services/confirmDialog';
import { mobileNotify } from '../../services/notify';
import { ButtonLoadingContent, FintechInput, InlineLoading, StatusBadge } from '../../components/FintechUI';
import { THEME } from '../../theme/tokens';
import {
  ADMIN_SECTIONS,
  type AdminSectionMeta,
  AdminDetailModal,
  AdminDetailRow,
  AdminEmptyState,
  AdminFilterChips,
  AdminKpiGrid,
  AdminSearchBar,
  AdminSectionShell,
  formatAdminDate,
} from './AdminSharedUI';

interface ApiAuditActor {
  id: string;
  full_name: string;
  email: string;
  role: string;
}

interface ApiAuditLogEntry {
  id: string;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  old_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
  actor: ApiAuditActor | null;
  created_at: string | null;
}

interface ApiAuditLogPayload {
  items: ApiAuditLogEntry[];
  pagination: {
    current_page: number;
    per_page: number;
    total: number;
    last_page: number;
  };
}

interface SuperAdminUserRow {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  role: 'customer' | 'reseller' | 'admin' | 'super_admin' | string;
  status: string;
  state: string | null;
  wallet_available_balance_kobo: number;
  created_at: string;
}

interface SuperAdminUserSummary {
  total: number;
  customers: number;
  resellers: number;
  admins: number;
  super_admins: number;
}

interface ApiAllUsersPayload {
  items: SuperAdminUserRow[];
  summary?: SuperAdminUserSummary;
  pagination: { current_page: number; per_page: number; total: number; last_page: number };
}

const INTEGRATION_BOUNDARIES = [
  {
    name: 'Laravel Sanctum Token Auth',
    layer: 'Identity & Role Guard',
    status: 'Connected (Live)',
    detail: 'POST /api/v1/auth/login and GET /api/v1/auth/me with role-based admin routing.',
  },
  {
    name: 'MySQL / MariaDB Atomic Ledger',
    layer: 'Wallets, Deposits & Payouts',
    status: 'Read-Only Live',
    detail: 'All admin credits, debits, and reversals must execute in server-side DB::transaction() with lockForUpdate.',
  },
  {
    name: 'Paystack Payment Verification',
    layer: 'Wallet Funding & Webhooks',
    status: 'Server-Side Only',
    detail: 'HMAC SHA-512 webhook verification runs strictly on Laravel; mobile never holds secret keys.',
  },
  {
    name: 'Nigerian VTU & Bill Gateways',
    layer: 'MTN / Airtel / Glo / 9mobile / DisCos',
    status: 'Catalog Connected',
    detail: 'Live read endpoints active; gateway priority mutations await admin endpoints.',
  },
];

// ---------------------------------------------------------------------------
// 11. REFERRAL MANAGEMENT
// ---------------------------------------------------------------------------

interface ApiAdminReferrerItem {
  id: string;
  full_name: string;
  email: string;
  role: string;
  status: string;
  referral_code: string | null;
  referrals_count: number;
  commission_kobo: number;
}

export function AdminReferralsScreen() {
  const { user, isDemoMode, authSource } = useMobileAuth();
  const { colors } = useAppTheme();
  const isLiveAdmin = !isDemoMode && authSource === 'laravel' && canAccessAdminPortal(user);

  const [bonusInput, setBonusInput] = useState('250');
  const [percentInput, setPercentInput] = useState('1.5');
  const [minPayoutInput, setMinPayoutInput] = useState('1000');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [summary, setSummary] = useState({
    total_referred_users: 0,
    active_referred_users: 0,
    total_referrers: 0,
    total_commission_kobo: 0,
  });
  const [items, setItems] = useState<ApiAdminReferrerItem[]>([]);

  const loadReferrals = useCallback(async () => {
    if (!isLiveAdmin) return;
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ per_page: '30' });
      if (search.trim()) params.set('search', search.trim());
      const res = await mobileApiRequest<{
        rules?: { signup_bonus_naira?: number; commission_percent?: number; min_payout_naira?: number };
        summary?: typeof summary;
        items?: ApiAdminReferrerItem[];
      }>(`${LARAVEL_API_ROUTES.ADMIN.REFERRALS}?${params.toString()}`, { method: 'GET' });
      if (!res.success || !res.data) {
        setError(res.message || 'Unable to load referral data.');
        return;
      }
      if (res.data.rules) {
        setBonusInput(String(res.data.rules.signup_bonus_naira ?? 250));
        setPercentInput(String(res.data.rules.commission_percent ?? 1.5));
        setMinPayoutInput(String(res.data.rules.min_payout_naira ?? 1000));
      }
      if (res.data.summary) setSummary(res.data.summary);
      setItems(res.data.items ?? []);
    } finally {
      setLoading(false);
    }
  }, [isLiveAdmin, search]);

  useEffect(() => {
    if (!isLiveAdmin) return;
    const t = setTimeout(() => {
      void loadReferrals();
    }, 220);
    return () => clearTimeout(t);
  }, [isLiveAdmin, loadReferrals]);

  const handleSaveRules = () => {
    const bonus = Number(bonusInput);
    const pct = Number(percentInput);
    const minPayout = Number(minPayoutInput);
    if (!Number.isFinite(bonus) || bonus < 0 || !Number.isFinite(minPayout) || minPayout < 0) {
      setNotice('Signup bonus and minimum payout must be non-negative numbers.');
      return;
    }
    if (!Number.isFinite(pct) || pct < 0 || pct > 50) {
      setNotice('Transaction commission percentage must be between 0% and 50%.');
      return;
    }
    if (!isLiveAdmin) {
      setNotice(
        `Rules validated in Demo Mode (Bonus: ₦${bonus}, Commission: ${pct}%, Min Payout: ₦${minPayout}).`
      );
      return;
    }
    showConfirmDialog({
      title: 'Save Referral Rules?',
      description: `Update signup bonus to ₦${bonus}, commission to ${pct}%, and min payout to ₦${minPayout}.`,
      confirmLabel: 'Save Rules',
      onConfirm: () => {
        void (async () => {
          setSaving(true);
          setNotice('');
          try {
            const res = await mobileApiRequest<Record<string, unknown>>(
              LARAVEL_API_ROUTES.ADMIN.REFERRAL_RULES,
              {
                method: 'PATCH',
                body: JSON.stringify({
                  signup_bonus_naira: Math.round(bonus),
                  commission_percent: pct,
                  min_payout_naira: Math.round(minPayout),
                }),
              }
            );
            if (!res.success) {
              mobileNotify.error(res.message || 'Unable to save referral rules.');
              return;
            }
            mobileNotify.success('Referral program rules saved and recorded in Audit Logs.');
          } finally {
            setSaving(false);
          }
        })();
      },
    });
  };

  return (
    <AdminSectionShell
      eyebrow="Growth & Incentives"
      title="Referral Management"
      subtitle="Configure referral bonus rules and review commission payout ledger."
      refreshing={loading}
      onRefresh={isLiveAdmin ? () => void loadReferrals() : undefined}
    >

      <AdminKpiGrid
        items={[
          { label: 'Signup Bonus', value: `₦${bonusInput || '0'}` },
          { label: 'Commission Rate', value: `${percentInput || '0'}%`, accent: THEME.colors.tealDark },
          { label: 'Referred Users', value: String(summary.total_referred_users) },
          { label: 'Paid Commissions', value: formatKobo(summary.total_commission_kobo), accent: THEME.colors.electricBlue },
        ]}
      />

      {error ? (
        <View style={styles.auditErrorBox}>
          <Text style={styles.auditErrorText}>{error}</Text>
          <Pressable onPress={() => void loadReferrals()}>
            <Text style={styles.auditRetryText}>Retry</Text>
          </Pressable>
        </View>
      ) : null}

      <View
        style={[
          styles.card,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
          Referral Program Rules
        </Text>

        <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
          Signup Activation Bonus (₦)
        </Text>
        <FintechInput
          value={bonusInput}
          onChangeText={(v) => {
            setBonusInput(v);
            setNotice('');
          }}
          keyboardType="numeric"
          style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
        />

        <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
          Transaction Commission (%)
        </Text>
        <FintechInput
          value={percentInput}
          onChangeText={(v) => {
            setPercentInput(v);
            setNotice('');
          }}
          keyboardType="decimal-pad"
          style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
        />

        <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
          Minimum Payout Threshold (₦)
        </Text>
        <FintechInput
          value={minPayoutInput}
          onChangeText={(v) => {
            setMinPayoutInput(v);
            setNotice('');
          }}
          keyboardType="numeric"
          style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
        />

        {notice ? (
          <View style={styles.noticeBox}>
            <Text style={styles.noticeText}>{notice}</Text>
          </View>
        ) : null}

        <Pressable
          disabled={saving}
          style={({ pressed }) => [styles.primaryBtn, saving && { opacity: 0.6 }, pressed && styles.pressed]}
          onPress={handleSaveRules}
        >
          {saving ? (
            <ButtonLoadingContent label="Saving..." />
          ) : (
            <Text style={styles.primaryBtnText}>
              {isLiveAdmin ? 'Save Referral Rules' : 'Validate Referral Rules'}
            </Text>
          )}
        </Pressable>
      </View>

      <AdminSearchBar
        value={search}
        onChangeText={setSearch}
        placeholder="Search referrer name, email, or code..."
      />

      {loading ? (
        <View style={styles.auditLoader}>
          <InlineLoading />
        </View>
      ) : items.length === 0 ? (
        <AdminEmptyState
          title={isLiveAdmin ? 'No Referrers Found' : 'No Live Referral Ledger Loaded'}
          description={
            isLiveAdmin
              ? 'No users with referrals matched your search.'
              : 'Sign in with a live administrator account to view live referral signups and commissions.'
          }
        />
      ) : (
        items.map((item) => (
          <View
            key={item.id}
            style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}
          >
            <View style={styles.rowBetween}>
              <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>{item.full_name}</Text>
              <StatusBadge status={item.status} />
            </View>
            <Text style={[styles.subText, { color: colors.textSecondary }]}>
              {item.email} · Code: {item.referral_code || '—'}
            </Text>
            <Text style={[styles.monoAccent, { color: colors.primary }]}>
              {item.referrals_count} referrals · {formatKobo(item.commission_kobo)} earned
            </Text>
          </View>
        ))
      )}
    </AdminSectionShell>
  );
}

// ---------------------------------------------------------------------------
// 12. SUPPORT TICKETS
// ---------------------------------------------------------------------------

interface ApiAdminTicketCustomer {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  role: string;
  status: string;
}

interface ApiAdminTicketMessage {
  id: string;
  ticket_id: string;
  user_id: string;
  message: string;
  is_staff?: boolean;
  sender?: {
    id: string;
    full_name: string;
    email: string | null;
    role: string;
  } | null;
  created_at: string | null;
}

interface ApiAdminTicket {
  id: string;
  user_id: string;
  subject: string;
  category: string | null;
  priority: string;
  status: string;
  status_label?: string;
  messages_count: number;
  customer: ApiAdminTicketCustomer | null;
  created_at: string | null;
  updated_at: string | null;
}

interface ApiAdminTicketSummary {
  total: number;
  open: number;
  in_progress: number;
  resolved: number;
  closed: number;
}

const TICKET_STATUS_CHIPS = ['All', 'Open', 'In Progress', 'Resolved', 'Closed'] as const;
type TicketStatusChip = (typeof TICKET_STATUS_CHIPS)[number];

function mapTicketChipToApiStatus(chip: TicketStatusChip): string | undefined {
  switch (chip) {
    case 'Open':
      return 'open';
    case 'In Progress':
      return 'in_progress';
    case 'Resolved':
      return 'resolved';
    case 'Closed':
      return 'closed';
    default:
      return undefined;
  }
}

interface ApiPublicEnquiry {
  id: string;
  reference: string;
  full_name: string;
  email: string;
  phone: string;
  topic: string;
  message: string;
  status: 'new' | 'reviewed' | 'resolved';
  created_at?: string | null;
}

export function AdminSupportTicketsScreen() {
  const { user, tickets, isDemoMode, authSource } = useMobileAuth();
  const { colors } = useAppTheme();
  const isLiveAdmin = !isDemoMode && authSource === 'laravel' && canAccessAdminPortal(user);

  const [activeTab, setActiveTab] = useState<'Support Tickets' | 'Public Enquiries'>('Support Tickets');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<TicketStatusChip>('All');
  const [liveItems, setLiveItems] = useState<ApiAdminTicket[]>([]);
  const [publicEnquiries, setPublicEnquiries] = useState<ApiPublicEnquiry[]>([]);
  const [enquiriesLoading, setEnquiriesLoading] = useState(false);
  const [enquiriesError, setEnquiriesError] = useState('');
  const [updatingEnquiryId, setUpdatingEnquiryId] = useState<string | null>(null);
  const [summary, setSummary] = useState<ApiAdminTicketSummary>({
    total: 0,
    open: 0,
    in_progress: 0,
    resolved: 0,
    closed: 0,
  });
  const [page, setPage] = useState(1);
  const [lastPage, setLastPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');

  const [selectedDemo, setSelectedDemo] = useState<SupportTicket | null>(null);
  const [selectedLive, setSelectedLive] = useState<ApiAdminTicket | null>(null);
  const [detailMessages, setDetailMessages] = useState<ApiAdminTicketMessage[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [statusReason, setStatusReason] = useState('');
  const [updatingStatus, setUpdatingStatus] = useState(false);

  const fetchTickets = useCallback(
    async (targetPage: number, mode: 'initial' | 'refresh' | 'more') => {
      if (!isLiveAdmin) return;
      if (mode === 'initial') setLoading(true);
      if (mode === 'refresh') setRefreshing(true);
      if (mode === 'more') setLoadingMore(true);
      setError('');

      try {
        const params = new URLSearchParams();
        params.set('page', String(targetPage));
        params.set('per_page', '20');
        const q = search.trim();
        if (q) params.set('search', q);
        const apiStatus = mapTicketChipToApiStatus(statusFilter);
        if (apiStatus) params.set('status', apiStatus);

        const res = await mobileApiRequest<{
          items?: ApiAdminTicket[];
          summary?: ApiAdminTicketSummary;
          pagination?: { current_page?: number; last_page?: number };
        }>(`${LARAVEL_API_ROUTES.ADMIN.TICKETS}?${params.toString()}`, { method: 'GET' });

        if (!res.success || !res.data) {
          setError(res.message || 'Unable to load support tickets.');
          return;
        }

        const nextItems = res.data.items ?? [];
        setLiveItems((prev) => (targetPage === 1 ? nextItems : [...prev, ...nextItems]));
        if (res.data.summary) setSummary(res.data.summary);
        setPage(res.data.pagination?.current_page ?? targetPage);
        setLastPage(res.data.pagination?.last_page ?? 1);
      } finally {
        setLoading(false);
        setRefreshing(false);
        setLoadingMore(false);
      }
    },
    [isLiveAdmin, search, statusFilter]
  );

  const fetchPublicEnquiries = useCallback(async () => {
    if (!isLiveAdmin) return;
    setEnquiriesLoading(true);
    setEnquiriesError('');
    try {
      const res = await mobileApiRequest<{ items?: ApiPublicEnquiry[] }>(
        LARAVEL_API_ROUTES.ADMIN.CONTACT_ENQUIRIES,
        { method: 'GET' }
      );
      if (!res.success || !res.data) {
        setEnquiriesError(res.message || 'Unable to load public enquiries.');
        return;
      }
      setPublicEnquiries(res.data.items ?? []);
    } finally {
      setEnquiriesLoading(false);
    }
  }, [isLiveAdmin]);

  const handleUpdateEnquiryStatus = async (id: string, status: 'reviewed' | 'resolved') => {
    setUpdatingEnquiryId(id);
    try {
      const res = await mobileApiRequest<{ status?: string }>(
        LARAVEL_API_ROUTES.ADMIN.CONTACT_ENQUIRY_STATUS(id),
        { method: 'PATCH', body: JSON.stringify({ status }) }
      );
      if (!res.success) {
        mobileNotify.error(res.message || 'Unable to update enquiry status.');
        return;
      }
      mobileNotify.success(`Enquiry marked as ${status}.`);
      void fetchPublicEnquiries();
    } finally {
      setUpdatingEnquiryId(null);
    }
  };

  useEffect(() => {
    if (!isLiveAdmin) return;
    void fetchPublicEnquiries();
  }, [isLiveAdmin, fetchPublicEnquiries]);

  useEffect(() => {
    if (!isLiveAdmin) return;
    const timer = setTimeout(() => {
      void fetchTickets(1, 'initial');
    }, 220);
    return () => clearTimeout(timer);
  }, [fetchTickets, isLiveAdmin]);

  const openLiveTicket = async (ticket: ApiAdminTicket) => {
    setSelectedLive(ticket);
    setDetailMessages([]);
    setStatusReason('');
    setDetailLoading(true);
    try {
      const res = await mobileApiRequest<{
        ticket?: ApiAdminTicket;
        messages?: ApiAdminTicketMessage[];
      }>(LARAVEL_API_ROUTES.ADMIN.TICKET_DETAIL(ticket.id), { method: 'GET' });
      if (res.success && res.data) {
        if (res.data.ticket) setSelectedLive(res.data.ticket);
        setDetailMessages(res.data.messages ?? []);
      } else {
        mobileNotify.error(res.message || 'Unable to load ticket conversation.');
      }
    } finally {
      setDetailLoading(false);
    }
  };

  const handleUpdateTicketStatus = (ticket: ApiAdminTicket, targetStatus: 'open' | 'in_progress' | 'resolved' | 'closed') => {
    if (!isLiveAdmin || updatingStatus) return;
    const labelMap: Record<typeof targetStatus, string> = {
      open: 'Open',
      in_progress: 'In Progress',
      resolved: 'Resolved',
      closed: 'Closed',
    };
    showConfirmDialog({
      title: `Mark ticket as ${labelMap[targetStatus]}?`,
      description: `Update "${ticket.subject}" to ${labelMap[targetStatus]}. This change is recorded in Audit Logs.`,
      confirmLabel: 'Update Status',
      onConfirm: () => {
        void (async () => {
          setUpdatingStatus(true);
          try {
            const res = await mobileApiRequest<{ ticket?: ApiAdminTicket }>(
              LARAVEL_API_ROUTES.ADMIN.TICKET_STATUS(ticket.id),
              {
                method: 'PATCH',
                body: JSON.stringify({
                  status: targetStatus,
                  reason: statusReason.trim() || undefined,
                }),
              }
            );
            if (!res.success) {
              mobileNotify.error(res.message || 'Unable to update ticket status.');
              return;
            }
            const updated = res.data?.ticket;
            if (updated) {
              setSelectedLive(updated);
              setLiveItems((prev) => prev.map((t) => (t.id === updated.id ? { ...t, ...updated } : t)));
            }
            setStatusReason('');
            mobileNotify.success(`Ticket marked as ${labelMap[targetStatus]}.`);
            void fetchTickets(1, 'refresh');
          } finally {
            setUpdatingStatus(false);
          }
        })();
      },
    });
  };

  const filteredDemo = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tickets.filter((t) => {
      const matchesStatus = statusFilter === 'All' || t.status === statusFilter;
      const matchesQ =
        !q ||
        t.ticketNumber.toLowerCase().includes(q) ||
        t.subject.toLowerCase().includes(q) ||
        t.userName.toLowerCase().includes(q);
      return matchesStatus && matchesQ;
    });
  }, [tickets, search, statusFilter]);

  return (
    <AdminSectionShell
      eyebrow="Customer Experience"
      title="Support Tickets"
      subtitle="Review customer and reseller inquiries, public website enquiries, and manage escalations."
      refreshing={isLiveAdmin ? refreshing || enquiriesLoading : false}
      onRefresh={
        isLiveAdmin
          ? () => {
              if (activeTab === 'Public Enquiries') void fetchPublicEnquiries();
              else void fetchTickets(1, 'refresh');
            }
          : undefined
      }
    >
      <AdminFilterChips
        options={['Support Tickets', 'Public Enquiries'] as const}
        selected={activeTab}
        onSelect={setActiveTab}
      />

      {activeTab === 'Public Enquiries' ? (
        !isLiveAdmin ? (
          <AdminEmptyState
            title="Live Backend Required"
            description="Public contact enquiries are stored on the Laravel backend."
          />
        ) : enquiriesError ? (
          <View style={styles.auditErrorBox}>
            <Text style={styles.auditErrorText}>{enquiriesError}</Text>
            <Pressable onPress={() => void fetchPublicEnquiries()}>
              <Text style={styles.auditRetryText}>Retry</Text>
            </Pressable>
          </View>
        ) : enquiriesLoading && publicEnquiries.length === 0 ? (
          <View style={styles.auditLoader}>
            <InlineLoading />
          </View>
        ) : publicEnquiries.length === 0 ? (
          <AdminEmptyState
            title="No Public Enquiries Yet"
            description="Enquiries submitted from the public Contact page or mobile Login Support will appear here."
          />
        ) : (
          publicEnquiries.map((enq) => (
            <View
              key={enq.id}
              style={[
                styles.card,
                { backgroundColor: colors.surface, borderColor: colors.border, gap: 8 },
              ]}
            >
              <View style={styles.rowBetween}>
                <Text style={[styles.monoAccent, { color: colors.primary }]}>
                  {enq.reference}
                </Text>
                <StatusBadge
                  status={
                    enq.status === 'resolved'
                      ? 'Resolved'
                      : enq.status === 'reviewed'
                        ? 'In Progress'
                        : 'Open'
                  }
                />
              </View>
              <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
                {enq.full_name} · {enq.topic}
              </Text>
              <Text style={[styles.subText, { color: colors.textSecondary }]}>
                {enq.email} · {enq.phone}
              </Text>
              <Text style={[styles.subText, { color: colors.textPrimary }]}>{enq.message}</Text>
              <View style={[styles.rowBetween, { marginTop: 4 }]}>
                <Text style={[styles.subText, { color: colors.textSecondary }]}>
                  {enq.created_at ? enq.created_at.slice(0, 16).replace('T', ' ') : ''}
                </Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  {enq.status === 'new' ? (
                    <Pressable
                      disabled={updatingEnquiryId === enq.id}
                      onPress={() => void handleUpdateEnquiryStatus(enq.id, 'reviewed')}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: colors.border,
                        backgroundColor: colors.background,
                      }}
                    >
                      <Text style={{ fontFamily: THEME.fonts.semibold, fontSize: 11, color: colors.textPrimary }}>
                        Mark Reviewed
                      </Text>
                    </Pressable>
                  ) : null}
                  {enq.status !== 'resolved' ? (
                    <Pressable
                      disabled={updatingEnquiryId === enq.id}
                      onPress={() => void handleUpdateEnquiryStatus(enq.id, 'resolved')}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        borderRadius: 8,
                        backgroundColor: '#2563EB',
                      }}
                    >
                      <Text style={{ fontFamily: THEME.fonts.semibold, fontSize: 11, color: '#FFFFFF' }}>
                        Mark Resolved
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            </View>
          ))
        )
      ) : (
        <>

      <AdminKpiGrid
        items={
          isLiveAdmin
            ? [
                { label: 'Total Matching', value: String(summary.total) },
                { label: 'Open', value: String(summary.open), accent: THEME.colors.warning },
                { label: 'In Progress', value: String(summary.in_progress), accent: THEME.colors.electricBlue },
                { label: 'Resolved', value: String(summary.resolved), accent: THEME.colors.tealDark },
              ]
            : [
                { label: 'Visible Tickets', value: String(filteredDemo.length) },
                { label: 'Open', value: String(tickets.filter((t) => t.status === 'Open').length), accent: THEME.colors.warning },
                { label: 'In Progress', value: String(tickets.filter((t) => t.status === 'In Progress').length), accent: THEME.colors.electricBlue },
                { label: 'Resolved', value: String(tickets.filter((t) => t.status === 'Resolved').length), accent: THEME.colors.tealDark },
              ]
        }
      />

      <AdminSearchBar
        value={search}
        onChangeText={setSearch}
        placeholder="Search ticket ID, subject, name, email, or phone..."
      />

      <AdminFilterChips
        options={TICKET_STATUS_CHIPS}
        selected={statusFilter}
        onSelect={setStatusFilter}
      />

      {isLiveAdmin ? (
        <>
          {error ? (
            <View style={styles.auditErrorBox}>
              <Text style={styles.auditErrorText}>{error}</Text>
              <Pressable onPress={() => void fetchTickets(1, 'initial')}>
                <Text style={styles.auditRetryText}>Retry</Text>
              </Pressable>
            </View>
          ) : null}

          {loading ? (
            <View style={styles.auditLoader}>
              <InlineLoading />
            </View>
          ) : liveItems.length === 0 ? (
            <AdminEmptyState
              title="No Support Tickets Found"
              description="No support tickets matched the current search or status filter."
            />
          ) : (
            <>
              {liveItems.map((ticket) => (
                <Pressable
                  key={ticket.id}
                  onPress={() => void openLiveTicket(ticket)}
                  style={({ pressed }) => [
                    styles.card,
                    { backgroundColor: colors.surface, borderColor: colors.border },
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={styles.rowBetween}>
                    <Text style={[styles.monoAccent, { color: colors.primary }]}>
                      #{ticket.id.slice(0, 8).toUpperCase()}
                    </Text>
                    <StatusBadge status={ticket.status_label || ticket.status} />
                  </View>
                  <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>{ticket.subject}</Text>
                  <Text style={[styles.subText, { color: colors.textSecondary }]}>
                    {ticket.customer?.full_name || 'Customer'} · {ticket.category || 'General'} · {ticket.messages_count} msg · {formatAdminDate(ticket.updated_at || ticket.created_at || '')}
                  </Text>
                </Pressable>
              ))}

              {page < lastPage ? (
                <View style={styles.auditFooterWrap}>
                  <Pressable
                    disabled={loadingMore}
                    style={[styles.auditLoadMoreBtn, { borderColor: colors.border }]}
                    onPress={() => void fetchTickets(page + 1, 'more')}
                  >
                    {loadingMore ? (
                      <ButtonLoadingContent label="Loading..." color={colors.primary} />
                    ) : (
                      <Text style={[styles.auditRetryText, { color: colors.primary }]}>Load More Tickets</Text>
                    )}
                  </Pressable>
                </View>
              ) : null}
            </>
          )}
        </>
      ) : filteredDemo.length === 0 ? (
        <AdminEmptyState
          title="No Support Tickets in Queue"
          description="No local session tickets matched your filter."
        />
      ) : (
        filteredDemo.map((ticket) => (
          <Pressable
            key={ticket.id}
            onPress={() => setSelectedDemo(ticket)}
            style={({ pressed }) => [
              styles.card,
              { backgroundColor: colors.surface, borderColor: colors.border },
              pressed && styles.pressed,
            ]}
          >
            <View style={styles.rowBetween}>
              <Text style={[styles.monoAccent, { color: colors.primary }]}>{ticket.ticketNumber}</Text>
              <StatusBadge status={ticket.status} />
            </View>
            <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>{ticket.subject}</Text>
            <Text style={[styles.subText, { color: colors.textSecondary }]}>
              {ticket.userName} · {ticket.category} · {formatAdminDate(ticket.updatedAt)}
            </Text>
          </Pressable>
        ))
      )}

      <AdminDetailModal
        visible={Boolean(selectedLive || selectedDemo)}
        title={selectedLive?.subject || selectedDemo?.subject || 'Support Ticket'}
        subtitle={
          selectedLive
            ? `#${selectedLive.id.slice(0, 8).toUpperCase()} · ${selectedLive.customer?.email || selectedLive.user_id}`
            : selectedDemo
              ? `${selectedDemo.ticketNumber} · ${selectedDemo.userEmail}`
              : undefined
        }
        onClose={() => {
          setSelectedLive(null);
          setSelectedDemo(null);
        }}
      >
        {selectedLive ? (
          <>
            <AdminDetailRow label="Status" value={selectedLive.status_label || selectedLive.status} />
            <AdminDetailRow label="Customer" value={selectedLive.customer?.full_name || 'Customer'} />
            <AdminDetailRow label="Category" value={selectedLive.category || 'General'} />
            <AdminDetailRow label="Priority" value={selectedLive.priority.toUpperCase()} last />

            {detailLoading ? (
              <View style={styles.auditLoader}>
                <InlineLoading />
              </View>
            ) : detailMessages.length === 0 ? (
              <Text style={[styles.subText, { color: colors.textSecondary }]}>No messages recorded on this ticket yet.</Text>
            ) : (
              detailMessages.map((m) => (
                <View
                  key={m.id}
                  style={[
                    styles.msgBubble,
                    { backgroundColor: colors.background, borderColor: colors.border },
                  ]}
                >
                  <Text style={[styles.msgAuthor, { color: colors.textPrimary }]}>
                    {m.sender?.full_name || 'User'} ({m.sender?.role || 'customer'})
                  </Text>
                  <Text style={[styles.subText, { color: colors.textSecondary }]}>{m.message}</Text>
                </View>
              ))
            )}

            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Audit Note (Optional)</Text>
            <FintechInput
              value={statusReason}
              onChangeText={setStatusReason}
              placeholder="Reason for status update..."
            />

            <View style={styles.segmentRow}>
              {(['open', 'in_progress', 'resolved', 'closed'] as const).map((st) => {
                const active = selectedLive.status === st;
                return (
                  <Pressable
                    key={st}
                    disabled={updatingStatus || active}
                    style={[
                      styles.segmentBtn,
                      active && styles.segmentBtnActive,
                      (updatingStatus || active) && { opacity: active ? 1 : 0.6 },
                    ]}
                    onPress={() => handleUpdateTicketStatus(selectedLive, st)}
                  >
                    <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                      {st === 'in_progress' ? 'In Progress' : st.charAt(0).toUpperCase() + st.slice(1)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </>
        ) : selectedDemo ? (
          <>
            <AdminDetailRow label="Status" value={selectedDemo.status} />
            <AdminDetailRow label="Category" value={selectedDemo.category} />
            <AdminDetailRow label="Priority" value={selectedDemo.priority} last />
            {selectedDemo.messages.map((m) => (
              <View
                key={m.id}
                style={[
                  styles.msgBubble,
                  { backgroundColor: colors.background, borderColor: colors.border },
                ]}
              >
                <Text style={[styles.msgAuthor, { color: colors.textPrimary }]}>
                  {m.senderName} ({m.senderRole})
                </Text>
                <Text style={[styles.subText, { color: colors.textSecondary }]}>{m.message}</Text>
              </View>
            ))}
          </>
        ) : null}
      </AdminDetailModal>
        </>
      )}
    </AdminSectionShell>
  );
}

// ---------------------------------------------------------------------------
// 13. REPORTS (Platform Overview & Ledger Summary)
// ---------------------------------------------------------------------------

export function AdminReportsScreen() {
  const { user, wallet, transactions, isDemoMode, authSource, refreshLaravelWalletData } = useMobileAuth();
  const { colors } = useAppTheme();
  const [refreshing, setRefreshing] = useState(false);
  const [period, setPeriod] = useState<'All' | 'Credits' | 'Debits'>('All');
  const [platformOverview, setPlatformOverview] = useState<{
    transactions_total: number;
    transactions_successful: number;
    wallet_float_kobo: number;
    audit_logs_total: number;
  } | null>(null);

  const isLiveAdmin = !isDemoMode && authSource === 'laravel' && canAccessAdminPortal(user);

  const fetchOverview = useCallback(async () => {
    if (!isLiveAdmin) return;
    const res = await mobileApiRequest<{
      transactions?: { total?: number; successful?: number };
      wallets?: { total_float_kobo?: number };
      audit_logs?: { total?: number };
    }>(LARAVEL_API_ROUTES.ADMIN.METRICS, { method: 'GET' });
    if (res.success && res.data) {
      setPlatformOverview({
        transactions_total: Number(res.data.transactions?.total ?? 0),
        transactions_successful: Number(res.data.transactions?.successful ?? 0),
        wallet_float_kobo: Number(res.data.wallets?.total_float_kobo ?? 0),
        audit_logs_total: Number(res.data.audit_logs?.total ?? 0),
      });
    }
  }, [isLiveAdmin]);

  useEffect(() => {
    void fetchOverview();
  }, [fetchOverview]);

  const handleRefresh = useCallback(async () => {
    if (!isLiveAdmin) return;
    setRefreshing(true);
    try {
      await Promise.all([refreshLaravelWalletData(), fetchOverview()]);
    } finally {
      setRefreshing(false);
    }
  }, [isLiveAdmin, refreshLaravelWalletData, fetchOverview]);

  const metrics = useMemo(() => {
    let creditsKobo = 0;
    let debitsKobo = 0;
    let successCount = 0;
    for (const tx of transactions) {
      if (tx.direction === 'credit') creditsKobo += tx.amountKobo;
      else debitsKobo += tx.amountKobo;
      if (tx.status === 'Successful') successCount += 1;
    }
    const totalKobo = creditsKobo + debitsKobo;
    return { creditsKobo, debitsKobo, totalKobo, successCount };
  }, [transactions]);

  const creditPct =
    metrics.totalKobo > 0 ? Math.round((metrics.creditsKobo / metrics.totalKobo) * 100) : 0;
  const debitPct =
    metrics.totalKobo > 0 ? Math.round((metrics.debitsKobo / metrics.totalKobo) * 100) : 0;

  return (
    <AdminSectionShell
      eyebrow="Analytics & Summary"
      title="Financial & Operational Reports"
      subtitle="Platform-wide transaction totals, wallet float liability, and ledger flow breakdown."
      refreshing={refreshing}
      onRefresh={() => void handleRefresh()}
    >
      {isLiveAdmin && platformOverview ? (
        <AdminKpiGrid
          items={[
            { label: 'Platform Transactions', value: platformOverview.transactions_total.toLocaleString(), accent: THEME.colors.electricBlue },
            { label: 'Successful Orders', value: platformOverview.transactions_successful.toLocaleString(), accent: THEME.colors.tealDark },
            { label: 'Platform Wallet Float', value: formatKobo(platformOverview.wallet_float_kobo), accent: THEME.colors.violet },
            { label: 'Audited Operations', value: platformOverview.audit_logs_total.toLocaleString() },
          ]}
        />
      ) : null}

      <AdminFilterChips
        options={['All', 'Credits', 'Debits'] as const}
        selected={period}
        onSelect={setPeriod}
      />

      <AdminKpiGrid
        items={[
          { label: 'Session Throughput', value: formatKobo(metrics.totalKobo), accent: THEME.colors.electricBlue },
          { label: 'Total Credits', value: formatKobo(metrics.creditsKobo), accent: THEME.colors.tealDark },
          { label: 'Total Debits', value: formatKobo(metrics.debitsKobo), accent: THEME.colors.danger },
          { label: 'Current Balance', value: wallet ? formatKobo(wallet.availableBalanceKobo) : '₦0.00' },
        ]}
      />

      <View
        style={[
          styles.card,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
          Ledger Flow Breakdown ({transactions.length} records)
        </Text>

        {(period === 'All' || period === 'Credits') ? (
          <View style={styles.barGroup}>
            <View style={styles.rowBetween}>
              <Text style={[styles.subText, { color: colors.textSecondary }]}>Credits ({creditPct}%)</Text>
              <Text style={[styles.monoVal, { color: THEME.colors.tealDark }]}>
                {formatKobo(metrics.creditsKobo)}
              </Text>
            </View>
            <View style={[styles.barTrack, { backgroundColor: colors.background }]}>
              <View style={[styles.barFillTeal, { width: `${Math.max(4, creditPct)}%` }]} />
            </View>
          </View>
        ) : null}

        {(period === 'All' || period === 'Debits') ? (
          <View style={styles.barGroup}>
            <View style={styles.rowBetween}>
              <Text style={[styles.subText, { color: colors.textSecondary }]}>Debits ({debitPct}%)</Text>
              <Text style={[styles.monoVal, { color: THEME.colors.electricBlue }]}>
                {formatKobo(metrics.debitsKobo)}
              </Text>
            </View>
            <View style={[styles.barTrack, { backgroundColor: colors.background }]}>
              <View style={[styles.barFillBlue, { width: `${Math.max(4, debitPct)}%` }]} />
            </View>
          </View>
        ) : null}
      </View>
    </AdminSectionShell>
  );
}

// ---------------------------------------------------------------------------
// 14. AUDIT LOGS
// ---------------------------------------------------------------------------

function formatAuditValues(values: Record<string, unknown> | null | undefined): string {
  if (!values || typeof values !== 'object') return '—';
  const entries = Object.entries(values);
  if (entries.length === 0) return '—';
  return entries.map(([k, v]) => `${k}: ${String(v ?? 'null')}`).join(' · ');
}

export function AdminAuditLogsScreen() {
  const { user, isDemoMode, authSource } = useMobileAuth();
  const { colors } = useAppTheme();
  const enabled = !isDemoMode && authSource === 'laravel' && canAccessAdminPortal(user);

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [items, setItems] = useState<ApiAuditLogEntry[]>([]);
  const [pagination, setPagination] = useState<ApiAuditLogPayload['pagination'] | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<ApiAuditLogEntry | null>(null);
  const seqRef = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 350);
    return () => clearTimeout(t);
  }, [search]);

  const fetchLogs = useCallback(
    async (page: number, mode: 'replace' | 'append' | 'refresh') => {
      if (!enabled) return;
      const seq = ++seqRef.current;
      if (mode === 'append') setLoadingMore(true);
      else if (mode === 'refresh') setRefreshing(true);
      else setLoading(true);
      setError('');

      try {
        const params = [`per_page=25`, `page=${page}`];
        if (debouncedSearch) {
          params.push(`search=${encodeURIComponent(debouncedSearch)}`);
        }
        const res = await mobileApiRequest<ApiAuditLogPayload>(
          `${LARAVEL_API_ROUTES.ADMIN.AUDIT_LOGS}?${params.join('&')}`,
          { method: 'GET' }
        );
        if (seq !== seqRef.current) return;

        if (!res.success || !res.data || !Array.isArray(res.data.items)) {
          setError(res.message || 'Could not load audit logs.');
          return;
        }

        setItems((prev) => (mode === 'append' ? [...prev, ...res.data!.items] : res.data!.items));
        setPagination(res.data.pagination);
        setHasLoaded(true);
      } finally {
        if (seq === seqRef.current) {
          setLoading(false);
          setLoadingMore(false);
          setRefreshing(false);
        }
      }
    },
    [enabled, debouncedSearch]
  );

  useEffect(() => {
    if (!enabled) return;
    setItems([]);
    setPagination(null);
    void fetchLogs(1, 'replace');
  }, [enabled, fetchLogs]);

  const hasMore = pagination ? pagination.current_page < pagination.last_page : false;

  return (
    <AdminSectionShell
      eyebrow="Security & Compliance"
      title="Audit Logs"
      subtitle="Immutable trail of administrative actions, status updates, and tier changes."
      refreshing={refreshing}
      onRefresh={enabled ? () => void fetchLogs(1, 'refresh') : undefined}
    >

      <AdminSearchBar
        value={search}
        onChangeText={setSearch}
        placeholder="Search actor, action, entity type, or target ID..."
      />

      {error ? (
        <View style={styles.auditErrorBox} accessibilityRole="alert">
          <Text style={styles.auditErrorText}>{error}</Text>
          <Pressable onPress={() => void fetchLogs(1, 'replace')}>
            <Text style={styles.auditRetryText}>Retry</Text>
          </Pressable>
        </View>
      ) : null}

      {enabled && loading && items.length === 0 ? (
        <View style={styles.auditLoader}>
          <InlineLoading size="page" label="Loading..." />
        </View>
      ) : null}

      {enabled && !loading && !error && hasLoaded && items.length === 0 ? (
        <AdminEmptyState
          title={debouncedSearch ? 'No matching audit events' : 'No audit log entries yet'}
          description={
            debouncedSearch
              ? 'Clear your search to inspect available audit events.'
              : 'Administrative actions (account activations, suspensions, tier updates) will appear here.'
          }
        />
      ) : null}

      {items.map((log) => (
        <Pressable
          key={log.id}
          onPress={() => setSelected(log)}
          style={({ pressed }) => [
            styles.card,
            { backgroundColor: colors.surface, borderColor: colors.border },
            pressed && styles.pressed,
          ]}
        >
          <Text style={[styles.monoAccent, { color: colors.primary }]}>{log.action}</Text>
          <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
            {log.actor ? `${log.actor.full_name} (${log.actor.email})` : 'System'}
          </Text>
          <Text style={[styles.subText, { color: colors.textSecondary }]} numberOfLines={2}>
            New: {formatAuditValues(log.new_values)}
          </Text>
          <Text style={[styles.monoSmall, { color: colors.textSecondary }]}>
            {log.entity_type || 'record'} · {formatAdminDate(log.created_at)}
          </Text>
        </Pressable>
      ))}

      {pagination && items.length > 0 ? (
        <View style={styles.auditFooterWrap}>
          <Text style={[styles.subText, { color: colors.textSecondary }]}>
            Showing {items.length} of {pagination.total} log{pagination.total === 1 ? '' : 's'}
          </Text>
          {hasMore ? (
            <Pressable
              style={[
                styles.auditLoadMoreBtn,
                { borderColor: colors.border, backgroundColor: colors.surface },
              ]}
              disabled={loadingMore}
              onPress={() => void fetchLogs(pagination.current_page + 1, 'append')}
            >
              {loadingMore ? (
                <ButtonLoadingContent label="Loading..." color={colors.primary} />
              ) : (
                <Text style={[styles.cardTitle, { color: colors.primary }]}>Load more</Text>
              )}
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <AdminDetailModal
        visible={Boolean(selected)}
        title={selected?.action || 'Audit Entry'}
        subtitle={selected?.actor?.full_name || 'System'}
        onClose={() => setSelected(null)}
      >
        {selected ? (
          <>
            <AdminDetailRow label="Audit ID" value={selected.id} mono />
            <AdminDetailRow label="Actor" value={selected.actor?.full_name || 'System'} />
            <AdminDetailRow label="Actor Email" value={selected.actor?.email || '—'} />
            <AdminDetailRow label="Entity Type" value={selected.entity_type || '—'} />
            <AdminDetailRow label="Entity ID" value={selected.entity_id || '—'} mono />
            <AdminDetailRow label="Previous Values" value={formatAuditValues(selected.old_values)} />
            <AdminDetailRow label="New Values" value={formatAuditValues(selected.new_values)} />
            <AdminDetailRow label="Timestamp" value={formatAdminDate(selected.created_at)} last />
          </>
        ) : null}
      </AdminDetailModal>
    </AdminSectionShell>
  );
}

// ---------------------------------------------------------------------------
// 15. STAFF MANAGEMENT
// ---------------------------------------------------------------------------

const ROLE_OPTIONS: Array<{ value: 'customer' | 'reseller' | 'admin' | 'super_admin'; label: string }> = [
  { value: 'customer', label: 'Customer' },
  { value: 'reseller', label: 'Reseller' },
  { value: 'admin', label: 'Admin' },
  { value: 'super_admin', label: 'Super Admin' },
];

function formatRoleLabel(role: string): string {
  switch (role) {
    case 'super_admin':
      return 'Super Admin';
    case 'admin':
      return 'Administrator';
    case 'reseller':
      return 'Reseller';
    default:
      return 'Customer';
  }
}

export function AdminStaffManagementScreen() {
  const { user, isDemoMode, authSource, signOut } = useMobileAuth();
  const { colors } = useAppTheme();
  const [users, setUsers] = useState<SuperAdminUserRow[]>([]);
  const [summary, setSummary] = useState<SuperAdminUserSummary | null>(null);
  const [roleDrafts, setRoleDrafts] = useState<Record<string, string>>({});
  const [roleFilter, setRoleFilter] = useState<'all' | 'customer' | 'reseller' | 'admin' | 'super_admin'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'Active' | 'Suspended'>('all');
  const [search, setSearch] = useState('');
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(false);
  const [savingId, setSavingId] = useState('');
  const [togglingId, setTogglingId] = useState('');
  const [error, setError] = useState('');
  const [editTarget, setEditTarget] = useState<SuperAdminUserRow | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editState, setEditState] = useState('');
  const [editReason, setEditReason] = useState('');
  const [savingDetails, setSavingDetails] = useState(false);
  const isLiveSuperAdmin =
    canAccessSuperAdminPortal(user) && !isDemoMode && authSource === 'laravel';

  const loadUsers = useCallback(async () => {
    if (!isLiveSuperAdmin) return;
    setLoading(true);
    setError('');
    const params = new URLSearchParams({ per_page: '100' });
    if (roleFilter !== 'all') params.set('role', roleFilter);
    if (statusFilter !== 'all') params.set('status', statusFilter);
    if (search.trim() !== '') params.set('search', search.trim());

    const response = await mobileApiRequest<ApiAllUsersPayload>(
      `${LARAVEL_API_ROUTES.ADMIN.ALL_USERS}?${params.toString()}`,
      { timeoutMs: 10000 }
    );
    setLoading(false);
    if (response.statusCode === 401) {
      await signOut();
      return;
    }
    if (!response.success || !Array.isArray(response.data?.items)) {
      setError(response.message || 'Unable to load user directory.');
      return;
    }
    const items = response.data.items;
    setUsers(items);
    if (response.data.summary) {
      setSummary(response.data.summary);
    }
    const nextDrafts: Record<string, string> = {};
    for (const u of items) {
      nextDrafts[u.id] = u.role;
    }
    setRoleDrafts(nextDrafts);
  }, [isLiveSuperAdmin, roleFilter, statusFilter, search, signOut]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const updateUserRole = async (member: SuperAdminUserRow) => {
    if (!isLiveSuperAdmin || member.id === user?.id || reason.trim().length < 8) return;
    const nextRole = roleDrafts[member.id] ?? member.role;
    if (nextRole === member.role) return;
    setSavingId(member.id);
    const response = await mobileApiRequest<{
      user?: { id: string; role: string };
    }>(LARAVEL_API_ROUTES.ADMIN.ALL_USER_ROLE(member.id), {
      method: 'PATCH',
      body: JSON.stringify({ role: nextRole, reason: reason.trim() }),
      timeoutMs: 10000,
    });
    setSavingId('');
    if (response.statusCode === 401) {
      await signOut();
      return;
    }
    const updatedUser = response.data?.user;
    if (!response.success || !updatedUser) {
      const msg = response.message || 'The user role could not be updated.';
      setError(msg);
      mobileNotify.error(msg, { title: 'Role Update Failed' });
      return;
    }
    setUsers((previous) =>
      previous.map((item) =>
        item.id === member.id ? { ...item, role: updatedUser.role } : item
      )
    );
    setReason('');
    setError('');
    mobileNotify.success(`${member.full_name} is now ${formatRoleLabel(updatedUser.role)}.`, {
      title: 'Role Updated',
    });
  };

  const confirmUserRoleChange = (member: SuperAdminUserRow) => {
    if (!isLiveSuperAdmin || member.id === user?.id || savingId) return;
    const nextRole = roleDrafts[member.id] ?? member.role;
    if (nextRole === member.role) {
      mobileNotify.info('Select a different role before saving.', { title: 'No Change' });
      return;
    }
    if (reason.trim().length < 8) {
      mobileNotify.error('Provide an audit reason of at least 8 characters.', {
        title: 'Reason Required',
      });
      return;
    }
    showConfirmDialog({
      title: 'Confirm Role Change',
      description: `Change ${member.full_name} (${member.email}) from ${formatRoleLabel(member.role)} to ${formatRoleLabel(nextRole)}? This action is recorded in the audit log.`,
      confirmLabel: 'Confirm',
      variant: 'danger',
      onConfirm: () => void updateUserRole(member),
    });
  };

  const toggleUserStatus = async (member: SuperAdminUserRow) => {
    if (!isLiveSuperAdmin || member.id === user?.id) return;
    const nextStatus = member.status === 'Suspended' ? 'Active' : 'Suspended';
    setTogglingId(member.id);
    const response = await mobileApiRequest<{
      user?: { id: string; status: string };
    }>(LARAVEL_API_ROUTES.ADMIN.USER_STATUS(member.id), {
      method: 'PATCH',
      body: JSON.stringify({
        status: nextStatus,
        reason: reason.trim().length >= 4 ? reason.trim() : `Super Admin set status to ${nextStatus}`,
      }),
      timeoutMs: 10000,
    });
    setTogglingId('');
    if (response.statusCode === 401) {
      await signOut();
      return;
    }
    const updatedUser = response.data?.user;
    if (!response.success || !updatedUser) {
      const msg = response.message || 'Could not update user status.';
      setError(msg);
      mobileNotify.error(msg, { title: 'Status Update Failed' });
      return;
    }
    setUsers((previous) =>
      previous.map((item) =>
        item.id === member.id ? { ...item, status: updatedUser.status } : item
      )
    );
    setError('');
    mobileNotify.success(`${member.full_name} is now ${updatedUser.status}.`, {
      title: 'Status Updated',
    });
  };

  const confirmToggleStatus = (member: SuperAdminUserRow) => {
    if (!isLiveSuperAdmin || member.id === user?.id || togglingId) return;
    const nextStatus = member.status === 'Suspended' ? 'Active' : 'Suspended';
    showConfirmDialog({
      title: `${nextStatus === 'Suspended' ? 'Suspend' : 'Activate'} User`,
      description: `Set ${member.full_name} (${member.email}) status to ${nextStatus}?`,
      confirmLabel: nextStatus === 'Suspended' ? 'Suspend' : 'Activate',
      variant: nextStatus === 'Suspended' ? 'danger' : 'primary',
      onConfirm: () => void toggleUserStatus(member),
    });
  };

  const openEditDetails = (member: SuperAdminUserRow) => {
    setEditTarget(member);
    setEditFullName(member.full_name || '');
    setEditEmail(member.email || '');
    setEditPhone(member.phone || '');
    setEditState(member.state || '');
    setEditReason('');
  };

  const saveEditDetails = async () => {
    if (!isLiveSuperAdmin || !editTarget || savingDetails) return;
    if (editFullName.trim().length < 2) {
      mobileNotify.error('Full name must be at least 2 characters.');
      return;
    }
    if (!editEmail.includes('@')) {
      mobileNotify.error('Enter a valid email address.');
      return;
    }
    if (editReason.trim().length < 8) {
      mobileNotify.error('Provide an audit reason of at least 8 characters.');
      return;
    }
    setSavingDetails(true);
    try {
      const response = await mobileApiRequest<{
        user?: SuperAdminUserRow;
      }>(LARAVEL_API_ROUTES.ADMIN.ALL_USER_DETAILS(editTarget.id), {
        method: 'PATCH',
        body: JSON.stringify({
          full_name: editFullName.trim(),
          email: editEmail.trim(),
          phone: editPhone.trim() || null,
          state: editState.trim() || null,
          reason: editReason.trim(),
        }),
        timeoutMs: 10000,
      });
      if (response.statusCode === 401) {
        await signOut();
        return;
      }
      const updated = response.data?.user;
      if (!response.success || !updated) {
        mobileNotify.error(response.message || 'Could not update user details.');
        return;
      }
      setUsers((prev) =>
        prev.map((item) => (item.id === editTarget.id ? { ...item, ...updated } : item))
      );
      setEditTarget(null);
      mobileNotify.success(`Updated details for ${updated.full_name}.`, { title: 'Details Saved' });
    } finally {
      setSavingDetails(false);
    }
  };

  return (
    <AdminSectionShell
      eyebrow="Super Admin · Access & RBAC"
      title="User & Role Management"
      subtitle="Manage all user accounts (Customer, Reseller, Admin, Super Admin), update roles with audit trails, and suspend or activate accounts."
      refreshing={loading}
      onRefresh={() => void loadUsers()}
    >
      {!isLiveSuperAdmin ? (
        <Text style={{ color: colors.textSecondary }}>
          Sign in as a Super Admin to manage user roles and statuses.
        </Text>
      ) : null}

      {user ? (
        <View
          style={[
            styles.card,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <View style={styles.rowBetween}>
            <Text style={[styles.monoAccent, { color: colors.primary }]}>ACTIVE SESSION</Text>
            <StatusBadge status={user.status} />
          </View>
          <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>{user.fullName}</Text>
          <Text style={[styles.subText, { color: colors.textSecondary }]}>
            {user.email} · Role: {formatRoleLabel(user.role)}
          </Text>
        </View>
      ) : null}

      {isLiveSuperAdmin ? (
        <>
          {summary ? (
            <AdminKpiGrid
              items={[
                { label: 'Total Users', value: String(summary.total) },
                { label: 'Customers', value: String(summary.customers) },
                { label: 'Resellers', value: String(summary.resellers) },
                { label: 'Admins / Super', value: String(summary.admins + summary.super_admins) },
              ]}
            />
          ) : null}

          <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
            Audit reason (at least 8 characters for role changes)
          </Text>
          <FintechInput
            value={reason}
            onChangeText={setReason}
            placeholder="Explain why this role or status change is required"
            maxLength={500}
            accessibilityLabel="Role change audit reason"
          />
          <AdminSearchBar
            value={search}
            onChangeText={setSearch}
            placeholder="Search name, email, or phone..."
          />

          <AdminFilterChips
            options={['all', 'customer', 'reseller', 'admin', 'super_admin'] as const}
            selected={roleFilter}
            onSelect={setRoleFilter}
          />

          <AdminFilterChips
            options={['all', 'Active', 'Suspended'] as const}
            selected={statusFilter}
            onSelect={setStatusFilter}
          />

          {error ? (
            <Text style={{ color: THEME.colors.danger }} accessibilityRole="alert">
              {error}
            </Text>
          ) : null}
          {loading && users.length === 0 ? (
            <InlineLoading size="page" label="Loading..." />
          ) : (
            users.map((member) => {
              const isSelf = member.id === user?.id;
              const draftRole = roleDrafts[member.id] ?? member.role;
              const roleChanged = draftRole !== member.role;
              return (
                <View
                  key={member.id}
                  style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}
                >
                  <View style={styles.rowBetween}>
                    <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>{member.full_name}</Text>
                    <StatusBadge status={member.status} />
                  </View>
                  <Text style={[styles.subText, { color: colors.textSecondary }]}>
                    {member.email}
                    {member.phone ? ` · ${member.phone}` : ''}
                    {member.state ? ` · ${member.state}` : ''}
                  </Text>
                  <View style={styles.rowBetween}>
                    <Text style={[styles.monoAccent, { color: colors.primary }]}>
                      {formatRoleLabel(member.role)}
                      {isSelf ? ' (You)' : ''}
                    </Text>
                    <Text style={[styles.monoSmall, { color: colors.textSecondary }]}>
                      Wallet: {formatKobo(member.wallet_available_balance_kobo ?? 0)}
                    </Text>
                  </View>

                  <View style={styles.roleChipRow}>
                    {ROLE_OPTIONS.map((opt) => {
                      const active = draftRole === opt.value;
                      return (
                        <Pressable
                          key={opt.value}
                          disabled={isSelf}
                          onPress={() =>
                            setRoleDrafts((prev) => ({ ...prev, [member.id]: opt.value }))
                          }
                          style={[
                            styles.roleChip,
                            {
                              borderColor: active ? colors.primary : colors.border,
                              backgroundColor: active ? `${colors.primary}1A` : 'transparent',
                            },
                            isSelf && { opacity: 0.5 },
                          ]}
                        >
                          <Text
                            style={[
                              styles.roleChipText,
                              { color: active ? colors.primary : colors.textSecondary },
                            ]}
                          >
                            {opt.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  <View style={styles.actionRow}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Edit ${member.full_name} details`}
                      onPress={() => openEditDetails(member)}
                      style={({ pressed }) => [
                        styles.outlineBtn,
                        { borderColor: colors.primary },
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={[styles.outlineBtnText, { color: colors.primary }]}>Edit</Text>
                    </Pressable>

                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Save ${member.full_name} role`}
                      disabled={isSelf || savingId === member.id || !roleChanged || reason.trim().length < 8}
                      onPress={() => confirmUserRoleChange(member)}
                      style={({ pressed }) => [
                        styles.primaryBtn,
                        styles.actionBtnFlex,
                        (isSelf || savingId === member.id || !roleChanged || reason.trim().length < 8) && {
                          opacity: 0.5,
                        },
                        pressed && styles.pressed,
                      ]}
                    >
                      {savingId === member.id ? (
                        <ButtonLoadingContent label="Saving..." />
                      ) : (
                        <Text style={styles.primaryBtnText}>Save Role</Text>
                      )}
                    </Pressable>

                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${member.status === 'Suspended' ? 'Activate' : 'Suspend'} ${member.full_name}`}
                      disabled={isSelf || togglingId === member.id}
                      onPress={() => confirmToggleStatus(member)}
                      style={({ pressed }) => [
                        styles.outlineBtn,
                        { borderColor: member.status === 'Suspended' ? THEME.colors.success : THEME.colors.danger },
                        (isSelf || togglingId === member.id) && { opacity: 0.5 },
                        pressed && styles.pressed,
                      ]}
                    >
                      {togglingId === member.id ? (
                        <ButtonLoadingContent
                          label="..."
                          color={member.status === 'Suspended' ? THEME.colors.success : THEME.colors.danger}
                        />
                      ) : (
                        <Text
                          style={[
                            styles.outlineBtnText,
                            {
                              color:
                                member.status === 'Suspended'
                                  ? THEME.colors.success
                                  : THEME.colors.danger,
                            },
                          ]}
                        >
                          {member.status === 'Suspended' ? 'Activate' : 'Suspend'}
                        </Text>
                      )}
                    </Pressable>
                  </View>
                </View>
              );
            })
          )}
          {!loading && users.length === 0 ? (
            <Text style={[styles.subText, { color: colors.textSecondary }]}>
              No user accounts were returned for this filter.
            </Text>
          ) : null}
        </>
      ) : null}

      <AdminDetailModal
        visible={Boolean(editTarget)}
        title="Correct User Details"
        subtitle={editTarget ? `${editTarget.full_name} (${formatRoleLabel(editTarget.role)})` : undefined}
        onClose={() => {
          if (!savingDetails) setEditTarget(null);
        }}
      >
        {editTarget ? (
          <View style={{ gap: 10 }}>
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Full Name *</Text>
            <FintechInput
              value={editFullName}
              onChangeText={setEditFullName}
              placeholder="Full name"
              editable={!savingDetails}
            />
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Email Address *</Text>
            <FintechInput
              value={editEmail}
              onChangeText={setEditEmail}
              placeholder="Email address"
              autoCapitalize="none"
              keyboardType="email-address"
              editable={!savingDetails}
            />
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Phone Number</Text>
            <FintechInput
              value={editPhone}
              onChangeText={setEditPhone}
              placeholder="080..."
              keyboardType="phone-pad"
              editable={!savingDetails}
            />
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>State</Text>
            <FintechInput
              value={editState}
              onChangeText={setEditState}
              placeholder="State"
              editable={!savingDetails}
            />
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Audit Reason (min 8 chars) *</Text>
            <FintechInput
              value={editReason}
              onChangeText={setEditReason}
              placeholder="Reason for correcting user details"
              editable={!savingDetails}
            />
            <Pressable
              disabled={savingDetails}
              onPress={() => void saveEditDetails()}
              style={({ pressed }) => [
                styles.primaryBtn,
                savingDetails && { opacity: 0.6 },
                pressed && styles.pressed,
              ]}
            >
              {savingDetails ? (
                <ButtonLoadingContent label="Saving..." />
              ) : (
                <Text style={styles.primaryBtnText}>Save User Details</Text>
              )}
            </Pressable>
          </View>
        ) : null}
      </AdminDetailModal>
    </AdminSectionShell>
  );
}

// ---------------------------------------------------------------------------
// 16. PLATFORM SETTINGS
// ---------------------------------------------------------------------------

interface ApiPlatformSettings {
  support_email: string;
  support_phone: string;
  electricity_service_fee: number;
  cable_tv_service_fee: number;
  maintenance_mode: boolean;
  updated_at?: string | null;
}

export function AdminPlatformSettingsScreen() {
  const { user, isDemoMode, authSource } = useMobileAuth();
  const { colors } = useAppTheme();
  const isLiveAdmin = !isDemoMode && authSource === 'laravel' && canAccessAdminPortal(user);

  const [supportEmail, setSupportEmail] = useState<string>(BUSINESS_IDENTITY.supportEmail);
  const [supportPhone, setSupportPhone] = useState<string>(BUSINESS_IDENTITY.supportPhone);
  const [elecFee, setElecFee] = useState('100');
  const [cableFee, setCableFee] = useState('100');
  const [maintenanceMode, setMaintenanceMode] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [validationMsg, setValidationMsg] = useState('');

  const loadSettings = useCallback(async () => {
    if (!isLiveAdmin) return;
    setLoading(true);
    setError('');
    try {
      const res = await mobileApiRequest<{ settings?: ApiPlatformSettings }>(
        LARAVEL_API_ROUTES.ADMIN.SETTINGS,
        { method: 'GET' }
      );
      if (!res.success || !res.data?.settings) {
        setError(res.message || 'Unable to load platform settings.');
        return;
      }
      const s = res.data.settings;
      setSupportEmail(s.support_email || BUSINESS_IDENTITY.supportEmail);
      setSupportPhone(s.support_phone || BUSINESS_IDENTITY.supportPhone);
      setElecFee(String(s.electricity_service_fee ?? 100));
      setCableFee(String(s.cable_tv_service_fee ?? 100));
      setMaintenanceMode(Boolean(s.maintenance_mode));
    } finally {
      setLoading(false);
    }
  }, [isLiveAdmin]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleSave = () => {
    const eFee = Number(elecFee);
    const cFee = Number(cableFee);
    if (!supportEmail.trim().includes('@') || !supportPhone.trim()) {
      setValidationMsg('Provide a valid support email address and phone number.');
      return;
    }
    if (
      !Number.isFinite(eFee) ||
      eFee < 0 ||
      eFee > 5000 ||
      !Number.isFinite(cFee) ||
      cFee < 0 ||
      cFee > 5000
    ) {
      setValidationMsg('Convenience fees must be between ₦0 and ₦5,000.');
      return;
    }

    if (!isLiveAdmin) {
      setValidationMsg('Sign in as a live admin to save settings.');
      return;
    }

    showConfirmDialog({
      title: 'Save Platform Settings?',
      description: 'Save global support contacts, service fees, and maintenance mode.',
      confirmLabel: 'Save Settings',
      onConfirm: () => {
        void (async () => {
          setSaving(true);
          setValidationMsg('');
          try {
            const res = await mobileApiRequest<{ settings?: ApiPlatformSettings }>(
              LARAVEL_API_ROUTES.ADMIN.SETTINGS,
              {
                method: 'PATCH',
                body: JSON.stringify({
                  support_email: supportEmail.trim(),
                  support_phone: supportPhone.trim(),
                  electricity_service_fee: Math.round(eFee),
                  cable_tv_service_fee: Math.round(cFee),
                  maintenance_mode: maintenanceMode,
                }),
              }
            );
            if (!res.success) {
              mobileNotify.error(res.message || 'Unable to save platform settings.');
              return;
            }
            mobileNotify.success('Platform settings saved and recorded in Audit Logs.');
          } finally {
            setSaving(false);
          }
        })();
      },
    });
  };

  return (
    <AdminSectionShell
      eyebrow="System Configuration"
      title="Platform Settings"
      subtitle="Review and update global fee rules, support contacts, and platform controls."
      refreshing={loading}
      onRefresh={isLiveAdmin ? () => void loadSettings() : undefined}
    >

      {error ? (
        <View style={styles.auditErrorBox}>
          <Text style={styles.auditErrorText}>{error}</Text>
          <Pressable onPress={() => void loadSettings()}>
            <Text style={styles.auditRetryText}>Retry</Text>
          </Pressable>
        </View>
      ) : null}

      <View
        style={[
          styles.card,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
          Global Support &amp; Fee Controls
        </Text>

        {loading ? (
          <View style={styles.auditLoader}>
            <InlineLoading />
          </View>
        ) : (
          <>
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Support Email</Text>
            <FintechInput
              value={supportEmail}
              onChangeText={(v) => {
                setSupportEmail(v);
                setValidationMsg('');
              }}
              autoCapitalize="none"
              style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
            />

            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Support Phone</Text>
            <FintechInput
              value={supportPhone}
              onChangeText={(v) => {
                setSupportPhone(v);
                setValidationMsg('');
              }}
              style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
            />

            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
              Electricity Convenience Fee (₦)
            </Text>
            <FintechInput
              value={elecFee}
              onChangeText={(v) => {
                setElecFee(v);
                setValidationMsg('');
              }}
              keyboardType="numeric"
              style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
            />

            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
              Cable TV Convenience Fee (₦)
            </Text>
            <FintechInput
              value={cableFee}
              onChangeText={(v) => {
                setCableFee(v);
                setValidationMsg('');
              }}
              keyboardType="numeric"
              style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
            />

            <View style={styles.switchRow}>
              <View style={styles.switchTextCol}>
                <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
                  Maintenance Mode Flag
                </Text>
                <Text style={[styles.subText, { color: colors.textSecondary }]}>
                  Saved in platform settings
                </Text>
              </View>
              <Switch
                value={maintenanceMode}
                onValueChange={setMaintenanceMode}
                trackColor={{ false: THEME.colors.border, true: THEME.colors.softBlue }}
                thumbColor={maintenanceMode ? THEME.colors.electricBlue : '#94A3B8'}
              />
            </View>

            {validationMsg ? (
              <View style={styles.noticeBox}>
                <Text style={styles.noticeText}>{validationMsg}</Text>
              </View>
            ) : null}

            <Pressable
              disabled={saving}
              style={({ pressed }) => [styles.primaryBtn, saving && { opacity: 0.6 }, pressed && styles.pressed]}
              onPress={handleSave}
            >
              {saving ? (
                <ButtonLoadingContent label="Saving..." />
              ) : (
                <Text style={styles.primaryBtnText}>
                  {isLiveAdmin ? 'Save Platform Settings' : 'Validate Platform Settings'}
                </Text>
              )}
            </Pressable>
          </>
        )}
      </View>

      <View
        style={[
          styles.card,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
          Production Security &amp; Integration Boundaries
        </Text>
        {INTEGRATION_BOUNDARIES.map((b) => (
          <View
            key={b.name}
            style={[styles.boundaryRow, { borderTopColor: colors.border }]}
          >
            <View style={styles.rowBetween}>
              <Text style={[styles.boundaryName, { color: colors.textPrimary }]}>{b.name}</Text>
              <Text style={styles.boundaryBadge}>{b.status}</Text>
            </View>
            <Text style={[styles.subText, { color: colors.textSecondary }]}>
              {b.layer} — {b.detail}
            </Text>
          </View>
        ))}
      </View>
    </AdminSectionShell>
  );
}

// ---------------------------------------------------------------------------
// ADMIN CONSOLE DIRECTORY (All 16 Sections Accessible in 1 Tap)
// ---------------------------------------------------------------------------

export function AdminConsoleDirectoryScreen() {
  const { colors } = useAppTheme();
  const { user } = useMobileAuth();
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>();
  const [search, setSearch] = useState('');
  const isSuperAdmin = canAccessSuperAdminPortal(user);

  const groups: AdminSectionMeta['group'][] = [
    'Overview & Users',
    'Finance & Treasury',
    'Catalog & Gateways',
    'Governance & System',
  ];

  const openSection = (section: AdminSectionMeta) => {
    if (section.route === 'Admin') {
      navigation.navigate('MainTabs', { screen: 'Admin' });
      return;
    }
    navigation.navigate(section.route);
  };

  const q = search.trim().toLowerCase();

  return (
    <AdminSectionShell
      eyebrow={`SWIFTPAY DATA SUB · ${isSuperAdmin ? 'Super Admin Console' : 'Admin Console'}`}
      title="All Administrative Sections"
      subtitle={
        isSuperAdmin
          ? 'Direct access to all operations, finance, catalog, and governance modules.'
          : 'Direct access to administrative operations, finance, and catalog modules.'
      }
    >
      <AdminSearchBar
        value={search}
        onChangeText={setSearch}
        placeholder="Filter admin sections (e.g. deposits, pricing, audit)..."
      />

      {groups.map((groupName) => {
        const items = ADMIN_SECTIONS.filter(
          (s) =>
            s.group === groupName &&
            (isSuperAdmin || !['staff-management', 'platform-settings', 'security-monitoring'].includes(s.id)) &&
            (!q ||
              s.title.toLowerCase().includes(q) ||
              s.subtitle.toLowerCase().includes(q) ||
              s.group.toLowerCase().includes(q))
        );
        if (items.length === 0) return null;

        return (
          <View key={groupName} style={styles.groupBlock}>
            <Text style={[styles.groupTitle, { color: colors.textSecondary }]}>{groupName}</Text>
            {items.map((section) => {
              const badgeColor =
                section.integration === 'live-read'
                  ? '#0F766E'
                  : section.integration === 'partial'
                  ? '#1D4ED8'
                  : '#B45309';
              const badgeText =
                section.integration === 'live-read'
                  ? 'Live API'
                  : section.integration === 'partial'
                  ? 'Partial Live'
                  : 'Awaiting API';

              return (
                <Pressable
                  key={section.id}
                  onPress={() => openSection(section)}
                  style={({ pressed }) => [
                    styles.dirRow,
                    { backgroundColor: colors.surface, borderColor: colors.border },
                    pressed && styles.pressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={section.title}
                >
                  <View style={styles.dirCodeBox}>
                    <Text style={styles.dirCodeText}>{section.code}</Text>
                  </View>
                  <View style={styles.dirTextCol}>
                    <Text style={[styles.dirTitle, { color: colors.textPrimary }]}>
                      {section.title}
                    </Text>
                    <Text style={[styles.dirSub, { color: colors.textSecondary }]} numberOfLines={1}>
                      {section.subtitle}
                    </Text>
                  </View>
                  <Text style={[styles.dirBadge, { color: badgeColor }]}>{badgeText}</Text>
                </Pressable>
              );
            })}
          </View>
        );
      })}
    </AdminSectionShell>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 15,
    gap: 10,
  },
  cardTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
    fontWeight: '700',
  },
  subText: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
    lineHeight: 17,
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  monoAccent: {
    fontFamily: THEME.fonts.mono,
    fontSize: 11,
    fontWeight: '700',
  },
  monoSmall: {
    fontFamily: THEME.fonts.mono,
    fontSize: 11,
  },
  monoVal: {
    fontFamily: THEME.fonts.mono,
    fontSize: 12,
    fontWeight: '700',
  },
  fieldLabel: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    fontWeight: '600',
  },
  multilineInput: {
    minHeight: 72,
    textAlignVertical: 'top',
    paddingTop: 12,
  },
  noticeBox: {
    backgroundColor: '#EFF6FF',
    borderColor: '#BFDBFE',
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
  },
  noticeText: {
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
    color: '#1E3A8A',
    lineHeight: 17,
  },
  primaryBtn: {
    backgroundColor: THEME.colors.electricBlue,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  actionBtnFlex: {
    flex: 1,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
  outlineBtn: {
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 12,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  outlineBtnText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
  },
  roleChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  roleChip: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  roleChipText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 11,
    fontWeight: '600',
  },
  primaryBtnText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  msgBubble: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 10,
    gap: 4,
  },
  msgAuthor: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
  },
  barGroup: {
    gap: 6,
  },
  barTrack: {
    height: 10,
    borderRadius: 999,
    overflow: 'hidden',
  },
  barFillTeal: {
    height: '100%',
    backgroundColor: THEME.colors.teal,
    borderRadius: 999,
  },
  barFillBlue: {
    height: '100%',
    backgroundColor: THEME.colors.electricBlue,
    borderRadius: 999,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingTop: 4,
  },
  switchTextCol: {
    flex: 1,
    gap: 2,
  },
  boundaryRow: {
    borderTopWidth: 1,
    paddingTop: 10,
    gap: 4,
  },
  boundaryName: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
    flex: 1,
  },
  boundaryBadge: {
    fontFamily: THEME.fonts.bold,
    fontSize: 11,
    fontWeight: '700',
    color: THEME.colors.electricBlue,
  },
  groupBlock: {
    gap: 8,
  },
  groupTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginTop: 4,
  },
  dirRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
    gap: 12,
  },
  dirCodeBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: THEME.colors.softBlue,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dirCodeText: {
    fontFamily: THEME.fonts.mono,
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.electricBlue,
  },
  dirTextCol: {
    flex: 1,
    gap: 2,
  },
  dirTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
    fontWeight: '700',
  },
  dirSub: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
  },
  dirBadge: {
    fontFamily: THEME.fonts.bold,
    fontSize: 11,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.84,
  },
  auditLoader: {
    marginVertical: 20,
  },
  auditErrorBox: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  auditErrorText: {
    flex: 1,
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
    color: '#B91C1C',
  },
  auditRetryText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.electricBlue,
  },
  auditFooterWrap: {
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
  },
  auditLoadMoreBtn: {
    minWidth: 140,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 18,
    alignItems: 'center',
  },
  segmentRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  segmentBtn: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  segmentBtnActive: {
    borderColor: THEME.colors.electricBlue,
    backgroundColor: THEME.colors.electricBlue,
  },
  segmentText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    fontWeight: '600',
    color: '#334155',
  },
  segmentTextActive: {
    color: '#FFFFFF',
  },
  switchLabel: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13,
    fontWeight: '600',
    flex: 1,
  },
});

export function AdminNotificationCentreScreen() {
  const { user, isDemoMode, authSource } = useMobileAuth();
  const { colors } = useAppTheme();
  const isLiveAdmin = !isDemoMode && authSource === 'laravel' && canAccessAdminPortal(user);
  const isSuper = canAccessSuperAdminPortal(user);

  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [audience, setAudience] = useState<'user' | 'group' | 'announcement'>('group');
  const [group, setGroup] = useState<'customers' | 'resellers'>('customers');
  const [selectedUserId, setSelectedUserId] = useState('');
  const [recipients, setRecipients] = useState<Array<{ id: string; full_name: string; email: string; role: string }>>([]);
  const [templates, setTemplates] = useState<Array<{ key: string; label: string; title: string; message: string; action_url: string | null }>>([]);
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [actionUrl, setActionUrl] = useState('');
  const [sendPush, setSendPush] = useState(true);
  const [sendEmail, setSendEmail] = useState(true);
  const [popupTitle, setPopupTitle] = useState('');
  const [popupMessage, setPopupMessage] = useState('');
  const [popupActive, setPopupActive] = useState(false);
  const [popupSaving, setPopupSaving] = useState(false);
  const [latestVersionCode, setLatestVersionCode] = useState('14');
  const [forceAppUpdate, setForceAppUpdate] = useState(false);
  const [appUpdateUrl, setAppUpdateUrl] = useState(
    'https://play.google.com/store/apps/details?id=ng.swiftpaydatasub.app'
  );
  const [appUpdateSaving, setAppUpdateSaving] = useState(false);
  const [error, setError] = useState('');

  const loadConsole = useCallback(async () => {
    if (!isLiveAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const [res, statusRes] = await Promise.all([
        mobileApiRequest<{
          templates?: Array<{ key: string; label: string; title: string; message: string; action_url: string | null }>;
          recipients?: Array<{ id: string; full_name: string; email: string; role: string }>;
        }>(LARAVEL_API_ROUTES.ADMIN.NOTIFICATIONS, { method: 'GET' }),
        mobileApiRequest<{
          popup_notice?: { active?: boolean; id?: string; title?: string; message?: string };
          latest_android_version_code?: number;
          android_force_update?: boolean;
          android_update_url?: string;
        }>('/api/v1/platform/status', { method: 'GET' }),
      ]);
      if (statusRes.success && statusRes.data) {
        const st = statusRes.data;
        if (st.popup_notice) {
          setPopupActive(Boolean(st.popup_notice.active));
          if (st.popup_notice.title) setPopupTitle(st.popup_notice.title);
          if (st.popup_notice.message) setPopupMessage(st.popup_notice.message);
        }
        if (typeof st.latest_android_version_code === 'number') {
          setLatestVersionCode(String(st.latest_android_version_code));
        }
        if (typeof st.android_force_update === 'boolean') {
          setForceAppUpdate(st.android_force_update);
        }
        if (st.android_update_url) {
          setAppUpdateUrl(st.android_update_url);
        }
      }
      if (!res.success || !res.data) {
        setError(res.message || 'Unable to load notification console.');
        return;
      }
      setTemplates(res.data.templates ?? []);
      const recs = res.data.recipients ?? [];
      setRecipients(recs);
      if (recs.length > 0 && !selectedUserId) {
        setSelectedUserId(recs[0].id);
      }
    } finally {
      setLoading(false);
    }
  }, [isLiveAdmin, selectedUserId]);

  useEffect(() => {
    void loadConsole();
  }, [loadConsole]);

  const handleSavePopup = async (active: boolean) => {
    if (popupSaving || !isLiveAdmin) return;
    if (active && (!popupTitle.trim() || !popupMessage.trim())) {
      mobileNotify.error('Enter both pop-up alert title and message.');
      return;
    }
    setPopupSaving(true);
    try {
      const res = await mobileApiRequest<{
        popup_notice?: { active?: boolean; title?: string; message?: string };
      }>(LARAVEL_API_ROUTES.ADMIN.NOTIFICATIONS_POPUP, {
        method: 'PATCH',
        body: JSON.stringify({
          active,
          title: popupTitle.trim() || null,
          message: popupMessage.trim() || null,
        }),
      });
      if (!res.success) {
        mobileNotify.error(res.message || 'Could not update pop-up service alert.');
        return;
      }
      setPopupActive(Boolean(res.data?.popup_notice?.active));
      mobileNotify.success(active ? 'Pop-up service alert published.' : 'Pop-up service alert cleared.');
    } finally {
      setPopupSaving(false);
    }
  };

  const handleSaveAppUpdate = async () => {
    if (appUpdateSaving || !isLiveAdmin) return;
    const parsedCode = Number.parseInt(latestVersionCode, 10);
    if (!Number.isFinite(parsedCode) || parsedCode < 1) {
      mobileNotify.error('Enter a valid Android version code (e.g. 14).');
      return;
    }
    setAppUpdateSaving(true);
    try {
      const res = await mobileApiRequest<{
        latest_android_version_code?: number;
        android_force_update?: boolean;
        android_update_url?: string;
      }>(LARAVEL_API_ROUTES.ADMIN.NOTIFICATIONS_APP_UPDATE, {
        method: 'PATCH',
        body: JSON.stringify({
          latest_android_version_code: parsedCode,
          android_force_update: forceAppUpdate,
          android_update_url: appUpdateUrl.trim() || null,
        }),
      });
      if (!res.success) {
        mobileNotify.error(res.message || 'Could not save Play Store update settings.');
        return;
      }
      mobileNotify.success('Play Store update prompt settings saved.');
    } finally {
      setAppUpdateSaving(false);
    }
  };

  const handleSend = async () => {
    if (sending || !isLiveAdmin) return;
    if (!title.trim() || !message.trim()) {
      mobileNotify.error('Enter both title and message.');
      return;
    }
    if (audience === 'user' && !selectedUserId) {
      mobileNotify.error('Select a recipient user.');
      return;
    }

    setSending(true);
    try {
      const res = await mobileApiRequest<{ recipient_count?: number }>(
        LARAVEL_API_ROUTES.ADMIN.NOTIFICATIONS_SEND,
        {
          method: 'POST',
          body: JSON.stringify({
            audience,
            ...(audience === 'user' ? { user_ids: [selectedUserId] } : {}),
            ...(audience === 'group' ? { group } : {}),
            title: title.trim(),
            message: message.trim(),
            action_url: actionUrl.trim() || null,
            send_push: sendPush,
            send_email: sendEmail,
          }),
        }
      );
      if (!res.success) {
        mobileNotify.error(res.message || 'Could not send notification.');
        return;
      }
      mobileNotify.success(res.message || 'Notification dispatched.');
      setTitle('');
      setMessage('');
      setActionUrl('');
    } finally {
      setSending(false);
    }
  };

  return (
    <AdminSectionShell
      eyebrow="Communications"
      title="Notification Centre"
      subtitle="Send in-app, Android push, and branded email notifications."
      refreshing={loading}
      onRefresh={() => void loadConsole()}
    >
      {error ? (
        <View style={styles.auditErrorBox}>
          <Text style={styles.auditErrorText}>{error}</Text>
          <Pressable onPress={() => void loadConsole()}>
            <Text style={styles.auditRetryText}>Retry</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <View style={styles.rowBetween}>
          <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>Pop-Up Service Alert</Text>
          <StatusBadge status={popupActive ? 'Active' : 'Inactive'} />
        </View>
        <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Alert Title</Text>
        <FintechInput
          value={popupTitle}
          onChangeText={setPopupTitle}
          placeholder="e.g. MTN SERVICE UPDATE"
          style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
        />
        <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Alert Message</Text>
        <FintechInput
          value={popupMessage}
          onChangeText={setPopupMessage}
          placeholder="Service notice shown on user dashboards..."
          multiline
          numberOfLines={3}
          style={{ minHeight: 72, textAlignVertical: 'top', backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
        />
        <View style={styles.segmentRow}>
          {popupActive ? (
            <Pressable
              style={[styles.segmentBtn, { flex: 1, alignItems: 'center' }]}
              disabled={popupSaving}
              onPress={() => void handleSavePopup(false)}
            >
              <Text style={styles.segmentText}>Clear Pop-Up</Text>
            </Pressable>
          ) : null}
          <Pressable
            style={[styles.primaryBtn, { flex: 1.4, marginTop: 0 }, popupSaving && { opacity: 0.6 }]}
            disabled={popupSaving}
            onPress={() => void handleSavePopup(true)}
          >
            {popupSaving ? (
              <ButtonLoadingContent label="Saving..." color={THEME.colors.white} />
            ) : (
              <Text style={styles.primaryBtnText}>
                {popupActive ? 'Update Pop-Up' : 'Publish Pop-Up'}
              </Text>
            )}
          </Pressable>
        </View>
      </View>

      <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>Play Store App Update</Text>
        <Text style={[styles.subText, { color: colors.textSecondary }]}>
          Users on older Android builds get prompted to update via Google Play Store.
        </Text>
        <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Latest Android Version Code</Text>
        <FintechInput
          value={latestVersionCode}
          onChangeText={setLatestVersionCode}
          placeholder="e.g. 14"
          keyboardType="number-pad"
          style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
        />
        <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Play Store URL</Text>
        <FintechInput
          value={appUpdateUrl}
          onChangeText={setAppUpdateUrl}
          placeholder="https://play.google.com/store/apps/details?id=ng.swiftpaydatasub.app"
          autoCapitalize="none"
          style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
        />
        <View style={styles.switchRow}>
          <Text style={[styles.switchLabel, { color: colors.textPrimary }]}>Force Update</Text>
          <Switch value={forceAppUpdate} onValueChange={setForceAppUpdate} />
        </View>
        <Pressable
          style={[styles.primaryBtn, { marginTop: 4 }, appUpdateSaving && { opacity: 0.6 }]}
          disabled={appUpdateSaving}
          onPress={() => void handleSaveAppUpdate()}
        >
          {appUpdateSaving ? (
            <ButtonLoadingContent label="Saving..." color={THEME.colors.white} />
          ) : (
            <Text style={styles.primaryBtnText}>Save Play Store Version</Text>
          )}
        </Pressable>
      </View>

      <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>Templates</Text>
        <View style={styles.segmentRow}>
          {templates.map((tpl) => (
            <Pressable
              key={tpl.key}
              style={styles.segmentBtn}
              onPress={() => {
                setTitle(tpl.title);
                setMessage(tpl.message);
                setActionUrl(tpl.action_url || '');
              }}
            >
              <Text style={styles.segmentText}>{tpl.label}</Text>
            </Pressable>
          ))}
        </View>

        <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Audience</Text>
        <View style={styles.segmentRow}>
          {(['user', 'group', ...(isSuper ? ['announcement'] : [])] as Array<'user' | 'group' | 'announcement'>).map((aud) => (
            <Pressable
              key={aud}
              style={[styles.segmentBtn, audience === aud && styles.segmentBtnActive]}
              onPress={() => setAudience(aud)}
            >
              <Text style={[styles.segmentText, audience === aud && styles.segmentTextActive]}>
                {aud === 'user' ? 'Single User' : aud === 'group' ? 'Group' : 'Announcement'}
              </Text>
            </Pressable>
          ))}
        </View>

        {audience === 'group' ? (
          <View style={styles.segmentRow}>
            {(['customers', 'resellers'] as const).map((g) => (
              <Pressable
                key={g}
                style={[styles.segmentBtn, group === g && styles.segmentBtnActive]}
                onPress={() => setGroup(g)}
              >
                <Text style={[styles.segmentText, group === g && styles.segmentTextActive]}>
                  {g === 'customers' ? 'Customers' : 'Resellers'}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        {audience === 'user' && recipients.length > 0 ? (
          <View style={styles.segmentRow}>
            {recipients.slice(0, 6).map((r) => (
              <Pressable
                key={r.id}
                style={[styles.segmentBtn, selectedUserId === r.id && styles.segmentBtnActive]}
                onPress={() => setSelectedUserId(r.id)}
              >
                <Text style={[styles.segmentText, selectedUserId === r.id && styles.segmentTextActive]}>
                  {r.full_name}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Title</Text>
        <FintechInput value={title} onChangeText={setTitle} placeholder="Notification title" />

        <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Message</Text>
        <FintechInput
          value={message}
          onChangeText={setMessage}
          placeholder="Notification message"
          multiline
          style={{ minHeight: 80, textAlignVertical: 'top' }}
        />

        <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Action Link (Optional)</Text>
        <FintechInput value={actionUrl} onChangeText={setActionUrl} placeholder="/dashboard/wallet" />

        <View style={styles.switchRow}>
          <Text style={[styles.switchLabel, { color: colors.textPrimary }]}>Android Push Notification</Text>
          <Switch value={sendPush} onValueChange={setSendPush} />
        </View>
        <View style={styles.switchRow}>
          <Text style={[styles.switchLabel, { color: colors.textPrimary }]}>Branded Email Notification</Text>
          <Switch value={sendEmail} onValueChange={setSendEmail} />
        </View>

        <Pressable
          disabled={sending || !isLiveAdmin}
          style={[styles.primaryBtn, (sending || !isLiveAdmin) && { opacity: 0.6 }]}
          onPress={() => void handleSend()}
        >
          {sending ? (
            <ButtonLoadingContent label="Sending..." />
          ) : (
            <Text style={styles.primaryBtnText}>Send Notification</Text>
          )}
        </Pressable>
      </View>
    </AdminSectionShell>
  );
}
