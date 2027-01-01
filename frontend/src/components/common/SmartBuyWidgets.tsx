import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { RotateCcw, Search, Star, X } from 'lucide-react';
import type { DataPlan, NetworkId } from '../../types';
import { cn } from '../../utils/cn';
import { formatNaira } from '../../utils/formatters';
import {
  findBestMatchingPlans,
  setOneTimePhonePrefill,
  type FavoritePlanRef,
  type PlanValidityBucket,
  type RepeatablePurchase,
} from '../../utils/smartBuy';
import { NetworkMark } from './BrandAndNetwork';
import { Card, DS_ICON_STROKE } from '../../design-system';

const BUDGET_PRESETS = [300, 500, 1000, 2000] as const;

function extractShortSize(plan: DataPlan): string {
  const source = plan.allowanceLabel && /\d/.test(plan.allowanceLabel) ? plan.allowanceLabel : plan.name;
  const match = source.match(/(\d+(?:\.\d+)?\s*(?:MB|GB|TB))/i);
  return match ? match[1].replace(/\s+/g, '').toUpperCase() : plan.name.slice(0, 14);
}

export function PlanFinderCard({
  plans,
  availableNetworks,
  favorites,
  onToggleFavorite,
  onSelectPlan,
  buyBasePath = '/dashboard/buy-data',
}: {
  plans: DataPlan[];
  availableNetworks: NetworkId[];
  favorites: FavoritePlanRef[];
  onToggleFavorite: (planId: string, network: NetworkId) => void;
  onSelectPlan?: (plan: DataPlan) => void;
  buyBasePath?: string;
}) {
  const [network, setNetwork] = useState<NetworkId>(availableNetworks[0] || 'MTN');
  const [budget, setBudget] = useState<number | null>(1000);
  const [customBudget, setCustomBudget] = useState<string>('');
  const [validity, setValidity] = useState<PlanValidityBucket>('all');

  const activeNetwork = availableNetworks.includes(network)
    ? network
    : availableNetworks[0] || 'MTN';

  const hasValidValidityData = useMemo(
    () => plans.some((p) => p.active && Number.isFinite(p.validityDays) && p.validityDays > 0),
    [plans]
  );

  const effectiveBudget = useMemo(() => {
    if (customBudget.trim() !== '') {
      const parsed = Number(customBudget);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    }
    return budget;
  }, [budget, customBudget]);

  const matches = useMemo(
    () =>
      findBestMatchingPlans(plans, {
        network: activeNetwork,
        maxBudget: effectiveBudget,
        validity: hasValidValidityData ? validity : 'all',
      }),
    [plans, activeNetwork, effectiveBudget, validity, hasValidValidityData]
  );

  if (plans.length === 0) return null;

  return (
    <Card className="p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="h-8 w-8 rounded-[10px] bg-[#EAF0FF] text-[#0B3CFF] flex items-center justify-center shrink-0">
            <Search className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
          </span>
          <h2 className="font-sans text-[16px] font-semibold text-[#0A1633]">Find your plan</h2>
        </div>

        {/* Network pills */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {availableNetworks.map((net) => {
            const active = activeNetwork === net;
            return (
              <button
                key={net}
                type="button"
                onClick={() => setNetwork(net)}
                className={cn(
                  'px-2.5 py-1 rounded-full text-[12px] font-semibold border transition-colors cursor-pointer',
                  active
                    ? 'border-[#0B3CFF] bg-[#EAF0FF] text-[#0B3CFF]'
                    : 'border-[#E2E8F0] bg-white text-[#64748B] hover:text-[#0A1633]'
                )}
              >
                {net}
              </button>
            );
          })}
        </div>
      </div>

      {/* Budget chips + Custom amount */}
      <div className="flex flex-wrap items-center gap-2">
        {BUDGET_PRESETS.map((amt) => {
          const active = customBudget.trim() === '' && budget === amt;
          return (
            <button
              key={amt}
              type="button"
              onClick={() => {
                setCustomBudget('');
                setBudget(amt);
              }}
              className={cn(
                'h-9 px-3 rounded-[12px] border text-[13px] font-semibold tabular-nums transition-colors cursor-pointer',
                active
                  ? 'border-[#0B3CFF] bg-[#0B3CFF] text-white'
                  : 'border-[#E2E8F0] bg-white text-[#0A1633] hover:border-[#0B3CFF]/50'
              )}
            >
              ₦{amt.toLocaleString()}
            </button>
          );
        })}
        <input
          type="number"
          min={50}
          placeholder="Custom ₦"
          value={customBudget}
          aria-label="Custom budget in Naira"
          onChange={(e) => setCustomBudget(e.target.value)}
          className="h-9 w-28 rounded-[12px] border border-[#E2E8F0] bg-white px-3 text-[13px] tabular-nums text-[#0A1633] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#0B3CFF] focus:ring-2 focus:ring-[#EAF0FF]"
        />
      </div>

      {/* Validity chips (shown only when validityDays data exists) */}
      {hasValidValidityData && (
        <div className="flex items-center gap-1.5 flex-wrap">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'daily', label: 'Daily' },
              { id: 'weekly', label: 'Weekly' },
              { id: 'monthly', label: 'Monthly' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setValidity(item.id)}
              className={cn(
                'px-3 py-1 rounded-full text-[12px] font-semibold transition-colors cursor-pointer',
                validity === item.id
                  ? 'bg-[#071633] text-white'
                  : 'bg-[#F6F8FF] text-[#64748B] hover:text-[#0A1633]'
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      {/* Results (max 3) */}
      {matches.length === 0 ? (
        <div className="rounded-[14px] border border-dashed border-[#CBD5E1] bg-[#F6F8FF] p-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[13px] font-medium text-[#64748B]">No plan under this budget</p>
          <button
            type="button"
            onClick={() => {
              setBudget(null);
              setCustomBudget('');
              setValidity('all');
            }}
            className="text-[13px] font-semibold text-[#0B3CFF] hover:underline cursor-pointer"
          >
            Clear filter
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {matches.map((plan, idx) => {
            const isFav = favorites.some((f) => f.planId === plan.id);
            const sizeLabel = extractShortSize(plan);
            const targetUrl = `${buyBasePath}?network=${encodeURIComponent(plan.network)}&plan=${encodeURIComponent(plan.id)}`;

            const cardInner = (
              <div
                className={cn(
                  'relative rounded-[16px] border p-3.5 transition-colors flex flex-col justify-between gap-2 h-full',
                  idx === 0
                    ? 'border-[#0B3CFF] bg-[#EAF0FF]/60'
                    : 'border-[#E2E8F0] bg-white hover:border-[#0B3CFF]/60'
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <NetworkMark network={plan.network} size="sm" />
                    <span className="text-[12px] font-semibold text-[#64748B] truncate">
                      {plan.network}
                    </span>
                  </div>
                  <button
                    type="button"
                    aria-label={isFav ? 'Remove from favorites' : 'Save to favorites'}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onToggleFavorite(plan.id, plan.network);
                    }}
                    className="h-7 w-7 rounded-full flex items-center justify-center text-[#64748B] hover:text-[#0B3CFF] cursor-pointer shrink-0"
                  >
                    <Star
                      className={cn('h-4 w-4', isFav && 'fill-[#00C2FF] text-[#0B3CFF]')}
                      strokeWidth={DS_ICON_STROKE}
                    />
                  </button>
                </div>

                <div>
                  {idx === 0 && (
                    <span className="inline-flex items-center rounded-full bg-[#00C2FF] text-[#071633] px-2 py-0.5 text-[11px] font-bold mb-1">
                      Best match
                    </span>
                  )}
                  <p className="font-sans text-[18px] font-bold text-[#0A1633] leading-tight">
                    {sizeLabel}
                  </p>
                  <p className="text-[12px] text-[#64748B] mt-0.5 truncate">{plan.validityLabel}</p>
                </div>

                <p className="font-sans text-[15px] font-semibold tabular-nums text-[#0B3CFF]">
                  {formatNaira(plan.customerPrice)}
                </p>
              </div>
            );

            if (onSelectPlan) {
              return (
                <button
                  key={plan.id}
                  type="button"
                  onClick={() => onSelectPlan(plan)}
                  className="text-left cursor-pointer"
                >
                  {cardInner}
                </button>
              );
            }

            return (
              <Link key={plan.id} to={targetUrl} className="block">
                {cardInner}
              </Link>
            );
          })}
        </div>
      )}
    </Card>
  );
}

export function RepeatLastPurchaseCard({
  item,
  basePrefix = '/dashboard',
}: {
  item: RepeatablePurchase | null;
  basePrefix?: string;
}) {
  if (!item) return null;

  const targetUrl =
    item.service === 'Data'
      ? `${basePrefix}/buy-data?network=${encodeURIComponent(item.network)}${
          item.planName ? `&planName=${encodeURIComponent(item.planName)}` : ''
        }`
      : `${basePrefix}/buy-airtime?network=${encodeURIComponent(item.network)}&amount=${encodeURIComponent(String(Math.round(item.amount)))}`;

  return (
    <Card className="p-5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="h-8 w-8 rounded-[10px] bg-[#EAF0FF] text-[#0B3CFF] flex items-center justify-center shrink-0">
            <RotateCcw className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
          </span>
          <h2 className="font-sans text-[16px] font-semibold text-[#0A1633]">Buy again</h2>
        </div>
        <NetworkMark network={item.network} size="sm" />
      </div>

      <div className="space-y-1">
        <p className="font-sans text-[15px] font-semibold text-[#0A1633] truncate">{item.label}</p>
        <p className="text-[13px] tabular-nums text-[#64748B]">
          {item.maskedPhone} · <strong className="text-[#0A1633]">{formatNaira(item.amount)}</strong>
        </p>
      </div>

      <Link
        to={targetUrl}
        onClick={() => setOneTimePhonePrefill(item.phone)}
        className="w-full h-11 rounded-[14px] bg-[#0B3CFF] hover:bg-[#0930CC] text-white text-[14px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
      >
        <RotateCcw className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
        <span>Repeat</span>
      </Link>
    </Card>
  );
}

export function FavoritePlansStrip({
  favorites,
  plans,
  onRemove,
  onSelectPlan,
  buyBasePath = '/dashboard/buy-data',
}: {
  favorites: FavoritePlanRef[];
  plans: DataPlan[];
  onRemove: (planId: string) => void;
  onSelectPlan?: (plan: DataPlan) => void;
  buyBasePath?: string;
}) {
  // Always resolve against current live/catalog plans; auto-hide missing plans & never show stale prices
  const resolved = useMemo(() => {
    const planMap = new Map(plans.filter((p) => p.active).map((p) => [p.id, p]));
    const list: DataPlan[] = [];
    for (const fav of favorites) {
      const found = planMap.get(fav.planId);
      if (found) {
        list.push(found);
        if (list.length >= 4) break;
      }
    }
    return list;
  }, [favorites, plans]);

  if (resolved.length === 0) return null;

  return (
    <Card className="p-5 space-y-3">
      <div className="flex items-center gap-2">
        <span className="h-8 w-8 rounded-[10px] bg-[#EAF0FF] text-[#0B3CFF] flex items-center justify-center shrink-0">
          <Star className="h-4 w-4 fill-[#00C2FF] text-[#0B3CFF]" strokeWidth={DS_ICON_STROKE} />
        </span>
        <h2 className="font-sans text-[16px] font-semibold text-[#0A1633]">Favorite plans</h2>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {resolved.map((plan) => {
          const sizeLabel = extractShortSize(plan);
          const targetUrl = `${buyBasePath}?network=${encodeURIComponent(plan.network)}&plan=${encodeURIComponent(plan.id)}`;
          const inner = (
            <div className="rounded-[14px] border border-[#E2E8F0] bg-[#F6F8FF] hover:border-[#0B3CFF] p-3 flex items-center justify-between gap-2 transition-colors">
              <div className="min-w-0">
                <p className="text-[12px] font-semibold text-[#64748B] truncate">
                  {plan.network} · {plan.validityLabel}
                </p>
                <p className="text-[15px] font-bold text-[#0A1633] truncate">
                  {sizeLabel} ·{' '}
                  <span className="tabular-nums text-[#0B3CFF]">{formatNaira(plan.customerPrice)}</span>
                </p>
              </div>
              <button
                type="button"
                aria-label={`Remove ${plan.name} from favorites`}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onRemove(plan.id);
                }}
                className="h-7 w-7 rounded-full hover:bg-white flex items-center justify-center text-[#64748B] hover:text-[#DC2626] shrink-0 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );

          if (onSelectPlan) {
            return (
              <button
                key={plan.id}
                type="button"
                onClick={() => onSelectPlan(plan)}
                className="text-left cursor-pointer"
              >
                {inner}
              </button>
            );
          }

          return (
            <Link key={plan.id} to={targetUrl} className="block">
              {inner}
            </Link>
          );
        })}
      </div>
    </Card>
  );
}
