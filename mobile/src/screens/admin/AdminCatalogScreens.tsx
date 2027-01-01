import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { LARAVEL_API_ROUTES } from '../../../../shared/constants/api';
import { formatKobo } from '../../../../shared/constants/vtu';
import { canAccessAdminPortal, canAccessSuperAdminPortal, useMobileAuth } from '../../contexts/AuthContext';
import { useAppTheme } from '../../contexts/ThemeContext';
import { mobileApiRequest } from '../../services/mobileApiClient';
import { showConfirmDialog } from '../../services/confirmDialog';
import { mobileNotify } from '../../services/notify';
import { ButtonLoadingContent, FintechInput, InlineLoading, StatusBadge } from '../../components/FintechUI';
import { THEME } from '../../theme/tokens';
import {
  AdminDetailModal,
  AdminDetailRow,
  AdminEmptyState,
  AdminFilterChips,
  AdminKpiGrid,
  AdminSearchBar,
  AdminSectionShell,
  formatAdminDate,
} from './AdminSharedUI';

interface LiveDataPlan {
  id: string;
  code: string;
  name: string;
  network: string;
  category: string;
  validityLabel: string;
  provider: string;
  providerCostKobo: number | null;
  customerPriceKobo: number;
  resellerPriceKobo: number;
  active: boolean;
}

interface LiveServiceProvider {
  id: string;
  name: string;
  category: 'Airtime & Data' | 'Electricity' | 'Cable TV' | 'Education PIN';
  code: string;
  status: string;
  scope: string;
}

interface SuperAdminVtuNetworkRow {
  network: string;
  airtime_products: number;
  data_products: number;
  total_active_products: number;
  available: boolean;
}

interface SuperAdminVtuProviderSummary {
  key: string;
  name: string;
  is_active: boolean;
  configured: boolean;
  configuration_status: string;
  environment: string;
  supports_balance?: boolean;
  balance_mode?: 'live' | 'last_known' | 'unsupported' | string;
  balance_kobo?: number | null;
  balance_observed_at?: string | null;
  balance_source?: string | null;
  supported_services: string[];
  networks: SuperAdminVtuNetworkRow[];
  health_status: string;
  health_verified: boolean;
}

interface SuperAdminServiceProvidersPayload {
  active_driver: string;
  active_data_provider?: string;
  health_status: string;
  health_verified: boolean;
  providers: SuperAdminVtuProviderSummary[];
}

function parseRawPlan(raw: Record<string, unknown>, idx: number): LiveDataPlan {
  const customerKobo = Number(
    raw.customer_price_kobo ??
      raw.customerPriceKobo ??
      raw.price_kobo ??
      raw.amount_kobo ??
      (Number(raw.price ?? raw.customer_price ?? 0) * 100)
  );
  const resellerKobo = Number(
    raw.reseller_price_kobo ??
      raw.resellerPriceKobo ??
      Math.round(customerKobo * 0.94)
  );
  const rawProviderCost = raw.provider_cost_kobo ?? raw.providerCostKobo ?? raw.cost_kobo;
  const parsedProviderCost =
    rawProviderCost !== undefined && rawProviderCost !== null && rawProviderCost !== ''
      ? Number(rawProviderCost)
      : null;
  return {
    id: String(raw.id ?? raw.code ?? `plan-${idx}`),
    code: String(raw.code ?? raw.plan_code ?? raw.slug ?? `PLAN-${idx + 1}`),
    name: String(raw.name ?? raw.title ?? raw.label ?? 'Data Plan'),
    network: String(raw.network ?? raw.provider ?? 'MTN').toUpperCase(),
    category: String(raw.category ?? raw.plan_type ?? 'SME'),
    validityLabel: String(raw.validity_label ?? raw.validityLabel ?? raw.validity ?? '30 Days'),
    provider: String(raw.provider ?? raw.supplier ?? 'datasnap').toLowerCase(),
    providerCostKobo:
      parsedProviderCost !== null && Number.isFinite(parsedProviderCost) ? parsedProviderCost : null,
    customerPriceKobo: Number.isFinite(customerKobo) ? customerKobo : 0,
    resellerPriceKobo: Number.isFinite(resellerKobo) ? resellerKobo : 0,
    active: raw.active !== undefined ? Boolean(raw.active) : raw.is_active !== false,
  };
}

function extractArray(data: unknown): Record<string, unknown>[] {
  if (Array.isArray(data)) return data as Record<string, unknown>[];
  if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    for (const key of ['data', 'plans', 'products', 'providers', 'networks', 'items']) {
      if (Array.isArray(obj[key])) {
        return obj[key] as Record<string, unknown>[];
      }
    }
  }
  return [];
}

// ---------------------------------------------------------------------------
// 8. DATA PLANS (Live CRUD: GET/POST/PATCH /api/v1/admin/products*)
// ---------------------------------------------------------------------------

type AdminPlanNetwork = 'MTN' | 'Airtel' | 'Glo' | '9mobile';
type AdminPlanNetworkFilter = 'ALL' | AdminPlanNetwork;
type AdminPlanStatusFilter = 'ALL' | 'Active' | 'Inactive';

interface AdminCatalogPlan {
  id: string;
  code: string;
  service: string;
  network: AdminPlanNetwork;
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
  fee_kobo: number;
  active: boolean;
  created_at: string | null;
  updated_at: string | null;
}

interface AdminCatalogSummary {
  total: number;
  active: number;
  inactive: number;
  by_network: Record<string, number>;
}

interface AdminCatalogPagination {
  current_page: number;
  per_page: number;
  total: number;
  last_page: number;
  from: number | null;
  to: number | null;
}

interface AdminCatalogListPayload {
  items: AdminCatalogPlan[];
  summary: AdminCatalogSummary;
  pagination: AdminCatalogPagination;
}

interface AdminCatalogMutationPayload {
  product: AdminCatalogPlan;
  changed?: boolean;
  audit_logged?: boolean;
}

function formatCatalogProviderLabel(provider: string | null | undefined): string {
  const normalized = String(provider || '').toLowerCase();
  if (normalized === 'datasnap') return 'DataSnap';
  if (normalized === 'amigo') return 'Amigo';
  if (normalized === 'vtu_ng') return 'VTU.ng';
  return provider ? String(provider) : 'Manual/Legacy';
}

interface PlanFormState {
  code: string;
  name: string;
  network: AdminPlanNetwork;
  category: string;
  allowanceLabel: string;
  validityDays: string;
  provider: 'none' | 'datasnap' | 'amigo' | 'vtu_ng';
  environment: 'legacy' | 'sandbox' | 'production';
  providerCode: string;
  providerCostNaira: string;
  customerPriceNaira: string;
  resellerPriceNaira: string;
  agentPriceNaira: string;
  premiumPriceNaira: string;
  enterprisePriceNaira: string;
  feeNaira: string;
  active: boolean;
  reason: string;
}

const ADMIN_PLAN_NETWORKS: readonly AdminPlanNetwork[] = ['MTN', 'Airtel', 'Glo', '9mobile'];
const ADMIN_PLAN_CATEGORIES = ['SME', 'Corporate', 'Daily', 'Weekly', 'Monthly', 'Special', 'Sandbox'] as const;
const DATA_PLANS_PAGE_SIZE = 50;
const SEARCH_DEBOUNCE_MS = 350;

function formatKoboForInput(kobo: number | null | undefined): string {
  if (kobo === null || kobo === undefined || !Number.isFinite(kobo)) return '';
  if (kobo % 100 === 0) return String(Math.round(kobo / 100));
  return (kobo / 100).toFixed(2);
}

function parseNairaInputToKobo(
  raw: string,
  { required, minNaira, fieldLabel }: { required: boolean; minNaira: number; fieldLabel: string }
): { ok: true; value: number | null } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    if (required) {
      return { ok: false, error: `${fieldLabel} is required.` };
    }
    return { ok: true, value: null };
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < minNaira) {
    return {
      ok: false,
      error: `${fieldLabel} must be a valid number of at least ₦${minNaira.toLocaleString('en-NG')}.`,
    };
  }
  return { ok: true, value: Math.round(num * 100) };
}

function emptyPlanForm(): PlanFormState {
  return {
    code: '',
    name: '',
    network: 'MTN',
    category: 'SME',
    allowanceLabel: '',
    validityDays: '30',
    provider: 'none',
    environment: 'legacy',
    providerCode: '',
    providerCostNaira: '',
    customerPriceNaira: '',
    resellerPriceNaira: '',
    agentPriceNaira: '',
    premiumPriceNaira: '',
    enterprisePriceNaira: '',
    feeNaira: '0',
    active: true,
    reason: '',
  };
}

function planToForm(plan: AdminCatalogPlan): PlanFormState {
  return {
    code: plan.code,
    name: plan.name,
    network: plan.network,
    category: plan.category || 'SME',
    allowanceLabel: plan.allowance_label || '',
    validityDays: plan.validity_days !== null ? String(plan.validity_days) : '',
    provider:
      plan.provider === 'datasnap'
        ? 'datasnap'
        : plan.provider === 'amigo'
        ? 'amigo'
        : plan.provider === 'vtu_ng'
        ? 'vtu_ng'
        : 'none',
    environment:
      plan.environment === 'sandbox'
        ? 'sandbox'
        : plan.environment === 'production'
        ? 'production'
        : 'legacy',
    providerCode: plan.provider_code || '',
    providerCostNaira: formatKoboForInput(plan.provider_cost_kobo),
    customerPriceNaira: formatKoboForInput(plan.customer_price_kobo),
    resellerPriceNaira: formatKoboForInput(plan.reseller_price_kobo),
    agentPriceNaira: formatKoboForInput(plan.agent_price_kobo),
    premiumPriceNaira: formatKoboForInput(plan.premium_price_kobo),
    enterprisePriceNaira: formatKoboForInput(plan.enterprise_price_kobo),
    feeNaira: formatKoboForInput(plan.fee_kobo) || '0',
    active: plan.active,
    reason: '',
  };
}

export function AdminDataPlansScreen() {
  const { user, products, isDemoMode, authSource, signOut } = useMobileAuth();
  const { colors } = useAppTheme();

  const isLiveAdmin = Boolean(!isDemoMode && authSource === 'laravel' && canAccessAdminPortal(user));

  const [plans, setPlans] = useState<AdminCatalogPlan[]>([]);
  const [summary, setSummary] = useState<AdminCatalogSummary | null>(null);
  const [pagination, setPagination] = useState<AdminCatalogPagination | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState('');
  const [errorStatus, setErrorStatus] = useState<number | undefined>();

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [networkFilter, setNetworkFilter] = useState<AdminPlanNetworkFilter>('ALL');
  const [statusFilter, setStatusFilter] = useState<AdminPlanStatusFilter>('ALL');

  const [selected, setSelected] = useState<AdminCatalogPlan | null>(null);
  const [statusReason, setStatusReason] = useState('');
  const [togglingId, setTogglingId] = useState('');
  const [actionMessage, setActionMessage] = useState('');
  const [actionError, setActionError] = useState('');

  const [formVisible, setFormVisible] = useState(false);
  const [syncingDataSnap, setSyncingDataSnap] = useState(false);
  const [editingPlan, setEditingPlan] = useState<AdminCatalogPlan | null>(null);
  const [form, setForm] = useState<PlanFormState>(() => emptyPlanForm());
  const [formError, setFormError] = useState('');
  const [savingForm, setSavingForm] = useState(false);

  const [quickPlan, setQuickPlan] = useState<AdminCatalogPlan | null>(null);
  const [quickCust, setQuickCust] = useState('');
  const [quickRes, setQuickRes] = useState('');
  const [quickActive, setQuickActive] = useState(true);
  const [quickError, setQuickError] = useState('');
  const [quickSaving, setQuickSaving] = useState(false);

  const requestSeq = useRef(0);
  const mutationLockRef = useRef(false);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  const buildQuery = useCallback(
    (page: number) => {
      const params = new URLSearchParams({
        per_page: String(DATA_PLANS_PAGE_SIZE),
        page: String(page),
      });
      const q = debouncedSearch.trim();
      if (q) params.set('search', q);
      if (networkFilter !== 'ALL') params.set('network', networkFilter);
      if (statusFilter !== 'ALL') params.set('status', statusFilter.toLowerCase());
      return `?${params.toString()}`;
    },
    [debouncedSearch, networkFilter, statusFilter]
  );

  const fetchPlans = useCallback(
    async (page: number, kind: 'replace' | 'refresh' | 'append' = 'replace') => {
      setError('');
      setErrorStatus(undefined);

      if (!isLiveAdmin) {
        const mapped: AdminCatalogPlan[] = products.map((p) => ({
          id: p.id,
          code: p.code,
          service: p.service,
          network: (p.network || 'MTN') as AdminPlanNetwork,
          provider: null,
          environment: null,
          provider_code: p.providerCode || null,
          name: p.name,
          category: p.category || 'SME',
          allowance_label: p.allowanceLabel || null,
          validity_days: p.validityDays ?? null,
          validity_label: p.validityLabel || null,
          provider_cost_kobo: null,
          customer_price_kobo: p.customerPriceKobo,
          reseller_price_kobo: p.resellerPricesKobo.Standard,
          agent_price_kobo: p.resellerPricesKobo.Agent,
          premium_price_kobo: p.resellerPricesKobo['Premium Agent'],
          enterprise_price_kobo: p.resellerPricesKobo.Enterprise,
          fee_kobo: p.feeKobo,
          active: p.active,
          created_at: null,
          updated_at: null,
        }));
        setPlans(mapped);
        setSummary({
          total: mapped.length,
          active: mapped.filter((item) => item.active).length,
          inactive: mapped.filter((item) => !item.active).length,
          by_network: {
            MTN: mapped.filter((item) => item.network === 'MTN').length,
            Airtel: mapped.filter((item) => item.network === 'Airtel').length,
            Glo: mapped.filter((item) => item.network === 'Glo').length,
            '9mobile': mapped.filter((item) => item.network === '9mobile').length,
          },
        });
        setPagination(null);
        setHasLoaded(true);
        return;
      }

      const seq = ++requestSeq.current;
      if (kind === 'append') setLoadingMore(true);
      else if (kind === 'refresh') setRefreshing(true);
      else setLoading(true);

      try {
        const res = await mobileApiRequest<AdminCatalogListPayload>(
          `${LARAVEL_API_ROUTES.ADMIN.PRODUCTS}${buildQuery(page)}`,
          { method: 'GET' }
        );
        if (seq !== requestSeq.current) return;

        if (!res.success || !res.data || !Array.isArray(res.data.items)) {
          setError(res.message || 'Could not load data plans.');
          setErrorStatus(res.statusCode);
          if (kind !== 'append') {
            setPlans([]);
            setSummary(null);
            setPagination(null);
            setHasLoaded(false);
          }
          return;
        }

        const nextItems = res.data.items;
        setPlans((prev) => (kind === 'append' ? [...prev, ...nextItems] : nextItems));
        setSummary(res.data.summary ?? null);
        setPagination(res.data.pagination ?? null);
        setHasLoaded(true);
      } finally {
        if (seq === requestSeq.current) {
          setLoading(false);
          setRefreshing(false);
          setLoadingMore(false);
        }
      }
    },
    [buildQuery, isLiveAdmin, products]
  );

  useEffect(() => {
    void fetchPlans(1, 'replace');
  }, [fetchPlans]);

  const demoFilteredPlans = useMemo(() => {
    if (isLiveAdmin) return plans;
    const q = debouncedSearch.trim().toLowerCase();
    return plans.filter((p) => {
      if (networkFilter !== 'ALL' && p.network !== networkFilter) return false;
      if (statusFilter === 'Active' && !p.active) return false;
      if (statusFilter === 'Inactive' && p.active) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q)
      );
    });
  }, [debouncedSearch, isLiveAdmin, networkFilter, plans, statusFilter]);

  const displayedPlans = isLiveAdmin ? plans : demoFilteredPlans;
  const hasMore = Boolean(isLiveAdmin && pagination && pagination.current_page < pagination.last_page);

  const openCreateModal = () => {
    setEditingPlan(null);
    setForm(emptyPlanForm());
    setFormError('');
    setFormVisible(true);
  };

  const openEditModal = (plan: AdminCatalogPlan) => {
    setSelected(null);
    setQuickPlan(null);
    setEditingPlan(plan);
    setForm(planToForm(plan));
    setFormError('');
    setFormVisible(true);
  };

  const openQuickEdit = (plan: AdminCatalogPlan) => {
    setQuickPlan(plan);
    setQuickCust(formatKoboForInput(plan.customer_price_kobo));
    setQuickRes(formatKoboForInput(plan.reseller_price_kobo));
    setQuickActive(plan.active);
    setQuickError('');
  };

  const handleSaveQuickEdit = async () => {
    if (!quickPlan || !isLiveAdmin || quickSaving) return;
    const custParsed = parseNairaInputToKobo(quickCust, {
      required: true,
      minNaira: 50,
      fieldLabel: 'Customer price',
    });
    if (!custParsed.ok || custParsed.value === null) {
      setQuickError(custParsed.ok ? 'Customer price is required.' : custParsed.error);
      return;
    }
    const resParsed = parseNairaInputToKobo(quickRes, {
      required: false,
      minNaira: 50,
      fieldLabel: 'Reseller price',
    });
    if (!resParsed.ok) {
      setQuickError(resParsed.error);
      return;
    }
    if (resParsed.value !== null && resParsed.value > custParsed.value) {
      setQuickError('Reseller price cannot exceed Customer price.');
      return;
    }

    setQuickSaving(true);
    setQuickError('');
    try {
      const res = await mobileApiRequest<AdminCatalogMutationPayload>(
        LARAVEL_API_ROUTES.ADMIN.PRODUCT_DETAIL(quickPlan.id),
        {
          method: 'PATCH',
          body: JSON.stringify({
            customer_price_kobo: custParsed.value,
            reseller_price_kobo: resParsed.value,
            active: quickActive,
            reason: 'Mobile quick price update',
          }),
        }
      );
      if (res.statusCode === 401) {
        await signOut();
        return;
      }
      if (!res.success || !res.data?.product) {
        setQuickError(res.message || 'Could not update plan.');
        return;
      }
      const updated = res.data.product;
      setPlans((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      mobileNotify.success(`${updated.name} updated.`);
      setQuickPlan(null);
    } finally {
      setQuickSaving(false);
    }
  };

  const handleSavePlan = async () => {
    if (!isLiveAdmin || mutationLockRef.current || savingForm) return;

    const cleanCode = form.code.trim();
    const cleanName = form.name.trim();
    if (!cleanCode || !/^[A-Za-z0-9._-]+$/.test(cleanCode)) {
      setFormError('Plan code is required (letters, numbers, dots, underscores, or hyphens only).');
      return;
    }
    if (cleanName.length < 3) {
      setFormError('Plan name must be at least 3 characters.');
      return;
    }

    let parsedValidity: number | null = null;
    if (form.validityDays.trim() !== '') {
      const val = Number(form.validityDays.trim());
      if (!Number.isInteger(val) || val < 1 || val > 3650) {
        setFormError('Validity days must be a whole number between 1 and 3650.');
        return;
      }
      parsedValidity = val;
    }

    const customerParsed = parseNairaInputToKobo(form.customerPriceNaira, {
      required: true,
      minNaira: 50,
      fieldLabel: 'Customer price',
    });
    if (!customerParsed.ok || customerParsed.value === null) {
      setFormError(customerParsed.ok ? 'Customer price is required.' : customerParsed.error);
      return;
    }

    const resellerParsed = parseNairaInputToKobo(form.resellerPriceNaira, {
      required: false,
      minNaira: 50,
      fieldLabel: 'Reseller price',
    });
    if (!resellerParsed.ok) {
      setFormError(resellerParsed.error);
      return;
    }

    const agentParsed = parseNairaInputToKobo(form.agentPriceNaira, {
      required: false,
      minNaira: 50,
      fieldLabel: 'Agent price',
    });
    if (!agentParsed.ok) {
      setFormError(agentParsed.error);
      return;
    }

    const premiumParsed = parseNairaInputToKobo(form.premiumPriceNaira, {
      required: false,
      minNaira: 50,
      fieldLabel: 'Premium Agent price',
    });
    if (!premiumParsed.ok) {
      setFormError(premiumParsed.error);
      return;
    }

    const enterpriseParsed = parseNairaInputToKobo(form.enterprisePriceNaira, {
      required: false,
      minNaira: 50,
      fieldLabel: 'Enterprise price',
    });
    if (!enterpriseParsed.ok) {
      setFormError(enterpriseParsed.error);
      return;
    }

    const costParsed = parseNairaInputToKobo(form.providerCostNaira, {
      required: false,
      minNaira: 0,
      fieldLabel: 'Provider cost',
    });
    if (!costParsed.ok) {
      setFormError(costParsed.error);
      return;
    }

    const feeParsed = parseNairaInputToKobo(form.feeNaira || '0', {
      required: true,
      minNaira: 0,
      fieldLabel: 'Service fee',
    });
    if (!feeParsed.ok || feeParsed.value === null) {
      setFormError(feeParsed.ok ? 'Service fee must be at least ₦0.' : feeParsed.error);
      return;
    }

    const c = customerParsed.value;
    const r = resellerParsed.value;
    const a = agentParsed.value;
    const p = premiumParsed.value;
    const e = enterpriseParsed.value;

    if (r !== null && r > c) {
      setFormError('Reseller price cannot exceed the Customer price.');
      return;
    }
    if (a !== null && a > c) {
      setFormError('Agent price cannot exceed the Customer price.');
      return;
    }
    const premiumCeiling = a ?? c;
    if (p !== null && p > premiumCeiling) {
      setFormError('Tariffs must satisfy: Enterprise ≤ Premium Agent ≤ Agent ≤ Customer.');
      return;
    }
    const enterpriseCeiling = p ?? a ?? c;
    if (e !== null && e > enterpriseCeiling) {
      setFormError('Tariffs must satisfy: Enterprise ≤ Premium Agent ≤ Agent ≤ Customer.');
      return;
    }

    mutationLockRef.current = true;
    setSavingForm(true);
    setFormError('');

    try {
      const payload = {
        code: cleanCode,
        name: cleanName,
        network: form.network,
        category: form.category.trim() || null,
        allowance_label: form.allowanceLabel.trim() || null,
        validity_days: parsedValidity,
        provider: form.provider === 'none' ? null : form.provider,
        environment: form.environment === 'legacy' ? null : form.environment,
        provider_code: form.providerCode.trim() || null,
        provider_cost_kobo: costParsed.value,
        customer_price_kobo: c,
        reseller_price_kobo: r,
        agent_price_kobo: a,
        premium_price_kobo: p,
        enterprise_price_kobo: e,
        fee_kobo: feeParsed.value,
        active: form.active,
        ...(form.reason.trim() ? { reason: form.reason.trim() } : {}),
      };

      const isEdit = Boolean(editingPlan);
      const endpoint = isEdit && editingPlan
        ? LARAVEL_API_ROUTES.ADMIN.PRODUCT_DETAIL(editingPlan.id)
        : LARAVEL_API_ROUTES.ADMIN.PRODUCTS;

      const res = await mobileApiRequest<AdminCatalogMutationPayload>(endpoint, {
        method: isEdit ? 'PATCH' : 'POST',
        body: JSON.stringify(payload),
      });

      if (res.statusCode === 401) {
        await signOut();
        return;
      }

      if (!res.success || !res.data?.product) {
        const msg = res.message || `Could not ${isEdit ? 'update' : 'create'} data plan.`;
        setFormError(msg);
        mobileNotify.error(msg);
        return;
      }

      const savedProduct = res.data.product;
      setFormVisible(false);
      setEditingPlan(null);
      setActionError('');
      const okMsg =
        res.message ||
        (isEdit ? `${savedProduct.name} updated.` : `${savedProduct.name} created.`);
      setActionMessage(okMsg);
      mobileNotify.success(okMsg);
      void fetchPlans(1, 'refresh');
    } finally {
      mutationLockRef.current = false;
      setSavingForm(false);
    }
  };

  const executeStatusToggle = async (plan: AdminCatalogPlan, nextActive: boolean) => {
    if (!isLiveAdmin || mutationLockRef.current || togglingId) return;

    mutationLockRef.current = true;
    setTogglingId(plan.id);
    setActionError('');
    setActionMessage('');

    try {
      const cleanReason = statusReason.trim();
      const res = await mobileApiRequest<AdminCatalogMutationPayload>(
        LARAVEL_API_ROUTES.ADMIN.PRODUCT_STATUS(plan.id),
        {
          method: 'PATCH',
          body: JSON.stringify({
            active: nextActive,
            ...(cleanReason ? { reason: cleanReason } : {}),
          }),
        }
      );

      if (res.statusCode === 401) {
        await signOut();
        return;
      }

      if (!res.success || !res.data?.product) {
        const msg = res.message || 'Could not update data plan status.';
        setActionError(msg);
        mobileNotify.error(msg);
        return;
      }

      const updated = res.data.product;
      setPlans((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setSelected(updated);
      setStatusReason('');
      const okMsg =
        res.message || `${updated.name} ${updated.active ? 'activated' : 'deactivated'}.`;
      setActionMessage(okMsg);
      mobileNotify.success(okMsg);
      void fetchPlans(1, 'refresh');
    } finally {
      mutationLockRef.current = false;
      setTogglingId('');
    }
  };

  const confirmToggleStatus = (plan: AdminCatalogPlan) => {
    const nextActive = !plan.active;
    showConfirmDialog({
      title: nextActive ? 'Activate Data Plan' : 'Deactivate Data Plan',
      description: nextActive
        ? `Make "${plan.name}" (${plan.code}) available in eligible customer and reseller catalogs?`
        : `Hide "${plan.name}" (${plan.code}) from customer and reseller purchases immediately?`,
      confirmLabel: nextActive ? 'Activate' : 'Deactivate',
      variant: nextActive ? 'primary' : 'danger',
      onConfirm: () => void executeStatusToggle(plan, nextActive),
    });
  };

  const mtnCount = summary?.by_network?.MTN ?? 0;
  const airtelCount = summary?.by_network?.Airtel ?? 0;
  const gloCount = summary?.by_network?.Glo ?? 0;
  const nineMobileCount = summary?.by_network?.['9mobile'] ?? 0;

  return (
    <AdminSectionShell
      eyebrow="VTU Catalog"
      title="Data Plans Management"
      subtitle="Create, edit, price, activate, and deactivate Nigerian data plans."
      refreshing={refreshing}
      onRefresh={() => void fetchPlans(1, 'refresh')}
    >

      <AdminKpiGrid
        items={[
          {
            label: 'Total Plans',
            value: summary ? String(summary.total) : loading ? 'Loading...' : 'Unavailable',
            hint: isLiveAdmin ? 'Server catalog' : 'Demo catalog',
          },
          {
            label: 'Active Plans',
            value: summary ? String(summary.active) : loading ? 'Loading...' : 'Unavailable',
            hint: summary ? `${summary.inactive} inactive` : undefined,
            accent: THEME.colors.tealDark,
          },
          {
            label: 'MTN / Airtel',
            value: summary ? `${mtnCount} / ${airtelCount}` : '—',
          },
          {
            label: 'Glo / 9mobile',
            value: summary ? `${gloCount} / ${nineMobileCount}` : '—',
          },
        ]}
      />

      {isLiveAdmin ? (
        <View style={styles.actionRow}>
          <Pressable
            style={({ pressed }) => [styles.primaryBtn, styles.flexBtn, pressed && styles.pressed]}
            onPress={openCreateModal}
            accessibilityRole="button"
            accessibilityLabel="Create new data plan"
          >
            <Text style={styles.primaryBtnText}>+ Create Data Plan</Text>
          </Pressable>
          <Pressable
            style={({ pressed }) => [
              styles.secondaryBtn,
              styles.flexBtn,
              { backgroundColor: colors.surface, borderColor: colors.border },
              (syncingDataSnap || loading) && { opacity: 0.6 },
              pressed && styles.pressed,
            ]}
            disabled={syncingDataSnap || loading}
            onPress={() => {
              void (async () => {
                setSyncingDataSnap(true);
                setActionError('');
                try {
                  const res = await mobileApiRequest<unknown>(
                    LARAVEL_API_ROUTES.ADMIN.PRODUCT_SYNC_DATASNAP,
                    { method: 'POST', timeoutMs: 25000 }
                  );
                  if (res.statusCode === 401) {
                    await signOut();
                    return;
                  }
                  if (!res.success) {
                    const msg = res.message || 'DataSnap sync failed.';
                    setActionError(msg);
                    mobileNotify.error(msg);
                    return;
                  }
                  const okMsg = res.message || 'DataSnap catalogue synchronised.';
                  setActionMessage(okMsg);
                  mobileNotify.success(okMsg);
                  void fetchPlans(1, 'refresh');
                } finally {
                  setSyncingDataSnap(false);
                }
              })();
            }}
            accessibilityRole="button"
            accessibilityLabel="Sync DataSnap catalogue"
          >
            {syncingDataSnap ? (
              <ButtonLoadingContent label="Syncing..." color={colors.primary} />
            ) : (
              <Text style={[styles.secondaryBtnText, { color: colors.primary }]}>Sync DataSnap</Text>
            )}
          </Pressable>
        </View>
      ) : null}

      {actionMessage ? (
        <View style={styles.successBox} accessibilityRole="alert">
          <Text style={styles.successText}>{actionMessage}</Text>
        </View>
      ) : null}

      {actionError ? (
        <View style={styles.errorBox} accessibilityRole="alert">
          <Text style={styles.errorText}>{actionError}</Text>
        </View>
      ) : null}

      {error ? (
        <View style={styles.errorBox} accessibilityRole="alert">
          <Text style={styles.errorText}>{error}</Text>
          <View style={styles.errorActionsRow}>
            <Pressable onPress={() => void fetchPlans(1, 'replace')} hitSlop={8}>
              <Text style={styles.retryLink}>Retry</Text>
            </Pressable>
            {errorStatus === 401 ? (
              <Pressable onPress={() => void signOut()} hitSlop={8}>
                <Text style={styles.retryLink}>Sign Out</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      <AdminSearchBar
        value={search}
        onChangeText={setSearch}
        placeholder="Search plan name, code, provider code, or category..."
      />

      <AdminFilterChips
        options={['ALL', 'MTN', 'Airtel', 'Glo', '9mobile'] as const}
        selected={networkFilter}
        onSelect={setNetworkFilter}
      />

      <AdminFilterChips
        options={['ALL', 'Active', 'Inactive'] as const}
        selected={statusFilter}
        onSelect={setStatusFilter}
      />

      {loading && displayedPlans.length === 0 ? (
        <View style={styles.loader}>
          <InlineLoading size="page" label="Loading..." />
        </View>
      ) : !error && hasLoaded && displayedPlans.length === 0 ? (
        <AdminEmptyState
          title="No data plans matched"
          description="Pull down to refresh, adjust filters, or add a new data plan."
        />
      ) : (
        <View style={[styles.tableCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <View style={[styles.tableHeaderRow, { borderBottomColor: colors.border }]}>
            <Text style={[styles.tableHdrText, styles.colPlan, { color: colors.textSecondary }]}>Plan</Text>
            <Text style={[styles.tableHdrText, styles.colPrice, { color: colors.textSecondary }]}>Cust</Text>
            <Text style={[styles.tableHdrText, styles.colPrice, { color: colors.textSecondary }]}>Res</Text>
            <Text style={[styles.tableHdrText, styles.colStatus, { color: colors.textSecondary }]}>St</Text>
          </View>
          {displayedPlans.map((plan, idx) => (
            <Pressable
              key={plan.id}
              onPress={() => openQuickEdit(plan)}
              style={({ pressed }) => [
                styles.tableRow,
                idx < displayedPlans.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
                pressed && { opacity: 0.78 },
              ]}
            >
              <View style={styles.colPlan}>
                <Text style={[styles.tablePlanName, { color: colors.textPrimary }]} numberOfLines={1}>
                  {plan.name}
                </Text>
                <Text style={[styles.tablePlanSub, { color: colors.textSecondary }]} numberOfLines={1}>
                  {plan.network} · {plan.validity_label || plan.category || plan.code}
                </Text>
              </View>
              <Text style={[styles.tablePriceText, styles.colPrice, { color: colors.textPrimary }]} numberOfLines={1}>
                {formatKobo(plan.customer_price_kobo)}
              </Text>
              <Text style={[styles.tablePriceText, styles.colPrice, { color: colors.textSecondary }]} numberOfLines={1}>
                {plan.reseller_price_kobo !== null ? formatKobo(plan.reseller_price_kobo) : '—'}
              </Text>
              <View style={styles.colStatus}>
                <View
                  style={[
                    styles.statusDot,
                    { backgroundColor: plan.active ? '#16A34A' : '#94A3B8' },
                  ]}
                />
              </View>
            </Pressable>
          ))}
        </View>
      )}

      <AdminDetailModal
        visible={Boolean(quickPlan)}
        title={quickPlan?.name || 'Quick Edit Plan'}
        subtitle={quickPlan ? `${quickPlan.network} · ${quickPlan.code}` : undefined}
        onClose={() => {
          if (quickSaving) return;
          setQuickPlan(null);
          setQuickError('');
        }}
      >
        {quickPlan ? (
          <>
            {isLiveAdmin ? (
              <View style={styles.detailActionBlock}>
                <View style={styles.twoColRow}>
                  <View style={styles.twoColItem}>
                    <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Customer (₦)</Text>
                    <FintechInput
                      value={quickCust}
                      onChangeText={setQuickCust}
                      keyboardType="decimal-pad"
                      style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
                    />
                  </View>
                  <View style={styles.twoColItem}>
                    <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Reseller (₦)</Text>
                    <FintechInput
                      value={quickRes}
                      onChangeText={setQuickRes}
                      keyboardType="decimal-pad"
                      placeholder="Same as cust"
                      style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
                    />
                  </View>
                </View>

                <View style={styles.toggleRow}>
                  <Pressable
                    onPress={() => setQuickActive(true)}
                    style={[
                      styles.togglePill,
                      { borderColor: quickActive ? colors.primary : colors.border },
                      quickActive && { backgroundColor: colors.primary },
                    ]}
                  >
                    <Text style={[styles.togglePillText, { color: quickActive ? '#FFFFFF' : colors.textSecondary }]}>
                      Active
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setQuickActive(false)}
                    style={[
                      styles.togglePill,
                      { borderColor: !quickActive ? '#DC2626' : colors.border },
                      !quickActive && { backgroundColor: '#DC2626' },
                    ]}
                  >
                    <Text style={[styles.togglePillText, { color: !quickActive ? '#FFFFFF' : colors.textSecondary }]}>
                      Inactive
                    </Text>
                  </Pressable>
                </View>

                {quickError ? (
                  <View style={styles.errorBox}>
                    <Text style={styles.errorText}>{quickError}</Text>
                  </View>
                ) : null}

                <Pressable
                  style={({ pressed }) => [
                    styles.primaryBtn,
                    quickSaving && styles.disabledBtn,
                    pressed && styles.pressed,
                  ]}
                  onPress={() => void handleSaveQuickEdit()}
                  disabled={quickSaving}
                >
                  {quickSaving ? (
                    <ButtonLoadingContent label="Saving..." color="#FFFFFF" />
                  ) : (
                    <Text style={styles.primaryBtnText}>Save Changes</Text>
                  )}
                </Pressable>

                <Pressable
                  style={({ pressed }) => [
                    styles.secondaryBtn,
                    { backgroundColor: colors.surface, borderColor: colors.border },
                    pressed && styles.pressed,
                  ]}
                  onPress={() => {
                    const target = quickPlan;
                    setQuickPlan(null);
                    setSelected(target);
                    setStatusReason('');
                    setActionError('');
                  }}
                >
                  <Text style={[styles.secondaryBtnText, { color: colors.primary }]}>
                    Full Details & Advanced Edit
                  </Text>
                </Pressable>
              </View>
            ) : (
              <Text style={[styles.emptyHint, { color: colors.textSecondary }]}>
                Sign in with an active admin session to edit or toggle this plan.
              </Text>
            )}
          </>
        ) : null}
      </AdminDetailModal>

      {hasMore && pagination ? (
        <Pressable
          style={({ pressed }) => [
            styles.secondaryBtn,
            { backgroundColor: colors.surface, borderColor: colors.border },
            pressed && styles.pressed,
          ]}
          disabled={loadingMore}
          onPress={() => void fetchPlans(pagination.current_page + 1, 'append')}
        >
          {loadingMore ? (
            <ButtonLoadingContent label="Loading..." color={colors.primary} />
          ) : (
            <Text style={[styles.secondaryBtnText, { color: colors.primary }]}>
              Load more ({displayedPlans.length} of {pagination.total})
            </Text>
          )}
        </Pressable>
      ) : null}

      <AdminDetailModal
        visible={Boolean(selected)}
        title={selected?.name || 'Data Plan'}
        subtitle={selected ? `${selected.network} · ${selected.code}` : undefined}
        onClose={() => {
          setSelected(null);
          setStatusReason('');
        }}
      >
        {selected ? (
          <>
            <AdminDetailRow label="Plan Code" value={selected.code} mono />
            <AdminDetailRow label="Network" value={selected.network} />
            <AdminDetailRow label="Category" value={selected.category || '—'} />
            <AdminDetailRow label="Allowance" value={selected.allowance_label || '—'} />
            <AdminDetailRow
              label="Validity"
              value={selected.validity_label || (selected.validity_days ? `${selected.validity_days} Days` : '—')}
            />
            <AdminDetailRow
              label="Provider / Env"
              value={`${formatCatalogProviderLabel(selected.provider)} · ${selected.environment || 'Any'}`}
            />
            <AdminDetailRow label="Provider Code" value={selected.provider_code || '—'} mono />
            <AdminDetailRow label="Customer Price" value={formatKobo(selected.customer_price_kobo)} mono />
            <AdminDetailRow
              label="Reseller (Standard)"
              value={selected.reseller_price_kobo !== null ? formatKobo(selected.reseller_price_kobo) : 'Uses Customer Price'}
              mono
            />
            <AdminDetailRow
              label="Agent Price"
              value={selected.agent_price_kobo !== null ? formatKobo(selected.agent_price_kobo) : '—'}
              mono
            />
            <AdminDetailRow
              label="Premium / Enterprise"
              value={`${selected.premium_price_kobo !== null ? formatKobo(selected.premium_price_kobo) : '—'} / ${
                selected.enterprise_price_kobo !== null ? formatKobo(selected.enterprise_price_kobo) : '—'
              }`}
              mono
            />
            <AdminDetailRow
              label="Provider Cost / Fee"
              value={`${selected.provider_cost_kobo !== null ? formatKobo(selected.provider_cost_kobo) : '—'} / ${formatKobo(selected.fee_kobo)}`}
              mono
            />
            <AdminDetailRow label="Availability" value={selected.active ? 'Active' : 'Inactive'} />
            <AdminDetailRow label="Updated" value={formatAdminDate(selected.updated_at)} last />

            {isLiveAdmin ? (
              <View style={styles.detailActionBlock}>
                <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
                  Optional audit reason for status toggle
                </Text>
                <FintechInput
                  value={statusReason}
                  onChangeText={setStatusReason}
                  placeholder="e.g. Supplier route updated or tariff pause"
                  maxLength={500}
                  style={{
                    backgroundColor: colors.background,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                  }}
                />

                {actionError ? (
                  <View style={styles.errorBox}>
                    <Text style={styles.errorText}>{actionError}</Text>
                  </View>
                ) : null}

                <View style={styles.actionRow}>
                  <Pressable
                    style={({ pressed }) => [
                      styles.primaryBtn,
                      styles.flexBtn,
                      pressed && styles.pressed,
                    ]}
                    disabled={Boolean(togglingId)}
                    onPress={() => openEditModal(selected)}
                    accessibilityRole="button"
                  >
                    <Text style={styles.primaryBtnText}>Edit Plan</Text>
                  </Pressable>
                  <Pressable
                    style={({ pressed }) => [
                      selected.active ? styles.dangerBtn : styles.activateBtn,
                      styles.flexBtn,
                      togglingId === selected.id && { opacity: 0.6 },
                      pressed && styles.pressed,
                    ]}
                    disabled={Boolean(togglingId)}
                    onPress={() => confirmToggleStatus(selected)}
                    accessibilityRole="button"
                  >
                    {togglingId === selected.id ? (
                      <ButtonLoadingContent label="Loading..." />
                    ) : (
                      <Text style={styles.primaryBtnText}>
                        {selected.active ? 'Unpublish' : 'Publish Plan'}
                      </Text>
                    )}
                  </Pressable>
                </View>
              </View>
            ) : (
              <Text style={[styles.emptyHint, { color: colors.textSecondary }]}>
                Sign in with an active admin session to edit or toggle this plan.
              </Text>
            )}
          </>
        ) : null}
      </AdminDetailModal>

      <AdminDetailModal
        visible={formVisible}
        title={editingPlan ? `Edit ${editingPlan.name}` : 'Create New Data Plan'}
        subtitle={
          editingPlan
            ? `Editing ${editingPlan.code} customer & reseller pricing`
            : 'Create a new data plan in the live catalog'
        }
        onClose={() => {
          if (savingForm) return;
          setFormVisible(false);
          setEditingPlan(null);
          setFormError('');
        }}
      >
        <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Plan Code *</Text>
        <FintechInput
          value={form.code}
          onChangeText={(text) => setForm((prev) => ({ ...prev, code: text }))}
          placeholder="e.g. MTN-1GB-SME"
          autoCapitalize="characters"
          autoCorrect={false}
          style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
        />

        <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Plan Name *</Text>
        <FintechInput
          value={form.name}
          onChangeText={(text) => setForm((prev) => ({ ...prev, name: text }))}
          placeholder="e.g. MTN 1GB SME (30 Days)"
          style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
        />

        <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Network *</Text>
        <AdminFilterChips
          options={ADMIN_PLAN_NETWORKS}
          selected={form.network}
          onSelect={(network) => setForm((prev) => ({ ...prev, network }))}
        />

        <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Category</Text>
        <AdminFilterChips
          options={ADMIN_PLAN_CATEGORIES}
          selected={
            ADMIN_PLAN_CATEGORIES.includes(form.category as (typeof ADMIN_PLAN_CATEGORIES)[number])
              ? (form.category as (typeof ADMIN_PLAN_CATEGORIES)[number])
              : 'SME'
          }
          onSelect={(category) => setForm((prev) => ({ ...prev, category }))}
        />

        <View style={styles.twoColRow}>
          <View style={styles.twoColItem}>
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Allowance</Text>
            <FintechInput
              value={form.allowanceLabel}
              onChangeText={(text) => setForm((prev) => ({ ...prev, allowanceLabel: text }))}
              placeholder="e.g. 1GB"
              style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
            />
          </View>
          <View style={styles.twoColItem}>
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Validity (Days)</Text>
            <FintechInput
              value={form.validityDays}
              onChangeText={(text) => setForm((prev) => ({ ...prev, validityDays: text }))}
              placeholder="30"
              keyboardType="numeric"
              style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
            />
          </View>
        </View>

        <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Customer Price (₦) *</Text>
        <FintechInput
          value={form.customerPriceNaira}
          onChangeText={(text) => setForm((prev) => ({ ...prev, customerPriceNaira: text }))}
          placeholder="Minimum 50"
          keyboardType="numeric"
          style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
        />

        <View style={styles.twoColRow}>
          <View style={styles.twoColItem}>
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Reseller Price (₦)</Text>
            <FintechInput
              value={form.resellerPriceNaira}
              onChangeText={(text) => setForm((prev) => ({ ...prev, resellerPriceNaira: text }))}
              placeholder="Optional"
              keyboardType="numeric"
              style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
            />
          </View>
          <View style={styles.twoColItem}>
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Agent Price (₦)</Text>
            <FintechInput
              value={form.agentPriceNaira}
              onChangeText={(text) => setForm((prev) => ({ ...prev, agentPriceNaira: text }))}
              placeholder="Optional"
              keyboardType="numeric"
              style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
            />
          </View>
        </View>

        <View style={styles.twoColRow}>
          <View style={styles.twoColItem}>
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Premium Agent (₦)</Text>
            <FintechInput
              value={form.premiumPriceNaira}
              onChangeText={(text) => setForm((prev) => ({ ...prev, premiumPriceNaira: text }))}
              placeholder="Optional"
              keyboardType="numeric"
              style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
            />
          </View>
          <View style={styles.twoColItem}>
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Enterprise (₦)</Text>
            <FintechInput
              value={form.enterprisePriceNaira}
              onChangeText={(text) => setForm((prev) => ({ ...prev, enterprisePriceNaira: text }))}
              placeholder="Optional"
              keyboardType="numeric"
              style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
            />
          </View>
        </View>

        <View style={styles.twoColRow}>
          <View style={styles.twoColItem}>
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Provider Cost (₦)</Text>
            <FintechInput
              value={form.providerCostNaira}
              onChangeText={(text) => setForm((prev) => ({ ...prev, providerCostNaira: text }))}
              placeholder="Optional"
              keyboardType="numeric"
              style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
            />
          </View>
          <View style={styles.twoColItem}>
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Fee (₦)</Text>
            <FintechInput
              value={form.feeNaira}
              onChangeText={(text) => setForm((prev) => ({ ...prev, feeNaira: text }))}
              placeholder="0"
              keyboardType="numeric"
              style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
            />
          </View>
        </View>

        <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Provider Binding</Text>
        <AdminFilterChips
          options={['none', 'datasnap', 'amigo', 'vtu_ng'] as const}
          selected={form.provider}
          onSelect={(provider) => setForm((prev) => ({ ...prev, provider }))}
          formatLabel={(opt) => (opt === 'none' ? 'None' : formatCatalogProviderLabel(opt))}
        />

        <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Environment Scope</Text>
        <AdminFilterChips
          options={['legacy', 'sandbox', 'production'] as const}
          selected={form.environment}
          onSelect={(environment) => setForm((prev) => ({ ...prev, environment }))}
        />

        <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Provider Variation Code</Text>
        <FintechInput
          value={form.providerCode}
          onChangeText={(text) => setForm((prev) => ({ ...prev, providerCode: text }))}
          placeholder="Optional e.g. sbx_mtn_1gb"
          autoCapitalize="none"
          autoCorrect={false}
          style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
        />

        <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Plan Availability</Text>
        <AdminFilterChips
          options={['Active', 'Inactive'] as const}
          selected={form.active ? 'Active' : 'Inactive'}
          onSelect={(choice) => setForm((prev) => ({ ...prev, active: choice === 'Active' }))}
        />

        <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Audit Reason (Optional)</Text>
        <FintechInput
          value={form.reason}
          onChangeText={(text) => setForm((prev) => ({ ...prev, reason: text }))}
          placeholder="e.g. Updated wholesale tariff or created promo bundle"
          maxLength={500}
          style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
        />

        {formError ? (
          <View style={styles.errorBox} accessibilityRole="alert">
            <Text style={styles.errorText}>{formError}</Text>
          </View>
        ) : null}

        <Pressable
          style={({ pressed }) => [
            styles.primaryBtn,
            savingForm && { opacity: 0.6 },
            pressed && styles.pressed,
          ]}
          disabled={savingForm}
          onPress={() => void handleSavePlan()}
          accessibilityRole="button"
        >
          {savingForm ? (
            <ButtonLoadingContent label="Loading..." />
          ) : (
            <Text style={styles.primaryBtnText}>
              {editingPlan ? 'Save Plan Changes' : 'Create Data Plan'}
            </Text>
          )}
        </Pressable>
      </AdminDetailModal>
    </AdminSectionShell>
  );
}

// ---------------------------------------------------------------------------
// 9. SERVICE PROVIDERS (Live Read from VTU, Electricity, Cable TV, Education)
// ---------------------------------------------------------------------------

export function AdminServiceProvidersScreen() {
  const { user, isDemoMode, authSource } = useMobileAuth();
  const { colors } = useAppTheme();
  const [providers, setProviders] = useState<LiveServiceProvider[]>([]);
  const [vtuGateway, setVtuGateway] = useState<SuperAdminServiceProvidersPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<
    'All' | 'Airtime & Data' | 'Electricity' | 'Cable TV' | 'Education PIN'
  >('All');
  const [selected, setSelected] = useState<LiveServiceProvider | null>(null);

  const isLive = !isDemoMode && authSource === 'laravel';
  const isSuperAdmin = canAccessSuperAdminPortal(user);

  const loadProviders = useCallback(async () => {
    if (!isLive) {
      setProviders([
        { id: 'net-mtn', name: 'MTN Nigeria', category: 'Airtime & Data', code: 'mtn', status: 'Active', scope: 'Airtime & Data' },
        { id: 'net-airtel', name: 'Airtel Nigeria', category: 'Airtime & Data', code: 'airtel', status: 'Active', scope: 'Airtime & Data' },
        { id: 'elec-kedco', name: 'Kano Electricity (KEDCO)', category: 'Electricity', code: 'kedco', status: 'Active', scope: 'Kano, Katsina, Jigawa' },
        { id: 'cable-dstv', name: 'DStv Nigeria', category: 'Cable TV', code: 'dstv', status: 'Active', scope: 'Pay TV Bouquets' },
      ]);
      setVtuGateway(null);
      return;
    }

    setLoading(true);
    try {
      const [airtimeRes, elecRes, cableRes, eduRes, vtuGatewayRes] = await Promise.all([
        mobileApiRequest<unknown>('/api/v1/vtu/airtime/networks', { method: 'GET' }),
        mobileApiRequest<unknown>('/api/v1/electricity/providers', { method: 'GET' }),
        mobileApiRequest<unknown>('/api/v1/cable-tv/providers', { method: 'GET' }),
        mobileApiRequest<unknown>('/api/v1/education/providers', { method: 'GET' }),
        isSuperAdmin
          ? mobileApiRequest<SuperAdminServiceProvidersPayload>(
              LARAVEL_API_ROUTES.ADMIN.SERVICE_PROVIDERS,
              { method: 'GET' }
            )
          : Promise.resolve(null),
      ]);

      if (vtuGatewayRes?.success && vtuGatewayRes.data) {
        setVtuGateway(vtuGatewayRes.data);
      } else {
        setVtuGateway(null);
      }

      const combined: LiveServiceProvider[] = [];
      const pushList = (
        res: { success: boolean; data: unknown },
        category: LiveServiceProvider['category']
      ) => {
        if (!res.success) return;
        const rows = extractArray(res.data);
        rows.forEach((raw, idx) => {
          combined.push({
            id: `${category}-${String(raw.id ?? raw.code ?? idx)}`,
            name: String(raw.name ?? raw.title ?? raw.provider ?? raw.code ?? `${category} ${idx + 1}`),
            category,
            code: String(raw.code ?? raw.slug ?? raw.id ?? 'N/A'),
            status: raw.active === false || raw.is_active === false ? 'Suspended' : 'Active',
            scope: String(raw.coverage ?? raw.description ?? category),
          });
        });
      };

      pushList(airtimeRes, 'Airtime & Data');
      pushList(elecRes, 'Electricity');
      pushList(cableRes, 'Cable TV');
      pushList(eduRes, 'Education PIN');
      setProviders(combined);
    } finally {
      setLoading(false);
    }
  }, [isLive, isSuperAdmin]);

  useEffect(() => {
    void loadProviders();
  }, [loadProviders]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return providers.filter((sp) => {
      const matchesCat = categoryFilter === 'All' || sp.category === categoryFilter;
      const matchesQ =
        !q ||
        sp.name.toLowerCase().includes(q) ||
        sp.code.toLowerCase().includes(q) ||
        sp.scope.toLowerCase().includes(q);
      return matchesCat && matchesQ;
    });
  }, [providers, search, categoryFilter]);

  return (
    <AdminSectionShell
      eyebrow="Gateway Routing"
      title="Service Providers"
      subtitle="Live provider catalog across telecoms, electricity DisCos, cable TV, and exam boards."
      refreshing={loading}
      onRefresh={() => void loadProviders()}
    >

      <AdminKpiGrid
        items={[
          { label: 'Total Gateways', value: String(providers.length) },
          { label: 'Telecoms', value: String(providers.filter((p) => p.category === 'Airtime & Data').length) },
          { label: 'Electricity', value: String(providers.filter((p) => p.category === 'Electricity').length) },
          { label: 'Cable & Exam', value: String(providers.filter((p) => p.category === 'Cable TV' || p.category === 'Education PIN').length) },
        ]}
      />

      {isSuperAdmin && vtuGateway ? (
        <View
          style={[
            styles.itemCard,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <View style={styles.itemTopRow}>
            <View style={styles.itemTitleCol}>
              <Text style={[styles.itemTag, { color: colors.primary }]}>
                SUPER ADMIN · VTU GATEWAY CONFIG
              </Text>
              <Text style={[styles.itemTitle, { color: colors.textPrimary }]}>
                Data: {(vtuGateway.active_data_provider || vtuGateway.active_driver).toUpperCase()} · Airtime:{' '}
                {vtuGateway.active_driver.toUpperCase()}
              </Text>
              <Text style={[styles.itemSub, { color: colors.textSecondary }]}>
                Health: {vtuGateway.health_verified ? 'Verified' : 'Unverified (passive config check)'}
              </Text>
            </View>
            <StatusBadge status={vtuGateway.health_verified ? 'Active' : 'Pending'} />
          </View>
          {vtuGateway.providers.map((gp) => (
            <View
              key={gp.key}
              style={{
                marginTop: 8,
                paddingTop: 8,
                borderTopWidth: 1,
                borderTopColor: colors.border,
                gap: 3,
              }}
            >
              <View style={styles.itemTopRow}>
                <Text style={[styles.itemTitle, { color: colors.textPrimary, fontSize: 13 }]}>
                  {gp.name} ({gp.environment})
                </Text>
                <StatusBadge status={gp.configured ? (gp.is_active ? 'Active' : 'Inactive') : 'Pending'} />
              </View>
              <Text style={[styles.itemSub, { color: colors.textSecondary }]}>
                Config: {gp.configuration_status} · Services: {gp.supported_services.join(', ')}
              </Text>
              <Text style={[styles.itemSub, { color: colors.textSecondary }]}>
                {gp.supports_balance
                  ? `Live Balance: ${
                      typeof gp.balance_kobo === 'number' ? formatKobo(gp.balance_kobo) : 'Unavailable'
                    }`
                  : gp.balance_mode === 'last_known' || gp.key === 'datasnap'
                    ? typeof gp.balance_kobo === 'number'
                      ? `Last Known Balance: ${formatKobo(gp.balance_kobo)}${
                          gp.balance_source ? ` (${gp.balance_source})` : ''
                        }`
                      : 'Wallet Balance: Not Yet Available'
                    : 'Wallet Balance: Not Supported'}
              </Text>
              <Text style={[styles.itemSub, { color: colors.textSecondary }]}>
                {gp.networks
                  .map((n) => `${n.network}: ${n.airtime_products}A / ${n.data_products}D`)
                  .join(' · ')}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      <AdminSearchBar
        value={search}
        onChangeText={setSearch}
        placeholder="Search provider name, code, or region..."
      />

      <AdminFilterChips
        options={['All', 'Airtime & Data', 'Electricity', 'Cable TV', 'Education PIN'] as const}
        selected={categoryFilter}
        onSelect={setCategoryFilter}
      />

      {loading && providers.length === 0 ? (
        <View style={styles.loader}>
          <InlineLoading size="page" label="Loading..." />
        </View>
      ) : filtered.length === 0 ? (
        <AdminEmptyState
          title="No service providers found"
          description="Pull down to refresh providers or clear your filter."
        />
      ) : (
        filtered.map((sp) => (
          <Pressable
            key={sp.id}
            onPress={() => setSelected(sp)}
            style={({ pressed }) => [
              styles.itemCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
              pressed && styles.pressed,
            ]}
          >
            <View style={styles.itemTopRow}>
              <View style={styles.itemTitleCol}>
                <Text style={[styles.itemTag, { color: colors.primary }]}>{sp.category}</Text>
                <Text style={[styles.itemTitle, { color: colors.textPrimary }]}>{sp.name}</Text>
                <Text style={[styles.itemSub, { color: colors.textSecondary }]}>{sp.scope}</Text>
              </View>
              <StatusBadge status={sp.status} />
            </View>
          </Pressable>
        ))
      )}

      <AdminDetailModal
        visible={Boolean(selected)}
        title={selected?.name || 'Service Provider'}
        subtitle={selected?.category}
        onClose={() => setSelected(null)}
      >
        {selected ? (
          <>
            <AdminDetailRow label="Provider Code" value={selected.code} mono />
            <AdminDetailRow label="Category" value={selected.category} />
            <AdminDetailRow label="Coverage / Scope" value={selected.scope} />
            <AdminDetailRow label="Current State" value={selected.status} last />
          </>
        ) : null}
      </AdminDetailModal>
    </AdminSectionShell>
  );
}

// ---------------------------------------------------------------------------
// 10. PRICING & PROFIT MARGINS
// ---------------------------------------------------------------------------

export function AdminPricingMarginsScreen() {
  const { user, products, isDemoMode, authSource } = useMobileAuth();
  const { colors } = useAppTheme();
  const [plans, setPlans] = useState<LiveDataPlan[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorText, setErrorText] = useState('');
  const [providerFilter, setProviderFilter] = useState<'ALL' | 'datasnap' | 'amigo' | 'vtu_ng'>('ALL');
  const [networkFilter, setNetworkFilter] = useState<'ALL' | 'MTN' | 'AIRTEL' | 'GLO' | '9MOBILE'>('ALL');
  const [editing, setEditing] = useState<LiveDataPlan | null>(null);
  const [customerPriceInput, setCustomerPriceInput] = useState('');
  const [resellerPriceInput, setResellerPriceInput] = useState('');
  const [activeInput, setActiveInput] = useState(true);
  const [reason, setReason] = useState('');
  const [validationNotice, setValidationNotice] = useState('');

  const isLiveAdmin = !isDemoMode && authSource === 'laravel' && canAccessAdminPortal(user);

  const loadCatalog = useCallback(async () => {
    if (!isLiveAdmin) {
      setPlans(
        products.map((p) => ({
          id: p.id,
          code: p.code,
          name: p.name,
          network: (p.network || 'MTN').toUpperCase(),
          category: p.category || 'SME',
          validityLabel: p.validityLabel || '30 Days',
          provider: 'datasnap',
          providerCostKobo: null,
          customerPriceKobo: p.customerPriceKobo,
          resellerPriceKobo: p.resellerPricesKobo.Agent,
          active: p.active,
        }))
      );
      setErrorText('');
      return;
    }

    setLoading(true);
    setErrorText('');
    try {
      const params = new URLSearchParams({
        per_page: '100',
        service: 'data',
      });
      if (providerFilter !== 'ALL') {
        params.set('provider', providerFilter);
      }
      const res = await mobileApiRequest<{ items?: Record<string, unknown>[] }>(
        `${LARAVEL_API_ROUTES.ADMIN.PRODUCTS}?${params.toString()}`,
        { method: 'GET' }
      );
      if (!res.success) {
        setErrorText(res.message || 'Unable to load product pricing catalog.');
        return;
      }
      const rows = extractArray(res.data);
      setPlans(rows.map(parseRawPlan));
    } finally {
      setLoading(false);
    }
  }, [isLiveAdmin, products, providerFilter]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const filtered = useMemo(
    () =>
      plans.filter((p) => {
        const matchProvider = providerFilter === 'ALL' || p.provider === providerFilter;
        const matchNetwork = networkFilter === 'ALL' || p.network === networkFilter;
        return matchProvider && matchNetwork;
      }),
    [plans, providerFilter, networkFilter]
  );

  const openEditor = (p: LiveDataPlan) => {
    const custNgn = (p.customerPriceKobo / 100).toFixed(p.customerPriceKobo % 100 === 0 ? 0 : 2);
    const resellerNgn = (p.resellerPriceKobo / 100).toFixed(p.resellerPriceKobo % 100 === 0 ? 0 : 2);
    setEditing(p);
    setCustomerPriceInput(String(custNgn));
    setResellerPriceInput(String(resellerNgn));
    setActiveInput(p.active);
    setReason('Mobile quick price update');
    setValidationNotice('');
  };

  const handleSavePricing = async () => {
    if (!editing) return;
    const customerNgn = Number(customerPriceInput);
    const resellerNgn = Number(resellerPriceInput);
    if (!Number.isFinite(customerNgn) || customerNgn < 1 || !Number.isFinite(resellerNgn) || resellerNgn < 1) {
      setValidationNotice('Customer and reseller prices must be valid numbers of at least ₦1.');
      return;
    }
    if (resellerNgn > customerNgn) {
      setValidationNotice('Reseller price must be less than or equal to customer price.');
      return;
    }
    if (reason.trim().length < 4) {
      setValidationNotice('Provide an audit reason (at least 4 characters).');
      return;
    }
    if (!isLiveAdmin) {
      setValidationNotice('Sign in with an active admin account to save pricing changes.');
      return;
    }

    const customerPriceKobo = Math.round(customerNgn * 100);
    const resellerPriceKobo = Math.round(resellerNgn * 100);

    setSaving(true);
    setValidationNotice('');
    try {
      const res = await mobileApiRequest<{ product?: Record<string, unknown> }>(
        LARAVEL_API_ROUTES.ADMIN.PRODUCT_DETAIL(editing.id),
        {
          method: 'PATCH',
          body: JSON.stringify({
            customer_price_kobo: customerPriceKobo,
            reseller_price_kobo: resellerPriceKobo,
            active: activeInput,
            reason: reason.trim(),
          }),
        }
      );
      if (!res.success) {
        setValidationNotice(res.message || 'Could not update product pricing.');
        return;
      }

      const updated = res.data?.product ? parseRawPlan(res.data.product, 0) : null;
      setPlans((prev) =>
        prev.map((item) =>
          item.id === editing.id
            ? updated ?? {
                ...item,
                customerPriceKobo,
                resellerPriceKobo,
                active: activeInput,
              }
            : item
        )
      );
      mobileNotify.success(`${editing.name} pricing updated.`);
      setEditing(null);
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminSectionShell
      eyebrow="Margin Control"
      title="Pricing & Profit Margins"
      subtitle="Update customer and reseller prices, review provider costs, and control plan availability."
      refreshing={loading}
      onRefresh={() => void loadCatalog()}
    >
      <AdminFilterChips
        options={['ALL', 'datasnap', 'amigo', 'vtu_ng'] as const}
        selected={providerFilter}
        onSelect={setProviderFilter}
        formatLabel={(opt) => (opt === 'ALL' ? 'All Providers' : formatCatalogProviderLabel(opt))}
      />

      <AdminFilterChips
        options={['ALL', 'MTN', 'AIRTEL', 'GLO', '9MOBILE'] as const}
        selected={networkFilter}
        onSelect={setNetworkFilter}
      />

      {errorText ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{errorText}</Text>
        </View>
      ) : null}

      {loading && filtered.length === 0 ? (
        <InlineLoading label="Loading catalog pricing..." />
      ) : filtered.length === 0 ? (
        <AdminEmptyState
          title="No catalog pricing rows"
          description="Pull down to refresh plans or switch provider/network filters."
        />
      ) : (
        <View style={[styles.tableCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <View style={[styles.tableHeaderRow, { borderBottomColor: colors.border }]}>
            <Text style={[styles.tableHdrText, styles.colPlan, { color: colors.textSecondary }]}>Plan</Text>
            <Text style={[styles.tableHdrText, styles.colPrice, { color: colors.textSecondary }]}>Cust</Text>
            <Text style={[styles.tableHdrText, styles.colPrice, { color: colors.textSecondary }]}>Res</Text>
            <Text style={[styles.tableHdrText, styles.colStatus, { color: colors.textSecondary }]}>St</Text>
          </View>
          {filtered.map((plan, idx) => {
            const baselineKobo = plan.providerCostKobo ?? plan.resellerPriceKobo;
            const marginKobo = Math.max(0, plan.customerPriceKobo - baselineKobo);
            return (
              <Pressable
                key={plan.id}
                onPress={() => openEditor(plan)}
                style={({ pressed }) => [
                  styles.tableRow,
                  idx < filtered.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
                  pressed && { opacity: 0.78 },
                ]}
              >
                <View style={styles.colPlan}>
                  <Text style={[styles.tablePlanName, { color: colors.textPrimary }]} numberOfLines={1}>
                    {plan.name}
                  </Text>
                  <Text style={[styles.tablePlanSub, { color: colors.textSecondary }]} numberOfLines={1}>
                    {plan.network} · {formatCatalogProviderLabel(plan.provider)} · +{formatKobo(marginKobo)}
                  </Text>
                </View>
                <Text style={[styles.tablePriceText, styles.colPrice, { color: colors.textPrimary }]} numberOfLines={1}>
                  {formatKobo(plan.customerPriceKobo)}
                </Text>
                <Text style={[styles.tablePriceText, styles.colPrice, { color: colors.textSecondary }]} numberOfLines={1}>
                  {formatKobo(plan.resellerPriceKobo)}
                </Text>
                <View style={styles.colStatus}>
                  <View
                    style={[
                      styles.statusDot,
                      { backgroundColor: plan.active ? '#16A34A' : '#94A3B8' },
                    ]}
                  />
                </View>
              </Pressable>
            );
          })}
        </View>
      )}

      <AdminDetailModal
        visible={Boolean(editing)}
        title={`Edit Pricing — ${editing?.name || ''}`}
        subtitle={
          editing
            ? `${editing.network} · ${formatCatalogProviderLabel(editing.provider)} · ${editing.code}`
            : ''
        }
        onClose={() => setEditing(null)}
      >
        {editing ? (
          <>
            {editing.providerCostKobo !== null ? (
              <AdminDetailRow label="Provider Cost" value={formatKobo(editing.providerCostKobo)} />
            ) : null}
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Customer Price (₦)</Text>
            <FintechInput
              value={customerPriceInput}
              onChangeText={setCustomerPriceInput}
              keyboardType="numeric"
              style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
            />
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Reseller Price (₦)</Text>
            <FintechInput
              value={resellerPriceInput}
              onChangeText={setResellerPriceInput}
              keyboardType="numeric"
              style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
            />
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Availability Status</Text>
            <View style={styles.toggleRow}>
              <Pressable
                onPress={() => setActiveInput(true)}
                style={[
                  styles.togglePill,
                  { borderColor: activeInput ? colors.primary : colors.border },
                  activeInput && { backgroundColor: colors.primary },
                ]}
              >
                <Text style={[styles.togglePillText, { color: activeInput ? '#FFFFFF' : colors.textSecondary }]}>
                  Active
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setActiveInput(false)}
                style={[
                  styles.togglePill,
                  { borderColor: !activeInput ? '#DC2626' : colors.border },
                  !activeInput && { backgroundColor: '#DC2626' },
                ]}
              >
                <Text style={[styles.togglePillText, { color: !activeInput ? '#FFFFFF' : colors.textSecondary }]}>
                  Inactive
                </Text>
              </Pressable>
            </View>
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Audit Reason</Text>
            <FintechInput
              value={reason}
              onChangeText={setReason}
              placeholder="e.g. Supplier wholesale rate adjustment"
              style={{ backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
            />
            {validationNotice ? (
              <View style={styles.noticeBox}>
                <Text style={styles.noticeText}>{validationNotice}</Text>
              </View>
            ) : null}
            <Pressable
              style={({ pressed }) => [
                styles.primaryBtn,
                saving && styles.disabledBtn,
                pressed && styles.pressed,
              ]}
              onPress={() => void handleSavePricing()}
              disabled={saving}
            >
              {saving ? (
                <ButtonLoadingContent label="Saving..." color="#FFFFFF" />
              ) : (
                <Text style={styles.primaryBtnText}>Save Pricing Changes</Text>
              )}
            </Pressable>
          </>
        ) : null}
      </AdminDetailModal>
    </AdminSectionShell>
  );
}

const styles = StyleSheet.create({
  loader: {
    marginVertical: 24,
  },
  errorBox: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  errorText: {
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
    color: '#B91C1C',
  },
  itemCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 8,
  },
  itemTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 10,
  },
  itemTitleCol: {
    flex: 1,
    gap: 2,
  },
  itemTag: {
    fontFamily: THEME.fonts.bold,
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  itemTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
    fontWeight: '700',
  },
  itemSub: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
    lineHeight: 17,
  },
  itemMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  itemMetaMono: {
    fontFamily: THEME.fonts.mono,
    fontSize: 11,
    flex: 1,
  },
  itemAmount: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
    fontWeight: '700',
  },
  marginPill: {
    fontFamily: THEME.fonts.bold,
    fontSize: 11,
    fontWeight: '700',
    color: '#0F766E',
    backgroundColor: '#F0FDFA',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    overflow: 'hidden',
  },
  tierRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 4,
  },
  tierCell: {
    flex: 1,
    gap: 2,
  },
  tierLabel: {
    fontFamily: THEME.fonts.medium,
    fontSize: 11,
  },
  tierVal: {
    fontFamily: THEME.fonts.mono,
    fontSize: 13,
    fontWeight: '700',
  },
  fieldLabel: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    fontWeight: '600',
  },
  noticeBox: {
    backgroundColor: '#EAF0FF',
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
  activateBtn: {
    backgroundColor: '#0F766E',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  dangerBtn: {
    backgroundColor: '#DC2626',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  flexBtn: {
    flex: 1,
  },
  secondaryBtn: {
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  secondaryBtnText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
  },
  successBox: {
    backgroundColor: '#F0FDFA',
    borderColor: '#99F6E4',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  successText: {
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
    color: '#0F766E',
  },
  errorActionsRow: {
    flexDirection: 'row',
    gap: 14,
    marginTop: 8,
  },
  retryLink: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.electricBlue,
  },
  detailActionBlock: {
    gap: 10,
    paddingTop: 6,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
  },
  twoColRow: {
    flexDirection: 'row',
    gap: 10,
  },
  twoColItem: {
    flex: 1,
    gap: 6,
  },
  primaryBtnText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  itemRightCol: {
    alignItems: 'flex-end',
    gap: 6,
  },
  toggleRow: {
    flexDirection: 'row',
    gap: 10,
  },
  togglePill: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
  },
  togglePillText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
  },
  disabledBtn: {
    opacity: 0.65,
  },
  emptyHint: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
    lineHeight: 17,
  },
  pressed: {
    opacity: 0.84,
  },
  tableCard: {
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
  },
  tableHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  tableHdrText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 10.5,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 6,
  },
  colPlan: {
    flex: 2.1,
    minWidth: 0,
    paddingRight: 4,
  },
  colPrice: {
    flex: 1,
    textAlign: 'right',
  },
  colStatus: {
    width: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tablePlanName: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
  },
  tablePlanSub: {
    fontFamily: THEME.fonts.regular,
    fontSize: 10.5,
    marginTop: 1,
  },
  tablePriceText: {
    fontFamily: THEME.fonts.mono,
    fontSize: 11.5,
    fontWeight: '700',
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
});
