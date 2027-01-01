import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  Cpu,
  KeyRound,
  Lock,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Trash2,
  WifiOff,
} from 'lucide-react';
import { toast } from '../../services/notify';
import { useAppState } from '../../contexts/AppStateContext';
import { apiRequest, LARAVEL_API_ROUTES } from '../../services/apiClient';
import { isSuperAdminRole } from '../../types';
import { cn } from '../../utils/cn';
import { formatDateTime } from '../../utils/formatters';
import { Badge, Card } from '../../design-system';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  InlineLoading,
  Input,
  Select,
  StatCard,
} from '../../components/ui/primitives';

function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0 ms';
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${Math.round(ms).toLocaleString()} ms`;
}

interface SecurityEventItem {
  id: string;
  event_type: string;
  severity: 'info' | 'warning' | 'critical' | string;
  actor_user_id: string | null;
  target_user_id: string | null;
  source_ip: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string | null;
}

interface SecurityMonitoringPayload {
  summary: {
    window_hours: number;
    total_last_24h: number;
    by_severity: Record<string, number>;
    by_event_type: Array<{ event_type: string; count: number }>;
  };
  filters: {
    severities: string[];
    event_types: string[];
  };
  items: SecurityEventItem[];
  pagination: {
    current_page: number;
    per_page: number;
    total: number;
    last_page: number;
    from: number | null;
    to: number | null;
  };
}

interface PerformanceRouteItem {
  route: string;
  flagged_requests: number;
  slow_requests: number;
  error_4xx: number;
  error_5xx: number;
  rate_limited_429: number;
  max_duration_ms: number;
}

interface ExternalServiceItem {
  service: string;
  total_calls: number;
  failure_count: number;
  slow_count: number;
  avg_duration_ms: number;
  max_duration_ms: number;
}

interface PerformanceMonitoringPayload {
  generated_at: string;
  window_hours: number;
  slow_request_threshold_ms: number;
  api: {
    flagged_requests: number;
    slow_requests: number;
    error_4xx: number;
    error_5xx: number;
    rate_limited_429: number;
    max_duration_ms: number;
    routes: PerformanceRouteItem[];
  };
  external_services: ExternalServiceItem[];
  queue: {
    pending_jobs: number;
    failed_jobs: number;
    latest_failed_at: string[];
  };
  operations: {
    generated_at?: string;
    pending_transactions?: Record<string, number>;
    notifications?: Record<string, number>;
    maintenance_backlog?: Record<string, number>;
    last_runs?: Record<string, { recorded_at?: string | null; summary?: Record<string, unknown> }>;
  };
}

interface ActiveSessionItem {
  id: number;
  name: string;
  created_at: string | null;
  last_used_at: string | null;
  expires_at: string | null;
  is_current: boolean;
  user: {
    id: string;
    full_name: string;
    role: string;
    status: string;
  };
}

interface SessionsMonitoringPayload {
  items: ActiveSessionItem[];
  pagination: {
    current_page: number;
    per_page: number;
    total: number;
    last_page: number;
    from: number | null;
    to: number | null;
  };
}

interface IpBlockRecordItem {
  id: string;
  ip_masked: string;
  block_type: 'temporary' | 'permanent' | string;
  reason: string;
  status: 'active' | 'expired' | 'unblocked' | string;
  blocked_by: { id: string; full_name: string; role: string } | null;
  unblocked_by: { id: string; full_name: string; role: string } | null;
  created_at: string | null;
  expires_at: string | null;
  unblocked_at: string | null;
}

interface SuspiciousIpSummaryItem {
  ip_masked: string;
  event_count: number;
  critical_count: number;
  warning_count: number;
  latest_at: string | null;
}

interface IpMonitoringPayload {
  items: IpBlockRecordItem[];
  suspicious_activity_24h: SuspiciousIpSummaryItem[];
  pagination: {
    current_page: number;
    per_page: number;
    total: number;
    last_page: number;
    from: number | null;
    to: number | null;
  };
}

const TEMPORARY_DURATION_PRESETS = [
  { label: '15m', fullLabel: '15 minutes', minutes: 15 },
  { label: '1h', fullLabel: '1 hour', minutes: 60 },
  { label: '6h', fullLabel: '6 hours', minutes: 360 },
  { label: '12h', fullLabel: '12 hours', minutes: 720 },
  { label: '24h', fullLabel: '24 hours', minutes: 1440 },
] as const;

type MonitoringTab = 'overview' | 'events' | 'sessions' | 'ips';

const AUTO_REFRESH_INTERVAL_MS = 60_000;

function isValidSingleIpInput(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('/')) return false;
  const ipv4Regex =
    /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
  const ipv6Regex = /^[0-9a-fA-F:]+$/;
  if (ipv4Regex.test(trimmed)) return true;
  return trimmed.includes(':') && ipv6Regex.test(trimmed) && trimmed.length <= 45;
}

function formatRemainingTime(expiresAtIso: string | null): string {
  if (!expiresAtIso) return 'No expiration';
  const targetMs = new Date(expiresAtIso).getTime();
  if (Number.isNaN(targetMs)) return '—';
  const diffMs = targetMs - Date.now();
  if (diffMs <= 0) return 'Expired';
  const totalMinutes = Math.ceil(diffMs / 60_000);
  if (totalMinutes < 60) return `${totalMinutes}m left`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins > 0 ? `${hours}h ${mins}m left` : `${hours}h left`;
}

function formatSafeMetadata(metadata: Record<string, unknown> | null): string {
  if (!metadata || Object.keys(metadata).length === 0) {
    return 'No extra details';
  }

  const parts: string[] = [];
  for (const [key, value] of Object.entries(metadata)) {
    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    ) {
      parts.push(`${key}: ${String(value)}`);
    }
  }
  return parts.length > 0 ? parts.join(' · ') : 'Sanitized metadata recorded';
}

function severityBadgeClass(severity: string): string {
  switch (severity.toLowerCase()) {
    case 'critical':
      return 'bg-red-50 text-red-700 border-red-200';
    case 'warning':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    default:
      return 'bg-blue-50 text-blue-700 border-blue-200';
  }
}

function IpStatusPill({ status }: { status: string }) {
  const normalized = status.toLowerCase();
  if (normalized === 'active') {
    return <Badge status="Active" />;
  }
  if (normalized === 'unblocked') {
    return (
      <span className="inline-flex items-center rounded-full border border-[#CBD5E1] bg-[#F1F5F9] px-2.5 py-0.5 text-[11px] font-semibold text-[#475569]">
        Unblocked
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
      Expired
    </span>
  );
}

function splitRouteParts(routeKey: string): { method: string; path: string } {
  const spaceIdx = routeKey.indexOf(' ');
  if (spaceIdx <= 0) {
    return { method: 'API', path: routeKey };
  }
  return {
    method: routeKey.slice(0, spaceIdx).toUpperCase(),
    path: routeKey.slice(spaceIdx + 1),
  };
}

function methodBadgeClass(method: string): string {
  switch (method) {
    case 'POST':
      return 'bg-violet-50 text-violet-700 border-violet-200';
    case 'DELETE':
      return 'bg-red-50 text-red-700 border-red-200';
    case 'PATCH':
    case 'PUT':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    default:
      return 'bg-[#EAF2FF] text-[#2563EB] border-[#BFDBFE]';
  }
}

function userInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function AdminSecurityMonitoringPage() {
  const { currentUser, isLiveSession } = useAppState();
  const isSuperAdmin = isSuperAdminRole(currentUser?.role);
  const [activeTab, setActiveTab] = useState<MonitoringTab>('overview');

  const [severityFilter, setSeverityFilter] = useState<string>('all');
  const [eventTypeFilter, setEventTypeFilter] = useState<string>('all');
  const [page, setPage] = useState<number>(1);

  const [securityData, setSecurityData] = useState<SecurityMonitoringPayload | null>(null);
  const [performanceData, setPerformanceData] = useState<PerformanceMonitoringPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);

  const [sessionSearch, setSessionSearch] = useState<string>('');
  const [debouncedSessionSearch, setDebouncedSessionSearch] = useState<string>('');
  const [sessionRoleFilter, setSessionRoleFilter] = useState<string>('all');
  const [sessionPage, setSessionPage] = useState<number>(1);
  const [sessionsData, setSessionsData] = useState<SessionsMonitoringPayload | null>(null);
  const [sessionsLoading, setSessionsLoading] = useState<boolean>(true);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [sessionToRevoke, setSessionToRevoke] = useState<ActiveSessionItem | null>(null);
  const [revokingSessionId, setRevokingSessionId] = useState<number | null>(null);

  const [ipStatusFilter, setIpStatusFilter] = useState<string>('all');
  const [ipSearch, setIpSearch] = useState<string>('');
  const [ipPage, setIpPage] = useState<number>(1);
  const [ipData, setIpData] = useState<IpMonitoringPayload | null>(null);
  const [ipLoading, setIpLoading] = useState<boolean>(true);
  const [ipError, setIpError] = useState<string | null>(null);

  const [blockIpInput, setBlockIpInput] = useState<string>('');
  const [blockReasonInput, setBlockReasonInput] = useState<string>('');
  const [blockDurationMinutes, setBlockDurationMinutes] = useState<number>(60);
  const [blockFormError, setBlockFormError] = useState<string | null>(null);
  const [pendingBlockDraft, setPendingBlockDraft] = useState<{
    ip_address: string;
    block_type: 'temporary' | 'permanent';
    reason: string;
    duration_minutes?: number;
  } | null>(null);
  const [ipSubmitting, setIpSubmitting] = useState<boolean>(false);
  const [blockToUnblock, setBlockToUnblock] = useState<IpBlockRecordItem | null>(null);
  const [unblockingId, setUnblockingId] = useState<string | null>(null);

  const fetchMonitoring = useCallback(
    async (isManual = false) => {
      if (!isLiveSession || !isSuperAdmin) {
        setLoading(false);
        return;
      }

      if (isManual) {
        setRefreshing(true);
      } else if (!securityData && !performanceData) {
        setLoading(true);
      }

      const params = new URLSearchParams({
        per_page: '15',
        page: String(page),
      });
      if (severityFilter !== 'all') {
        params.set('severity', severityFilter);
      }
      if (eventTypeFilter !== 'all') {
        params.set('event_type', eventTypeFilter);
      }

      try {
        const [secRes, perfRes] = await Promise.all([
          apiRequest<{ data?: SecurityMonitoringPayload }>(
            `${LARAVEL_API_ROUTES.ADMIN.MONITORING_SECURITY}?${params.toString()}`,
            { method: 'GET' }
          ),
          apiRequest<{ data?: PerformanceMonitoringPayload }>(
            `${LARAVEL_API_ROUTES.ADMIN.MONITORING_PERFORMANCE}?hours=24`,
            { method: 'GET' }
          ),
        ]);

        if (!secRes.ok || !perfRes.ok) {
          setErrorMessage(
            secRes.error ||
              perfRes.error ||
              'Unable to load security and performance monitoring data.'
          );
        } else {
          setErrorMessage(null);
          if (secRes.data?.data) setSecurityData(secRes.data.data);
          if (perfRes.data?.data) setPerformanceData(perfRes.data.data);
          setLastUpdatedAt(new Date().toISOString());
        }
      } catch {
        setErrorMessage('Network error while loading monitoring telemetry.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [isLiveSession, isSuperAdmin, page, severityFilter, eventTypeFilter, securityData, performanceData]
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSessionSearch(sessionSearch.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [sessionSearch]);

  const fetchSessions = useCallback(
    async (isManual = false) => {
      if (!isLiveSession || !isSuperAdmin) {
        setSessionsLoading(false);
        return;
      }

      if (!isManual && !sessionsData) {
        setSessionsLoading(true);
      }

      const params = new URLSearchParams({
        per_page: '10',
        page: String(sessionPage),
      });
      if (sessionRoleFilter !== 'all') {
        params.set('role', sessionRoleFilter);
      }
      if (debouncedSessionSearch !== '') {
        params.set('search', debouncedSessionSearch);
      }

      try {
        const res = await apiRequest<{ data?: SessionsMonitoringPayload }>(
          `${LARAVEL_API_ROUTES.ADMIN.MONITORING_SESSIONS}?${params.toString()}`,
          { method: 'GET' }
        );

        if (!res.ok || !res.data?.data) {
          setSessionsError(res.error || 'Unable to load active Sanctum sessions.');
        } else {
          setSessionsError(null);
          setSessionsData(res.data.data);
        }
      } catch {
        setSessionsError('Network error while loading active sessions.');
      } finally {
        setSessionsLoading(false);
      }
    },
    [isLiveSession, isSuperAdmin, sessionPage, sessionRoleFilter, debouncedSessionSearch, sessionsData]
  );

  useEffect(() => {
    void fetchSessions(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionPage, sessionRoleFilter, debouncedSessionSearch, isLiveSession, isSuperAdmin]);

  const fetchIpMonitoring = useCallback(
    async (isManual = false) => {
      if (!isLiveSession || !isSuperAdmin) {
        setIpLoading(false);
        return;
      }

      if (!isManual && !ipData) {
        setIpLoading(true);
      }

      const params = new URLSearchParams({
        status: ipStatusFilter,
        per_page: '15',
        page: String(ipPage),
      });

      try {
        const res = await apiRequest<{ data?: IpMonitoringPayload }>(
          `${LARAVEL_API_ROUTES.ADMIN.MONITORING_IPS}?${params.toString()}`,
          { method: 'GET' }
        );

        if (!res.ok || !res.data?.data) {
          setIpError(res.error || 'Unable to load IP security monitoring data.');
        } else {
          setIpError(null);
          setIpData(res.data.data);
        }
      } catch {
        setIpError('Network error while loading IP monitoring data.');
      } finally {
        setIpLoading(false);
      }
    },
    [isLiveSession, isSuperAdmin, ipStatusFilter, ipPage, ipData]
  );

  useEffect(() => {
    void fetchIpMonitoring(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ipStatusFilter, ipPage, isLiveSession, isSuperAdmin]);

  useEffect(() => {
    void fetchMonitoring(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, severityFilter, eventTypeFilter, isLiveSession, isSuperAdmin]);

  useEffect(() => {
    if (!isLiveSession || !isSuperAdmin) return;
    const id = window.setInterval(() => {
      void fetchMonitoring(false);
    }, AUTO_REFRESH_INTERVAL_MS);

    return () => window.clearInterval(id);
  }, [isLiveSession, isSuperAdmin, fetchMonitoring]);

  const handleRevokeSession = async (session: ActiveSessionItem) => {
    if (session.is_current || revokingSessionId !== null) return;

    setRevokingSessionId(session.id);
    try {
      const res = await apiRequest<{ message?: string }>(
        LARAVEL_API_ROUTES.ADMIN.MONITORING_SESSION_REVOKE(session.id),
        { method: 'DELETE' }
      );

      if (!res.ok) {
        const errMsg = res.error || 'Failed to revoke session.';
        setSessionsError(errMsg);
        toast.error(errMsg);
      } else {
        setSessionsError(null);
        toast.success(`Revoked session #${session.id} for ${session.user.full_name}.`);
        await fetchSessions(true);
      }
    } catch {
      const errMsg = 'Network error while revoking session.';
      setSessionsError(errMsg);
      toast.error(errMsg);
    } finally {
      setRevokingSessionId(null);
    }
  };

  const requestBlockConfirmation = (blockType: 'temporary' | 'permanent') => {
    const trimmedIp = blockIpInput.trim();
    const trimmedReason = blockReasonInput.trim();

    if (!isValidSingleIpInput(trimmedIp)) {
      setBlockFormError('Enter a valid single IPv4 or IPv6 address (subnets/CIDR are not allowed).');
      return;
    }
    if (trimmedReason.length < 5) {
      setBlockFormError('Enter a clear operational reason (at least 5 characters).');
      return;
    }

    setBlockFormError(null);
    setPendingBlockDraft({
      ip_address: trimmedIp,
      block_type: blockType,
      reason: trimmedReason,
      ...(blockType === 'temporary' ? { duration_minutes: blockDurationMinutes } : {}),
    });
  };

  const handleConfirmBlock = async () => {
    if (!pendingBlockDraft || ipSubmitting) return;

    setIpSubmitting(true);
    setBlockFormError(null);

    try {
      const res = await apiRequest<{ message?: string }>(
        LARAVEL_API_ROUTES.ADMIN.MONITORING_IP_BLOCK,
        {
          method: 'POST',
          body: JSON.stringify({
            ip_address: pendingBlockDraft.ip_address,
            block_type: pendingBlockDraft.block_type,
            reason: pendingBlockDraft.reason,
            ...(pendingBlockDraft.block_type === 'temporary'
              ? { duration_minutes: pendingBlockDraft.duration_minutes }
              : { confirm_permanent: true }),
          }),
        }
      );

      if (!res.ok) {
        const msg = res.error || 'Failed to create IP block.';
        setBlockFormError(msg);
        toast.error(msg);
      } else {
        toast.success(res.data?.message || 'IP address blocked successfully.');
        setBlockIpInput('');
        setBlockReasonInput('');
        await fetchIpMonitoring(true);
      }
    } catch {
      const msg = 'Network error while creating IP block.';
      setBlockFormError(msg);
      toast.error(msg);
    } finally {
      setIpSubmitting(false);
      setPendingBlockDraft(null);
    }
  };

  const handleConfirmUnblock = async (block: IpBlockRecordItem) => {
    if (unblockingId !== null) return;

    setUnblockingId(block.id);
    try {
      const res = await apiRequest<{ message?: string }>(
        LARAVEL_API_ROUTES.ADMIN.MONITORING_IP_UNBLOCK(block.id),
        { method: 'POST' }
      );

      if (!res.ok) {
        const msg = res.error || 'Failed to unblock IP record.';
        setIpError(msg);
        toast.error(msg);
      } else {
        setIpError(null);
        toast.success(res.data?.message || `Unblocked ${block.ip_masked}.`);
        await fetchIpMonitoring(true);
      }
    } catch {
      const msg = 'Network error while unblocking IP record.';
      setIpError(msg);
      toast.error(msg);
    } finally {
      setUnblockingId(null);
    }
  };

  const filteredIpItems = useMemo(() => {
    const items = ipData?.items ?? [];
    const q = ipSearch.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (row) =>
        row.ip_masked.toLowerCase().includes(q) ||
        row.reason.toLowerCase().includes(q) ||
        (row.blocked_by?.full_name ?? '').toLowerCase().includes(q)
    );
  }, [ipData, ipSearch]);

  const ipSummaryCounts = useMemo(() => {
    const items = ipData?.items ?? [];
    return {
      active: items.filter((r) => r.status === 'active').length,
      temporary: items.filter((r) => r.block_type === 'temporary').length,
      permanent: items.filter((r) => r.block_type === 'permanent').length,
      expired: items.filter((r) => r.status === 'expired').length,
      unblocked: items.filter((r) => r.status === 'unblocked').length,
    };
  }, [ipData]);

  const pinLockoutCount = useMemo(() => {
    const found = securityData?.summary.by_event_type.find(
      (item) => item.event_type === 'transaction_pin.lockout'
    );
    return found?.count ?? 0;
  }, [securityData]);

  const invalidWebhookCount = useMemo(() => {
    const found = securityData?.summary.by_event_type.find(
      (item) => item.event_type === 'webhook.paystack.invalid_signature'
    );
    return found?.count ?? 0;
  }, [securityData]);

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
  const navigate = useNavigate();

  const hasCriticalState =
    (securityData?.summary.by_severity.critical ?? 0) > 0 ||
    (performanceData?.api.error_5xx ?? 0) > 0 ||
    (performanceData?.queue.failed_jobs ?? 0) > 0;
  const hasWarningState =
    !hasCriticalState &&
    ((securityData?.summary.by_severity.warning ?? 0) > 0 ||
      (performanceData?.api.slow_requests ?? 0) >= 50);

  if (!isSuperAdmin) {
    return (
      <Card>
        <EmptyState
          icon={<Lock className="h-6 w-6" />}
          title="Super Admin Access Required"
          description="Security and performance monitoring is restricted to Super Admin accounts."
        />
      </Card>
    );
  }

  if (!isLiveSession) {
    return (
      <Card>
        <EmptyState
          icon={<WifiOff className="h-6 w-6" />}
          title="Live Session Required"
          description="Sign in with a live Super Admin session to inspect real-time security events and server performance."
        />
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <p className="text-xs text-[#6B7280]">
          Real-time threat monitoring, API speed, active sessions, and IP protection.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {lastUpdatedAt ? (
            <span className="inline-flex items-center gap-1.5 rounded-[8px] border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs text-[#6B7280]">
              <Clock className="h-3.5 w-3.5 text-[#2563EB]" />
              {formatDateTime(lastUpdatedAt)} · Auto 60s
            </span>
          ) : null}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              void fetchMonitoring(true);
              void fetchSessions(true);
              void fetchIpMonitoring(true);
            }}
            disabled={refreshing || loading}
          >
            <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
            {refreshing ? 'Refreshing...' : 'Refresh All'}
          </Button>
        </div>
      </div>

      {/* Flat Deep Navy Security Summary */}
      <div className="rounded-[16px] bg-[#0B1F4A] text-white p-5">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 rounded-[8px] border border-white/15 bg-white/10 px-3 py-1 text-xs font-semibold text-white">
              <span
                className={cn(
                  'h-2 w-2 rounded-full',
                  hasCriticalState
                    ? 'bg-[#DC2626]'
                    : hasWarningState
                      ? 'bg-[#F59E0B]'
                      : 'bg-[#16A34A]'
                )}
              />
              {hasCriticalState
                ? 'Attention Recommended'
                : hasWarningState
                  ? 'Slow / Warnings'
                  : 'System Healthy'}
            </div>
            <h2 className="font-sans text-lg font-bold text-white">
              Platform Security Posture
            </h2>
            <p className="max-w-xl text-xs text-slate-300">
              Telemetry across authentication, Paystack webhooks, VTU providers, Sanctum sessions, and IP enforcement.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <button
              type="button"
              onClick={() => setActiveTab('events')}
              className="rounded-[12px] border border-white/15 bg-white/10 px-4 py-3 text-left hover:bg-white/15 transition-colors cursor-pointer"
            >
              <div className="text-xs font-medium text-blue-100/75">24h Alerts</div>
              <div className="mt-1 font-sans text-2xl font-bold text-white tabular-nums">
                {securityData?.summary.total_last_24h ?? 0}
              </div>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('sessions')}
              className="rounded-[12px] border border-white/15 bg-white/10 px-4 py-3 text-left hover:bg-white/15 transition-colors cursor-pointer"
            >
              <div className="text-xs font-medium text-blue-100/75">Active Sessions</div>
              <div className="mt-1 font-sans text-2xl font-bold text-white tabular-nums">
                {sessionsData?.pagination.total ?? 0}
              </div>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('ips')}
              className="rounded-[12px] border border-white/15 bg-white/10 px-4 py-3 text-left hover:bg-white/15 transition-colors cursor-pointer"
            >
              <div className="text-xs font-medium text-blue-100/75">Active IP Blocks</div>
              <div className="mt-1 font-sans text-2xl font-bold text-white tabular-nums">
                {ipSummaryCounts.active}
              </div>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('overview')}
              className="rounded-[12px] border border-white/15 bg-white/10 px-4 py-3 text-left hover:bg-white/15 transition-colors cursor-pointer"
            >
              <div className="text-xs font-medium text-blue-100/75">Peak API Speed</div>
              <div className="mt-1 font-sans text-2xl font-bold text-white tabular-nums">
                {formatDurationMs(performanceData?.api.max_duration_ms ?? 0)}
              </div>
              <div className="text-[11px] text-blue-100/75 tabular-nums">
                Slow: {performanceData?.api.slow_requests ?? 0} · 5xx: {performanceData?.api.error_5xx ?? 0}
              </div>
            </button>
          </div>
        </div>
      </div>

      {errorMessage ? (
        <Card className="border-red-200 bg-red-50/80">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5 text-sm text-red-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <span>{errorMessage}</span>
            </div>
            <Button variant="secondary" size="sm" onClick={() => void fetchMonitoring(true)}>
              Retry
            </Button>
          </div>
        </Card>
      ) : null}

      {loading && !securityData && !performanceData ? (
        <Card>
          <InlineLoading label="Loading security and performance telemetry..." />
        </Card>
      ) : (
        <>
          {/* Segmented Navigation Tabs */}
          <div className="flex flex-wrap gap-2 rounded-[16px] border border-[#E5EAF2] bg-white p-1.5 shadow-xs">
            {(
              [
                {
                  id: 'overview',
                  label: 'Overview',
                  icon: ShieldCheck,
                  badge: null,
                },
                {
                  id: 'events',
                  label: 'Security Events',
                  icon: ShieldAlert,
                  badge: securityData?.summary.total_last_24h ?? 0,
                },
                {
                  id: 'sessions',
                  label: 'Active Sessions',
                  icon: KeyRound,
                  badge: sessionsData?.pagination.total ?? 0,
                },
                {
                  id: 'ips',
                  label: 'IP Security',
                  icon: Ban,
                  badge: ipSummaryCounts.active,
                },
              ] as const
            ).map((tab) => {
              const isActive = activeTab === tab.id;
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    'inline-flex flex-1 sm:flex-none items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition-all cursor-pointer',
                    isActive
                      ? 'bg-[#111827] text-white shadow-sm'
                      : 'text-[#64748B] hover:bg-[#F8FAFC] hover:text-[#111827]'
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{tab.label}</span>
                  {tab.badge !== null ? (
                    <span
                      className={cn(
                        'rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums',
                        isActive ? 'bg-white/20 text-white' : 'bg-[#F1F5F9] text-[#334155]'
                      )}
                    >
                      {tab.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          {activeTab === 'overview' ? (
            <div className="space-y-6">
              {/* Security & Speed KPI Grid */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <StatCard
                  label="PIN Lockouts (24h)"
                  value={String(pinLockoutCount)}
                  sublabel="Locked after 5 wrong PINs"
                  icon={<Lock className="h-5 w-5" />}
                  iconTone={pinLockoutCount > 0 ? 'amber' : 'teal'}
                />
                <StatCard
                  label="Invalid Webhooks (24h)"
                  value={String(invalidWebhookCount)}
                  sublabel="Rejected Paystack signatures"
                  icon={<ShieldAlert className="h-5 w-5" />}
                  iconTone={invalidWebhookCount > 0 ? 'amber' : 'teal'}
                />
                <StatCard
                  label="Slow Requests (24h)"
                  value={String(performanceData?.api.slow_requests ?? 0)}
                  sublabel={`Over ${performanceData?.slow_request_threshold_ms ?? 500}ms · 5xx: ${performanceData?.api.error_5xx ?? 0}`}
                  icon={<Activity className="h-5 w-5" />}
                  iconTone={(performanceData?.api.error_5xx ?? 0) > 0 ? 'danger' : (performanceData?.api.slow_requests ?? 0) > 0 ? 'amber' : 'teal'}
                />
                <div onClick={() => navigate('/admin/transactions')} className="cursor-pointer">
                  <StatCard
                    label="Background Queue"
                    value={`${performanceData?.queue.pending_jobs ?? 0} pending`}
                    sublabel={`${performanceData?.queue.failed_jobs ?? 0} failed · ${performanceData?.operations.pending_transactions?.total_pending ?? 0} pending orders`}
                    icon={<Cpu className="h-5 w-5" />}
                    iconTone={(performanceData?.queue.failed_jobs ?? 0) > 0 ? 'danger' : 'blue'}
                  />
                </div>
              </div>

              {/* Gateways + Scheduled Maintenance */}
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                <Card className="p-5 sm:p-6">
                  <div className="flex items-center justify-between gap-3 border-b border-[#F1F5F9] pb-4">
                    <div>
                      <h3 className="text-base font-bold text-[#111827]">Payment & VTU Gateways</h3>
                      <p className="text-xs text-[#64748B]">24-hour response speed and error rate</p>
                    </div>
                    <Badge
                      status={
                        (paystackPerf?.failure_count ?? 0) > 0 ||
                        (datasnapPerf?.failure_count ?? 0) > 0 ||
                        (amigoPerf?.failure_count ?? 0) > 0
                          ? 'Degraded'
                          : 'Available'
                      }
                    />
                  </div>

                  <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
                    {[
                      { label: 'Paystack Payments', data: paystackPerf },
                      { label: 'DataSnap VTU', data: datasnapPerf },
                      { label: 'Amigo VTU', data: amigoPerf },
                    ].map(({ label, data }) => {
                      const avg = data?.avg_duration_ms ?? 0;
                      const pct = Math.min(100, Math.max(6, Math.round((avg / 1000) * 100)));
                      const isSlow = avg >= 500;
                      return (
                        <div
                          key={label}
                          className="rounded-[16px] border border-[#E5EAF2] bg-[#F8FAFC] p-4"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-[#111827]">{label}</span>
                            <Badge
                              status={(data?.failure_count ?? 0) > 0 ? 'Degraded' : 'Available'}
                            />
                          </div>

                          <div className="mt-3">
                            <div className="flex items-center justify-between text-[11px] text-[#64748B]">
                              <span>Avg Speed</span>
                              <span className="font-sans font-bold tabular-nums text-[#111827]">
                                {formatDurationMs(avg)}
                              </span>
                            </div>
                            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
                              <div
                                className={cn(
                                  'h-full rounded-full transition-all',
                                  isSlow ? 'bg-amber-500' : 'bg-[#16A34A]'
                                )}
                                style={{ width: `${avg === 0 ? 0 : pct}%` }}
                              />
                            </div>
                          </div>

                          <div className="mt-3 flex items-center justify-between border-t border-[#E2E8F0] pt-2.5 text-xs text-[#64748B]">
                            <span>Calls: <strong className="text-[#111827]">{data?.total_calls ?? 0}</strong></span>
                            <span>Errors: <strong className="text-[#111827]">{data?.failure_count ?? 0}</strong></span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </Card>

                <Card className="p-5 sm:p-6">
                  <div className="flex items-center justify-between gap-3 border-b border-[#F1F5F9] pb-4">
                    <div>
                      <h3 className="text-base font-bold text-[#111827]">Background Jobs & Health</h3>
                      <p className="text-xs text-[#64748B]">Automated reconciliation and cleanup status</p>
                    </div>
                    <CheckCircle2 className="h-5 w-5 text-[#16A34A]" />
                  </div>

                  <div className="mt-4 space-y-3 text-xs">
                    <div className="flex items-center justify-between gap-4 rounded-[16px] border border-[#E5EAF2] bg-[#F8FAFC] px-4 py-3">
                      <span className="font-medium text-[#475569]">Last Order Reconciliation</span>
                      <span className="font-semibold text-[#111827] whitespace-nowrap">
                        {performanceData?.operations.last_runs?.reconciliation?.recorded_at
                          ? formatDateTime(performanceData.operations.last_runs.reconciliation.recorded_at)
                          : 'Not run yet'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-4 rounded-[16px] border border-[#E5EAF2] bg-[#F8FAFC] px-4 py-3">
                      <span className="font-medium text-[#475569]">Last Cleanup Maintenance</span>
                      <span className="font-semibold text-[#111827] whitespace-nowrap">
                        {performanceData?.operations.last_runs?.maintenance?.recorded_at
                          ? formatDateTime(performanceData.operations.last_runs.maintenance.recorded_at)
                          : 'Not run yet'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-4 rounded-[16px] border border-[#E5EAF2] bg-[#F8FAFC] px-4 py-3">
                      <span className="font-medium text-[#475569]">Orders Needing Reconciliation</span>
                      <span className="font-mono font-bold text-[#111827]">
                        {performanceData?.operations.pending_transactions?.total_reconciliation_required ?? 0}
                      </span>
                    </div>
                  </div>
                </Card>
              </div>

              {/* Slowest Endpoints */}
              <Card className="p-5 sm:p-6">
                <div className="mb-4 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h3 className="text-base font-bold text-[#111827]">Slowest Endpoints (24h)</h3>
                    <p className="text-xs text-[#64748B]">
                      Routes exceeding {performanceData?.slow_request_threshold_ms ?? 500}ms or returning HTTP errors.
                    </p>
                  </div>
                  <span className="text-xs font-medium text-[#64748B]">
                    HTTP 4xx: {performanceData?.api.error_4xx ?? 0} · 5xx: {performanceData?.api.error_5xx ?? 0} · 429:{' '}
                    {performanceData?.api.rate_limited_429 ?? 0}
                  </span>
                </div>

                {!performanceData?.api.routes.length ? (
                  <EmptyState
                    icon={<CheckCircle2 className="h-6 w-6" />}
                    title="All Endpoints Fast"
                    description="No slow or failing API routes recorded in the last 24 hours."
                  />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="min-w-[680px] w-full divide-y divide-[#E2E8F0] text-left text-xs">
                      <thead>
                        <tr className="text-[#64748B]">
                          <th className="py-3 pr-6 font-semibold">Endpoint</th>
                          <th className="px-4 py-3 font-semibold">Slow</th>
                          <th className="px-4 py-3 font-semibold">4xx</th>
                          <th className="px-4 py-3 font-semibold">5xx</th>
                          <th className="px-4 py-3 font-semibold">429</th>
                          <th className="pl-4 py-3 text-right font-semibold">Peak Speed</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1F5F9]">
                        {performanceData.api.routes.map((row) => {
                          const { method, path } = splitRouteParts(row.route);
                          return (
                            <tr key={row.route} className="hover:bg-[#F8FAFC]">
                              <td className="py-3 pr-6 whitespace-nowrap">
                                <div className="flex items-center gap-2.5">
                                  <span
                                    className={cn(
                                      'inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold',
                                      methodBadgeClass(method)
                                    )}
                                  >
                                    {method}
                                  </span>
                                  <span className="font-mono font-medium text-[#111827]">{path}</span>
                                </div>
                              </td>
                              <td className="px-4 py-3 tabular-nums text-[#334155]">{row.slow_requests}</td>
                              <td className="px-4 py-3 tabular-nums text-[#334155]">{row.error_4xx}</td>
                              <td
                                className={cn(
                                  'px-4 py-3 tabular-nums',
                                  row.error_5xx > 0 ? 'font-semibold text-red-600' : 'text-[#64748B]'
                                )}
                              >
                                {row.error_5xx}
                              </td>
                              <td className="px-4 py-3 tabular-nums text-[#334155]">{row.rate_limited_429}</td>
                              <td className="pl-4 py-3 text-right font-mono font-semibold text-[#111827] whitespace-nowrap tabular-nums">
                                {row.max_duration_ms} ms
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            </div>
          ) : null}

          {activeTab === 'events' ? (
            <Card className="p-5 sm:p-6">
              <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="text-base font-bold text-[#111827]">Recent Security Events</h3>
                  <p className="text-xs text-[#64748B]">
                    Sanitized append-only security log (masked IPs, no credentials or secrets).
                  </p>
                </div>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <Select
                    value={severityFilter}
                    onChange={(e) => {
                      setSeverityFilter(e.target.value);
                      setPage(1);
                    }}
                    aria-label="Filter by severity"
                    className="w-full sm:w-36"
                  >
                    <option value="all">All Severities</option>
                    {(securityData?.filters.severities ?? ['info', 'warning', 'critical']).map((sev) => (
                      <option key={sev} value={sev}>
                        {sev.toUpperCase()}
                      </option>
                    ))}
                  </Select>
                  <Select
                    value={eventTypeFilter}
                    onChange={(e) => {
                      setEventTypeFilter(e.target.value);
                      setPage(1);
                    }}
                    aria-label="Filter by event type"
                    className="w-full sm:w-56"
                  >
                    <option value="all">All Event Types</option>
                    {(securityData?.filters.event_types ?? []).map((type) => (
                      <option key={type} value={type}>
                        {type}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              {!securityData?.items.length ? (
                <EmptyState
                  icon={<ShieldCheck className="h-6 w-6" />}
                  title="No Security Events Found"
                  description="No security events match the selected filters."
                />
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="min-w-[680px] w-full divide-y divide-[#E2E8F0] text-left text-xs">
                      <thead>
                        <tr className="text-[#64748B]">
                          <th className="py-3 pr-4 font-semibold">Timestamp</th>
                          <th className="px-4 py-3 font-semibold">Severity</th>
                          <th className="px-4 py-3 font-semibold">Event Type</th>
                          <th className="px-4 py-3 font-semibold">Masked IP</th>
                          <th className="pl-4 py-3 font-semibold">Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1F5F9]">
                        {securityData.items.map((ev) => (
                          <tr key={ev.id} className="hover:bg-[#F8FAFC]">
                            <td className="whitespace-nowrap py-3 pr-4 text-[#64748B]">
                              {ev.created_at ? formatDateTime(ev.created_at) : '—'}
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={cn(
                                  'inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase',
                                  severityBadgeClass(ev.severity)
                                )}
                              >
                                {ev.severity}
                              </span>
                            </td>
                            <td className="px-4 py-3 font-mono font-medium text-[#111827] whitespace-nowrap">
                              {ev.event_type}
                            </td>
                            <td className="px-4 py-3 font-mono text-[#64748B] whitespace-nowrap">
                              {ev.source_ip ?? '—'}
                            </td>
                            <td className="pl-4 py-3 text-[#475569]">
                              {formatSafeMetadata(ev.metadata)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {securityData.pagination.last_page > 1 ? (
                    <div className="mt-4 flex items-center justify-between border-t border-[#E2E8F0] pt-3 text-xs text-[#64748B]">
                      <span>
                        Page {securityData.pagination.current_page} of {securityData.pagination.last_page} (
                        {securityData.pagination.total} total)
                      </span>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={securityData.pagination.current_page <= 1}
                          onClick={() => setPage((p) => Math.max(1, p - 1))}
                        >
                          Previous
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={
                            securityData.pagination.current_page >= securityData.pagination.last_page
                          }
                          onClick={() => setPage((p) => p + 1)}
                        >
                          Next
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </>
              )}
            </Card>
          ) : null}

          {activeTab === 'sessions' ? (
            <Card className="p-5 sm:p-6">
              <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div>
                  <h3 className="text-base font-bold text-[#111827]">Active Sessions</h3>
                  <p className="text-xs text-[#64748B]">
                    Live Sanctum API sessions ordered by last activity. Token contents are never exposed.
                  </p>
                </div>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <div className="relative w-full sm:w-56">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
                    <Input
                      value={sessionSearch}
                      onChange={(e) => {
                        setSessionSearch(e.target.value);
                        setSessionPage(1);
                      }}
                      placeholder="Search user name..."
                      aria-label="Search active sessions by user name"
                      className="pl-8"
                    />
                  </div>
                  <Select
                    value={sessionRoleFilter}
                    onChange={(e) => {
                      setSessionRoleFilter(e.target.value);
                      setSessionPage(1);
                    }}
                    aria-label="Filter sessions by role"
                    className="w-full sm:w-40"
                  >
                    <option value="all">All Roles</option>
                    <option value="customer">Customer</option>
                    <option value="reseller">Reseller</option>
                    <option value="admin">Admin</option>
                    <option value="super_admin">Super Admin</option>
                  </Select>
                </div>
              </div>

              {sessionsError ? (
                <div className="mb-4 flex flex-col gap-2 rounded-xl border border-red-200 bg-red-50/70 p-3 text-xs text-red-800 sm:flex-row sm:items-center sm:justify-between">
                  <span>{sessionsError}</span>
                  <Button variant="secondary" size="sm" onClick={() => void fetchSessions(true)}>
                    Retry
                  </Button>
                </div>
              ) : null}

              {sessionsLoading && !sessionsData ? (
                <InlineLoading label="Loading active sessions..." />
              ) : !sessionsData?.items.length ? (
                <EmptyState
                  icon={<KeyRound className="h-6 w-6" />}
                  title="No Active Sessions Found"
                  description="No active user sessions match the current search or role filter."
                />
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="min-w-[760px] w-full divide-y divide-[#E2E8F0] text-left text-xs">
                      <thead>
                        <tr className="text-[#64748B]">
                          <th className="py-3 pr-4 font-semibold">User</th>
                          <th className="px-4 py-3 font-semibold">Role & Status</th>
                          <th className="px-4 py-3 font-semibold">Session</th>
                          <th className="px-4 py-3 font-semibold">Created</th>
                          <th className="px-4 py-3 font-semibold">Last Activity</th>
                          <th className="px-4 py-3 font-semibold">Expires</th>
                          <th className="pl-4 py-3 text-right font-semibold">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1F5F9]">
                        {sessionsData.items.map((session) => (
                          <tr key={session.id} className="hover:bg-[#F8FAFC]">
                            <td className="py-3 pr-4">
                              <div className="flex items-center gap-2.5">
                                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#EAF2FF] text-[11px] font-bold text-[#2563EB]">
                                  {userInitials(session.user.full_name)}
                                </span>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-semibold text-[#111827] whitespace-nowrap">
                                    {session.user.full_name}
                                  </span>
                                  {session.is_current ? (
                                    <span className="inline-flex items-center gap-1 rounded-full border border-[#2563EB]/30 bg-[#EAF2FF] px-2 py-0.5 text-[10px] font-bold uppercase text-[#2563EB]">
                                      <span className="h-1.5 w-1.5 rounded-full bg-[#2563EB]" />
                                      Current
                                    </span>
                                  ) : null}
                                </div>
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="rounded-md bg-[#F1F5F9] px-2 py-0.5 font-mono text-[11px] text-[#334155]">
                                  {session.user.role}
                                </span>
                                <Badge status={session.user.status} />
                              </div>
                            </td>
                            <td className="px-4 py-3 font-mono text-[#111827] whitespace-nowrap">
                              #{session.id} · {session.name}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-[#64748B]">
                              {session.created_at ? formatDateTime(session.created_at) : '—'}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-[#64748B]">
                              {session.last_used_at ? formatDateTime(session.last_used_at) : 'Not used yet'}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-[#64748B]">
                              {session.expires_at ? formatDateTime(session.expires_at) : '24h global'}
                            </td>
                            <td className="pl-4 py-3 text-right">
                              <Button
                                variant="danger"
                                size="sm"
                                disabled={session.is_current || revokingSessionId !== null}
                                onClick={() => setSessionToRevoke(session)}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                {revokingSessionId === session.id ? 'Revoking...' : 'Revoke'}
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {sessionsData.pagination.last_page > 1 ? (
                    <div className="mt-4 flex items-center justify-between border-t border-[#E2E8F0] pt-3 text-xs text-[#64748B]">
                      <span>
                        Page {sessionsData.pagination.current_page} of {sessionsData.pagination.last_page} (
                        {sessionsData.pagination.total} active)
                      </span>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={sessionsData.pagination.current_page <= 1}
                          onClick={() => setSessionPage((p) => Math.max(1, p - 1))}
                        >
                          Previous
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={sessionsData.pagination.current_page >= sessionsData.pagination.last_page}
                          onClick={() => setSessionPage((p) => p + 1)}
                        >
                          Next
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </>
              )}
            </Card>
          ) : null}

          {activeTab === 'ips' ? (
            <Card className="p-5 sm:p-6">
              <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div>
                  <h3 className="text-base font-bold text-[#111827]">IP Security & Blocks</h3>
                  <p className="text-xs text-[#64748B]">
                    Masked IP block history, 24h suspicious IP activity, and controlled enforcement.
                  </p>
                </div>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <div className="relative w-full sm:w-56">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
                    <Input
                      value={ipSearch}
                      onChange={(e) => setIpSearch(e.target.value)}
                      placeholder="Filter masked IP or reason..."
                      aria-label="Filter IP block records"
                      className="pl-8"
                    />
                  </div>
                  <Select
                    value={ipStatusFilter}
                    onChange={(e) => {
                      setIpStatusFilter(e.target.value);
                      setIpPage(1);
                    }}
                    aria-label="Filter IP blocks by status"
                    className="w-full sm:w-40"
                  >
                    <option value="all">All Statuses</option>
                    <option value="active">Active</option>
                    <option value="expired">Expired</option>
                    <option value="unblocked">Unblocked</option>
                  </Select>
                </div>
              </div>

              {/* IP Block Summary KPIs */}
              <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-5">
                {[
                  { label: 'Active Blocks', value: ipSummaryCounts.active },
                  { label: 'Temporary', value: ipSummaryCounts.temporary },
                  { label: 'Permanent', value: ipSummaryCounts.permanent },
                  { label: 'Expired', value: ipSummaryCounts.expired },
                  { label: 'Unblocked', value: ipSummaryCounts.unblocked },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="rounded-[16px] border border-[#E5EAF2] bg-[#F8FAFC] p-3.5"
                  >
                    <div className="text-xs font-semibold text-[#64748B]">{stat.label}</div>
                    <div className="mt-1 font-display text-xl font-extrabold text-[#111827] tabular-nums">
                      {stat.value}
                    </div>
                  </div>
                ))}
              </div>

              {/* Controlled IP Block Form */}
              <div className="mb-6 rounded-[16px] border border-[#E5EAF2] bg-[#F8FAFC] p-4 sm:p-5">
                <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <h4 className="text-sm font-bold text-[#111827]">Block Suspicious IP Address</h4>
                    <p className="mt-0.5 text-xs text-[#64748B]">
                      Choose a temporary duration preset below. Only exact single IPv4 or IPv6 addresses are accepted.
                    </p>
                  </div>
                </div>

                <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-900">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <span>
                    <strong>Carrier-NAT Notice:</strong> Mobile networks and shared Wi-Fi place many legitimate customers behind one IP address. Prefer short temporary blocks over permanent blocks.
                  </span>
                </div>

                {blockFormError ? (
                  <div className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                    {blockFormError}
                  </div>
                ) : null}

                <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
                  <div className="md:col-span-4">
                    <label className="mb-1.5 block text-xs font-semibold text-[#334155]">
                      Exact IPv4 or IPv6
                    </label>
                    <Input
                      value={blockIpInput}
                      onChange={(e) => setBlockIpInput(e.target.value)}
                      placeholder="e.g. 41.203.72.19"
                      disabled={ipSubmitting}
                    />
                  </div>
                  <div className="md:col-span-8">
                    <label className="mb-1.5 block text-xs font-semibold text-[#334155]">
                      Operational Reason (required)
                    </label>
                    <Input
                      value={blockReasonInput}
                      onChange={(e) => setBlockReasonInput(e.target.value)}
                      placeholder="e.g. Repeated invalid Paystack webhook probes"
                      disabled={ipSubmitting}
                    />
                  </div>
                </div>

                <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 text-xs font-semibold text-[#475569]">Duration:</span>
                    {TEMPORARY_DURATION_PRESETS.map((preset) => {
                      const selected = blockDurationMinutes === preset.minutes;
                      return (
                        <button
                          key={preset.minutes}
                          type="button"
                          disabled={ipSubmitting}
                          onClick={() => setBlockDurationMinutes(preset.minutes)}
                          title={preset.fullLabel}
                          className={cn(
                            'rounded-xl border px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer',
                            selected
                              ? 'border-[#2563EB] bg-[#2563EB] text-white shadow-xs'
                              : 'border-[#E2E8F0] bg-white text-[#475569] hover:border-[#CBD5E1] hover:text-[#111827]'
                          )}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={ipSubmitting}
                      onClick={() => requestBlockConfirmation('temporary')}
                    >
                      <Clock className="h-3.5 w-3.5" />
                      Block Temporarily
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      disabled={ipSubmitting}
                      onClick={() => requestBlockConfirmation('permanent')}
                    >
                      <Ban className="h-3.5 w-3.5" />
                      Permanent Block...
                    </Button>
                  </div>
                </div>
              </div>

              {ipError ? (
                <div className="mb-4 flex flex-col gap-2 rounded-xl border border-red-200 bg-red-50/70 p-3 text-xs text-red-800 sm:flex-row sm:items-center sm:justify-between">
                  <span>{ipError}</span>
                  <Button variant="secondary" size="sm" onClick={() => void fetchIpMonitoring(true)}>
                    Retry
                  </Button>
                </div>
              ) : null}

              {ipLoading && !ipData ? (
                <InlineLoading label="Loading IP block records..." />
              ) : !filteredIpItems.length ? (
                <EmptyState
                  icon={<ShieldCheck className="h-6 w-6" />}
                  title="No IP Block Records"
                  description="No IP block records match the selected status or search filter."
                />
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="min-w-[760px] w-full divide-y divide-[#E2E8F0] text-left text-xs">
                      <thead>
                        <tr className="text-[#64748B]">
                          <th className="py-3 pr-4 font-semibold">Masked IP</th>
                          <th className="px-4 py-3 font-semibold">Type & Status</th>
                          <th className="px-4 py-3 font-semibold">Reason</th>
                          <th className="px-4 py-3 font-semibold">Created By</th>
                          <th className="px-4 py-3 font-semibold">Created</th>
                          <th className="px-4 py-3 font-semibold">Expiration</th>
                          <th className="pl-4 py-3 text-right font-semibold">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1F5F9]">
                        {filteredIpItems.map((row) => (
                          <tr key={row.id} className="hover:bg-[#F8FAFC]">
                            <td className="whitespace-nowrap py-3 pr-4 font-mono font-semibold text-[#111827]">
                              {row.ip_masked}
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="rounded-md bg-[#F1F5F9] px-2 py-0.5 font-mono text-[11px] uppercase text-[#334155]">
                                  {row.block_type}
                                </span>
                                <IpStatusPill status={row.status} />
                              </div>
                            </td>
                            <td className="max-w-xs px-4 py-3 text-[#334155]">{row.reason}</td>
                            <td className="whitespace-nowrap px-4 py-3 text-[#64748B]">
                              {row.blocked_by?.full_name || 'System / CLI'}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-[#64748B]">
                              {row.created_at ? formatDateTime(row.created_at) : '—'}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-[#64748B]">
                              {row.status === 'unblocked' && row.unblocked_at ? (
                                <span>Unblocked {formatDateTime(row.unblocked_at)}</span>
                              ) : row.expires_at ? (
                                <span>
                                  {formatDateTime(row.expires_at)} ({formatRemainingTime(row.expires_at)})
                                </span>
                              ) : (
                                'Permanent'
                              )}
                            </td>
                            <td className="pl-4 py-3 text-right">
                              {row.status === 'active' ? (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={unblockingId !== null}
                                  onClick={() => setBlockToUnblock(row)}
                                >
                                  <ShieldOff className="h-3.5 w-3.5" />
                                  {unblockingId === row.id ? 'Unblocking...' : 'Unblock'}
                                </Button>
                              ) : (
                                <span className="text-[11px] text-[#94A3B8]">—</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {ipData && ipData.pagination.last_page > 1 ? (
                    <div className="mt-4 flex items-center justify-between border-t border-[#E2E8F0] pt-3 text-xs text-[#64748B]">
                      <span>
                        Page {ipData.pagination.current_page} of {ipData.pagination.last_page} (
                        {ipData.pagination.total} records)
                      </span>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={ipData.pagination.current_page <= 1}
                          onClick={() => setIpPage((p) => Math.max(1, p - 1))}
                        >
                          Previous
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={ipData.pagination.current_page >= ipData.pagination.last_page}
                          onClick={() => setIpPage((p) => p + 1)}
                        >
                          Next
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </>
              )}

              {ipData?.suspicious_activity_24h?.length ? (
                <div className="mt-6 border-t border-[#E2E8F0] pt-4">
                  <h4 className="mb-3 text-xs font-bold uppercase tracking-wider text-[#64748B]">
                    24h Suspicious Activity by Masked IP Prefix
                  </h4>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {ipData.suspicious_activity_24h.slice(0, 8).map((item) => (
                      <div
                        key={item.ip_masked}
                        className="rounded-[16px] border border-[#E5EAF2] bg-[#F8FAFC] px-3.5 py-3 text-xs"
                      >
                        <div className="font-mono font-bold text-[#111827]">{item.ip_masked}</div>
                        <div className="mt-1 text-[#64748B]">
                          {item.event_count} events · Critical: {item.critical_count} · Warning:{' '}
                          {item.warning_count}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </Card>
          ) : null}

          <ConfirmDialog
            open={sessionToRevoke !== null}
            onClose={() => setSessionToRevoke(null)}
            onConfirm={() => {
              if (sessionToRevoke) {
                void handleRevokeSession(sessionToRevoke);
              }
            }}
            variant="danger"
            title="Revoke Active Session"
            description="This immediately invalidates the selected Sanctum API session. The user will need to sign in again on that device."
            confirmLabel="Revoke Session"
            details={
              sessionToRevoke ? (
                <div className="space-y-1 text-xs text-[#334155]">
                  <div>
                    <span className="font-semibold">Account:</span> {sessionToRevoke.user.full_name} (
                    {sessionToRevoke.user.role})
                  </div>
                  <div>
                    <span className="font-semibold">Session:</span> #{sessionToRevoke.id} ·{' '}
                    {sessionToRevoke.name}
                  </div>
                </div>
              ) : null
            }
          />

          <ConfirmDialog
            open={pendingBlockDraft !== null}
            onClose={() => setPendingBlockDraft(null)}
            onConfirm={() => {
              void handleConfirmBlock();
            }}
            variant="danger"
            title={
              pendingBlockDraft?.block_type === 'permanent'
                ? 'Confirm Permanent IP Block'
                : 'Confirm Temporary IP Block'
            }
            description={
              pendingBlockDraft?.block_type === 'permanent'
                ? 'WARNING: Permanent blocks do not expire automatically. Mobile carrier NAT and shared networks mean blocking an IP can disrupt multiple legitimate customers indefinitely.'
                : 'Mobile carrier NAT and shared networks mean blocking an IP address can affect multiple legitimate users sharing that address.'
            }
            confirmLabel={
              pendingBlockDraft?.block_type === 'permanent'
                ? 'Confirm Permanent Block'
                : 'Apply Temporary Block'
            }
            details={
              pendingBlockDraft ? (
                <div className="space-y-1 text-xs text-[#334155]">
                  <div>
                    <span className="font-semibold">Target IP:</span>{' '}
                    <span className="font-mono">{pendingBlockDraft.ip_address}</span>
                  </div>
                  <div>
                    <span className="font-semibold">Type:</span>{' '}
                    {pendingBlockDraft.block_type === 'permanent'
                      ? 'Permanent (manual unblock required)'
                      : `Temporary (${pendingBlockDraft.duration_minutes} minutes)`}
                  </div>
                  <div>
                    <span className="font-semibold">Reason:</span> {pendingBlockDraft.reason}
                  </div>
                </div>
              ) : null
            }
          />

          <ConfirmDialog
            open={blockToUnblock !== null}
            onClose={() => setBlockToUnblock(null)}
            onConfirm={() => {
              if (blockToUnblock) {
                void handleConfirmUnblock(blockToUnblock);
              }
            }}
            variant="primary"
            title="Confirm IP Unblock"
            description="This immediately lifts the active IP block and invalidates cached restrictions."
            confirmLabel="Unblock IP"
            details={
              blockToUnblock ? (
                <div className="space-y-1 text-xs text-[#334155]">
                  <div>
                    <span className="font-semibold">Masked IP:</span>{' '}
                    <span className="font-mono">{blockToUnblock.ip_masked}</span>
                  </div>
                  <div>
                    <span className="font-semibold">Original Reason:</span> {blockToUnblock.reason}
                  </div>
                </div>
              ) : null
            }
          />
        </>
      )}
    </div>
  );
}
