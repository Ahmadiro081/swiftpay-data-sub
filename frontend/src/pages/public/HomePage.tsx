import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Code2,
  GraduationCap,
  Headphones,
  ShieldCheck,
  Smartphone,
  Wallet,
  Wifi,
  Zap,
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

const SERVICES = [
  {
    icon: Wifi,
    title: 'Mobile Data',
    description: 'SME, Corporate Gifting, and Direct data bundles across MTN, Airtel, Glo, and 9mobile.',
    to: '/services',
  },
  {
    icon: Smartphone,
    title: 'Airtime Top-Up',
    description: 'Instant VTU airtime recharge for all Nigerian mobile networks.',
    to: '/services',
  },
  {
    icon: Zap,
    title: 'Bill Payments & Exam PINs',
    description: 'Electricity tokens, cable TV renewals (DStv, GOtv, Startimes), and WAEC/NECO PINs.',
    to: '/services',
  },
  {
    icon: Code2,
    title: 'Reseller & API',
    description: 'Wholesale pricing tiers and REST API access for agents and partner platforms.',
    to: '/register',
  },
] as const;

const HOW_IT_WORKS = [
  {
    step: '1',
    title: 'Create account',
    description: 'Register with your name, email, and Nigerian phone number in under two minutes.',
  },
  {
    step: '2',
    title: 'Fund wallet',
    description: 'Transfer to your dedicated virtual bank account to credit your wallet.',
  },
  {
    step: '3',
    title: 'Buy data or airtime',
    description: 'Select a network and plan, confirm with your 4-digit PIN, and receive instant delivery.',
  },
] as const;

const WHY_CHOOSE = [
  {
    icon: Zap,
    title: 'Instant delivery',
    description: 'Automated VTU fulfillment sends data, airtime, and utility tokens directly after confirmation.',
  },
  {
    icon: Wallet,
    title: 'Wallet funding',
    description: 'Dedicated virtual bank account deposits credit your wallet automatically with clear ledger tracking.',
  },
  {
    icon: ShieldCheck,
    title: 'Reseller pricing',
    description: 'Approved reseller accounts access wholesale data tariffs and transaction margin visibility.',
  },
  {
    icon: Headphones,
    title: 'Dedicated support',
    description: 'In-app support tickets and direct support channels to resolve transaction queries.',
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
  const previewPlans = catalogPlans
    .filter((p) => p.active && p.network === selectedPricingNet)
    .slice(0, 6);

  return (
    <div className="bg-white text-[#111827] font-sans">
      {/* HERO */}
      <section className="bg-white border-b border-[#E5E7EB]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
            <div className="lg:col-span-7 space-y-6">
              <h1 className="text-3xl sm:text-5xl font-bold text-[#0B1F4A] tracking-tight leading-[1.15]">
                Fast, reliable data bundles, airtime, and bill payments in Nigeria.
              </h1>
              <p className="text-base sm:text-lg text-[#6B7280] leading-relaxed max-w-2xl">
                SWIFTPAY DATA SUB lets individuals and resellers buy MTN, Airtel, Glo, and 9mobile
                data, recharge airtime, pay electricity and cable bills, and purchase exam PINs from
                one wallet.
              </p>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
                <Link
                  to={currentUser ? '/dashboard' : '/register'}
                  className="inline-flex items-center justify-center gap-2 h-12 px-6 rounded-[12px] bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold transition-colors"
                >
                  <span>{currentUser ? 'Open Dashboard' : 'Create Account'}</span>
                  <ArrowRight className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
                </Link>
                <Link
                  to="/pricing"
                  className="inline-flex items-center justify-center h-12 px-6 rounded-[12px] border border-[#D1D5DB] bg-white hover:bg-[#F8FAFC] text-[#111827] text-sm font-semibold transition-colors"
                >
                  View Pricing
                </Link>
              </div>
              <div className="pt-2 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-medium text-[#6B7280]">
                <span className="inline-flex items-center gap-1.5">
                  <Wifi className="h-4 w-4 text-[#2563EB]" strokeWidth={DS_ICON_STROKE} />
                  Data Bundles
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Smartphone className="h-4 w-4 text-[#2563EB]" strokeWidth={DS_ICON_STROKE} />
                  Airtime Top-Up
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Zap className="h-4 w-4 text-[#2563EB]" strokeWidth={DS_ICON_STROKE} />
                  Utility Bills
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <GraduationCap className="h-4 w-4 text-[#2563EB]" strokeWidth={DS_ICON_STROKE} />
                  Exam PINs
                </span>
              </div>
            </div>

            <div className="lg:col-span-5">
              <div className="rounded-[16px] border border-[#E5E7EB] overflow-hidden bg-[#F8FAFC] aspect-[4/3]">
                <img
                  src="/images/hero-hausa-woman.jpg"
                  alt="SWIFTPAY DATA SUB customer using mobile data services"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SERVICES */}
      <section id="services" className="bg-[#F8FAFC] py-14 sm:py-16 border-b border-[#E5E7EB]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl mb-8">
            <h2 className="text-2xl sm:text-3xl font-bold text-[#0B1F4A] tracking-tight">
              Services
            </h2>
            <p className="mt-2 text-sm sm:text-base text-[#6B7280]">
              Everything you need for daily connectivity and utility payments.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {SERVICES.map((service) => {
              const Icon = service.icon;
              return (
                <div
                  key={service.title}
                  className="bg-white border border-[#E5E7EB] rounded-[16px] p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-3">
                    <div className="h-10 w-10 rounded-[12px] bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center">
                      <Icon className="h-5 w-5" strokeWidth={DS_ICON_STROKE} />
                    </div>
                    <h3 className="text-base font-semibold text-[#111827]">{service.title}</h3>
                    <p className="text-sm text-[#6B7280] leading-relaxed">{service.description}</p>
                  </div>
                  <Link
                    to={service.to}
                    className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#2563EB] hover:text-[#1D4ED8]"
                  >
                    <span>Learn more</span>
                    <ArrowRight className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
                  </Link>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* HOW IT WORKS */}
      <section className="bg-white py-14 sm:py-16 border-b border-[#E5E7EB]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl mb-8">
            <h2 className="text-2xl sm:text-3xl font-bold text-[#0B1F4A] tracking-tight">
              How it works
            </h2>
            <p className="mt-2 text-sm sm:text-base text-[#6B7280]">
              Start buying data and airtime in three simple steps.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {HOW_IT_WORKS.map((item) => (
              <div
                key={item.step}
                className="bg-[#F8FAFC] border border-[#E5E7EB] rounded-[16px] p-5 space-y-2.5"
              >
                <div className="inline-flex items-center justify-center h-8 w-8 rounded-[8px] bg-[#0B1F4A] text-white text-sm font-semibold tabular-nums">
                  {item.step}
                </div>
                <h3 className="text-base font-semibold text-[#111827]">{item.title}</h3>
                <p className="text-sm text-[#6B7280] leading-relaxed">{item.description}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* PRICING PREVIEW */}
      <section className="bg-[#F8FAFC] py-14 sm:py-16 border-b border-[#E5E7EB]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
            <div>
              <h2 className="text-2xl sm:text-3xl font-bold text-[#0B1F4A] tracking-tight">
                Data Pricing Preview
              </h2>
              <p className="mt-1.5 text-sm text-[#6B7280]">
                Transparent retail rates across supported Nigerian networks.
              </p>
            </div>
            <div className="inline-flex flex-wrap items-center p-1 rounded-[12px] bg-white border border-[#E5E7EB] gap-1 self-start">
              {(['MTN', 'Airtel', 'Glo', '9mobile'] as NetworkId[]).map((net) => (
                <button
                  key={net}
                  type="button"
                  onClick={() => setSelectedPricingNet(net)}
                  className={cn(
                    'px-3.5 py-2 text-xs font-semibold rounded-[8px] transition-colors cursor-pointer',
                    selectedPricingNet === net
                      ? 'bg-[#0B1F4A] text-white'
                      : 'text-[#6B7280] hover:text-[#111827]'
                  )}
                >
                  {net}
                </button>
              ))}
            </div>
          </div>

          <div className="bg-white border border-[#E5E7EB] rounded-[16px] overflow-hidden">
            {loadingLivePlans ? (
              <div className="p-8 text-center text-sm text-[#6B7280]">Loading data plans...</div>
            ) : previewPlans.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#6B7280]">
                No active {selectedPricingNet} plans available right now.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-[#E5E7EB] bg-[#F8FAFC] text-xs font-semibold text-[#6B7280]">
                      <th className="py-3.5 px-4">Network</th>
                      <th className="py-3.5 px-4">Plan</th>
                      <th className="py-3.5 px-4">Category</th>
                      <th className="py-3.5 px-4">Validity</th>
                      <th className="py-3.5 px-4 text-right">Price</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E7EB]">
                    {previewPlans.map((plan) => (
                      <tr key={plan.id} className="hover:bg-[#F8FAFC]">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2">
                            <NetworkMark network={plan.network} size="sm" />
                            <span className="font-medium text-[#111827]">{plan.network}</span>
                          </div>
                        </td>
                        <td className="py-3 px-4 font-semibold text-[#111827]">{plan.name}</td>
                        <td className="py-3 px-4 text-[#6B7280]">{plan.category}</td>
                        <td className="py-3 px-4 text-[#6B7280]">{plan.validityLabel}</td>
                        <td className="py-3 px-4 text-right font-semibold text-[#0B1F4A] tabular-nums">
                          {formatNaira(plan.customerPrice)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="mt-4 flex justify-end">
            <Link
              to="/pricing"
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#2563EB] hover:text-[#1D4ED8]"
            >
              <span>View full pricing table</span>
              <ArrowRight className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
            </Link>
          </div>
        </div>
      </section>

      {/* WHY CHOOSE US */}
      <section className="bg-white py-14 sm:py-16 border-b border-[#E5E7EB]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl mb-8">
            <h2 className="text-2xl sm:text-3xl font-bold text-[#0B1F4A] tracking-tight">
              Why SWIFTPAY DATA SUB
            </h2>
            <p className="mt-2 text-sm sm:text-base text-[#6B7280]">
              Built for fast everyday purchases and reliable wallet tracking.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {WHY_CHOOSE.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="bg-white border border-[#E5E7EB] rounded-[16px] p-5 space-y-2.5"
                >
                  <div className="h-9 w-9 rounded-[8px] bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center">
                    <Icon className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
                  </div>
                  <h3 className="text-base font-semibold text-[#111827]">{item.title}</h3>
                  <p className="text-sm text-[#6B7280] leading-relaxed">{item.description}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* RESELLER & API */}
      <section className="bg-[#F8FAFC] py-14 sm:py-16 border-b border-[#E5E7EB]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="bg-[#0B1F4A] text-white rounded-[16px] p-6 sm:p-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-7 space-y-4">
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">
                Reseller &amp; API Access
              </h2>
              <p className="text-sm sm:text-base text-[#CBD5E1] leading-relaxed">
                Sell data and airtime to your customers with wholesale pricing, margin tracking, and
                REST API integration for automated fulfillment.
              </p>
              <div className="flex flex-wrap gap-x-6 gap-y-2 text-xs text-[#E2E8F0]">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-[#16A34A]" strokeWidth={DS_ICON_STROKE} />
                  Wholesale reseller tariffs
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-[#16A34A]" strokeWidth={DS_ICON_STROKE} />
                  API key &amp; webhook support
                </span>
              </div>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-2">
                <Link
                  to="/register"
                  className="inline-flex items-center justify-center gap-2 h-12 px-5 rounded-[12px] bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold transition-colors"
                >
                  <span>Create Account</span>
                  <ArrowRight className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
                </Link>
                <Link
                  to="/contact"
                  className="inline-flex items-center justify-center h-12 px-5 rounded-[12px] border border-white/25 text-white hover:bg-white/10 text-sm font-semibold transition-colors"
                >
                  Contact Support
                </Link>
              </div>
            </div>
            <div className="lg:col-span-5">
              <div className="rounded-[16px] overflow-hidden border border-white/15 aspect-[4/3] bg-[#162D5E]">
                <img
                  src="/images/reseller-hausa-partner.jpg"
                  alt="SWIFTPAY DATA SUB reseller partner"
                  loading="lazy"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="bg-white py-14 sm:py-16">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="mb-8">
            <h2 className="text-2xl sm:text-3xl font-bold text-[#0B1F4A] tracking-tight">
              Frequently Asked Questions
            </h2>
            <p className="mt-2 text-sm text-[#6B7280]">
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
                    className="w-full py-4 flex items-center justify-between gap-4 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] rounded-[8px]"
                    aria-expanded={isOpen}
                  >
                    <span className="text-base font-semibold text-[#111827]">{faq.question}</span>
                    <ChevronDown
                      className={cn(
                        'h-5 w-5 text-[#6B7280] shrink-0 transition-transform duration-150',
                        isOpen && 'rotate-180 text-[#2563EB]'
                      )}
                      strokeWidth={DS_ICON_STROKE}
                    />
                  </button>
                  {isOpen && (
                    <p className="pb-4 text-sm text-[#6B7280] leading-relaxed pr-8">{faq.answer}</p>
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
