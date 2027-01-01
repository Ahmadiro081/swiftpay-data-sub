import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  ArrowRight,
  ChevronDown,
} from 'lucide-react';
import { useAppState } from '../../contexts/AppStateContext';
import { apiRequest, integrationConfig, LARAVEL_API_ROUTES } from '../../services/apiClient';
import { koboToNaira } from '../../../../shared/constants/vtu';
import type { DataPlan, NetworkId } from '../../types';
import { cn } from '../../utils/cn';
import { DS_ICON_STROKE, formatNaira } from '../../design-system';
import { NetworkMark } from '../../components/common/BrandAndNetwork';

function mapLivePublicPlans(payload: unknown): DataPlan[] {
  const root = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const inner = root.data && typeof root.data === 'object' ? (root.data as Record<string, unknown>) : root;
  const list = Array.isArray(inner.plans)
    ? inner.plans
    : Array.isArray(inner.data)
      ? inner.data
      : Array.isArray(inner)
        ? inner
        : [];
  return list
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => {
      const custNaira =
        typeof item.price_kobo === 'number'
          ? koboToNaira(item.price_kobo)
          : typeof item.total_price_kobo === 'number'
            ? koboToNaira(item.total_price_kobo)
            : typeof item.customer_price_kobo === 'number'
              ? koboToNaira(item.customer_price_kobo)
              : Number(item.customer_price_ngn ?? item.customerPrice ?? 0);
      const resNaira =
        typeof item.reseller_price_kobo === 'number'
          ? koboToNaira(item.reseller_price_kobo)
          : Number(item.reseller_price_ngn ?? custNaira);
      return {
        id: String(item.id ?? item.code ?? ''),
        network: String(item.network ?? 'MTN') as NetworkId,
        name: String(item.name ?? ''),
        category: String(item.category ?? 'SME') as DataPlan['category'],
        allowanceLabel: String(item.allowance_label ?? item.name ?? ''),
        sizeGb: Number(item.size_gb ?? 0),
        validityDays: Number(item.validity_days ?? 30),
        validityLabel: String(item.validity_label ?? item.validity ?? '30 Days'),
        description: String(item.description ?? ''),
        customerPrice: custNaira,
        resellerPrices: {
          Standard: resNaira,
          Agent: resNaira,
          'Premium Agent': resNaira,
          Enterprise: resNaira,
        },
        active: item.is_active !== false && item.active !== false,
      };
    });
}

function extractShortSize(name: string, allowanceLabel?: string): string {
  const source = allowanceLabel && /\d/.test(allowanceLabel) ? allowanceLabel : name;
  const match = source.match(/(\d+(?:\.\d+)?\s*(?:MB|GB|TB))/i);
  return match ? match[1].replace(/\s+/g, '').toUpperCase() : name;
}

const NETWORKS: NetworkId[] = ['MTN', 'Airtel', 'Glo', '9mobile'];

const HOW_IT_WORKS = [
  {
    step: '1',
    title: 'Fund wallet',
    description: 'Transfer to your dedicated virtual bank account to credit your wallet automatically.',
  },
  {
    step: '2',
    title: 'Choose plan',
    description: 'Pick your network and data bundle, airtime amount, or utility bill from live pricing.',
  },
  {
    step: '3',
    title: 'Instant delivery',
    description: 'Confirm with your 4-digit PIN and receive automated fulfillment with a receipt.',
  },
] as const;

const FAQS = [
  {
    question: 'How do I fund my wallet?',
    answer:
      'After signing in, open Fund Wallet to view your dedicated virtual bank account number. Transfers to that account are verified and credited to your wallet balance.',
  },
  {
    question: 'How fast is data and airtime delivery?',
    answer:
      'Orders are submitted immediately to our telecom fulfillment providers upon PIN confirmation, with real-time status updates and receipts in your transaction history.',
  },
  {
    question: 'Which networks are supported?',
    answer:
      'We support MTN, Airtel, Glo, and 9mobile for data bundles and airtime, alongside Nigerian electricity DisCos, cable TV providers, and WAEC/NECO exam PINs.',
  },
  {
    question: 'How do I get reseller pricing?',
    answer:
      'Create a standard account and contact support or request an agent upgrade to unlock wholesale reseller rates and API documentation.',
  },
] as const;

export function HomePage() {
  const { state, currentUser } = useAppState();
  const location = useLocation();
  const isLiveConfigured = integrationConfig.laravelApiConfigured;

  const [selectedPricingNet, setSelectedPricingNet] = useState<NetworkId>('MTN');
  const [checkerPlanId, setCheckerPlanId] = useState<string>('');
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [liveDataPlans, setLiveDataPlans] = useState<DataPlan[]>([]);
  const [loadingLivePlans, setLoadingLivePlans] = useState(isLiveConfigured);

  useEffect(() => {
    if (!isLiveConfigured) return;
    let active = true;
    void (async () => {
      try {
        const res = await apiRequest<unknown>(LARAVEL_API_ROUTES.VTU.DATA_PLANS, { method: 'GET' });
        if (!active) return;
        if (res.ok && res.data) {
          setLiveDataPlans(mapLivePublicPlans(res.data));
        }
      } finally {
        if (active) setLoadingLivePlans(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [isLiveConfigured]);

  useEffect(() => {
    if (location.hash === '#faq') {
      const el = document.getElementById('faq');
      if (el) {
        setTimeout(() => el.scrollIntoView({ behavior: 'smooth' }), 80);
      }
    }
  }, [location.hash]);

  const catalogPlans = isLiveConfigured ? liveDataPlans : state.dataPlans;
  const networkPlans = catalogPlans.filter((p) => p.active && p.network === selectedPricingNet);
  const popularPlans = networkPlans.slice(0, 6);
  const selectedCheckerPlan =
    networkPlans.find((p) => p.id === checkerPlanId) ?? networkPlans[0] ?? null;

  return (
    <div className="bg-[#F6F8FF] text-[#111827] font-sans">
      {/* 1. HERO + PRICE CHECKER */}
      <section className="bg-[#F6F8FF] border-b border-[#E5E7EB]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
            <div className="lg:col-span-7 space-y-5">
              <h1 className="text-[34px] sm:text-[48px] font-bold text-[#071633] tracking-tight leading-[1.15]">
                Fast, Secure &amp; Reliable Digital Services in Nigeria.
              </h1>
              <p className="text-[15px] text-[#6B7280] leading-[1.5] max-w-2xl">
                Buy MTN, Airtel, Glo, and 9mobile data bundles, recharge airtime, pay electricity
                and cable TV bills, and purchase exam PINs from one SwiftPay wallet.
              </p>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
                <Link
                  to={currentUser ? '/dashboard' : '/register'}
                  className="inline-flex items-center justify-center gap-2 h-12 px-6 rounded-[14px] bg-[#0B3CFF] hover:bg-[#0930CC] text-white text-[15px] font-semibold transition-colors"
                >
                  <span>{currentUser ? 'Open Dashboard' : 'Create Account'}</span>
                  <ArrowRight className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
                </Link>
                <Link
                  to="/pricing"
                  className="inline-flex items-center justify-center h-12 px-6 rounded-[14px] border border-[#D1D5DB] bg-white hover:bg-[#EAF0FF] text-[#071633] text-[15px] font-semibold transition-colors"
                >
                  View Plans
                </Link>
              </div>
            </div>

            {/* Price Checker Card (uses live public API or existing demo catalog) */}
            <div className="lg:col-span-5">
              <div className="rounded-[20px] border border-[#E5E7EB] bg-white p-5 space-y-4">
                <div>
                  <h2 className="text-[16px] font-semibold text-[#071633]">Quick Price Checker</h2>
                  <p className="text-[12px] text-[#6B7280] mt-0.5">
                    Check current data rates by network.
                  </p>
                </div>

                <div className="grid grid-cols-4 gap-2">
                  {NETWORKS.map((net) => {
                    const active = selectedPricingNet === net;
                    return (
                      <button
                        key={net}
                        type="button"
                        onClick={() => {
                          setSelectedPricingNet(net);
                          setCheckerPlanId('');
                        }}
                        className={cn(
                          'relative flex flex-col items-center justify-center gap-1 rounded-[14px] border py-2 px-1 transition-colors cursor-pointer',
                          active
                            ? 'border-[#0B3CFF] bg-[#EAF0FF]'
                            : 'border-[#E5E7EB] bg-white hover:border-[#D1D5DB]'
                        )}
                      >
                        {active && (
                          <span
                            className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-[#00C2FF]"
                            aria-hidden="true"
                          />
                        )}
                        <NetworkMark network={net} size="sm" />
                        <span className="text-[12px] font-medium text-[#111827]">{net}</span>
                      </button>
                    );
                  })}
                </div>

                {loadingLivePlans ? (
                  <p className="text-[13px] text-[#6B7280] py-4 text-center">Loading plans...</p>
                ) : networkPlans.length === 0 ? (
                  <p className="text-[13px] text-[#6B7280] py-4 text-center">
                    No active {selectedPricingNet} plans available.
                  </p>
                ) : (
                  <div className="space-y-3">
                    <div>
                      <label
                        htmlFor="hero-price-plan"
                        className="block text-[13px] font-medium text-[#111827] mb-1.5"
                      >
                        Data Plan
                      </label>
                      <select
                        id="hero-price-plan"
                        value={selectedCheckerPlan?.id ?? ''}
                        onChange={(e) => setCheckerPlanId(e.target.value)}
                        className="w-full h-12 rounded-[14px] border border-[#D1D5DB] bg-white px-3.5 text-[16px] text-[#111827] focus:outline-none focus:border-[#0B3CFF] focus:ring-2 focus:ring-[#0B3CFF]/15"
                      >
                        {networkPlans.slice(0, 12).map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.validityLabel})
                          </option>
                        ))}
                      </select>
                    </div>

                    {selectedCheckerPlan && (
                      <div className="rounded-[14px] bg-[#F6F8FF] border border-[#E5E7EB] p-3.5 flex items-center justify-between gap-3">
                        <div>
                          <p className="text-[12px] text-[#6B7280]">
                            {selectedCheckerPlan.network} · {selectedCheckerPlan.validityLabel}
                          </p>
                          <p className="text-[18px] font-bold text-[#071633]">
                            {extractShortSize(selectedCheckerPlan.name, selectedCheckerPlan.allowanceLabel)}
                          </p>
                        </div>
                        <p className="text-[22px] font-bold tabular-nums text-[#0B3CFF]">
                          {formatNaira(selectedCheckerPlan.customerPrice)}
                        </p>
                      </div>
                    )}

                    <Link
                      to={currentUser ? '/dashboard/buy-data' : '/register'}
                      className="w-full inline-flex items-center justify-center h-12 rounded-[14px] bg-[#0B3CFF] hover:bg-[#0930CC] text-white text-[15px] font-semibold transition-colors"
                    >
                      {currentUser ? 'Buy Now' : 'Get Started'}
                    </Link>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 2. NETWORK STRIP */}
      <section className="bg-white border-b border-[#E5E7EB]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="text-[13px] font-medium text-[#6B7280]">Supported Nigerian Networks</p>
            <div className="flex flex-wrap items-center gap-6">
              {NETWORKS.map((net) => (
                <div key={net} className="inline-flex items-center gap-2">
                  <NetworkMark network={net} size="md" />
                  <span className="text-[14px] font-semibold text-[#071633]">{net}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 3. POPULAR PLANS */}
      <section className="bg-[#F6F8FF] py-14 sm:py-16 border-b border-[#E5E7EB]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
            <div>
              <h2 className="text-[22px] leading-[1.2] font-semibold text-[#071633]">
                Popular Data Plans
              </h2>
              <p className="mt-1.5 text-[15px] text-[#6B7280]">
                Transparent retail rates across MTN, Airtel, Glo, and 9mobile.
              </p>
            </div>
            <div className="inline-flex flex-wrap items-center p-1 rounded-[14px] bg-white border border-[#E5E7EB] gap-1 self-start">
              {NETWORKS.map((net) => (
                <button
                  key={net}
                  type="button"
                  onClick={() => {
                    setSelectedPricingNet(net);
                    setCheckerPlanId('');
                  }}
                  className={cn(
                    'px-3.5 py-2 text-[13px] font-semibold rounded-[10px] transition-colors cursor-pointer',
                    selectedPricingNet === net
                      ? 'bg-[#0B3CFF] text-white'
                      : 'text-[#6B7280] hover:text-[#111827]'
                  )}
                >
                  {net}
                </button>
              ))}
            </div>
          </div>

          {loadingLivePlans ? (
            <div className="rounded-[20px] bg-white border border-[#E5E7EB] p-8 text-center text-[15px] text-[#6B7280]">
              Loading data plans...
            </div>
          ) : popularPlans.length === 0 ? (
            <div className="rounded-[20px] bg-white border border-[#E5E7EB] p-8 text-center text-[15px] text-[#6B7280]">
              No active {selectedPricingNet} plans available right now.
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
              {popularPlans.map((plan) => (
                <div
                  key={plan.id}
                  className="rounded-[20px] bg-white border border-[#E5E7EB] p-4 flex flex-col justify-between gap-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-medium text-[#0B3CFF]">{plan.network}</span>
                    <span className="text-[12px] text-[#6B7280]">{plan.validityLabel}</span>
                  </div>
                  <p className="text-[18px] font-bold text-[#071633]">
                    {extractShortSize(plan.name, plan.allowanceLabel)}
                  </p>
                  <p className="text-[15px] font-semibold tabular-nums text-[#111827]">
                    {formatNaira(plan.customerPrice)}
                  </p>
                </div>
              ))}
            </div>
          )}

          <div className="mt-5 flex justify-end">
            <Link
              to="/pricing"
              className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-[#0B3CFF] hover:text-[#0930CC]"
            >
              <span>View all plans</span>
              <ArrowRight className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
            </Link>
          </div>
        </div>
      </section>

      {/* 4. HOW IT WORKS (3 STEPS ONLY) */}
      <section className="bg-white py-14 sm:py-16 border-b border-[#E5E7EB]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl mb-8">
            <h2 className="text-[22px] leading-[1.2] font-semibold text-[#071633]">
              How it works
            </h2>
            <p className="mt-2 text-[15px] text-[#6B7280]">
              Three steps from funding to instant delivery.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {HOW_IT_WORKS.map((item) => (
              <div
                key={item.step}
                className="bg-[#F6F8FF] border border-[#E5E7EB] rounded-[20px] p-5 space-y-2.5"
              >
                <div className="inline-flex items-center justify-center h-8 w-8 rounded-full bg-[#071633] text-white text-[13px] font-semibold tabular-nums">
                  {item.step}
                </div>
                <h3 className="text-[16px] font-semibold text-[#071633]">{item.title}</h3>
                <p className="text-[15px] text-[#6B7280] leading-[1.5]">{item.description}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 5. RESELLER SECTION (ONE CTA, NO STOCK IMAGE) */}
      <section className="bg-[#F6F8FF] py-14 sm:py-16 border-b border-[#E5E7EB]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="bg-[#071633] text-white rounded-[20px] p-6 sm:p-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="max-w-2xl space-y-2.5">
              <h2 className="text-[22px] leading-[1.2] font-semibold text-white">
                Reseller &amp; API Access
              </h2>
              <p className="text-[15px] text-[#CBD5E1] leading-[1.5]">
                Sell data and airtime to your customers with wholesale pricing tiers, margin
                tracking, and REST API integration for automated fulfillment.
              </p>
            </div>
            <Link
              to="/register"
              className="inline-flex items-center justify-center gap-2 h-12 px-6 rounded-[14px] bg-[#00C2FF] hover:bg-[#00A8E0] text-[#071633] text-[15px] font-semibold transition-colors shrink-0"
            >
              <span>Become a Reseller</span>
              <ArrowRight className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
            </Link>
          </div>
        </div>
      </section>

      {/* 6. FAQ (EXISTING QUESTIONS, ACCORDION) */}
      <section id="faq" className="bg-white py-14 sm:py-16">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="mb-8">
            <h2 className="text-[22px] leading-[1.2] font-semibold text-[#071633]">
              Frequently Asked Questions
            </h2>
            <p className="mt-2 text-[15px] text-[#6B7280]">
              Answers to common questions about funding, delivery, and reseller access.
            </p>
          </div>
          <div className="divide-y divide-[#E5E7EB] border-y border-[#E5E7EB]">
            {FAQS.map((faq, index) => {
              const isOpen = openFaq === index;
              return (
                <div key={faq.question}>
                  <button
                    type="button"
                    onClick={() => setOpenFaq(isOpen ? null : index)}
                    className="w-full py-4 flex items-center justify-between gap-4 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B3CFF] rounded-[8px]"
                    aria-expanded={isOpen}
                  >
                    <span className="text-[16px] font-semibold text-[#111827]">{faq.question}</span>
                    <ChevronDown
                      className={cn(
                        'h-5 w-5 text-[#6B7280] shrink-0 transition-transform duration-150',
                        isOpen && 'rotate-180 text-[#0B3CFF]'
                      )}
                      strokeWidth={DS_ICON_STROKE}
                    />
                  </button>
                  {isOpen && (
                    <p className="pb-4 text-[15px] text-[#6B7280] leading-[1.5] pr-8">
                      {faq.answer}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}
