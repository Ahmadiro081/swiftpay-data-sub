import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  ClipboardList,
  Download,
  Edit3,
  RefreshCw,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { toast } from '../../services/notify';
import { useAppState } from '../../contexts/AppStateContext';
import { ADMIN_MONTHLY_TRENDS } from '../../data/demoData';
import {
  apiRequest,
  getStoredWebAuthToken,
  integrationConfig,
  LARAVEL_API_ROUTES,
  PRODUCTION_INTEGRATION_BOUNDARIES,
} from '../../services/apiClient';
import type { DataPlan, NetworkId, ServiceProviderConfig, TicketStatus } from '../../types';
import { cn } from '../../utils/cn';
import { exportTransactionsCsv, formatDateTime, formatNaira } from '../../utils/formatters';
import { RevenueVolumeChart } from '../../components/charts/AnalyticsCharts';
import { NetworkMark } from '../../components/common/BrandAndNetwork';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  FieldLabel,
  InlineLoading,
  Input,
  Modal,
  Select,
  StatCard,
  Textarea,
} from '../../components/ui/primitives';
import { Badge, Card } from '../../design-system';

interface LiveAdminProductRow {
  id: string;
  code: string;
  service?: string;
  network: string | null;
  provider: string | null;
  environment: string | null;
  provider_code: string | null;
  name: string;
  category: string | null;
  allowance_label: string | null;
  validity_days: number | null;
  validity_label: string | null;
  provider_cost_kobo: number | null;
  customer_price_kobo: number;
  reseller_price_kobo: number | null;
  agent_price_kobo: number | null;
  premium_price_kobo: number | null;
  enterprise_price_kobo: number | null;
  active: boolean;
}

interface PricingRowView {
  id: string;
  code: string;
  service: string;
  network: NetworkId;
  provider: string;
  environment: string | null;
  providerCode: string | null;
  name: string;
  category: string;
  validityLabel: string;
  providerCostNgn: number | null;
  customerPriceNgn: number;
  resellerPriceNgn: number;
  active: boolean;
}

interface PricingDraft {
  customerPrice: string;
  resellerPrice: string;
}

const SEEN_PROVIDER_COSTS_KEY = 'swiftpay_admin_seen_provider_costs_v1';

function readSeenProviderCosts(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(SEEN_PROVIDER_COSTS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const clean: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'number' && Number.isFinite(v)) {
        clean[k] = v;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

function writeSeenProviderCosts(next: Record<string, number>): void {
  try {
    window.localStorage.setItem(SEEN_PROVIDER_COSTS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}

function mapAdminProductToPricingRow(row: LiveAdminProductRow): PricingRowView {
  const netRaw = (row.network || 'MTN').toUpperCase();
  const network: NetworkId =
    netRaw === 'AIRTEL'
      ? 'Airtel'
      : netRaw === 'GLO'
        ? 'Glo'
        : netRaw === '9MOBILE'
          ? '9mobile'
          : 'MTN';

  const customerPriceNgn = Number((Number(row.customer_price_kobo || 0) / 100).toFixed(2));
  const rawResellerKobo = row.reseller_price_kobo ?? row.agent_price_kobo;
  const resellerPriceNgn =
    rawResellerKobo !== null && rawResellerKobo !== undefined
      ? Number((Number(rawResellerKobo) / 100).toFixed(2))
      : customerPriceNgn;
  const providerCostNgn =
    row.provider_cost_kobo !== null && row.provider_cost_kobo !== undefined
      ? Number((Number(row.provider_cost_kobo) / 100).toFixed(2))
      : null;

  return {
    id: row.id,
    code: row.code,
    service: row.service || 'data',
    network,
    provider: row.provider || 'vtu_ng',
    environment: row.environment,
    providerCode: row.provider_code,
    name: row.name,
    category: row.category || 'SME',
    validityLabel: row.validity_label || (row.validity_days ? `${row.validity_days} Days` : '30 Days'),
    providerCostNgn,
    customerPriceNgn,
    resellerPriceNgn,
    active: Boolean(row.active),
  };
}

type AdminProviderFilter = 'ALL' | 'datasnap' | 'amigo' | 'vtu_ng';

function formatProviderLabel(provider: string | null | undefined): string {
  const normalized = String(provider || '').toLowerCase();
  if (normalized === 'datasnap') return 'DataSnap';
  if (normalized === 'amigo') return 'Amigo';
  if (normalized === 'vtu_ng') return 'VTU.ng';
  return provider ? String(provider) : 'Manual';
}

function providerBadgeClass(provider: string | null | undefined): string {
  const normalized = String(provider || '').toLowerCase();
  if (normalized === 'datasnap') return 'bg-[#1677FF]/12 text-[#1677FF]';
  if (normalized === 'amigo') return 'bg-emerald-500/12 text-emerald-700';
  return 'bg-slate-500/12 text-[#64748B]';
}

export function AdminDataPlansPricingPage({ title }: { title: string }) {
  const { state, isLiveSession, adminUpdateDataPlan } = useAppState();
  const isLiveAdmin = Boolean(isLiveSession && getStoredWebAuthToken());

  const [providerFilter, setProviderFilter] = useState<AdminProviderFilter>('ALL');
  const [netFilter, setNetFilter] = useState<'ALL' | NetworkId>('ALL');
  const [serviceFilter, setServiceFilter] = useState<'data' | 'airtime' | 'all'>('data');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'active' | 'inactive'>('ALL');

  const [liveRows, setLiveRows] = useState<PricingRowView[]>([]);
  const [drafts, setDrafts] = useState<Record<string, PricingDraft>>({});
  const [dirtyIds, setDirtyIds] = useState<Record<string, boolean>>({});
  const [seenCosts, setSeenCosts] = useState<Record<string, number>>(() => readSeenProviderCosts());

  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [savingRowId, setSavingRowId] = useState<string | null>(null);
  const [togglingRowId, setTogglingRowId] = useState<string | null>(null);
  const [bulkSaving, setBulkSaving] = useState(false);
  const [syncingDataSnap, setSyncingDataSnap] = useState(false);
  const [negativeMarginConfirm, setNegativeMarginConfirm] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    onProceed: () => Promise<void>;
  } | null>(null);

  const syncDraftsFromRows = useCallback((rows: PricingRowView[]) => {
    const nextDrafts: Record<string, PricingDraft> = {};
    for (const r of rows) {
      nextDrafts[r.id] = {
        customerPrice: String(r.customerPriceNgn),
        resellerPrice: String(r.resellerPriceNgn),
      };
    }
    setDrafts(nextDrafts);
    setDirtyIds({});

    // Record baseline seen costs for products not yet tracked so only future sync changes flag.
    setSeenCosts((prev) => {
      let changed = false;
      const updated = { ...prev };
      for (const r of rows) {
        if (r.providerCostNgn !== null && !(r.id in updated)) {
          updated[r.id] = r.providerCostNgn;
          changed = true;
        }
      }
      if (changed) writeSeenProviderCosts(updated);
      return changed ? updated : prev;
    });
  }, []);

  const fetchLivePlans = useCallback(async () => {
    if (!isLiveAdmin) return;
    setLoading(true);
    setLoadError('');

    const allItems: LiveAdminProductRow[] = [];
    let page = 1;
    let lastPage = 1;

    while (page <= lastPage && page <= 10) {
      const params = new URLSearchParams({
        per_page: '100',
        page: String(page),
        service: serviceFilter,
      });
      if (providerFilter !== 'ALL') {
        params.set('provider', providerFilter);
      }

      const res = await apiRequest<{
        success?: boolean;
        message?: string;
        data?: {
          items?: LiveAdminProductRow[];
          pagination?: { last_page?: number };
        };
      }>(`${LARAVEL_API_ROUTES.ADMIN.PRODUCTS}?${params.toString()}`, { method: 'GET' });

      if (!res.ok || !res.data?.success || !res.data?.data) {
        setLoading(false);
        setLoadError(res.error || res.data?.message || 'Unable to load data plans.');
        return;
      }

      allItems.push(...(res.data.data.items ?? []));
      lastPage = Math.max(1, res.data.data.pagination?.last_page ?? 1);
      page += 1;
    }

    setLoading(false);
    const mapped = allItems.map(mapAdminProductToPricingRow);
    setLiveRows(mapped);
    syncDraftsFromRows(mapped);
  }, [isLiveAdmin, providerFilter, serviceFilter, syncDraftsFromRows]);

  useEffect(() => {
    if (isLiveAdmin) {
      void fetchLivePlans();
    } else {
      const demoRows: PricingRowView[] = state.dataPlans.map((p) => ({
        id: p.id,
        code: p.id,
        service: 'data',
        network: p.network,
        provider: 'vtu_ng',
        environment: 'sandbox',
        providerCode: p.id,
        name: p.name,
        category: p.category,
        validityLabel: p.validityLabel,
        providerCostNgn: Math.max(0, p.customerPrice - 25),
        customerPriceNgn: p.customerPrice,
        resellerPriceNgn: p.resellerPrices.Agent,
        active: p.active,
      }));
      setLiveRows([]);
      syncDraftsFromRows(demoRows);
      setLoadError('');
    }
  }, [isLiveAdmin, fetchLivePlans, state.dataPlans, syncDraftsFromRows]);

  const sourceRows: PricingRowView[] = isLiveAdmin
    ? liveRows
    : state.dataPlans.map((p) => ({
        id: p.id,
        code: p.id,
        service: 'data',
        network: p.network,
        provider: 'vtu_ng',
        environment: 'sandbox',
        providerCode: p.id,
        name: p.name,
        category: p.category,
        validityLabel: p.validityLabel,
        providerCostNgn: Math.max(0, p.customerPrice - 25),
        customerPriceNgn: p.customerPrice,
        resellerPriceNgn: p.resellerPrices.Agent,
        active: p.active,
      }));

  const categories = Array.from(
    new Set(sourceRows.map((r) => r.category).filter((c) => c && c.trim() !== ''))
  ).sort();

  const filteredRows = sourceRows.filter((r) => {
    if (providerFilter !== 'ALL' && r.provider !== providerFilter) return false;
    if (netFilter !== 'ALL' && r.network !== netFilter) return false;
    if (serviceFilter !== 'all' && r.service !== serviceFilter) return false;
    if (categoryFilter !== 'ALL' && r.category.toLowerCase() !== categoryFilter.toLowerCase()) return false;
    if (statusFilter === 'active' && !r.active) return false;
    if (statusFilter === 'inactive' && r.active) return false;
    return true;
  });

  const activeCount = filteredRows.filter((r) => r.active).length;
  const disabledCount = filteredRows.length - activeCount;
  const dirtyCount = filteredRows.filter((r) => dirtyIds[r.id]).length;

  const updateDraftField = (id: string, field: keyof PricingDraft, value: string) => {
    setDrafts((prev) => ({
      ...prev,
      [id]: {
        customerPrice: prev[id]?.customerPrice ?? '0',
        resellerPrice: prev[id]?.resellerPrice ?? '0',
        [field]: value,
      },
    }));
    setDirtyIds((prev) => ({ ...prev, [id]: true }));
  };

  const applyQuickMargin = (marginNgn: number) => {
    if (filteredRows.length === 0) return;
    const nextDrafts = { ...drafts };
    const nextDirty = { ...dirtyIds };
    for (const row of filteredRows) {
      const baseCost = row.providerCostNgn !== null ? row.providerCostNgn : row.customerPriceNgn;
      const nextCustomer = Number((baseCost + marginNgn).toFixed(2));
      const existingReseller = Number(nextDrafts[row.id]?.resellerPrice ?? row.resellerPriceNgn);
      const nextReseller =
        Number.isFinite(existingReseller) && existingReseller > 0 && existingReseller <= nextCustomer
          ? existingReseller
          : nextCustomer;
      nextDrafts[row.id] = {
        customerPrice: String(nextCustomer),
        resellerPrice: String(nextReseller),
      };
      nextDirty[row.id] = true;
    }
    setDrafts(nextDrafts);
    setDirtyIds(nextDirty);
    toast.info(`Applied +₦${marginNgn} margin to ${filteredRows.length} displayed products. Review and Save.`);
  };

  const saveSingleRow = async (
    row: PricingRowView,
    skipConfirm = false,
    publishNow = false
  ): Promise<boolean> => {
    const draft = drafts[row.id];
    const customerVal = Number(draft?.customerPrice ?? row.customerPriceNgn);
    const resellerVal = Number(draft?.resellerPrice ?? row.resellerPriceNgn);

    if (!Number.isFinite(customerVal) || (row.service === 'data' && customerVal < 50)) {
      toast.error(`${row.name}: Customer selling price must be at least ₦50 for data plans.`);
      return false;
    }
    if (!Number.isFinite(resellerVal) || (row.service === 'data' && resellerVal < 50)) {
      toast.error(`${row.name}: Reseller selling price must be at least ₦50 for data plans.`);
      return false;
    }
    if (resellerVal > customerVal) {
      toast.error(`${row.name}: Reseller price cannot exceed customer selling price.`);
      return false;
    }

    const margin = row.providerCostNgn !== null ? customerVal - row.providerCostNgn : null;
    if (margin !== null && margin < 0 && !skipConfirm) {
      setNegativeMarginConfirm({
        title: 'Negative margin warning',
        description: `${row.name} has a negative margin (${formatNaira(margin)}). ${publishNow ? 'Publish' : 'Save'} anyway?`,
        confirmLabel: publishNow ? 'Publish anyway' : 'Save anyway',
        onProceed: async () => {
          const ok = await saveSingleRow(row, true, publishNow);
          if (ok) {
            toast.success(
              publishNow ? `${row.name} saved and published to customers.` : `Saved ${row.name} pricing.`
            );
            if (isLiveAdmin) void fetchLivePlans();
          }
        },
      });
      return false;
    }

    if (isLiveAdmin) {
      setSavingRowId(row.id);
      const payload: Record<string, unknown> = {
        customer_price_kobo: Math.round(customerVal * 100),
        reseller_price_kobo: Math.round(resellerVal * 100),
        reason: publishNow
          ? `Admin saved and published ${row.provider} plan via pricing table`
          : `Admin updated ${row.provider} pricing via pricing table`,
      };
      if (publishNow) {
        payload.active = true;
      }
      const res = await apiRequest<{ success?: boolean; message?: string }>(
        LARAVEL_API_ROUTES.ADMIN.PRODUCT_DETAIL(row.id),
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        }
      );
      setSavingRowId(null);
      if (!res.ok || !res.data?.success) {
        toast.error(res.error || res.data?.message || `Unable to save ${row.name}.`);
        return false;
      }
    } else {
      adminUpdateDataPlan(
        row.id,
        {
          customerPrice: customerVal,
          ...(publishNow ? { active: true } : {}),
          resellerPrices: {
            Standard: Math.max(resellerVal, Math.round((customerVal + resellerVal) / 2)),
            Agent: resellerVal,
            'Premium Agent': resellerVal,
            Enterprise: resellerVal,
          },
        },
        publishNow ? `Saved and published ${row.name}` : `Updated ${row.name} pricing`
      );
    }

    if (row.providerCostNgn !== null) {
      setSeenCosts((prev) => {
        const updated = { ...prev, [row.id]: row.providerCostNgn! };
        writeSeenProviderCosts(updated);
        return updated;
      });
    }
    setDirtyIds((prev) => ({ ...prev, [row.id]: false }));
    return true;
  };

  const handleSaveRow = async (row: PricingRowView, publishNow = false) => {
    const ok = await saveSingleRow(row, false, publishNow);
    if (ok) {
      toast.success(
        publishNow ? `${row.name} saved and published to customers.` : `Saved ${row.name} pricing.`
      );
      if (isLiveAdmin) void fetchLivePlans();
    }
  };

  const handleSaveAll = async (publishAll = false) => {
    const targetRows = publishAll
      ? filteredRows.filter((r) => {
          const val = Number(drafts[r.id]?.customerPrice ?? r.customerPriceNgn);
          const minRequired = r.service === 'data' ? 50 : 1;
          return (!r.active || dirtyIds[r.id]) && Number.isFinite(val) && val >= minRequired;
        })
      : filteredRows.filter((r) => dirtyIds[r.id]);

    if (targetRows.length === 0) {
      toast.info(
        publishAll
          ? 'No priced inactive plans ready to publish in the current filter.'
          : 'No unsaved pricing changes to save.'
      );
      return;
    }

    const executeBulkSave = async () => {
      setBulkSaving(true);
      let saved = 0;
      for (const row of targetRows) {
        const ok = await saveSingleRow(row, true, publishAll);
        if (ok) saved++;
      }
      setBulkSaving(false);

      if (saved > 0) {
        toast.success(
          publishAll
            ? `Published ${saved} plan(s) to customers and resellers.`
            : `Saved pricing for ${saved} product(s).`
        );
        if (isLiveAdmin) void fetchLivePlans();
      }
    };

    const negativeRows = targetRows.filter((r) => {
      const val = Number(drafts[r.id]?.customerPrice ?? r.customerPriceNgn);
      return r.providerCostNgn !== null && Number.isFinite(val) && val < r.providerCostNgn;
    });
    if (negativeRows.length > 0) {
      setNegativeMarginConfirm({
        title: 'Negative margin warning',
        description: `${negativeRows.length} product(s) have a negative margin below provider cost. Continue ${publishAll ? 'publishing' : 'saving'} all?`,
        confirmLabel: publishAll ? 'Publish all' : 'Save all',
        onProceed: executeBulkSave,
      });
      return;
    }

    await executeBulkSave();
  };

  const handleToggleStatus = async (row: PricingRowView) => {
    const nextActive = !row.active;
    const draftCustomer = Number(drafts[row.id]?.customerPrice ?? row.customerPriceNgn);
    if (nextActive && row.service === 'data' && (!Number.isFinite(draftCustomer) || draftCustomer < 50)) {
      toast.error('Set a valid customer selling price (at least ₦50) before publishing this data plan.');
      return;
    }

    // If activating a plan with unsaved price edits (or newly priced from ₦0), save & publish in one click.
    if (nextActive && (dirtyIds[row.id] || row.customerPriceNgn < 50)) {
      await handleSaveRow(row, true);
      return;
    }

    if (isLiveAdmin) {
      setTogglingRowId(row.id);
      const res = await apiRequest<{ success?: boolean; message?: string }>(
        LARAVEL_API_ROUTES.ADMIN.PRODUCT_STATUS(row.id),
        {
          method: 'PATCH',
          body: JSON.stringify({
            active: nextActive,
            reason: `Admin toggled status to ${nextActive ? 'Active' : 'Off'}`,
          }),
        }
      );
      setTogglingRowId(null);
      if (!res.ok || !res.data?.success) {
        toast.error(res.error || res.data?.message || 'Unable to update plan status.');
        return;
      }
      toast.success(`${row.name} ${nextActive ? 'activated' : 'disabled'}.`);
      void fetchLivePlans();
      return;
    }

    adminUpdateDataPlan(
      row.id,
      { active: nextActive },
      `Toggled plan availability to ${nextActive ? 'Active' : 'Off'}`
    );
    toast.success(`${row.name} ${nextActive ? 'activated' : 'disabled'}.`);
  };

  const handleSyncDataSnap = async () => {
    if (!isLiveAdmin || syncingDataSnap) return;
    setSyncingDataSnap(true);
    try {
      const res = await apiRequest<{
        success?: boolean;
        message?: string;
      }>(LARAVEL_API_ROUTES.ADMIN.PRODUCT_SYNC_DATASNAP, { method: 'POST' });

      if (!res.ok || !res.data?.success) {
        toast.error(res.error || res.data?.message || 'DataSnap sync failed.');
        return;
      }

      toast.success(res.data.message || 'DataSnap catalogue synchronised.');
      await fetchLivePlans();
    } finally {
      setSyncingDataSnap(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[#6B7280]">
          Review provider costs and manage SwiftPay customer and reseller selling prices.
        </p>
        {isLiveAdmin ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={syncingDataSnap || loading}
              isLoading={syncingDataSnap}
              onClick={() => void handleSyncDataSnap()}
            >
              <RefreshCw className={cn('h-4 w-4', syncingDataSnap && 'animate-spin')} />
              Sync DataSnap
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={loading || syncingDataSnap}
              onClick={() => void fetchLivePlans()}
            >
              <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />
              Refresh
            </Button>
          </div>
        ) : null}
      </div>

      {/* Compact Counts + Filters */}
      <Card className="p-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
            <span className="rounded-full bg-slate-500/10 px-2.5 py-1 text-[#111827]">
              {filteredRows.length} products
            </span>
            <span className="rounded-full bg-emerald-500/15 px-2.5 py-1 text-emerald-600">
              {activeCount} active
            </span>
            <span className="rounded-full bg-slate-500/10 px-2.5 py-1 text-[#64748B]">
              {disabledCount} disabled
            </span>
            {dirtyCount > 0 && (
              <span className="rounded-full bg-[#1677FF]/15 text-[#1677FF] px-2.5 py-1">
                {dirtyCount} unsaved
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Select
              className="h-8 text-xs w-32"
              value={providerFilter}
              onChange={(e) => setProviderFilter(e.target.value as AdminProviderFilter)}
              aria-label="Filter by provider"
            >
              <option value="ALL">All Providers</option>
              <option value="datasnap">DataSnap</option>
              <option value="amigo">Amigo</option>
              <option value="vtu_ng">VTU.ng</option>
            </Select>

            <Select
              className="h-8 text-xs w-28"
              value={netFilter}
              onChange={(e) => setNetFilter(e.target.value as 'ALL' | NetworkId)}
              aria-label="Filter by network"
            >
              <option value="ALL">All Networks</option>
              <option value="MTN">MTN</option>
              <option value="Airtel">Airtel</option>
              <option value="Glo">Glo</option>
              <option value="9mobile">9mobile</option>
            </Select>

            <Select
              className="h-8 text-xs w-28"
              value={serviceFilter}
              onChange={(e) => setServiceFilter(e.target.value as 'data' | 'airtime' | 'all')}
              aria-label="Filter by service"
            >
              <option value="data">Data</option>
              <option value="airtime">Airtime</option>
              <option value="all">All Services</option>
            </Select>

            <Select
              className="h-8 text-xs w-32"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              aria-label="Filter by category"
            >
              <option value="ALL">All Categories</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </Select>

            <Select
              className="h-8 text-xs w-28"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'active' | 'inactive')}
              aria-label="Filter by status"
            >
              <option value="ALL">All Status</option>
              <option value="active">Active</option>
              <option value="inactive">Off</option>
            </Select>
          </div>
        </div>
      </Card>

      {/* Compact Quick Pricing Bar */}
      <Card className="p-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-baseline gap-2">
          <p className="font-display font-bold text-xs uppercase tracking-wider text-[#111827]">
            Quick pricing
          </p>
          <p className="text-xs text-[#64748B]">
            Apply a fixed margin to displayed products. Review before saving.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {[20, 50, 100].map((margin) => (
            <Button
              key={margin}
              type="button"
              variant="secondary"
              size="sm"
              className="h-8 px-2.5 text-xs"
              onClick={() => applyQuickMargin(margin)}
              disabled={filteredRows.length === 0 || bulkSaving}
            >
              +₦{margin}
            </Button>
          ))}
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="h-8 px-3 text-xs"
            onClick={() => void handleSaveAll(false)}
            isLoading={bulkSaving}
            disabled={dirtyCount === 0}
          >
            Save all{dirtyCount > 0 ? ` (${dirtyCount})` : ''}
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            className="h-8 px-3 text-xs"
            onClick={() => void handleSaveAll(true)}
            isLoading={bulkSaving}
            disabled={filteredRows.length === 0}
          >
            Publish all
          </Button>
        </div>
      </Card>

      {/* Pricing Table */}
      <Card className="overflow-hidden">
        {loading && filteredRows.length === 0 ? (
          <div className="p-8 flex justify-center">
            <InlineLoading size="page" label="Loading pricing catalog..." />
          </div>
        ) : loadError ? (
          <EmptyState title="Unable to load data plans" description={loadError} />
        ) : filteredRows.length === 0 ? (
          <EmptyState
            title="No matching products found"
            description="Adjust your provider, network, service, category, or status filters."
          />
        ) : (
          <>
            {/* Compact Modern Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 z-10 bg-[#F6F8FF]">
                  <tr className="border-b border-[#E5EAF2] bg-[#F6F8FF] text-xs font-bold uppercase tracking-wider text-[#64748B]">
                    <th className="py-2.5 px-3">Product</th>
                    <th className="py-2.5 px-2.5">Network</th>
                    <th className="py-2.5 px-2.5">Provider</th>
                    <th className="py-2.5 px-2.5">Provider Cost</th>
                    <th className="py-2.5 px-2.5">Customer Price</th>
                    <th className="py-2.5 px-2.5">Reseller Price</th>
                    <th className="py-2.5 px-2.5">Margin</th>
                    <th className="py-2.5 px-2.5">Status</th>
                    <th className="py-2.5 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5EAF2]/70">
                  {filteredRows.map((row) => {
                    const draft = drafts[row.id];
                    const customerVal = Number(draft?.customerPrice ?? row.customerPriceNgn);
                    const margin =
                      row.providerCostNgn !== null && Number.isFinite(customerVal)
                        ? Number((customerVal - row.providerCostNgn).toFixed(2))
                        : null;
                    const costChanged =
                      row.providerCostNgn !== null &&
                      row.id in seenCosts &&
                      seenCosts[row.id] !== row.providerCostNgn;
                    const isDirty = Boolean(dirtyIds[row.id]);

                    return (
                      <tr
                        key={row.id}
                        className={cn(
                          'hover:bg-[#1677FF]/[0.04] transition-colors',
                          margin !== null && margin < 0 && 'bg-red-500/[0.04]'
                        )}
                      >
                        <td className="py-2 px-3 max-w-[190px]">
                          <p className="font-semibold text-[#111827] truncate" title={row.name}>
                            {row.name}
                          </p>
                          <p className="text-xs font-mono text-[#64748B] truncate">
                            {row.providerCode || row.code} · {row.validityLabel}
                          </p>
                        </td>
                        <td className="py-2 px-2.5 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <NetworkMark network={row.network} size="sm" />
                            <div>
                              <p className="font-semibold text-[#111827] leading-tight">{row.network}</p>
                              <p className="text-xs text-[#64748B] leading-tight">{row.category}</p>
                            </div>
                          </div>
                        </td>
                        <td className="py-2 px-2.5 whitespace-nowrap">
                          <span
                            className={cn(
                              'inline-flex items-center rounded-md px-2 py-0.5 text-xs font-bold',
                              providerBadgeClass(row.provider)
                            )}
                          >
                            {formatProviderLabel(row.provider)}
                          </span>
                          <p className="text-xs text-[#64748B] mt-0.5">
                            {row.environment || 'default'}
                          </p>
                        </td>
                        <td className="py-2 px-2.5 whitespace-nowrap">
                          <p className="tabular-nums font-semibold text-[#111827]">
                            {row.providerCostNgn !== null ? formatNaira(row.providerCostNgn) : '—'}
                          </p>
                          {costChanged && (
                            <span className="inline-block mt-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold text-amber-600">
                              Cost changed
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-2.5">
                          <div className="flex items-center gap-1 w-24">
                            <span className="text-xs text-[#64748B]">₦</span>
                            <Input
                              type="number"
                              min={0}
                              step="0.5"
                              className="h-7 text-xs font-mono px-2 rounded-lg"
                              value={draft?.customerPrice ?? String(row.customerPriceNgn)}
                              onChange={(e) => updateDraftField(row.id, 'customerPrice', e.target.value)}
                              aria-label={`${row.name} customer selling price`}
                            />
                          </div>
                        </td>
                        <td className="py-2 px-2.5">
                          <div className="flex items-center gap-1 w-24">
                            <span className="text-xs text-[#64748B]">₦</span>
                            <Input
                              type="number"
                              min={0}
                              step="0.5"
                              className="h-7 text-xs font-mono px-2 rounded-lg"
                              value={draft?.resellerPrice ?? String(row.resellerPriceNgn)}
                              onChange={(e) => updateDraftField(row.id, 'resellerPrice', e.target.value)}
                              aria-label={`${row.name} reseller selling price`}
                            />
                          </div>
                        </td>
                        <td className="py-2 px-2.5 whitespace-nowrap">
                          {margin === null ? (
                            <span className="text-[#64748B]">—</span>
                          ) : (
                            <span
                              className={cn(
                                'inline-flex items-center rounded-md px-2 py-0.5 font-mono font-bold text-xs',
                                margin > 0
                                  ? 'bg-emerald-500/12 text-emerald-600'
                                  : margin < 0
                                    ? 'bg-red-500/15 text-red-600'
                                    : 'bg-slate-500/10 text-[#64748B]'
                              )}
                            >
                              {margin < 0 ? `-${formatNaira(Math.abs(margin))}` : formatNaira(margin)}
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-2.5 whitespace-nowrap">
                          <button
                            type="button"
                            disabled={togglingRowId === row.id}
                            onClick={() => void handleToggleStatus(row)}
                            className="inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer"
                            aria-label={`Toggle status for ${row.name}`}
                          >
                            <span
                              className={cn(
                                'relative inline-flex h-4 w-7 items-center rounded-full transition-colors',
                                row.active ? 'bg-[#1677FF]' : 'bg-slate-400/40'
                              )}
                            >
                              <span
                                className={cn(
                                  'inline-block h-3 w-3 transform rounded-full bg-white transition-transform',
                                  row.active ? 'translate-x-3.5' : 'translate-x-0.5'
                                )}
                              />
                            </span>
                            <span className={row.active ? 'text-[#111827]' : 'text-[#64748B]'}>
                              {row.active ? 'Active' : 'Off'}
                            </span>
                          </button>
                        </td>
                        <td className="py-2 px-3 text-right whitespace-nowrap">
                          <Button
                            type="button"
                            variant={!row.active || isDirty ? 'primary' : 'secondary'}
                            size="sm"
                            className="h-7 px-2.5 text-xs rounded-lg"
                            isLoading={savingRowId === row.id}
                            onClick={() => void handleSaveRow(row, !row.active)}
                          >
                            {!row.active ? (isDirty ? 'Save & Publish' : 'Publish') : 'Save'}
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-[#E5EAF2]">
              {filteredRows.map((row) => {
                const draft = drafts[row.id];
                const customerVal = Number(draft?.customerPrice ?? row.customerPriceNgn);
                const margin =
                  row.providerCostNgn !== null && Number.isFinite(customerVal)
                    ? Number((customerVal - row.providerCostNgn).toFixed(2))
                    : null;
                return (
                  <div key={row.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-sm text-[#111827]">{row.name}</p>
                        <p className="text-xs text-[#64748B]">
                          {row.network} · {row.category} · {formatProviderLabel(row.provider)}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={togglingRowId === row.id}
                        onClick={() => void handleToggleStatus(row)}
                        className="text-xs font-semibold px-2.5 py-1 rounded-full border border-[#E5EAF2]"
                      >
                        {row.active ? 'Active' : 'Off'}
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <span className="text-[#64748B]">Provider Cost:</span>{' '}
                        <span className="tabular-nums font-bold text-[#111827]">
                          {row.providerCostNgn !== null ? formatNaira(row.providerCostNgn) : '—'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#64748B]">Margin:</span>{' '}
                        <span
                          className={cn(
                            'font-mono font-bold',
                            margin !== null && margin < 0 ? 'text-red-600' : 'text-emerald-600'
                          )}
                        >
                          {margin === null ? '—' : margin < 0 ? `-${formatNaira(Math.abs(margin))}` : formatNaira(margin)}
                        </span>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <FieldLabel>Customer (₦)</FieldLabel>
                        <Input
                          type="number"
                          className="h-9 text-xs font-mono"
                          value={draft?.customerPrice ?? String(row.customerPriceNgn)}
                          onChange={(e) => updateDraftField(row.id, 'customerPrice', e.target.value)}
                        />
                      </div>
                      <div>
                        <FieldLabel>Reseller (₦)</FieldLabel>
                        <Input
                          type="number"
                          className="h-9 text-xs font-mono"
                          value={draft?.resellerPrice ?? String(row.resellerPriceNgn)}
                          onChange={(e) => updateDraftField(row.id, 'resellerPrice', e.target.value)}
                        />
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      className="w-full"
                      isLoading={savingRowId === row.id}
                      onClick={() => void handleSaveRow(row, !row.active)}
                    >
                      {!row.active ? 'Save & Publish' : 'Save'}
                    </Button>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </Card>

      <ConfirmDialog
        open={Boolean(negativeMarginConfirm)}
        onClose={() => setNegativeMarginConfirm(null)}
        onConfirm={() => {
          const fn = negativeMarginConfirm?.onProceed;
          setNegativeMarginConfirm(null);
          if (fn) void fn();
        }}
        title={negativeMarginConfirm?.title || 'Confirm pricing update'}
        description={negativeMarginConfirm?.description || ''}
        confirmLabel={negativeMarginConfirm?.confirmLabel || 'Confirm'}
        variant="danger"
      />
    </div>
  );
}

interface LiveVtuProviderNetworkRow {
  network: string;
  airtime_products: number;
  data_products: number;
  total_active_products: number;
  available: boolean;
}

interface LiveVtuProviderSummary {
  key: 'vtu_ng' | 'datasnap' | 'amigo' | string;
  name: string;
  is_active: boolean;
  configured: boolean;
  configuration_status: string;
  environment: string;
  supports_balance?: boolean;
  balance_mode?: 'live' | 'last_known' | 'unsupported' | string;
  balance_kobo?: number | null;
  balance_currency?: string;
  balance_observed_at?: string | null;
  balance_source?: string | null;
  supported_services: string[];
  services: {
    airtime?: { supported: boolean; active_products: number; available: boolean };
    data?: { supported: boolean; active_products: number; available: boolean };
  };
  networks: LiveVtuProviderNetworkRow[];
  health_status: string;
  health_verified: boolean;
}

interface LiveServiceProvidersPayload {
  active_driver: string;
  active_data_provider?: 'datasnap' | 'amigo' | string;
  health_status: string;
  health_verified: boolean;
  providers: LiveVtuProviderSummary[];
  generated_at?: string;
}

interface DataComparisonPlanEntry {
  id: string;
  code: string;
  provider_code: string | null;
  environment: string | null;
  name: string;
  category: string | null;
  provider_cost_kobo: number | null;
  customer_price_kobo: number;
  reseller_price_kobo: number | null;
  active: boolean;
}

interface DataComparisonRow {
  network: string;
  allowance_label: string;
  validity_days: number | null;
  datasnap: DataComparisonPlanEntry | null;
  amigo: DataComparisonPlanEntry | null;
  diff_kobo: number | null;
  cheaper_provider: 'amigo' | 'datasnap' | 'equal' | null;
}

export function AdminServiceProvidersPage() {
  const { state, currentUser, isLiveSession, adminUpdateServiceProvider } = useAppState();
  const isLiveAdmin = Boolean(isLiveSession && getStoredWebAuthToken());
  const isSuperAdmin = currentUser?.role === 'super_admin';
  const [liveData, setLiveData] = useState<LiveServiceProvidersPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [forbidden, setForbidden] = useState(false);
  const [pendingSwitchTarget, setPendingSwitchTarget] = useState<'datasnap' | 'amigo' | null>(null);
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState('');
  const [syncingAmigo, setSyncingAmigo] = useState(false);
  const [comparisonRows, setComparisonRows] = useState<DataComparisonRow[]>([]);
  const [comparisonOpen, setComparisonOpen] = useState(false);
  const [comparisonLoading, setComparisonLoading] = useState(false);

  const fetchServiceProviders = useCallback(async () => {
    if (!isLiveAdmin) return;
    setLoading(true);
    setLoadError('');
    setForbidden(false);
    try {
      const res = await apiRequest<{
        success?: boolean;
        message?: string;
        data?: LiveServiceProvidersPayload;
      }>(LARAVEL_API_ROUTES.ADMIN.SERVICE_PROVIDERS, { method: 'GET' });

      if (res.statusCode === 403) {
        setForbidden(true);
        setLiveData(null);
        return;
      }

      if (!res.ok || !res.data?.data) {
        setLoadError(res.error || 'Unable to load VTU service provider configuration.');
        return;
      }

      setLiveData(res.data.data);
    } finally {
      setLoading(false);
    }
  }, [isLiveAdmin]);

  useEffect(() => {
    void fetchServiceProviders();
  }, [fetchServiceProviders]);

  const fetchComparison = useCallback(async () => {
    if (!isLiveAdmin || !isSuperAdmin) return;
    setComparisonLoading(true);
    try {
      const res = await apiRequest<{
        success?: boolean;
        data?: { items?: DataComparisonRow[] };
      }>(LARAVEL_API_ROUTES.ADMIN.SERVICE_PROVIDER_DATA_COMPARISON, { method: 'GET' });
      if (res.ok && Array.isArray(res.data?.data?.items)) {
        setComparisonRows(res.data.data.items);
      }
    } finally {
      setComparisonLoading(false);
    }
  }, [isLiveAdmin, isSuperAdmin]);

  const handleSyncAmigoCatalogue = async () => {
    if (syncingAmigo) return;
    setSyncingAmigo(true);
    try {
      const res = await apiRequest<{ success?: boolean; message?: string }>(
        LARAVEL_API_ROUTES.ADMIN.PRODUCT_SYNC_AMIGO,
        { method: 'POST' }
      );
      if (!res.ok || !res.data?.success) {
        toast.error(res.error || res.data?.message || 'Amigo catalogue sync failed.');
        return;
      }
      toast.success(res.data.message || 'Amigo catalogue synchronised.');
      void fetchServiceProviders();
      if (comparisonOpen) {
        void fetchComparison();
      }
    } finally {
      setSyncingAmigo(false);
    }
  };

  const handleConfirmProviderSwitch = async () => {
    if (!pendingSwitchTarget || switching) return;
    setSwitching(true);
    setSwitchError('');
    try {
      const res = await apiRequest<{
        success?: boolean;
        message?: string;
        data?: { active_data_provider?: string };
      }>(LARAVEL_API_ROUTES.ADMIN.SERVICE_PROVIDER_DATA_SWITCH, {
        method: 'PATCH',
        body: JSON.stringify({ provider: pendingSwitchTarget }),
      });

      if (!res.ok || !res.data?.success) {
        const msg = res.error || res.data?.message || 'Unable to switch data provider.';
        setSwitchError(msg);
        toast.error(msg);
        return;
      }

      const nextProvider = res.data.data?.active_data_provider || pendingSwitchTarget;
      setLiveData((prev) =>
        prev
          ? {
              ...prev,
              active_data_provider: nextProvider,
              providers: prev.providers.map((p) =>
                p.key === 'datasnap' || p.key === 'amigo'
                  ? { ...p, is_active: p.key === nextProvider }
                  : p
              ),
            }
          : prev
      );
      toast.success(res.data.message || `Switched active data provider to ${nextProvider}.`);
      setPendingSwitchTarget(null);
      void fetchServiceProviders();
    } finally {
      setSwitching(false);
    }
  };

  if (isLiveAdmin) {
    const activeDataProvider = liveData?.active_data_provider || 'datasnap';
    const dataProviders = (liveData?.providers || []).filter(
      (p) => p.key === 'datasnap' || p.key === 'amigo'
    );

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-[#6B7280]">
            Manage active VTU data provider routing and gateway availability.
          </p>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={loading}
            onClick={() => void fetchServiceProviders()}
          >
            <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />
            Refresh
          </Button>
        </div>

        {forbidden ? (
          <Card className="p-6">
            <EmptyState
              icon={<ShieldCheck className="h-5 w-5" />}
              title="Super Admin Access Required"
              description="VTU service provider configuration is restricted to Super Admin accounts."
            />
          </Card>
        ) : loadError ? (
          <Card className="p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-sm text-red-600">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{loadError}</span>
              </div>
              <Button type="button" variant="secondary" size="sm" onClick={() => void fetchServiceProviders()}>
                Retry
              </Button>
            </div>
          </Card>
        ) : loading && !liveData ? (
          <Card className="p-10 flex justify-center">
            <InlineLoading size="page" label="Loading VTU service provider status..." />
          </Card>
        ) : liveData ? (
          <>
            <Card className="p-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                  Active Data Provider / Airtime Driver
                </p>
                <p className="mt-1 font-display font-extrabold text-xl text-[#111827]">
                  Data:{' '}
                  {activeDataProvider === 'amigo'
                    ? 'Amigo'
                    : activeDataProvider === 'datasnap'
                      ? 'DataSnap'
                      : activeDataProvider.toUpperCase()}{' '}
                  <span className="text-sm font-semibold text-[#64748B]">
                    · Airtime:{' '}
                    {liveData.active_driver === 'datasnap'
                      ? 'DataSnap'
                      : liveData.active_driver.toUpperCase()}
                  </span>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-600">
                  Health: {liveData.health_verified ? 'Verified' : 'Unverified (No Live Probe)'}
                </span>
              </div>
            </Card>

            {isSuperAdmin && dataProviders.length > 0 && (
              <div className="space-y-3">
                <div>
                  <h2 className="font-display text-sm font-extrabold uppercase tracking-wider text-[#111827]">
                    DATA PROVIDER MANAGEMENT
                  </h2>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    Switch which upstream provider fulfills new mobile data bundle purchases. Airtime and existing pending orders remain untouched.
                  </p>
                </div>

                {switchError && (
                  <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 flex items-center gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>{switchError}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {dataProviders.map((provider) => {
                    const isActiveData = activeDataProvider === provider.key;
                    const targetKey = provider.key === 'amigo' ? 'amigo' : 'datasnap';
                    return (
                      <Card
                        key={`switch-${provider.key}`}
                        className={cn(
                          'p-5 space-y-4 border-2 transition-colors',
                          isActiveData ? 'border-[#0B3CFF]' : 'border-[#E5EAF2]'
                        )}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <h3 className="font-display text-base font-extrabold uppercase text-[#111827]">
                              {provider.name}
                            </h3>
                            <p className="text-xs text-[#64748B] mt-0.5">
                              Environment:{' '}
                              <span className="font-mono font-semibold text-[#111827]">
                                {provider.environment}
                              </span>
                            </p>
                          </div>
                          <span
                            className={cn(
                              'rounded-full px-2.5 py-0.5 text-xs font-bold uppercase',
                              isActiveData
                                ? 'bg-[#EAF2FF] text-[#0B3CFF]'
                                : 'bg-slate-100 text-[#64748B]'
                            )}
                          >
                            {isActiveData ? 'Active' : 'Inactive'}
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-3 text-xs">
                          <div className="rounded-xl border border-[#E5EAF2] bg-[#F6F8FF] p-3">
                            <p className="text-[#64748B]">Connection Status</p>
                            <p
                              className={cn(
                                'mt-1 font-bold',
                                provider.configured ? 'text-[#16A34A]' : 'text-[#DC2626]'
                              )}
                            >
                              {provider.configured ? 'Configured' : 'Unconfigured'}
                            </p>
                          </div>
                          <div className="rounded-xl border border-[#E5EAF2] bg-[#F6F8FF] p-3">
                            <p className="text-[#64748B]">
                              {provider.supports_balance
                                ? 'Live Wallet Balance'
                                : provider.balance_mode === 'last_known' || provider.key === 'datasnap'
                                  ? typeof provider.balance_kobo === 'number'
                                    ? 'Last Known Balance'
                                    : 'Wallet Balance'
                                  : 'Wallet Balance'}
                            </p>
                            <p className="mt-1 font-mono font-bold text-[#111827]">
                              {provider.supports_balance
                                ? typeof provider.balance_kobo === 'number'
                                  ? formatNaira(provider.balance_kobo / 100)
                                  : 'Unavailable'
                                : provider.balance_mode === 'last_known' || provider.key === 'datasnap'
                                  ? typeof provider.balance_kobo === 'number'
                                    ? formatNaira(provider.balance_kobo / 100)
                                    : 'Not Yet Available'
                                  : 'Not Supported'}
                            </p>
                            {!provider.supports_balance &&
                              (provider.balance_mode === 'last_known' || provider.key === 'datasnap') &&
                              typeof provider.balance_kobo === 'number' &&
                              provider.balance_observed_at && (
                                <p className="mt-1 text-[10px] text-[#64748B]">
                                  Observed {new Date(provider.balance_observed_at).toLocaleString('en-NG')}
                                  {provider.balance_source ? ` · ${provider.balance_source}` : ''}
                                </p>
                              )}
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            variant={isActiveData ? 'secondary' : 'primary'}
                            className="flex-1"
                            disabled={isActiveData || !provider.configured || switching}
                            onClick={() => {
                              setSwitchError('');
                              setPendingSwitchTarget(targetKey);
                            }}
                          >
                            {isActiveData
                              ? `${provider.name} is Active`
                              : `Switch to ${provider.name}`}
                          </Button>
                          {provider.key === 'amigo' && (
                            <Button
                              type="button"
                              variant="secondary"
                              disabled={syncingAmigo}
                              onClick={() => void handleSyncAmigoCatalogue()}
                            >
                              {syncingAmigo ? 'Syncing...' : 'Sync Plans'}
                            </Button>
                          )}
                        </div>
                      </Card>
                    );
                  })}
                </div>

                <Card className="p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-display text-sm font-bold text-[#111827]">
                        Wholesale Price Comparison (DataSnap vs Amigo)
                      </h3>
                      <p className="text-xs text-[#64748B]">
                        Compare synced provider costs side-by-side by network, data size, and validity.
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={comparisonLoading}
                      onClick={() => {
                        const next = !comparisonOpen;
                        setComparisonOpen(next);
                        if (next && comparisonRows.length === 0) {
                          void fetchComparison();
                        }
                      }}
                    >
                      {comparisonLoading
                        ? 'Loading...'
                        : comparisonOpen
                          ? 'Hide Comparison'
                          : 'View Comparison'}
                    </Button>
                  </div>

                  {comparisonOpen && (
                    comparisonLoading && comparisonRows.length === 0 ? (
                      <InlineLoading size="inline" label="Loading price comparison..." />
                    ) : comparisonRows.length === 0 ? (
                      <p className="text-xs text-[#64748B]">
                        No data plans synced yet. Sync DataSnap or Amigo plans to compare wholesale costs.
                      </p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead className="sticky top-0 z-10 bg-[#F6F8FF]">
                            <tr className="border-b border-[#E5EAF2] text-[#64748B]">
                              <th className="py-2 pr-3 font-semibold">Network</th>
                              <th className="py-2 px-3 font-semibold">Plan</th>
                              <th className="py-2 px-3 font-semibold text-right">DataSnap Cost</th>
                              <th className="py-2 px-3 font-semibold text-right">Amigo Cost</th>
                              <th className="py-2 pl-3 font-semibold text-right">Cheaper</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#E5EAF2]/70">
                            {comparisonRows.map((row) => (
                              <tr key={`${row.network}-${row.allowance_label}-${row.validity_days ?? 0}`}>
                                <td className="py-2 pr-3 font-bold text-[#111827]">{row.network}</td>
                                <td className="py-2 px-3 text-[#111827]">
                                  {row.allowance_label}
                                  {row.validity_days ? ` (${row.validity_days}d)` : ''}
                                </td>
                                <td className="py-2 px-3 text-right font-mono text-[#111827]">
                                  {row.datasnap?.provider_cost_kobo !== null && row.datasnap?.provider_cost_kobo !== undefined
                                    ? formatNaira(row.datasnap.provider_cost_kobo / 100)
                                    : '—'}
                                </td>
                                <td className="py-2 px-3 text-right font-mono text-[#111827]">
                                  {row.amigo?.provider_cost_kobo !== null && row.amigo?.provider_cost_kobo !== undefined
                                    ? formatNaira(row.amigo.provider_cost_kobo / 100)
                                    : '—'}
                                </td>
                                <td className="py-2 pl-3 text-right font-semibold">
                                  {row.cheaper_provider === 'amigo' ? (
                                    <span className="text-[#16A34A]">Amigo</span>
                                  ) : row.cheaper_provider === 'datasnap' ? (
                                    <span className="text-[#0B3CFF]">DataSnap</span>
                                  ) : row.cheaper_provider === 'equal' ? (
                                    <span className="text-[#64748B]">Equal</span>
                                  ) : (
                                    <span className="text-[#94A3B8]">Single</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )
                  )}
                </Card>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {liveData.providers.map((provider) => (
                <Card key={provider.key} className="p-5 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-display font-bold text-base text-[#111827]">
                          {provider.name}
                        </h3>
                        <span
                          className={cn(
                            'rounded-full px-2.5 py-0.5 text-xs font-bold uppercase',
                            provider.is_active
                              ? 'bg-[#1677FF]/15 text-[#1677FF]'
                              : 'bg-slate-500/15 text-[#64748B]'
                          )}
                        >
                          {provider.is_active ? 'Active' : 'Standby'}
                        </span>
                      </div>
                      <p className="text-xs text-[#64748B] mt-1">
                        Environment: <span className="font-mono font-semibold">{provider.environment}</span>
                      </p>
                    </div>
                    <span
                      className={cn(
                        'rounded-full px-2.5 py-0.5 text-xs font-bold uppercase',
                        provider.configured
                          ? 'bg-emerald-500/15 text-emerald-600'
                          : 'bg-red-500/15 text-red-600'
                      )}
                    >
                      {provider.configured ? 'Configured' : 'Unconfigured'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-xl border border-[#E5EAF2] p-3">
                      <p className="text-xs text-[#64748B]">Airtime Service</p>
                      <p className="mt-1 font-display font-bold text-sm text-[#111827]">
                        {provider.services.airtime?.available ? 'Available' : 'No Active Products'}
                      </p>
                      <p className="text-xs text-[#64748B] mt-0.5">
                        {provider.services.airtime?.active_products ?? 0} active products
                      </p>
                    </div>
                    <div className="rounded-xl border border-[#E5EAF2] p-3">
                      <p className="text-xs text-[#64748B]">Data Service</p>
                      <p className="mt-1 font-display font-bold text-sm text-[#111827]">
                        {provider.services.data?.available ? 'Available' : 'No Active Products'}
                      </p>
                      <p className="text-xs text-[#64748B] mt-0.5">
                        {provider.services.data?.active_products ?? 0} active products
                      </p>
                    </div>
                  </div>

                  <div>
                    <p className="text-xs font-semibold text-[#64748B] mb-2">
                      Network Product Counts
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {provider.networks.map((net) => (
                        <div
                          key={net.network}
                          className="rounded-xl border border-[#E5EAF2] p-2.5 text-center"
                        >
                          <p className="text-xs font-bold text-[#111827]">{net.network}</p>
                          <p className="text-xs text-[#64748B] mt-1">
                            Air: {net.airtime_products} · Data: {net.data_products}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="pt-2 border-t border-[#E5EAF2] flex items-center justify-between text-xs text-[#64748B]">
                    <span>Supported: {provider.supported_services.join(', ')}</span>
                    <span>
                      Health: {provider.health_verified ? 'Verified' : 'Unverified'}
                    </span>
                  </div>
                </Card>
              ))}
            </div>
          </>
        ) : null}

        <Modal
          open={Boolean(pendingSwitchTarget)}
          onClose={() => {
            if (!switching) setPendingSwitchTarget(null);
          }}
          title={`Switch Data Provider to ${pendingSwitchTarget === 'amigo' ? 'Amigo' : 'DataSnap'}?`}
        >
          <div className="space-y-4">
            <p className="text-xs text-[#64748B] leading-relaxed">
              You are about to change the active mobile data provider from{' '}
              <strong className="text-[#111827]">
                {activeDataProvider === 'amigo' ? 'Amigo' : 'DataSnap'}
              </strong>{' '}
              to{' '}
              <strong className="text-[#0B3CFF]">
                {pendingSwitchTarget === 'amigo' ? 'Amigo' : 'DataSnap'}
              </strong>
              .
            </p>
            <div className="rounded-xl border border-[#BFDBFE] bg-[#EAF2FF] p-3 text-xs text-[#111827] space-y-1">
              <p className="font-bold">Important Operational Notes:</p>
              <p>• Only new mobile data bundle purchases will use the selected provider.</p>
              <p>• Airtime purchases remain on DataSnap without interruption.</p>
              <p>• Existing pending transactions will continue reconciling with their original provider.</p>
            </div>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <Button
                type="button"
                variant="secondary"
                disabled={switching}
                onClick={() => setPendingSwitchTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                disabled={switching}
                onClick={() => void handleConfirmProviderSwitch()}
              >
                {switching
                  ? 'Switching...'
                  : `Confirm Switch to ${pendingSwitchTarget === 'amigo' ? 'Amigo' : 'DataSnap'}`}
              </Button>
            </div>
          </div>
        </Modal>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-xs text-[#6B7280]">
        Control VTU route availability across telecoms, electricity DisCos, cable TV, and exam boards.
      </p>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {state.serviceProviders.map((sp) => (
          <Card key={sp.id} className="p-5 flex flex-col justify-between gap-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="h-10 w-10 rounded-xl bg-[#EAF2FF] text-[#0B3CFF] flex items-center justify-center shrink-0">
                  <Activity className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-xs text-[#0B3CFF] font-semibold">
                    {sp.category} · Priority {sp.routingPriority}
                  </p>
                  <h3 className="font-display font-bold text-base text-[#111827] mt-0.5">{sp.name}</h3>
                  <p className="text-xs text-[#64748B] mt-1">{sp.networkOrScope}</p>
                </div>
              </div>
              <Badge status={sp.status} />
            </div>

            <div className="pt-3 border-t border-[#E5EAF2] flex items-center justify-between gap-3 rounded-xl bg-[#F6F8FF] px-3.5 py-2.5">
              <span className="text-xs text-[#64748B] tabular-nums">
                Gateway Fee: {formatNaira(sp.feeNgn)}
              </span>
              <Select
                className="w-40 h-9 text-xs"
                value={sp.status}
                onChange={(e) => {
                  const next = e.target.value as ServiceProviderConfig['status'];
                  adminUpdateServiceProvider(sp.id, next, `Operator switched route to ${next}`);
                  toast.success(`${sp.name} set to ${next}.`);
                }}
              >
                <option value="Available">Available</option>
                <option value="Degraded">Degraded</option>
                <option value="Maintenance">Maintenance</option>
              </Select>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}

interface LiveAdminReferralRow {
  id: string;
  full_name: string;
  email: string;
  role: string;
  status: string;
  referral_code: string | null;
  referrals_count: number;
  commission_kobo: number;
}

export function AdminReferralManagementPage() {
  const { state, isLiveSession, adminUpdatePlatformSettings } = useAppState();
  const isLiveAdmin = Boolean(isLiveSession && getStoredWebAuthToken());
  const [bonus, setBonus] = useState(isLiveAdmin ? 0 : state.settings.referralBonusNgn);
  const [percent, setPercent] = useState(isLiveAdmin ? 0 : state.settings.referralCommissionPercent);
  const [minPayout, setMinPayout] = useState(isLiveAdmin ? 0 : state.settings.minReferralPayoutNgn);
  const [liveItems, setLiveItems] = useState<LiveAdminReferralRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);

  const fetchReferrals = useCallback(async () => {
    if (!isLiveAdmin) return;
    setLoading(true);
    setLoadError('');
    const res = await apiRequest<{
      success?: boolean;
      message?: string;
      data?: {
        rules?: {
          signup_bonus_ngn?: number;
          signup_bonus_naira?: number;
          commission_percent?: number;
          min_payout_ngn?: number;
          min_payout_naira?: number;
        };
        items?: LiveAdminReferralRow[];
      };
    }>(`${LARAVEL_API_ROUTES.ADMIN.REFERRALS}?per_page=50`, { method: 'GET' });
    setLoading(false);
    if (!res.ok || !res.data?.success || !res.data?.data) {
      setLoadError(res.error || res.data?.message || 'Unable to load referral data.');
      return;
    }
    const rules = res.data.data.rules;
    if (rules) {
      setBonus(Number(rules.signup_bonus_ngn ?? rules.signup_bonus_naira ?? 0));
      setPercent(Number(rules.commission_percent ?? 0));
      setMinPayout(Number(rules.min_payout_ngn ?? rules.min_payout_naira ?? 0));
    }
    setLiveItems(res.data.data.items ?? []);
  }, [isLiveAdmin]);

  useEffect(() => {
    if (isLiveAdmin) {
      void fetchReferrals();
    }
  }, [isLiveAdmin, fetchReferrals]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!Number.isFinite(bonus) || bonus < 0 || !Number.isFinite(minPayout) || minPayout < 0) {
      toast.error('Bonus and minimum payout values must be non-negative numbers.');
      return;
    }
    if (!Number.isFinite(percent) || percent < 0 || percent > 50) {
      toast.error('Transaction commission percentage must be between 0% and 50%.');
      return;
    }
    if (isLiveAdmin) {
      setSaving(true);
      const res = await apiRequest<{ success?: boolean; message?: string }>(
        LARAVEL_API_ROUTES.ADMIN.REFERRAL_RULES,
        {
          method: 'PATCH',
          body: JSON.stringify({
            signup_bonus_ngn: Math.round(bonus),
            commission_percent: percent,
            min_payout_ngn: Math.round(minPayout),
          }),
        }
      );
      setSaving(false);
      if (!res.ok || !res.data?.success) {
        toast.error(res.error || res.data?.message || 'Unable to update referral rules.');
        return;
      }
      toast.success('Referral program settings saved and logged.');
      void fetchReferrals();
      return;
    }
    adminUpdatePlatformSettings(
      {
        referralBonusNgn: bonus,
        referralCommissionPercent: percent,
        minReferralPayoutNgn: minPayout,
      },
      'Updated global referral commission and payout parameters'
    );
    toast.success('Referral program settings saved and logged.');
  };

  return (
    <div className="space-y-4">
      <p className="text-xs text-[#6B7280]">
        Configure customer and reseller referral incentives and review active referral records.
      </p>

      <Card className="p-6 ">
        <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
          <div>
            <FieldLabel>Signup Activation Bonus (₦)</FieldLabel>
            <Input type="number" className="tabular-nums" value={bonus} onChange={(e) => setBonus(Number(e.target.value))} />
          </div>
          <div>
            <FieldLabel>Transaction Commission (%)</FieldLabel>
            <Input type="number" step="0.1" className="tabular-nums" value={percent} onChange={(e) => setPercent(Number(e.target.value))} />
          </div>
          <div>
            <FieldLabel>Min Payout Threshold (₦)</FieldLabel>
            <Input type="number" className="tabular-nums" value={minPayout} onChange={(e) => setMinPayout(Number(e.target.value))} />
          </div>
          <div className="sm:col-span-3 flex justify-end">
            <Button type="submit" variant="primary" isLoading={saving} disabled={isLiveAdmin && loading}>Save Referral Rules</Button>
          </div>
        </form>
      </Card>

      <Card className="overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E5EAF2]">
          <h3 className="font-sans font-semibold text-base text-[#0A1633]">
            Platform Referral Ledger ({isLiveAdmin ? liveItems.length : state.referrals.length})
          </h3>
        </div>
        {isLiveAdmin && loading && liveItems.length === 0 ? (
          <div className="p-8 text-center text-sm text-[#64748B]">Loading referral records...</div>
        ) : isLiveAdmin && loadError ? (
          <EmptyState title="Unable to load referrals" description={loadError} />
        ) : isLiveAdmin && liveItems.length === 0 ? (
          <EmptyState title="No referral records yet" description="Referrers and earned commissions will appear here once customers refer others." />
        ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 z-10 bg-[#F6F8FF]">
              <tr className="border-b border-[#E5EAF2] bg-[#F6F8FF] text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                <th className="py-2.5 px-3">{isLiveAdmin ? 'Referrer' : 'Referred'}</th>
                <th className="py-2.5 px-3">Role</th>
                <th className="py-2.5 px-3 text-right">{isLiveAdmin ? 'Referrals' : 'Orders'}</th>
                <th className="py-2.5 px-3 text-right">Commission</th>
                <th className="py-2.5 px-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5EAF2]/80">
              {isLiveAdmin
                ? liveItems.map((r) => (
                    <tr key={r.id} className="hover:bg-[#F6F8FF]/80 transition-colors">
                      <td className="py-2.5 px-3">
                        <p className="font-semibold text-[#111827]">{r.full_name}</p>
                        <p className="text-[11px] text-[#64748B]">{r.email}</p>
                      </td>
                      <td className="py-2.5 px-3 text-[11px] capitalize text-[#64748B]">{r.role}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-[#172033]">{r.referrals_count}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums font-semibold text-[#16A34A]">
                        {formatNaira(Math.round(Number(r.commission_kobo || 0) / 100))}
                      </td>
                      <td className="py-2.5 px-3"><Badge status={r.status} /></td>
                    </tr>
                  ))
                : state.referrals.map((r) => (
                    <tr key={r.id} className="hover:bg-[#F6F8FF]/80 transition-colors">
                      <td className="py-2.5 px-3">
                        <p className="font-semibold text-[#111827]">{r.referredName}</p>
                        <p className="text-[11px] text-[#64748B]">{r.referredEmail}</p>
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-[#64748B]">{r.accountType}</td>
                      <td className="py-2.5 px-3 text-right font-mono text-[#172033]">{r.totalTransactions}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums font-semibold text-[#16A34A]">
                        {formatNaira(r.commissionEarned)}
                      </td>
                      <td className="py-2.5 px-3"><Badge status={r.status} /></td>
                    </tr>
                  ))}
            </tbody>
          </table>
        </div>
        )}
      </Card>
    </div>
  );
}

interface LiveAdminTicketMessage {
  id: string;
  message: string;
  is_staff?: boolean;
  sender?: { full_name?: string; role?: string } | null;
  created_at: string | null;
}

interface LiveAdminTicketRow {
  id: string;
  subject: string;
  category: string | null;
  status: string;
  status_label?: string;
  created_at: string | null;
  customer?: { full_name?: string; email?: string } | null;
  messages?: LiveAdminTicketMessage[];
}

function mapTicketStatus(raw: string): TicketStatus {
  const s = raw.toLowerCase();
  if (s === 'in_progress' || s === 'in progress') return 'In Progress';
  if (s === 'resolved') return 'Resolved';
  if (s === 'closed') return 'Closed';
  return 'Open';
}

function toApiTicketStatus(status: TicketStatus): string {
  if (status === 'In Progress') return 'in_progress';
  if (status === 'Resolved') return 'resolved';
  if (status === 'Closed') return 'closed';
  return 'open';
}

interface LivePublicEnquiryRow {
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

export function AdminSupportTicketsPage() {
  const { state, isLiveSession, replyToTicket } = useAppState();
  const isLiveAdmin = Boolean(isLiveSession && getStoredWebAuthToken());
  const [activeTab, setActiveTab] = useState<'tickets' | 'enquiries'>('tickets');
  const [statusFilter, setStatusFilter] = useState<'ALL' | TicketStatus>('ALL');
  const [selectedId, setSelectedId] = useState<string>(isLiveAdmin ? '' : state.tickets[0]?.id || '');
  const [reply, setReply] = useState('');
  const [nextStatus, setNextStatus] = useState<TicketStatus>('In Progress');
  const [liveTickets, setLiveTickets] = useState<LiveAdminTicketRow[]>([]);
  const [liveMessages, setLiveMessages] = useState<LiveAdminTicketMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [publicEnquiries, setPublicEnquiries] = useState<LivePublicEnquiryRow[]>([]);
  const [loadingEnquiries, setLoadingEnquiries] = useState(false);
  const [updatingEnquiryId, setUpdatingEnquiryId] = useState<string | null>(null);

  const fetchPublicEnquiries = useCallback(async () => {
    if (!isLiveAdmin) return;
    setLoadingEnquiries(true);
    const res = await apiRequest<{
      success?: boolean;
      data?: { items?: LivePublicEnquiryRow[] };
    }>(LARAVEL_API_ROUTES.ADMIN.CONTACT_ENQUIRIES, { method: 'GET' });
    setLoadingEnquiries(false);
    if (res.ok && res.data?.success && res.data?.data) {
      setPublicEnquiries(res.data.data.items ?? []);
    }
  }, [isLiveAdmin]);

  const handleUpdateEnquiryStatus = async (id: string, status: 'reviewed' | 'resolved') => {
    setUpdatingEnquiryId(id);
    const res = await apiRequest<{ success?: boolean; message?: string }>(
      LARAVEL_API_ROUTES.ADMIN.CONTACT_ENQUIRY_STATUS(id),
      { method: 'PATCH', body: JSON.stringify({ status }) }
    );
    setUpdatingEnquiryId(null);
    if (!res.ok || !res.data?.success) {
      toast.error(res.error || res.data?.message || 'Unable to update enquiry status.');
      return;
    }
    toast.success(`Enquiry marked as ${status}.`);
    void fetchPublicEnquiries();
  };

  const fetchLiveTickets = useCallback(async () => {
    if (!isLiveAdmin) return;
    setLoading(true);
    setLoadError('');
    const res = await apiRequest<{
      success?: boolean;
      message?: string;
      data?: { items?: LiveAdminTicketRow[] };
    }>(`${LARAVEL_API_ROUTES.ADMIN.TICKETS}?per_page=50`, { method: 'GET' });
    setLoading(false);
    if (!res.ok || !res.data?.success || !res.data?.data) {
      setLoadError(res.error || res.data?.message || 'Unable to load support tickets.');
      return;
    }
    const items = res.data.data.items ?? [];
    setLiveTickets(items);
    if (items.length > 0 && !items.some((t) => t.id === selectedId)) {
      setSelectedId(items[0].id);
      setNextStatus(mapTicketStatus(items[0].status));
    }
  }, [isLiveAdmin, selectedId]);

  useEffect(() => {
    if (isLiveAdmin) {
      void fetchLiveTickets();
      void fetchPublicEnquiries();
    }
  }, [isLiveAdmin, fetchLiveTickets, fetchPublicEnquiries]);

  const liveFiltered = liveTickets.filter(
    (t) => statusFilter === 'ALL' || mapTicketStatus(t.status) === statusFilter
  );
  const activeLiveTicket = liveFiltered.find((t) => t.id === selectedId) ?? liveFiltered[0];

  useEffect(() => {
    if (!isLiveAdmin || !activeLiveTicket?.id) {
      setLiveMessages([]);
      return;
    }
    let active = true;
    void (async () => {
      const res = await apiRequest<{
        success?: boolean;
        data?: { messages?: LiveAdminTicketMessage[] };
      }>(LARAVEL_API_ROUTES.ADMIN.TICKET_DETAIL(activeLiveTicket.id), { method: 'GET' });
      if (!active) return;
      if (res.ok && res.data?.success && res.data?.data) {
        setLiveMessages(res.data.data.messages ?? []);
      }
    })();
    return () => {
      active = false;
    };
  }, [isLiveAdmin, activeLiveTicket?.id]);

  const filtered = state.tickets.filter(
    (t) => statusFilter === 'ALL' || t.status === statusFilter
  );
  const active = filtered.find((t) => t.id === selectedId) ?? filtered[0];

  const handleUpdateLiveStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeLiveTicket || updatingStatus) return;
    setUpdatingStatus(true);
    const res = await apiRequest<{ success?: boolean; message?: string }>(
      LARAVEL_API_ROUTES.ADMIN.TICKET_STATUS(activeLiveTicket.id),
      {
        method: 'PATCH',
        body: JSON.stringify({
          status: toApiTicketStatus(nextStatus),
          ...(reply.trim() ? { message: reply.trim() } : {}),
        }),
      }
    );
    setUpdatingStatus(false);
    if (!res.ok || !res.data?.success) {
      toast.error(res.error || res.data?.message || 'Unable to update ticket status.');
      return;
    }
    const hadReply = Boolean(reply.trim());
    setReply('');
    toast.success(
      hadReply ? `Reply posted and ticket updated to ${nextStatus}.` : `Ticket status updated to ${nextStatus}.`
    );
    void fetchLiveTickets();
    if (hadReply) {
      const msgRes = await apiRequest<{
        success?: boolean;
        data?: { messages?: LiveAdminTicketMessage[] };
      }>(LARAVEL_API_ROUTES.ADMIN.TICKET_DETAIL(activeLiveTicket.id), { method: 'GET' });
      if (msgRes.ok && msgRes.data?.success && msgRes.data.data) {
        setLiveMessages(msgRes.data.data.messages ?? []);
      }
    }
  };

  const handleReply = (e: React.FormEvent) => {
    e.preventDefault();
    if (!active || !reply.trim()) return;
    replyToTicket(active.id, reply.trim(), nextStatus);
    setReply('');
    toast.success(`Reply posted and ticket ${active.ticketNumber} updated to ${nextStatus}.`);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('tickets')}
            className={cn(
              'px-3.5 py-2 rounded-[10px] text-xs font-semibold border transition-colors cursor-pointer',
              activeTab === 'tickets'
                ? 'bg-[#071633] text-white border-[#071633]'
                : 'bg-white text-[#6B7280] border-[#E5E7EB] hover:text-[#111827]'
            )}
          >
            Support Tickets
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('enquiries')}
            className={cn(
              'px-3.5 py-2 rounded-[10px] text-xs font-semibold border transition-colors cursor-pointer',
              activeTab === 'enquiries'
                ? 'bg-[#071633] text-white border-[#071633]'
                : 'bg-white text-[#6B7280] border-[#E5E7EB] hover:text-[#111827]'
            )}
          >
            Public Enquiries ({publicEnquiries.length})
          </button>
        </div>
        {activeTab === 'tickets' && (
          <Select
            className="w-full sm:w-44"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | TicketStatus)}
          >
            <option value="ALL">All Statuses</option>
            <option value="Open">Open</option>
            <option value="In Progress">In Progress</option>
            <option value="Resolved">Resolved</option>
            <option value="Closed">Closed</option>
          </Select>
        )}
      </div>

      {activeTab === 'enquiries' ? (
        !isLiveAdmin ? (
          <Card className="p-6">
            <EmptyState
              title="Live Backend Required"
              description="Public contact enquiries are stored on the Laravel backend."
            />
          </Card>
        ) : loadingEnquiries && publicEnquiries.length === 0 ? (
          <Card className="p-8 text-center text-sm text-[#64748B]">Loading public enquiries...</Card>
        ) : publicEnquiries.length === 0 ? (
          <Card className="p-6">
            <EmptyState
              title="No public enquiries yet"
              description="Enquiries submitted from the public Contact page will appear here."
            />
          </Card>
        ) : (
          <div className="space-y-3">
            {publicEnquiries.map((enq) => (
              <Card key={enq.id} className="p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-[#111827]">
                      {enq.full_name} · <span className="text-xs font-mono text-[#6B7280]">{enq.reference}</span>
                    </p>
                    <p className="text-xs text-[#6B7280]">
                      {enq.email} · {enq.phone} · {enq.topic}
                    </p>
                  </div>
                  <Badge
                    status={
                      enq.status === 'resolved'
                        ? 'Success'
                        : enq.status === 'reviewed'
                          ? 'In Progress'
                          : 'Open'
                    }
                  />
                </div>
                <p className="text-sm text-[#374151] whitespace-pre-wrap">{enq.message}</p>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#E5E7EB]">
                  <span className="text-[11px] text-[#6B7280]">
                    {enq.created_at ? formatDateTime(enq.created_at) : ''}
                  </span>
                  <div className="flex items-center gap-2">
                    {enq.status === 'new' && (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={updatingEnquiryId === enq.id}
                        onClick={() => void handleUpdateEnquiryStatus(enq.id, 'reviewed')}
                      >
                        Mark Reviewed
                      </Button>
                    )}
                    {enq.status !== 'resolved' && (
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={updatingEnquiryId === enq.id}
                        onClick={() => void handleUpdateEnquiryStatus(enq.id, 'resolved')}
                      >
                        Mark Resolved
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )
      ) : isLiveAdmin ? (
        loading && liveTickets.length === 0 ? (
          <Card className="p-8 text-center text-sm text-[#64748B]">Loading support tickets...</Card>
        ) : loadError ? (
          <Card className="p-6"><EmptyState title="Unable to load tickets" description={loadError} /></Card>
        ) : liveFiltered.length === 0 ? (
          <Card className="p-6"><EmptyState title="No support tickets found" description="Customer support tickets will appear here once submitted." /></Card>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <Card className="lg:col-span-5 divide-y divide-[#E5EAF2] overflow-hidden">
              {liveFiltered.map((t) => {
                const statusLabel = mapTicketStatus(t.status);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(t.id);
                      setNextStatus(statusLabel);
                    }}
                    className={cn(
                      'w-full p-4 text-left hover:bg-[#F6F8FF] cursor-pointer transition-colors',
                      activeLiveTicket?.id === t.id && 'bg-[#EAF0FF]'
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs text-[#0B3CFF] font-semibold">{t.id.slice(0, 8).toUpperCase()}</span>
                      <Badge status={statusLabel} />
                    </div>
                    <p className="font-semibold text-sm text-[#111827] mt-1">{t.subject}</p>
                    <p className="text-xs text-[#64748B] mt-1">
                      {t.customer?.full_name || t.customer?.email || 'Customer'} · {t.category || 'General'}
                    </p>
                  </button>
                );
              })}
            </Card>

            <Card className="lg:col-span-7 flex flex-col">
              {activeLiveTicket ? (
                <>
                  <div className="px-6 py-4 border-b border-[#E5EAF2] flex items-start justify-between gap-3 bg-[#F6F8FF]/50">
                    <div className="min-w-0">
                      <p className="text-xs font-mono text-[#64748B] break-all">
                        {activeLiveTicket.id.slice(0, 8).toUpperCase()} · {activeLiveTicket.customer?.full_name || 'Customer'} ({activeLiveTicket.customer?.email || '—'})
                      </p>
                      <h3 className="font-display font-bold text-base text-[#111827] mt-1">{activeLiveTicket.subject}</h3>
                    </div>
                    <Badge status={mapTicketStatus(activeLiveTicket.status)} />
                  </div>

                  <div className="flex-1 p-6 space-y-3 max-h-[360px] overflow-y-auto">
                    {liveMessages.length === 0 ? (
                      <p className="text-xs text-[#64748B]">No messages recorded on this ticket yet.</p>
                    ) : (
                      liveMessages.map((m) => (
                        <div
                          key={m.id}
                          className={cn(
                            'p-4 rounded-[16px] text-sm',
                            m.is_staff
                              ? 'bg-[#071633] text-white'
                              : 'bg-[#F6F8FF] text-[#172033] border border-[#E5EAF2]'
                          )}
                        >
                          <div className="flex justify-between text-xs mb-1">
                            <span className="font-semibold">{m.sender?.full_name || 'User'}</span>
                            <span className="font-mono opacity-75">{m.created_at ? formatDateTime(m.created_at) : '—'}</span>
                          </div>
                          <p className="leading-relaxed">{m.message}</p>
                        </div>
                      ))
                    )}
                  </div>

                  <form onSubmit={(e) => void handleUpdateLiveStatus(e)} className="p-4 border-t border-[#E5EAF2] space-y-2.5">
                    <Input
                      value={reply}
                      onChange={(e) => setReply(e.target.value)}
                      placeholder="Write a reply to the user (optional)..."
                      disabled={updatingStatus}
                    />
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <Select
                        className="w-44 h-9 text-xs"
                        value={nextStatus}
                        onChange={(e) => setNextStatus(e.target.value as TicketStatus)}
                      >
                        <option value="Open">Open</option>
                        <option value="In Progress">In Progress</option>
                        <option value="Resolved">Resolved</option>
                        <option value="Closed">Close Ticket</option>
                      </Select>
                      <Button type="submit" variant="primary" size="sm" isLoading={updatingStatus}>
                        {reply.trim() ? 'Send Reply & Update' : 'Update Ticket Status'}
                      </Button>
                    </div>
                  </form>
                </>
              ) : (
                <div className="p-10 text-center text-sm text-[#64748B]">No tickets match this filter.</div>
              )}
            </Card>
          </div>
        )
      ) : (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-5 divide-y divide-[#E5EAF2] overflow-hidden">
          {filtered.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setSelectedId(t.id);
                setNextStatus(t.status);
              }}
              className={cn(
                'w-full p-4 text-left hover:bg-[#F6F8FF] cursor-pointer transition-colors',
                active?.id === t.id && 'bg-[#EAF0FF]'
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs text-[#0B3CFF] font-semibold">{t.ticketNumber}</span>
                <Badge status={t.status} />
              </div>
              <p className="font-semibold text-sm text-[#111827] mt-1">{t.subject}</p>
              <p className="text-xs text-[#64748B] mt-1">
                {t.userName} · {t.category}
              </p>
            </button>
          ))}
        </Card>

        <Card className="lg:col-span-7 flex flex-col">
          {active ? (
            <>
              <div className="px-6 py-4 border-b border-[#E5EAF2] flex items-start justify-between gap-3 bg-[#F6F8FF]/50">
                <div className="min-w-0">
                  <p className="text-xs font-mono text-[#64748B] break-all">
                    {active.ticketNumber} · {active.userName} ({active.userEmail})
                  </p>
                  <h3 className="font-display font-bold text-base text-[#111827] mt-1">{active.subject}</h3>
                </div>
                <Badge status={active.status} />
              </div>

              <div className="flex-1 p-6 space-y-3 max-h-[360px] overflow-y-auto">
                {active.messages.map((m) => (
                  <div
                    key={m.id}
                    className={cn(
                      'p-4 rounded-[16px] text-sm',
                      m.senderRole === 'admin'
                        ? 'bg-[#071633] text-white'
                        : 'bg-[#F6F8FF] text-[#172033] border border-[#E5EAF2]'
                    )}
                  >
                    <div className="flex justify-between text-xs mb-1">
                      <span className="font-semibold">{m.senderName}</span>
                      <span className="font-mono opacity-75">{formatDateTime(m.createdAt)}</span>
                    </div>
                    <p className="leading-relaxed">{m.message}</p>
                  </div>
                ))}
              </div>

              <form onSubmit={handleReply} className="p-4 border-t border-[#E5EAF2] space-y-3">
                <Textarea
                  rows={2}
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  placeholder="Write official Katsina support response..."
                />
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <Select
                    className="w-44 h-9 text-xs"
                    value={nextStatus}
                    onChange={(e) => setNextStatus(e.target.value as TicketStatus)}
                  >
                    <option value="Open">Keep Open</option>
                    <option value="In Progress">In Progress</option>
                    <option value="Resolved">Mark Resolved</option>
                    <option value="Closed">Close Ticket</option>
                  </Select>
                  <Button type="submit" variant="primary" size="sm" disabled={!reply.trim()}>
                    <Send className="h-3.5 w-3.5" /> Send Reply
                  </Button>
                </div>
              </form>
            </>
          ) : (
            <div className="p-10 text-center text-sm text-[#64748B]">No tickets match this filter.</div>
          )}
        </Card>
      </div>
      )}
    </div>
  );
}

export function AdminReportsPage() {
  const { state, isLiveSession } = useAppState();
  const isLiveAdmin = Boolean(isLiveSession && getStoredWebAuthToken());
  const [liveOverview, setLiveOverview] = useState<{
    transactions_total: number;
    transactions_successful: number;
    wallet_float_naira: number;
    audit_logs_total: number;
  } | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isLiveAdmin) return;
    let active = true;
    setLoading(true);
    void (async () => {
      const res = await apiRequest<{
        success?: boolean;
        data?: {
          transactions?: { total?: number; successful?: number };
          wallets?: { total_float_kobo?: number };
          audit_logs?: { total?: number };
        };
      }>(LARAVEL_API_ROUTES.ADMIN.METRICS, { method: 'GET' });
      if (!active) return;
      setLoading(false);
      if (res.ok && res.data?.success && res.data?.data) {
        setLiveOverview({
          transactions_total: Number(res.data.data.transactions?.total ?? 0),
          transactions_successful: Number(res.data.data.transactions?.successful ?? 0),
          wallet_float_naira: Math.round(Number(res.data.data.wallets?.total_float_kobo ?? 0) / 100),
          audit_logs_total: Number(res.data.data.audit_logs?.total ?? 0),
        });
      }
    })();
    return () => {
      active = false;
    };
  }, [isLiveAdmin]);

  if (isLiveAdmin) {
    return (
      <div className="space-y-4">
        <p className="text-xs text-[#6B7280]">
          Live platform summary metrics. Export detailed rows from Global Transactions.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="rounded-[16px] bg-[#071633] text-white p-5">
            <p className="text-xs text-white/80 font-medium">Recorded Platform Transactions</p>
            <p className="mt-2 font-sans text-2xl font-bold tabular-nums text-white">
              {loading && !liveOverview ? 'Loading...' : liveOverview ? liveOverview.transactions_total.toLocaleString() : 'Unavailable'}
            </p>
            <p className="mt-1 text-xs text-white/75">
              {liveOverview ? `${liveOverview.transactions_successful.toLocaleString()} successful` : 'Live platform data'}
            </p>
          </div>
          <StatCard
            label="Total Platform Wallet Float"
            value={loading && !liveOverview ? 'Loading...' : liveOverview ? formatNaira(liveOverview.wallet_float_naira) : 'Unavailable'}
            sublabel="Combined user wallet liability"
            icon={<Wallet className="h-4 w-4" />}
            iconTone="blue"
            valueClassName="text-[#0B3CFF]"
          />
          <StatCard
            label="Audited Operations Recorded"
            value={loading && !liveOverview ? 'Loading...' : liveOverview ? liveOverview.audit_logs_total.toLocaleString() : 'Unavailable'}
            sublabel="Immutable governance events"
            icon={<ClipboardList className="h-4 w-4" />}
            iconTone="teal"
            valueClassName="text-[#16A34A]"
          />
        </div>

        <Card className="p-6">
          <EmptyState
            title="Analytics Coming Soon"
            description="Monthly revenue and volume trend charts are not yet available. Summary metrics above reflect live production data."
          />
        </Card>
      </div>
    );
  }

  const totalVol = state.transactions.reduce((s, t) => s + t.totalCost, 0);
  const totalWalletLiability = state.users.reduce((s, u) => s + u.walletBalance, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[#6B7280]">
          Export session transaction ledgers and inspect simulated wallet float summaries.
        </p>
        <Button
          variant="primary"
          onClick={() => {
            exportTransactionsCsv(state.transactions, 'swiftpay-financial-report.csv');
            toast.success('Downloaded transaction ledger CSV.');
          }}
        >
          <Download className="h-4 w-4" />
          Download Ledger CSV
        </Button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-[16px] bg-[#071633] text-white p-5">
          <p className="text-xs text-white/80 font-medium">Session Transaction Volume</p>
          <p className="mt-2 font-sans text-2xl font-bold tabular-nums text-white">
            {formatNaira(totalVol)}
          </p>
          <p className="mt-1 text-xs text-white/75">{state.transactions.length} recorded transactions</p>
        </div>
        <StatCard
          label="Total Simulated Wallet Float"
          value={formatNaira(totalWalletLiability)}
          sublabel="Combined user ledger liability"
          icon={<Wallet className="h-4 w-4" />}
          iconTone="blue"
          valueClassName="text-[#0B3CFF]"
        />
        <StatCard
          label="Audited Operations Recorded"
          value={state.auditLogs.length}
          sublabel="Immutable governance events"
          icon={<ClipboardList className="h-4 w-4" />}
          iconTone="teal"
          valueClassName="text-[#16A34A]"
        />
      </div>

      <Card className="p-6">
        <div className="mb-4">
          <h3 className="font-display font-bold text-base text-[#111827]">
            Monthly Revenue &amp; Volume Summary (Demo Dataset)
          </h3>
          <p className="text-xs text-[#64748B] mt-0.5">6-month NGN transaction volume vs. estimated margin</p>
        </div>
        <RevenueVolumeChart data={ADMIN_MONTHLY_TRENDS} />
      </Card>
    </div>
  );
}

interface LiveAdminAuditLogRow {
  id: string;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  new_values: Record<string, unknown> | null;
  actor?: { full_name?: string; email?: string; role?: string } | null;
  created_at: string | null;
}

export function AdminAuditLogsPage() {
  const { state, isLiveSession } = useAppState();
  const isLiveAdmin = Boolean(isLiveSession && getStoredWebAuthToken());
  const [search, setSearch] = useState('');
  const [liveLogs, setLiveLogs] = useState<LiveAdminAuditLogRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    if (!isLiveAdmin) return;
    let active = true;
    setLoading(true);
    setLoadError('');
    void (async () => {
      const res = await apiRequest<{
        success?: boolean;
        message?: string;
        data?: { items?: LiveAdminAuditLogRow[] };
      }>(`${LARAVEL_API_ROUTES.ADMIN.AUDIT_LOGS}?per_page=50`, { method: 'GET' });
      if (!active) return;
      setLoading(false);
      if (!res.ok || !res.data?.success || !res.data?.data) {
        setLoadError(res.error || res.data?.message || 'Unable to load audit logs.');
        return;
      }
      setLiveLogs(res.data.data.items ?? []);
    })();
    return () => {
      active = false;
    };
  }, [isLiveAdmin]);

  const mappedSource = isLiveAdmin
    ? liveLogs.map((l) => ({
        id: l.id,
        createdAt: l.created_at || new Date().toISOString(),
        actorName: l.actor?.full_name || l.actor?.email || 'System',
        actorRole: l.actor?.role || 'system',
        action: l.action,
        target: [l.entity_type, l.entity_id].filter(Boolean).join(' #') || '—',
        reason:
          typeof l.new_values?.reason === 'string'
            ? l.new_values.reason
            : l.new_values
              ? JSON.stringify(l.new_values)
              : '—',
        amount: undefined as number | undefined,
      }))
    : state.auditLogs;

  const logs = mappedSource.filter((l) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      l.action.toLowerCase().includes(q) ||
      l.target.toLowerCase().includes(q) ||
      l.reason.toLowerCase().includes(q) ||
      l.actorName.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <p className="text-xs text-[#6B7280]">
        Every financial adjustment, reversal, tariff change, and status action requires a reason and appears in this trail.
      </p>

      <Card className="p-4">
        <div className="relative max-w-md">
          <Search className="h-4 w-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search audit actions, targets, or reasons..."
            className="pl-10"
          />
        </div>
      </Card>

      <Card className="overflow-hidden">
        {isLiveAdmin && loading && logs.length === 0 ? (
          <div className="p-8 text-center text-sm text-[#64748B]">Loading audit logs...</div>
        ) : isLiveAdmin && loadError ? (
          <EmptyState title="Unable to load audit logs" description={loadError} />
        ) : logs.length === 0 ? (
          <EmptyState title="No audit logs found" description="Administrative and security events will appear here." />
        ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 z-10 bg-[#F6F8FF]">
              <tr className="border-b border-[#E5EAF2] bg-[#F6F8FF] text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                <th className="py-2.5 px-3">Action &amp; Time</th>
                <th className="py-2.5 px-3">Actor</th>
                <th className="py-2.5 px-3">Target</th>
                <th className="py-2.5 px-3">Reason</th>
                <th className="py-2.5 px-3 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5EAF2]/80">
              {logs.map((log) => (
                <tr key={log.id} className="hover:bg-[#F6F8FF]/80 transition-colors">
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1 font-semibold text-[#111827]">
                      <ClipboardList className="h-3.5 w-3.5 text-[#0B3CFF]" />
                      {log.action}
                    </span>
                    <p className="font-mono text-[10px] text-[#64748B] mt-0.5">{formatDateTime(log.createdAt)}</p>
                  </td>
                  <td className="py-2.5 px-3">
                    <p className="font-semibold text-[#111827]">{log.actorName}</p>
                    <p className="text-[11px] text-[#64748B]">{log.actorRole}</p>
                  </td>
                  <td className="py-2.5 px-3 text-[11px] text-[#172033]">{log.target}</td>
                  <td className="py-2.5 px-3 text-[11px] text-[#64748B] max-w-xs">{log.reason}</td>
                  <td className="py-2.5 px-3 text-right tabular-nums tabular-nums font-semibold text-[#111827] whitespace-nowrap">
                    {log.amount !== undefined ? formatNaira(log.amount) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}
      </Card>
    </div>
  );
}

interface AdminStaffRecord {
  id: string;
  full_name: string;
  email: string;
  role: 'admin' | 'super_admin';
  status: string;
  created_at: string;
}

interface AdminStaffResponse {
  success: boolean;
  data: {
    items: AdminStaffRecord[];
    pagination: { current_page: number; per_page: number; total: number; last_page: number };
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

export function AdminStaffManagementPage() {
  const { currentUser, logout } = useAppState();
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

  const openEditDetails = (target: SuperAdminUserRow) => {
    setEditTarget(target);
    setEditFullName(target.full_name || '');
    setEditEmail(target.email || '');
    setEditPhone(target.phone || '');
    setEditState(target.state || '');
    setEditReason('');
  };

  const handleSaveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!liveSuperAdmin || !editTarget || savingDetails) return;
    if (editFullName.trim().length < 2) {
      toast.error('Full name must be at least 2 characters.');
      return;
    }
    if (!editEmail.includes('@')) {
      toast.error('Enter a valid email address.');
      return;
    }
    if (editReason.trim().length < 8) {
      toast.error('Provide an audit reason of at least 8 characters.');
      return;
    }
    setSavingDetails(true);
    try {
      const result = await apiRequest<{
        success: boolean;
        message?: string;
        data?: { user?: SuperAdminUserRow };
      }>(LARAVEL_API_ROUTES.ADMIN.ALL_USER_DETAILS(editTarget.id), {
        method: 'PATCH',
        body: JSON.stringify({
          full_name: editFullName.trim(),
          email: editEmail.trim(),
          phone: editPhone.trim() || null,
          state: editState.trim() || null,
          reason: editReason.trim(),
        }),
      });
      if (result.statusCode === 401) {
        logout();
        return;
      }
      const updated = result.data?.data?.user;
      if (!result.ok || !result.data?.success || !updated) {
        toast.error(result.error || result.data?.message || 'Could not update user details.');
        return;
      }
      setUsers((prev) =>
        prev.map((item) => (item.id === editTarget.id ? { ...item, ...updated } : item))
      );
      toast.success(result.data?.message || `Updated details for ${updated.full_name}.`);
      setEditTarget(null);
    } finally {
      setSavingDetails(false);
    }
  };

  const liveSuperAdmin =
    currentUser?.role === 'super_admin' &&
    integrationConfig.laravelApiConfigured &&
    Boolean(getStoredWebAuthToken());

  const loadUsers = useCallback(async () => {
    if (!liveSuperAdmin) return;
    setLoading(true);
    setError('');
    const params = new URLSearchParams({ per_page: '100' });
    if (roleFilter !== 'all') params.set('role', roleFilter);
    if (statusFilter !== 'all') params.set('status', statusFilter);
    if (search.trim() !== '') params.set('search', search.trim());

    const result = await apiRequest<{
      success: boolean;
      data?: {
        items?: SuperAdminUserRow[];
        summary?: SuperAdminUserSummary;
      };
    }>(`${LARAVEL_API_ROUTES.ADMIN.ALL_USERS}?${params.toString()}`);

    setLoading(false);
    if (result.statusCode === 401) {
      logout();
      return;
    }
    if (!result.ok || !result.data?.success || !Array.isArray(result.data.data?.items)) {
      setError(result.error || 'Unable to load user directory.');
      return;
    }
    const items = result.data.data.items;
    setUsers(items);
    if (result.data.data.summary) {
      setSummary(result.data.data.summary);
    }
    const nextDrafts: Record<string, string> = {};
    for (const u of items) {
      nextDrafts[u.id] = u.role;
    }
    setRoleDrafts(nextDrafts);
  }, [liveSuperAdmin, logout, roleFilter, statusFilter, search]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const handleUpdateRole = async (target: SuperAdminUserRow) => {
    if (!liveSuperAdmin || target.id === currentUser?.id) return;
    const nextRole = roleDrafts[target.id] ?? target.role;
    if (nextRole === target.role) {
      toast.info('Select a different role before saving.');
      return;
    }
    if (reason.trim().length < 8) {
      toast.error('Provide an audit reason of at least 8 characters before changing a role.');
      return;
    }

    setSavingId(target.id);
    const result = await apiRequest<{
      success: boolean;
      message?: string;
      data?: { user?: Pick<SuperAdminUserRow, 'id' | 'role'> };
    }>(LARAVEL_API_ROUTES.ADMIN.ALL_USER_ROLE(target.id), {
      method: 'PATCH',
      body: JSON.stringify({ role: nextRole, reason: reason.trim() }),
    });
    setSavingId('');
    if (result.statusCode === 401) {
      logout();
      return;
    }
    const updatedUser = result.data?.data?.user;
    if (!result.ok || !result.data?.success || !updatedUser) {
      toast.error(result.error || result.data?.message || 'The user role could not be updated.');
      return;
    }
    setUsers((prev) =>
      prev.map((item) => (item.id === target.id ? { ...item, role: updatedUser.role } : item))
    );
    setReason('');
    toast.success(`Updated ${target.full_name}'s role to ${updatedUser.role}.`);
  };

  const handleToggleStatus = async (target: SuperAdminUserRow) => {
    if (!liveSuperAdmin || target.id === currentUser?.id) return;
    const nextStatus = target.status === 'Suspended' ? 'Active' : 'Suspended';
    setTogglingId(target.id);
    const result = await apiRequest<{
      success: boolean;
      message?: string;
      data?: { user?: Pick<SuperAdminUserRow, 'id' | 'status'> };
    }>(LARAVEL_API_ROUTES.ADMIN.USER_STATUS(target.id), {
      method: 'PATCH',
      body: JSON.stringify({
        status: nextStatus,
        reason: reason.trim().length >= 4 ? reason.trim() : `Super Admin set status to ${nextStatus}`,
      }),
    });
    setTogglingId('');
    if (result.statusCode === 401) {
      logout();
      return;
    }
    const updated = result.data?.data?.user;
    if (!result.ok || !result.data?.success || !updated) {
      toast.error(result.error || result.data?.message || 'Unable to update user status.');
      return;
    }
    setUsers((prev) =>
      prev.map((item) => (item.id === target.id ? { ...item, status: updated.status } : item))
    );
    toast.success(`${target.full_name} is now ${updated.status}.`);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[#6B7280]">
          Manage customers, resellers, administrators, and Super Admin access with audit logging.
        </p>
        {liveSuperAdmin ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void loadUsers()}
            disabled={loading}
            isLoading={loading}
            loadingText="Loading..."
          >
            Refresh
          </Button>
        ) : null}
      </div>

      {!liveSuperAdmin ? (
        <div className="rounded-[16px] border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">
          A live Super Admin session is required to manage all user roles and accounts.
        </div>
      ) : null}

      {error ? (
        <div className="rounded-[16px] border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 flex items-center justify-between gap-3" role="alert">
          <span>{error}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadUsers()}>
            Retry
          </Button>
        </div>
      ) : null}

      {liveSuperAdmin ? (
        <>
          {summary ? (
            <Card className="p-3 flex flex-wrap items-center gap-2 text-xs font-semibold">
              <span className="rounded-full bg-slate-500/10 px-3 py-1 text-[#111827]">
                Total: {summary.total}
              </span>
              <span className="rounded-full bg-blue-500/12 px-3 py-1 text-[#1677FF]">
                Customers: {summary.customers}
              </span>
              <span className="rounded-full bg-emerald-500/12 px-3 py-1 text-emerald-600">
                Resellers: {summary.resellers}
              </span>
              <span className="rounded-full bg-purple-500/12 px-3 py-1 text-purple-600">
                Admins: {summary.admins}
              </span>
              <span className="rounded-full bg-amber-500/12 px-3 py-1 text-amber-600">
                Super Admins: {summary.super_admins}
              </span>
            </Card>
          ) : null}

          <Card className="p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <div className="md:col-span-4">
              <FieldLabel htmlFor="all-users-search">Search Users</FieldLabel>
              <Input
                id="all-users-search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Name, email, or phone..."
                className="h-9 text-xs"
              />
            </div>
            <div className="md:col-span-2">
              <FieldLabel htmlFor="all-users-role-filter">Role</FieldLabel>
              <Select
                id="all-users-role-filter"
                value={roleFilter}
                onChange={(e) =>
                  setRoleFilter(
                    e.target.value as 'all' | 'customer' | 'reseller' | 'admin' | 'super_admin'
                  )
                }
                className="h-9 text-xs"
              >
                <option value="all">All Roles</option>
                <option value="customer">Customer</option>
                <option value="reseller">Reseller</option>
                <option value="admin">Admin</option>
                <option value="super_admin">Super Admin</option>
              </Select>
            </div>
            <div className="md:col-span-2">
              <FieldLabel htmlFor="all-users-status-filter">Status</FieldLabel>
              <Select
                id="all-users-status-filter"
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(e.target.value as 'all' | 'Active' | 'Suspended')
                }
                className="h-9 text-xs"
              >
                <option value="all">All Status</option>
                <option value="Active">Active</option>
                <option value="Suspended">Suspended</option>
              </Select>
            </div>
            <div className="md:col-span-4">
              <FieldLabel htmlFor="staff-role-reason">
                Audit Reason (min 8 chars for role change)
              </FieldLabel>
              <Input
                id="staff-role-reason"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={500}
                placeholder="Reason for role or status update..."
                className="h-9 text-xs"
              />
            </div>
          </Card>

          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 z-10 bg-[#F6F8FF]">
                  <tr className="border-b border-[#E5EAF2] bg-[#F6F8FF] text-xs font-bold uppercase tracking-wider text-[#64748B]">
                    <th className="py-2.5 px-3">User</th>
                    <th className="py-2.5 px-3">Wallet</th>
                    <th className="py-2.5 px-3">Role</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Joined</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5EAF2]/70">
                  {loading && users.length === 0 ? (
                    <tr>
                      <td className="p-8 text-center" colSpan={6}>
                        <InlineLoading size="page" label="Loading users..." />
                      </td>
                    </tr>
                  ) : null}
                  {users.map((u) => {
                    const isSelf = u.id === currentUser?.id;
                    const draftRole = roleDrafts[u.id] ?? u.role;
                    const roleChanged = draftRole !== u.role;

                    return (
                      <tr key={u.id} className="hover:bg-[#1677FF]/[0.04] transition-colors">
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-2">
                            <p className="font-semibold text-[#111827]">{u.full_name}</p>
                            {isSelf ? (
                              <span className="rounded-full bg-[#1677FF]/15 px-2 py-0.5 text-xs font-bold text-[#1677FF]">
                                You
                              </span>
                            ) : null}
                          </div>
                          <p className="text-xs text-[#64748B]">
                            {u.email}
                            {u.phone ? ` · ${u.phone}` : ''}
                          </p>
                        </td>
                        <td className="py-2.5 px-3 tabular-nums font-semibold text-[#111827] whitespace-nowrap">
                          {formatNaira((u.wallet_available_balance_kobo || 0) / 100)}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <Select
                            className="h-7 text-xs w-32"
                            value={draftRole}
                            disabled={isSelf || savingId === u.id}
                            onChange={(e) =>
                              setRoleDrafts((prev) => ({ ...prev, [u.id]: e.target.value }))
                            }
                            aria-label={`Role for ${u.full_name}`}
                          >
                            <option value="customer">Customer</option>
                            <option value="reseller">Reseller</option>
                            <option value="admin">Admin</option>
                            <option value="super_admin">Super Admin</option>
                          </Select>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <Badge status={u.status} />
                        </td>
                        <td className="py-2.5 px-3 font-mono text-xs text-[#64748B] whitespace-nowrap">
                          {formatDateTime(u.created_at)}
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1.5">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            className="h-7 px-2.5 text-xs"
                            onClick={() => openEditDetails(u)}
                          >
                            Edit Details
                          </Button>
                          <Button
                            type="button"
                            variant={roleChanged ? 'primary' : 'secondary'}
                            size="sm"
                            className="h-7 px-2.5 text-xs"
                            disabled={isSelf || !roleChanged || savingId === u.id}
                            isLoading={savingId === u.id}
                            onClick={() => void handleUpdateRole(u)}
                          >
                            Save Role
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            className="h-7 px-2.5 text-xs"
                            disabled={isSelf || togglingId === u.id}
                            isLoading={togglingId === u.id}
                            onClick={() => void handleToggleStatus(u)}
                          >
                            {u.status === 'Suspended' ? 'Activate' : 'Suspend'}
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                  {!loading && users.length === 0 ? (
                    <tr>
                      <td className="p-6 text-center text-xs text-[#64748B]" colSpan={6}>
                        No matching user accounts were found.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </Card>

          <Modal
            open={Boolean(editTarget)}
            onClose={() => !savingDetails && setEditTarget(null)}
            title="Correct User Details"
            subtitle={editTarget ? `Editing ${editTarget.full_name} (${editTarget.role})` : undefined}
            maxWidth="max-w-md"
          >
            <form onSubmit={(e) => void handleSaveDetails(e)} className="space-y-4">
              <div>
                <FieldLabel htmlFor="edit-user-name" required>Full Name</FieldLabel>
                <Input
                  id="edit-user-name"
                  value={editFullName}
                  onChange={(e) => setEditFullName(e.target.value)}
                  disabled={savingDetails}
                />
              </div>
              <div>
                <FieldLabel htmlFor="edit-user-email" required>Email Address</FieldLabel>
                <Input
                  id="edit-user-email"
                  type="email"
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  disabled={savingDetails}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <FieldLabel htmlFor="edit-user-phone">Phone Number</FieldLabel>
                  <Input
                    id="edit-user-phone"
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    disabled={savingDetails}
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="edit-user-state">State</FieldLabel>
                  <Input
                    id="edit-user-state"
                    value={editState}
                    onChange={(e) => setEditState(e.target.value)}
                    disabled={savingDetails}
                  />
                </div>
              </div>
              <div>
                <FieldLabel htmlFor="edit-user-reason" required>Audit Reason (min 8 chars)</FieldLabel>
                <Textarea
                  id="edit-user-reason"
                  rows={2}
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  placeholder="e.g. User requested correction of registration email typo"
                  disabled={savingDetails}
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={savingDetails}
                  onClick={() => setEditTarget(null)}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="primary" isLoading={savingDetails}>
                  Save Changes
                </Button>
              </div>
            </form>
          </Modal>
        </>
      ) : null}
    </div>
  );
}

export function AdminPlatformSettingsPage() {
  const { currentUser, state, adminUpdatePlatformSettings } = useAppState();
  const isLiveSession = Boolean(getStoredWebAuthToken());
  const isSuperAdmin = currentUser?.role === 'super_admin';
  const [exportingBackup, setExportingBackup] = useState(false);
  const [clearConfirmText, setClearConfirmText] = useState('');
  const [clearReason, setClearReason] = useState('');
  const [clearPin, setClearPin] = useState('');
  const [resetWallets, setResetWallets] = useState(false);
  const [clearingRecords, setClearingRecords] = useState(false);
  const [supportEmail, setSupportEmail] = useState(isLiveSession ? '' : state.settings.supportEmail);
  const [supportPhone, setSupportPhone] = useState(isLiveSession ? '' : state.settings.supportPhone);
  const [elecFee, setElecFee] = useState(isLiveSession ? 0 : state.settings.electricityServiceFee);
  const [cableFee, setCableFee] = useState(isLiveSession ? 0 : state.settings.cableTvServiceFee);
  const [maintenance, setMaintenance] = useState(isLiveSession ? false : state.settings.maintenanceMode);
  const [maintenanceMessage, setMaintenanceMessage] = useState(
    'Platform is undergoing scheduled maintenance. Purchases and wallet funding will resume shortly.'
  );
  const [firstDepositBonusEnabled, setFirstDepositBonusEnabled] = useState(false);
  const [firstDepositMinNgn, setFirstDepositMinNgn] = useState(1000);
  const [firstDepositBonusNgn, setFirstDepositBonusNgn] = useState(50);
  const [loading, setLoading] = useState(isLiveSession);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isLiveSession) return;
    let active = true;
    setLoading(true);
    void (async () => {
      const res = await apiRequest<{
        settings?: {
          support_email?: string;
          support_phone?: string;
          electricity_service_fee?: number;
          cable_tv_service_fee?: number;
          maintenance_mode?: boolean;
          maintenance_message?: string;
          first_deposit_bonus_enabled?: boolean;
          first_deposit_min_ngn?: number;
          first_deposit_bonus_ngn?: number;
        };
      }>(LARAVEL_API_ROUTES.ADMIN.SETTINGS, { method: 'GET' });
      if (!active) return;
      setLoading(false);
      if (res.ok && res.data?.settings) {
        const s = res.data.settings;
        if (s.support_email) setSupportEmail(s.support_email);
        if (s.support_phone) setSupportPhone(s.support_phone);
        if (typeof s.electricity_service_fee === 'number') setElecFee(s.electricity_service_fee);
        if (typeof s.cable_tv_service_fee === 'number') setCableFee(s.cable_tv_service_fee);
        if (typeof s.maintenance_mode === 'boolean') setMaintenance(s.maintenance_mode);
        if (s.maintenance_message) setMaintenanceMessage(s.maintenance_message);
        if (typeof s.first_deposit_bonus_enabled === 'boolean') {
          setFirstDepositBonusEnabled(s.first_deposit_bonus_enabled);
        }
        if (typeof s.first_deposit_min_ngn === 'number') setFirstDepositMinNgn(s.first_deposit_min_ngn);
        if (typeof s.first_deposit_bonus_ngn === 'number') setFirstDepositBonusNgn(s.first_deposit_bonus_ngn);
      }
    })();
    return () => {
      active = false;
    };
  }, [isLiveSession]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supportEmail.trim() || !supportEmail.includes('@') || !supportPhone.trim()) {
      toast.error('Provide a valid support email and phone number.');
      return;
    }
    if (
      !Number.isFinite(elecFee) ||
      elecFee < 0 ||
      elecFee > 5000 ||
      !Number.isFinite(cableFee) ||
      cableFee < 0 ||
      cableFee > 5000
    ) {
      toast.error('Convenience fees must be between ₦0 and ₦5,000.');
      return;
    }

    if (!isLiveSession) {
      adminUpdatePlatformSettings(
        {
          supportEmail: supportEmail.trim(),
          supportPhone: supportPhone.trim(),
          electricityServiceFee: elecFee,
          cableTvServiceFee: cableFee,
          maintenanceMode: maintenance,
        },
        'Updated global platform configuration from Admin Settings'
      );
      toast.success('Platform settings saved and recorded in Audit Logs.');
      return;
    }

    setSaving(true);
    try {
      const res = await apiRequest<Record<string, unknown>>(LARAVEL_API_ROUTES.ADMIN.SETTINGS, {
        method: 'PATCH',
        body: JSON.stringify({
          support_email: supportEmail.trim(),
          support_phone: supportPhone.trim(),
          electricity_service_fee: Math.round(elecFee),
          cable_tv_service_fee: Math.round(cableFee),
          maintenance_mode: maintenance,
          maintenance_message: maintenanceMessage.trim(),
          first_deposit_bonus_enabled: firstDepositBonusEnabled,
          first_deposit_min_ngn: Math.round(firstDepositMinNgn),
          first_deposit_bonus_ngn: Math.round(firstDepositBonusNgn),
        }),
      });
      if (!res.ok) {
        toast.error(res.error || 'Unable to save platform settings.');
        return;
      }
      toast.success('Platform settings saved and recorded in Audit Logs.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <p className="text-xs text-[#6B7280]">
        Configure global service fees, support contacts, and maintenance mode.
      </p>

      <Card className="p-6 ">
        <div className="flex items-center gap-2.5 mb-5">
          <span className="h-9 w-9 rounded-xl bg-[#EAF2FF] text-[#0B3CFF] flex items-center justify-center">
            <Settings className="h-4 w-4" />
          </span>
          <h3 className="font-display text-base font-bold text-[#111827]">Global Fee &amp; Support Controls</h3>
        </div>
        {loading ? (
          <InlineLoading label="Loading platform settings..." />
        ) : (
          <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <FieldLabel>Support Email</FieldLabel>
                <Input value={supportEmail} onChange={(e) => setSupportEmail(e.target.value)} />
              </div>
              <div>
                <FieldLabel>Support Phone</FieldLabel>
                <Input value={supportPhone} className="font-mono" onChange={(e) => setSupportPhone(e.target.value)} />
              </div>
              <div>
                <FieldLabel>Electricity Convenience Fee (₦)</FieldLabel>
                <Input type="number" className="font-mono" value={elecFee} onChange={(e) => setElecFee(Number(e.target.value))} />
              </div>
              <div>
                <FieldLabel>Cable TV Convenience Fee (₦)</FieldLabel>
                <Input type="number" className="font-mono" value={cableFee} onChange={(e) => setCableFee(Number(e.target.value))} />
              </div>
            </div>

            <label className="flex items-center gap-2.5 text-sm text-[#172033] cursor-pointer pt-2">
              <input
                type="checkbox"
                checked={maintenance}
                onChange={(e) => setMaintenance(e.target.checked)}
                className="h-4 w-4 rounded border-[#E5EAF2] text-[#0B3CFF]"
              />
              <span>Enable Platform Maintenance Mode (blocks new purchases &amp; funding)</span>
            </label>

            {maintenance && (
              <div>
                <FieldLabel>Maintenance Banner Message</FieldLabel>
                <Input
                  value={maintenanceMessage}
                  maxLength={300}
                  onChange={(e) => setMaintenanceMessage(e.target.value)}
                />
              </div>
            )}

            <div className="pt-2 border-t border-[#E5EAF2] space-y-3">
              <label className="flex items-center gap-2.5 text-sm text-[#172033] cursor-pointer">
                <input
                  type="checkbox"
                  checked={firstDepositBonusEnabled}
                  onChange={(e) => setFirstDepositBonusEnabled(e.target.checked)}
                  className="h-4 w-4 rounded border-[#E5EAF2] text-[#0B3CFF]"
                />
                <span>Enable Welcome First-Deposit Bonus (one-time per new user)</span>
              </label>

              {firstDepositBonusEnabled && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <FieldLabel>Minimum First Deposit (₦)</FieldLabel>
                    <Input
                      type="number"
                      min={100}
                      max={1000000}
                      className="font-mono"
                      value={firstDepositMinNgn}
                      onChange={(e) => setFirstDepositMinNgn(Number(e.target.value))}
                    />
                  </div>
                  <div>
                    <FieldLabel>First-Deposit Bonus (₦)</FieldLabel>
                    <Input
                      type="number"
                      min={0}
                      max={10000}
                      className="font-mono"
                      value={firstDepositBonusNgn}
                      onChange={(e) => setFirstDepositBonusNgn(Number(e.target.value))}
                    />
                  </div>
                </div>
              )}
            </div>

            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Saving...' : 'Save Platform Settings'}
            </Button>
          </form>
        )}
      </Card>

      {/* Production Launch Reset (Super Admin Only) */}
      {isLiveSession && isSuperAdmin ? (
        <Card className="p-6 space-y-4 border-red-200/80">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[#DC2626]">
              Production Launch Reset
            </p>
            <h3 className="font-display text-base font-bold text-[#111827] mt-1">
              Export Backup &amp; Clear Test Records
            </h3>
            <p className="text-xs text-[#64748B] mt-1">
              Download a full JSON backup of all test transactions, orders, deposits, tickets, and audit logs first, then clear test records cleanly before going live. User accounts, reseller profiles, data plans, DVAs, and platform settings are preserved.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              isLoading={exportingBackup}
              onClick={() => {
                void (async () => {
                  setExportingBackup(true);
                  try {
                    const res = await apiRequest<Record<string, unknown>>(
                      LARAVEL_API_ROUTES.ADMIN.PLATFORM_EXPORT_RECORDS,
                      { method: 'GET' }
                    );
                    if (!res.ok || !res.data) {
                      toast.error(res.error || 'Unable to export backup.');
                      return;
                    }
                    const blob = new Blob([JSON.stringify(res.data, null, 2)], {
                      type: 'application/json;charset=utf-8',
                    });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `swiftpay-test-records-backup-${new Date().toISOString().slice(0, 10)}.json`;
                    document.body.appendChild(a);
                    a.click();
                    document.body.removeChild(a);
                    URL.revokeObjectURL(url);
                    toast.success('Test records backup downloaded.');
                  } finally {
                    setExportingBackup(false);
                  }
                })();
              }}
            >
              Download Backup (JSON)
            </Button>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (clearingRecords) return;
              if (clearConfirmText.trim() !== 'CLEAR TEST RECORDS') {
                toast.error('Type CLEAR TEST RECORDS exactly to confirm.');
                return;
              }
              if (clearReason.trim().length < 5) {
                toast.error('Enter an audit reason (at least 5 characters).');
                return;
              }
              if (!/^\d{4}$/.test(clearPin.trim())) {
                toast.error('Enter your 4-digit Super Admin Transaction PIN.');
                return;
              }
              void (async () => {
                setClearingRecords(true);
                try {
                  const res = await apiRequest<{ success?: boolean; message?: string }>(
                    LARAVEL_API_ROUTES.ADMIN.PLATFORM_CLEAR_RECORDS,
                    {
                      method: 'POST',
                      body: JSON.stringify({
                        confirmation: clearConfirmText.trim(),
                        reason: clearReason.trim(),
                        reset_wallets: resetWallets,
                        transaction_pin: clearPin.trim(),
                      }),
                    }
                  );
                  if (!res.ok || !res.data?.success) {
                    toast.error(res.error || res.data?.message || 'Unable to clear test records.');
                    return;
                  }
                  toast.success(res.data.message || 'Test records cleared.');
                  setClearConfirmText('');
                  setClearReason('');
                  setClearPin('');
                  setResetWallets(false);
                } finally {
                  setClearingRecords(false);
                }
              })();
            }}
            className="pt-3 border-t border-[#E5EAF2] space-y-3"
          >
            <label className="flex items-center gap-2 text-xs text-[#172033] cursor-pointer">
              <input
                type="checkbox"
                checked={resetWallets}
                onChange={(e) => setResetWallets(e.target.checked)}
                className="h-4 w-4 rounded border-[#E5EAF2] text-[#DC2626]"
              />
              <span>Also reset all user wallet balances to ₦0.00</span>
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <FieldLabel required>Type CLEAR TEST RECORDS</FieldLabel>
                <Input
                  value={clearConfirmText}
                  onChange={(e) => setClearConfirmText(e.target.value)}
                  placeholder="CLEAR TEST RECORDS"
                  disabled={clearingRecords}
                />
              </div>
              <div>
                <FieldLabel required>Audit Reason</FieldLabel>
                <Input
                  value={clearReason}
                  onChange={(e) => setClearReason(e.target.value)}
                  placeholder="Resetting test data before live launch"
                  disabled={clearingRecords}
                />
              </div>
              <div>
                <FieldLabel required>Super Admin 4-Digit PIN</FieldLabel>
                <Input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  value={clearPin}
                  onChange={(e) => setClearPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="••••"
                  className="font-mono tracking-[0.3em]"
                  disabled={clearingRecords}
                />
              </div>
            </div>

            <Button type="submit" variant="danger" size="sm" isLoading={clearingRecords}>
              Clear Test Records
            </Button>
          </form>
        </Card>
      ) : null}

      {/* Production Integration Boundaries */}
      <Card className="p-6 space-y-4">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-[#16A34A]" />
          <h3 className="font-display text-base font-bold text-[#111827]">
            Future Backend &amp; Security Integration Readiness
          </h3>
        </div>
        <div className="divide-y divide-[#E5EAF2]">
          {PRODUCTION_INTEGRATION_BOUNDARIES.map((b) => (
            <div key={b.name} className="py-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-2">
              <div>
                <p className="font-semibold text-sm text-[#111827]">
                  {b.name} <span className="text-xs font-normal text-[#64748B]">· {b.layer}</span>
                </p>
                <p className="text-xs text-[#64748B] mt-1">{b.requirement}</p>
              </div>
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#0B3CFF] whitespace-nowrap shrink-0">
                <CheckCircle2 className="h-3.5 w-3.5 text-[#16A34A]" />
                {b.status}
              </span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
