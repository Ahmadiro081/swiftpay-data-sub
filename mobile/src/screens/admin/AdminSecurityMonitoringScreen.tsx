import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { LARAVEL_API_ROUTES } from '../../../../shared/constants/api';
import { canAccessSuperAdminPortal, useMobileAuth } from '../../contexts/AuthContext';
import { useAppTheme } from '../../contexts/ThemeContext';
import { mobileApiRequest } from '../../services/mobileApiClient';
import { mobileNotify } from '../../services/notify';
import { THEME } from '../../theme/tokens';
import { InlineLoading, StatusBadge } from '../../components/FintechUI';
import {
  AdminEmptyState,
  AdminFilterChips,
  AdminKpiGrid,
  AdminSearchBar,
  AdminSectionShell,
  formatAdminDate,
} from './AdminSharedUI';

type MonitoringTab = 'Overview' | 'Events' | 'Sessions' | 'IP Security';

interface SecurityEventItem {
  id: string;
  event_type: string;
  severity: string;
  source_ip: string | null;
  created_at: string | null;
}

interface SecurityOverviewData {
  summary: {
    total_last_24h: number;
    by_severity: { info: number; warning: number; critical: number };
    by_event_type: Array<{ event_type: string; count: number }>;
  };
  recent_events: { items: SecurityEventItem[] };
}

interface PerformanceOverviewData {
  slow_request_threshold_ms: number;
  api: {
    slow_requests: number;
    error_5xx: number;
    max_duration_ms: number;
  };
  external_services: Array<{
    service: string;
    total_calls: number;
    failure_count: number;
    avg_duration_ms: number;
  }>;
  queue: { pending_jobs: number; failed_jobs: number };
  operations: {
    last_reconciliation_run_at: string | null;
    last_cleanup_run_at: string | null;
    pending_transactions?: { total_pending?: number };
  };
}

interface ActiveSessionItem {
  id: number | string;
  name: string;
  last_used_at: string | null;
  user?: { full_name?: string; email?: string; role?: string } | null;
}

interface IpBlockItem {
  id: string;
  ip_address: string;
  reason: string | null;
  is_active: boolean;
  expires_at: string | null;
  created_at: string | null;
}

function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0 ms';
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${Math.round(ms)} ms`;
}

export function AdminSecurityMonitoringScreen() {
  const { user, isDemoMode, authSource } = useMobileAuth();
  const { colors } = useAppTheme();
  const isSuperAdmin = canAccessSuperAdminPortal(user);
  const isLiveSession = !isDemoMode && authSource === 'laravel' && isSuperAdmin;

  const [activeTab, setActiveTab] = useState<MonitoringTab>('Overview');
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const [securityData, setSecurityData] = useState<SecurityOverviewData | null>(null);
  const [performanceData, setPerformanceData] = useState<PerformanceOverviewData | null>(null);
  const [sessions, setSessions] = useState<ActiveSessionItem[]>([]);
  const [sessionTotal, setSessionTotal] = useState(0);
  const [sessionSearch, setSessionSearch] = useState('');
  const [revokingId, setRevokingId] = useState<string | number | null>(null);

  const [ipBlocks, setIpBlocks] = useState<IpBlockItem[]>([]);
  const [activeIpCount, setActiveIpCount] = useState(0);
  const [blockIpInput, setBlockIpInput] = useState('');
  const [blockReasonInput, setBlockReasonInput] = useState('');
  const [blockingIp, setBlockingIp] = useState(false);
  const [unblockingId, setUnblockingId] = useState<string | null>(null);
  const [severityFilter, setSeverityFilter] = useState<'All' | 'info' | 'warning' | 'critical'>('All');

  const fetchAll = useCallback(
    async (isRefresh = false) => {
      if (!isLiveSession) return;
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError('');

      try {
        const sevParam = severityFilter !== 'All' ? `&severity=${severityFilter}` : '';
        const sessParam = sessionSearch.trim()
          ? `&search=${encodeURIComponent(sessionSearch.trim())}`
          : '';

        const [secRes, perfRes, sessRes, ipRes] = await Promise.all([
          mobileApiRequest<SecurityOverviewData>(
            `${LARAVEL_API_ROUTES.ADMIN.MONITORING_SECURITY}?per_page=25${sevParam}`,
            { method: 'GET' }
          ),
          mobileApiRequest<PerformanceOverviewData>(
            `${LARAVEL_API_ROUTES.ADMIN.MONITORING_PERFORMANCE}?hours=24`,
            { method: 'GET' }
          ),
          mobileApiRequest<{ items?: ActiveSessionItem[]; pagination?: { total?: number } }>(
            `${LARAVEL_API_ROUTES.ADMIN.MONITORING_SESSIONS}?per_page=25${sessParam}`,
            { method: 'GET' }
          ),
          mobileApiRequest<{
            items?: IpBlockItem[];
            summary?: { active_count?: number };
          }>(`${LARAVEL_API_ROUTES.ADMIN.MONITORING_IPS}?per_page=25`, { method: 'GET' }),
        ]);

        if (!secRes.success && !perfRes.success) {
          setError(secRes.message || perfRes.message || 'Unable to load security telemetry.');
          return;
        }
        if (secRes.success && secRes.data) setSecurityData(secRes.data);
        if (perfRes.success && perfRes.data) setPerformanceData(perfRes.data);
        if (sessRes.success && sessRes.data) {
          setSessions(sessRes.data.items ?? []);
          setSessionTotal(sessRes.data.pagination?.total ?? sessRes.data.items?.length ?? 0);
        }
        if (ipRes.success && ipRes.data) {
          const rows = ipRes.data.items ?? [];
          setIpBlocks(rows);
          setActiveIpCount(
            ipRes.data.summary?.active_count ?? rows.filter((r) => r.is_active).length
          );
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [isLiveSession, severityFilter, sessionSearch]
  );

  useEffect(() => {
    void fetchAll(false);
  }, [fetchAll]);

  const paystackPerf = useMemo(
    () => performanceData?.external_services.find((s) => s.service === 'paystack'),
    [performanceData]
  );
  const datasnapPerf = useMemo(
    () => performanceData?.external_services.find((s) => s.service === 'datasnap'),
    [performanceData]
  );
  const amigoPerf = useMemo(
    () => performanceData?.external_services.find((s) => s.service === 'amigo'),
    [performanceData]
  );

  const pinLockouts =
    securityData?.summary.by_event_type.find((e) => e.event_type === 'transaction_pin.lockout')
      ?.count ?? 0;
  const invalidWebhooks =
    securityData?.summary.by_event_type.find(
      (e) => e.event_type === 'webhook.paystack.invalid_signature'
    )?.count ?? 0;

  const hasCritical =
    (securityData?.summary.by_severity.critical ?? 0) > 0 ||
    (performanceData?.api.error_5xx ?? 0) > 0 ||
    (performanceData?.queue.failed_jobs ?? 0) > 0;
  const hasWarning =
    !hasCritical &&
    ((securityData?.summary.by_severity.warning ?? 0) > 0 ||
      (performanceData?.api.slow_requests ?? 0) >= 50);

  const handleRevokeSession = async (tokenId: string | number) => {
    setRevokingId(tokenId);
    try {
      const res = await mobileApiRequest<unknown>(
        LARAVEL_API_ROUTES.ADMIN.MONITORING_SESSION_REVOKE(tokenId),
        { method: 'DELETE' }
      );
      if (!res.success) {
        mobileNotify.error(res.message || 'Unable to revoke session.');
        return;
      }
      mobileNotify.success('Session revoked.');
      void fetchAll(true);
    } finally {
      setRevokingId(null);
    }
  };

  const handleBlockIp = async () => {
    const ip = blockIpInput.trim();
    if (!ip) {
      mobileNotify.error('Enter an IP address to block.');
      return;
    }
    setBlockingIp(true);
    try {
      const res = await mobileApiRequest<unknown>(LARAVEL_API_ROUTES.ADMIN.MONITORING_IP_BLOCK, {
        method: 'POST',
        body: JSON.stringify({
          ip_address: ip,
          reason: blockReasonInput.trim() || 'Blocked from Super Admin mobile console',
        }),
      });
      if (!res.success) {
        mobileNotify.error(res.message || 'Unable to block IP address.');
        return;
      }
      setBlockIpInput('');
      setBlockReasonInput('');
      mobileNotify.success(`IP ${ip} blocked.`);
      void fetchAll(true);
    } finally {
      setBlockingIp(false);
    }
  };

  const handleUnblockIp = async (id: string) => {
    setUnblockingId(id);
    try {
      const res = await mobileApiRequest<unknown>(
        LARAVEL_API_ROUTES.ADMIN.MONITORING_IP_UNBLOCK(id),
        { method: 'POST' }
      );
      if (!res.success) {
        mobileNotify.error(res.message || 'Unable to unblock IP.');
        return;
      }
      mobileNotify.success('IP block removed.');
      void fetchAll(true);
    } finally {
      setUnblockingId(null);
    }
  };

  return (
    <AdminSectionShell
      eyebrow="Super Admin Telemetry"
      title="Security & Performance"
      subtitle="Live threat monitoring, gateway speeds, active sessions, and IP protection."
      refreshing={refreshing}
      onRefresh={isLiveSession ? () => void fetchAll(true) : undefined}
    >
      {!isLiveSession ? (
        <AdminEmptyState
          title="Live Super Admin Session Required"
          description="Sign in with a live Super Admin account to inspect real-time security and performance telemetry."
        />
      ) : (
        <>
          <View style={styles.heroBanner}>
            <View style={styles.posturePill}>
              <View
                style={[
                  styles.postureDot,
                  {
                    backgroundColor: hasCritical
                      ? '#DC2626'
                      : hasWarning
                        ? '#F59E0B'
                        : '#16A34A',
                  },
                ]}
              />
              <Text style={styles.postureText}>
                {hasCritical
                  ? 'Attention Recommended'
                  : hasWarning
                    ? 'Slow / Warnings'
                    : 'System Healthy'}
              </Text>
            </View>
            <Text style={styles.heroTitle}>Platform Security Posture</Text>
            <View style={styles.heroStatsGrid}>
              <Pressable onPress={() => setActiveTab('Events')} style={styles.heroStatBox}>
                <Text style={styles.heroStatLabel}>24h Alerts</Text>
                <Text style={styles.heroStatValue}>
                  {securityData?.summary.total_last_24h ?? 0}
                </Text>
              </Pressable>
              <Pressable onPress={() => setActiveTab('Sessions')} style={styles.heroStatBox}>
                <Text style={styles.heroStatLabel}>Active Sessions</Text>
                <Text style={styles.heroStatValue}>{sessionTotal}</Text>
              </Pressable>
              <Pressable onPress={() => setActiveTab('IP Security')} style={styles.heroStatBox}>
                <Text style={styles.heroStatLabel}>IP Blocks</Text>
                <Text style={styles.heroStatValue}>{activeIpCount}</Text>
              </Pressable>
              <Pressable onPress={() => setActiveTab('Overview')} style={styles.heroStatBox}>
                <Text style={styles.heroStatLabel}>Peak API</Text>
                <Text style={styles.heroStatValue}>
                  {formatDurationMs(performanceData?.api.max_duration_ms ?? 0)}
                </Text>
              </Pressable>
            </View>
          </View>

          <AdminFilterChips
            options={['Overview', 'Events', 'Sessions', 'IP Security'] as const}
            selected={activeTab}
            onSelect={setActiveTab}
          />

          {error ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          {loading && !securityData && !performanceData ? (
            <InlineLoading />
          ) : activeTab === 'Overview' ? (
            <>
              <AdminKpiGrid
                items={[
                  { label: 'PIN Lockouts (24h)', value: String(pinLockouts) },
                  { label: 'Invalid Webhooks', value: String(invalidWebhooks) },
                  {
                    label: 'Slow Requests',
                    value: String(performanceData?.api.slow_requests ?? 0),
                    accent:
                      (performanceData?.api.slow_requests ?? 0) > 0
                        ? THEME.colors.warning
                        : THEME.colors.tealDark,
                  },
                  {
                    label: 'Pending Orders',
                    value: String(
                      performanceData?.operations.pending_transactions?.total_pending ?? 0
                    ),
                  },
                ]}
              />

              <View
                style={[
                  styles.card,
                  { backgroundColor: colors.surface, borderColor: colors.border },
                ]}
              >
                <Text style={[styles.sectionHeading, { color: colors.textPrimary }]}>
                  Payment & VTU Gateways (24h)
                </Text>
                {[
                  { label: 'Paystack Payments', data: paystackPerf },
                  { label: 'DataSnap VTU', data: datasnapPerf },
                  { label: 'Amigo VTU', data: amigoPerf },
                ].map(({ label, data }) => (
                  <View
                    key={label}
                    style={[
                      styles.gatewayRow,
                      { borderColor: colors.border, backgroundColor: colors.background },
                    ]}
                  >
                    <View style={styles.rowBetween}>
                      <Text style={[styles.gatewayTitle, { color: colors.textPrimary }]}>
                        {label}
                      </Text>
                      <StatusBadge
                        status={(data?.failure_count ?? 0) > 0 ? 'Degraded' : 'Active'}
                      />
                    </View>
                    <View style={styles.rowBetween}>
                      <Text style={[styles.subText, { color: colors.textSecondary }]}>
                        Avg: {formatDurationMs(data?.avg_duration_ms ?? 0)}
                      </Text>
                      <Text style={[styles.subText, { color: colors.textSecondary }]}>
                        Calls: {data?.total_calls ?? 0} · Errors: {data?.failure_count ?? 0}
                      </Text>
                    </View>
                  </View>
                ))}
              </View>

              <View
                style={[
                  styles.card,
                  { backgroundColor: colors.surface, borderColor: colors.border },
                ]}
              >
                <Text style={[styles.sectionHeading, { color: colors.textPrimary }]}>
                  Background Jobs & Health
                </Text>
                <Text style={[styles.subText, { color: colors.textSecondary }]}>
                  Queue: {performanceData?.queue.pending_jobs ?? 0} pending ·{' '}
                  {performanceData?.queue.failed_jobs ?? 0} failed
                </Text>
                <Text style={[styles.subText, { color: colors.textSecondary }]}>
                  Last Reconciliation:{' '}
                  {formatAdminDate(performanceData?.operations.last_reconciliation_run_at)}
                </Text>
                <Text style={[styles.subText, { color: colors.textSecondary }]}>
                  Last Cleanup: {formatAdminDate(performanceData?.operations.last_cleanup_run_at)}
                </Text>
              </View>
            </>
          ) : activeTab === 'Events' ? (
            <>
              <AdminFilterChips
                options={['All', 'info', 'warning', 'critical'] as const}
                selected={severityFilter}
                onSelect={setSeverityFilter}
              />
              {(securityData?.recent_events.items ?? []).length === 0 ? (
                <AdminEmptyState
                  title="No Security Events"
                  description="No security alerts recorded for the selected filter."
                />
              ) : (
                (securityData?.recent_events.items ?? []).map((evt) => (
                  <View
                    key={evt.id}
                    style={[
                      styles.card,
                      { backgroundColor: colors.surface, borderColor: colors.border },
                    ]}
                  >
                    <View style={styles.rowBetween}>
                      <Text style={[styles.gatewayTitle, { color: colors.textPrimary }]}>
                        {evt.event_type}
                      </Text>
                      <StatusBadge
                        status={
                          evt.severity === 'critical'
                            ? 'Failed'
                            : evt.severity === 'warning'
                              ? 'Pending'
                              : 'Active'
                        }
                      />
                    </View>
                    <Text style={[styles.subText, { color: colors.textSecondary }]}>
                      IP: {evt.source_ip || '—'} · {formatAdminDate(evt.created_at)}
                    </Text>
                  </View>
                ))
              )}
            </>
          ) : activeTab === 'Sessions' ? (
            <>
              <AdminSearchBar
                value={sessionSearch}
                onChangeText={setSessionSearch}
                placeholder="Search user name or email..."
              />
              {sessions.length === 0 ? (
                <AdminEmptyState
                  title="No Active Sessions"
                  description="No active Sanctum sessions matched your search."
                />
              ) : (
                sessions.map((sess) => (
                  <View
                    key={String(sess.id)}
                    style={[
                      styles.card,
                      { backgroundColor: colors.surface, borderColor: colors.border },
                    ]}
                  >
                    <View style={styles.rowBetween}>
                      <View style={{ flex: 1, paddingRight: 8 }}>
                        <Text style={[styles.gatewayTitle, { color: colors.textPrimary }]}>
                          {sess.user?.full_name || sess.name}
                        </Text>
                        <Text style={[styles.subText, { color: colors.textSecondary }]}>
                          {sess.user?.email || '—'} · {sess.user?.role || 'user'}
                        </Text>
                        <Text style={[styles.subText, { color: colors.textSecondary }]}>
                          Last active: {formatAdminDate(sess.last_used_at)}
                        </Text>
                      </View>
                      <Pressable
                        disabled={revokingId === sess.id}
                        onPress={() => void handleRevokeSession(sess.id)}
                        style={styles.dangerBtn}
                      >
                        <Text style={styles.dangerBtnText}>
                          {revokingId === sess.id ? '...' : 'Revoke'}
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                ))
              )}
            </>
          ) : (
            <>
              <View
                style={[
                  styles.card,
                  { backgroundColor: colors.surface, borderColor: colors.border },
                ]}
              >
                <Text style={[styles.sectionHeading, { color: colors.textPrimary }]}>
                  Block Suspicious IP
                </Text>
                <TextInput
                  value={blockIpInput}
                  onChangeText={setBlockIpInput}
                  placeholder="IP address (e.g. 197.210.x.x)"
                  placeholderTextColor={colors.textSecondary}
                  style={[
                    styles.input,
                    { borderColor: colors.border, color: colors.textPrimary, backgroundColor: colors.background },
                  ]}
                />
                <TextInput
                  value={blockReasonInput}
                  onChangeText={setBlockReasonInput}
                  placeholder="Reason (optional)"
                  placeholderTextColor={colors.textSecondary}
                  style={[
                    styles.input,
                    { borderColor: colors.border, color: colors.textPrimary, backgroundColor: colors.background },
                  ]}
                />
                <Pressable
                  disabled={blockingIp}
                  onPress={() => void handleBlockIp()}
                  style={[styles.primaryBtn, blockingIp && { opacity: 0.6 }]}
                >
                  <Text style={styles.primaryBtnText}>
                    {blockingIp ? 'Blocking...' : 'Block IP'}
                  </Text>
                </Pressable>
              </View>

              {ipBlocks.length === 0 ? (
                <AdminEmptyState
                  title="No IP Blocks"
                  description="No blocked IP addresses are currently recorded."
                />
              ) : (
                ipBlocks.map((blk) => (
                  <View
                    key={blk.id}
                    style={[
                      styles.card,
                      { backgroundColor: colors.surface, borderColor: colors.border },
                    ]}
                  >
                    <View style={styles.rowBetween}>
                      <View style={{ flex: 1, paddingRight: 8 }}>
                        <Text style={[styles.gatewayTitle, { color: colors.textPrimary }]}>
                          {blk.ip_address}
                        </Text>
                        <Text style={[styles.subText, { color: colors.textSecondary }]}>
                          {blk.reason || 'No reason provided'}
                        </Text>
                      </View>
                      {blk.is_active ? (
                        <Pressable
                          disabled={unblockingId === blk.id}
                          onPress={() => void handleUnblockIp(blk.id)}
                          style={styles.secondaryBtn}
                        >
                          <Text style={[styles.secondaryBtnText, { color: colors.textPrimary }]}>
                            {unblockingId === blk.id ? '...' : 'Unblock'}
                          </Text>
                        </Pressable>
                      ) : (
                        <StatusBadge status="Closed" />
                      )}
                    </View>
                  </View>
                ))
              )}
            </>
          )}
        </>
      )}
    </AdminSectionShell>
  );
}

const styles = StyleSheet.create({
  heroBanner: {
    backgroundColor: '#071633',
    borderRadius: 16,
    padding: 16,
    gap: 10,
  },
  posturePill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.12)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  postureDot: { width: 8, height: 8, borderRadius: 4 },
  postureText: { fontFamily: THEME.fonts.semibold, fontSize: 11, color: '#FFFFFF' },
  heroTitle: { fontFamily: THEME.fonts.bold, fontSize: 17, color: '#FFFFFF' },
  heroStatsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  heroStatBox: {
    flexBasis: '48%',
    flexGrow: 1,
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderRadius: 12,
    padding: 10,
  },
  heroStatLabel: { fontFamily: THEME.fonts.medium, fontSize: 11, color: '#CBD5E1' },
  heroStatValue: { fontFamily: THEME.fonts.bold, fontSize: 18, color: '#FFFFFF', marginTop: 2 },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 8,
  },
  sectionHeading: { fontFamily: THEME.fonts.bold, fontSize: 14 },
  gatewayRow: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 10,
    gap: 4,
  },
  gatewayTitle: { fontFamily: THEME.fonts.bold, fontSize: 13 },
  subText: { fontFamily: THEME.fonts.regular, fontSize: 12 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  errorBox: {
    borderRadius: 12,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    padding: 12,
  },
  errorText: { fontFamily: THEME.fonts.medium, fontSize: 12, color: '#DC2626' },
  input: {
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontFamily: THEME.fonts.regular,
    fontSize: 13,
  },
  primaryBtn: {
    height: 44,
    borderRadius: 12,
    backgroundColor: '#0B3CFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { fontFamily: THEME.fonts.bold, fontSize: 13, color: '#FFFFFF' },
  secondaryBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  secondaryBtnText: { fontFamily: THEME.fonts.semibold, fontSize: 11 },
  dangerBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: '#DC2626',
  },
  dangerBtnText: { fontFamily: THEME.fonts.semibold, fontSize: 11, color: '#FFFFFF' },
});
