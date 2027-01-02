import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  ArrowRight,
  CheckCircle2,
  GraduationCap,
  Mail,
  MessageCircle,
  ShieldCheck,
  Smartphone,
  Tv,
  Wifi,
  Zap,
} from 'lucide-react';
import { toast } from '../../services/notify';
import { useAppState } from '../../contexts/AppStateContext';
import { apiRequest, integrationConfig, LARAVEL_API_ROUTES } from '../../services/apiClient';
import { koboToNaira } from '../../../../shared/constants/vtu';
import { CABLE_TV_PLANS, EDUCATION_PINS, ELECTRICITY_DISCOS } from '../../data/demoData';
import type { DataPlan, NetworkId } from '../../types';
import { cn } from '../../utils/cn';
import { contactFormSchema, type ContactFormValues } from '../../utils/validation';
import { DemoNotice, NetworkMark } from '../../components/common/BrandAndNetwork';
import { Button, Card, DS_ICON_STROKE, formatNaira } from '../../design-system';

export function AboutPage() {
  return (
    <div className="bg-[#F6F8FF] min-h-[calc(100vh-4rem)] font-sans">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-8">
        <Card className="p-6 sm:p-8">
          <div className="max-w-3xl space-y-3">
            <h1 className="text-2xl sm:text-4xl font-bold text-[#071633] tracking-tight">
              About SWIFTPAY DATA SUB
            </h1>
            <p className="text-sm sm:text-base text-[#6B7280] leading-relaxed">
              SWIFTPAY DATA SUB is a Nigerian VTU and digital services platform built for individuals,
              small businesses, and resellers to purchase mobile data, airtime, electricity tokens,
              cable TV renewals, and exam PINs from a single wallet.
            </p>
          </div>
        </Card>

        <div className="rounded-[16px] overflow-hidden border border-[#E5E7EB] bg-white h-64 sm:h-88">
          <img
            src="/images/about-arewa-illustration.jpg"
            alt="SWIFTPAY DATA SUB digital services"
            loading="lazy"
            className="w-full h-full object-cover"
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Card className="p-6 space-y-2">
            <h2 className="text-lg font-semibold text-[#111827]">Our Mission</h2>
            <p className="text-sm text-[#6B7280] leading-relaxed">
              Provide fast, transparent, and dependable connectivity and utility payment tools for
              households, students, and businesses across Nigeria.
            </p>
          </Card>
          <Card className="p-6 space-y-2">
            <h2 className="text-lg font-semibold text-[#111827]">Security First</h2>
            <p className="text-sm text-[#6B7280] leading-relaxed">
              Built with atomic wallet ledgers, 4-digit transaction PIN protection, and verified
              virtual account settlement.
            </p>
          </Card>
          <Card className="p-6 space-y-2">
            <h2 className="text-lg font-semibold text-[#111827]">Reseller Support</h2>
            <p className="text-sm text-[#6B7280] leading-relaxed">
              Supporting retail agents and partner platforms with wholesale tariff tiers, clear
              margin visibility, and REST API access.
            </p>
          </Card>
        </div>
      </div>
    </div>
  );
}

export function ServicesPage() {
  const { currentUser, loginAsDemoPersona } = useAppState();
  const navigate = useNavigate();

  const launchService = (path: string) => {
    if (integrationConfig.laravelApiConfigured) {
      if (!currentUser) {
        navigate('/login');
        return;
      }
      navigate(path);
      return;
    }
    if (!currentUser) {
      loginAsDemoPersona('customer');
      toast.info('Opened Customer Demo Portal.');
    }
    navigate(path);
  };

  return (
    <div className="bg-[#F6F8FF] min-h-[calc(100vh-4rem)] font-sans">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-8">
        <div className="max-w-3xl space-y-2">
          <h1 className="text-2xl sm:text-4xl font-bold text-[#071633] tracking-tight">
            Services
          </h1>
          <p className="text-sm sm:text-base text-[#6B7280]">
            Every service runs through your unified wallet with transparent pricing and instant
            transaction receipts.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Card className="p-6 space-y-4">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-[12px] bg-[#EAF0FF] text-[#0B3CFF] flex items-center justify-center">
                <Wifi className="h-5 w-5" strokeWidth={DS_ICON_STROKE} />
              </div>
              <h2 className="text-lg font-semibold text-[#111827]">Mobile Data Subscriptions</h2>
            </div>
            <p className="text-sm text-[#6B7280] leading-relaxed">
              Daily, Weekly, Monthly, SME, Corporate Gifting, and Direct bundles across MTN, Airtel,
              Glo, and 9mobile.
            </p>
            <div className="flex items-center gap-2">
              {(['MTN', 'Airtel', 'Glo', '9mobile'] as NetworkId[]).map((n) => (
                <NetworkMark key={n} network={n} size="sm" />
              ))}
            </div>
            <Button variant="primary" onClick={() => launchService('/dashboard/buy-data')}>
              <span>Buy Data</span>
              <ArrowRight className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
            </Button>
          </Card>

          <Card className="p-6 space-y-4">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-[12px] bg-[#EAF0FF] text-[#0B3CFF] flex items-center justify-center">
                <Smartphone className="h-5 w-5" strokeWidth={DS_ICON_STROKE} />
              </div>
              <h2 className="text-lg font-semibold text-[#111827]">Airtime Recharge</h2>
            </div>
            <p className="text-sm text-[#6B7280] leading-relaxed">
              Direct VTU airtime recharges from ₦50 to ₦50,000 with automatic Nigerian prefix
              network detection.
            </p>
            <Button variant="secondary" onClick={() => launchService('/dashboard/buy-airtime')}>
              <span>Buy Airtime</span>
              <ArrowRight className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
            </Button>
          </Card>

          <Card className="p-6 space-y-4">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-[12px] bg-[#EAF0FF] text-[#0B3CFF] flex items-center justify-center">
                <Zap className="h-5 w-5" strokeWidth={DS_ICON_STROKE} />
              </div>
              <h2 className="text-lg font-semibold text-[#111827]">Electricity Bill Payments</h2>
            </div>
            <p className="text-sm text-[#6B7280] leading-relaxed">
              Prepaid tokens and postpaid settlements across{' '}
              {ELECTRICITY_DISCOS.map((d) => d.shortName).join(', ')} and other Nigerian DisCos.
            </p>
            <Button variant="secondary" onClick={() => launchService('/dashboard/pay-bills?tab=electricity')}>
              <span>Pay Electricity</span>
              <ArrowRight className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
            </Button>
          </Card>

          <Card className="p-6 space-y-4">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-[12px] bg-[#EAF0FF] text-[#0B3CFF] flex items-center justify-center">
                <Tv className="h-5 w-5" strokeWidth={DS_ICON_STROKE} />
              </div>
              <h2 className="text-lg font-semibold text-[#111827]">Cable TV &amp; Exam PINs</h2>
            </div>
            <p className="text-sm text-[#6B7280] leading-relaxed">
              Renew DStv, GOtv, and Startimes bouquets ({CABLE_TV_PLANS.length} packages) or
              generate {EDUCATION_PINS.map((e) => e.provider).join(', ')} exam result checkers.
            </p>
            <div className="flex flex-wrap gap-2.5">
              <Button variant="secondary" onClick={() => launchService('/dashboard/pay-bills?tab=cable')}>
                Cable TV
              </Button>
              <Button variant="secondary" onClick={() => launchService('/dashboard/pay-bills?tab=education')}>
                <GraduationCap className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
                <span>Exam PINs</span>
              </Button>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

function mapLivePricingPlans(payload: unknown): DataPlan[] {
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

export function PricingPage() {
  const { state } = useAppState();
  const [networkFilter, setNetworkFilter] = useState<'ALL' | NetworkId>('ALL');
  const [livePlans, setLivePlans] = useState<DataPlan[]>([]);
  const [loadingLive, setLoadingLive] = useState(integrationConfig.laravelApiConfigured);

  useEffect(() => {
    if (!integrationConfig.laravelApiConfigured) return;
    let active = true;
    void (async () => {
      try {
        const res = await apiRequest<unknown>(LARAVEL_API_ROUTES.VTU.DATA_PLANS, { method: 'GET' });
        if (!active) return;
        if (res.ok && res.data) {
          setLivePlans(mapLivePricingPlans(res.data));
        }
      } finally {
        if (active) setLoadingLive(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const sourcePlans = integrationConfig.laravelApiConfigured ? livePlans : state.dataPlans;
  const plans = sourcePlans.filter(
    (p) => p.active && (networkFilter === 'ALL' || p.network === networkFilter)
  );

  return (
    <div className="bg-[#F6F8FF] min-h-[calc(100vh-4rem)] font-sans">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-1.5">
            <h1 className="text-2xl sm:text-4xl font-bold text-[#071633] tracking-tight">
              Data Pricing
            </h1>
            <p className="text-sm text-[#6B7280]">
              {integrationConfig.laravelApiConfigured
                ? 'Current retail and reseller data bundle tariffs across all supported networks.'
                : 'Illustrative retail and wholesale tariffs across supported networks.'}
            </p>
          </div>

          <div className="inline-flex flex-wrap max-w-full items-center p-1 rounded-[12px] bg-white border border-[#E5E7EB] self-start gap-1">
            {(['ALL', 'MTN', 'Airtel', 'Glo', '9mobile'] as const).map((net) => (
              <button
                key={net}
                type="button"
                onClick={() => setNetworkFilter(net)}
                className={cn(
                  'px-3.5 py-2 text-xs font-semibold rounded-[8px] transition-colors cursor-pointer whitespace-nowrap',
                  networkFilter === net
                    ? 'bg-[#071633] text-white'
                    : 'text-[#6B7280] hover:text-[#111827]'
                )}
              >
                {net === 'ALL' ? 'All Networks' : net}
              </button>
            ))}
          </div>
        </div>

        {!integrationConfig.laravelApiConfigured && (
          <DemoNotice message="Prices shown reflect local catalog configuration because live API pricing is not connected in this environment." />
        )}

        {loadingLive ? (
          <Card className="p-8 text-center text-sm text-[#6B7280]">
            Loading current data plans...
          </Card>
        ) : plans.length === 0 ? (
          <Card className="p-8 text-center text-sm text-[#6B7280]">
            No active data plans are currently available for the selected network.
          </Card>
        ) : (
          <Card className="overflow-hidden p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[#E5E7EB] bg-[#F6F8FF] text-xs font-semibold text-[#6B7280]">
                    <th className="py-3.5 px-4">Network</th>
                    <th className="py-3.5 px-4">Plan Name</th>
                    <th className="py-3.5 px-4">Category</th>
                    <th className="py-3.5 px-4">Validity</th>
                    <th className="py-3.5 px-4 text-right">Customer</th>
                    <th className="py-3.5 px-4 text-right">Standard Reseller</th>
                    <th className="py-3.5 px-4 text-right">Premium Agent</th>
                    <th className="py-3.5 px-4 text-right">Enterprise</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E7EB]">
                  {plans.map((p) => (
                    <tr key={p.id} className="hover:bg-[#F6F8FF]">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          <NetworkMark network={p.network} size="sm" />
                          <span className="font-semibold text-[#111827]">{p.network}</span>
                        </div>
                      </td>
                      <td className="py-3 px-4 font-semibold text-[#111827]">{p.name}</td>
                      <td className="py-3 px-4 text-[#6B7280]">{p.category}</td>
                      <td className="py-3 px-4 text-[#6B7280]">{p.validityLabel}</td>
                      <td className="py-3 px-4 text-right tabular-nums font-semibold text-[#071633]">
                        {formatNaira(p.customerPrice)}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums text-[#6B7280]">
                        {formatNaira(p.resellerPrices.Standard)}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums text-[#0B3CFF] font-semibold">
                        {formatNaira(p.resellerPrices['Premium Agent'])}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums text-[#16A34A] font-semibold">
                        {formatNaira(p.resellerPrices.Enterprise)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        <div className="flex flex-wrap items-center justify-between gap-4 p-6 sm:p-8 rounded-[16px] bg-[#071633] text-white">
          <div className="space-y-1">
            <h2 className="text-xl font-bold text-white">Ready to get started?</h2>
            <p className="text-sm text-[#CBD5E1]">
              Create a SWIFTPAY DATA SUB account to buy data at customer or wholesale reseller rates.
            </p>
          </div>
          <Link
            to="/register"
            className="inline-flex items-center justify-center h-12 px-6 rounded-[12px] bg-[#0B3CFF] hover:bg-[#0930CC] text-white text-sm font-semibold transition-colors"
          >
            Create Account
          </Link>
        </div>
      </div>
    </div>
  );
}

const inputBaseClass =
  'w-full h-12 px-4 rounded-[12px] border border-[#D1D5DB] bg-white text-[15px] text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#0B3CFF] focus:ring-2 focus:ring-[#0B3CFF]/15';

export function ContactPage() {
  const [sentReference, setSentReference] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<ContactFormValues>({
    resolver: zodResolver(contactFormSchema),
    defaultValues: { topic: 'Customer Support' },
  });

  const onSubmit = async (values: ContactFormValues) => {
    setSubmitError(null);
    if (integrationConfig.laravelApiConfigured) {
      const res = await apiRequest<{
        data?: { reference?: string };
        message?: string;
      }>(LARAVEL_API_ROUTES.PUBLIC.CONTACT, {
        method: 'POST',
        body: JSON.stringify({
          full_name: values.fullName.trim(),
          email: values.email.trim(),
          phone: values.phone.trim(),
          topic: values.topic.trim(),
          message: values.message.trim(),
        }),
      });
      if (!res.ok) {
        const msg = res.error || 'Could not submit your enquiry right now. Please try again.';
        setSubmitError(msg);
        toast.error(msg);
        return;
      }
      const ref = res.data?.data?.reference || 'Submitted';
      setSentReference(ref);
      toast.success(`Enquiry received (${ref}).`);
      reset();
      return;
    }

    await new Promise((r) => setTimeout(r, 350));
    setSentReference('DEMO-ENQ');
    toast.success(`Inquiry recorded for ${values.fullName}.`);
    reset();
  };

  return (
    <div className="bg-[#F6F8FF] min-h-[calc(100vh-4rem)] font-sans">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-5 space-y-6">
            <div className="space-y-2">
              <h1 className="text-2xl sm:text-4xl font-bold text-[#071633] tracking-tight">
                Contact Support
              </h1>
              <p className="text-sm sm:text-base text-[#6B7280] leading-relaxed">
                Reach SWIFTPAY DATA SUB support for transaction assistance, reseller onboarding, or
                API enquiries.
              </p>
            </div>

            <Card className="p-6 space-y-5 text-sm">
              <div className="flex items-start gap-3">
                <div className="h-10 w-10 rounded-[12px] bg-[#EAF0FF] text-[#0B3CFF] flex items-center justify-center shrink-0">
                  <Mail className="h-5 w-5" strokeWidth={DS_ICON_STROKE} />
                </div>
                <div className="space-y-1">
                  <p className="font-semibold text-[#111827]">Support Email</p>
                  <a
                    href="mailto:support@swiftpaydatasub.com.ng"
                    className="text-[#0B3CFF] hover:underline"
                  >
                    support@swiftpaydatasub.com.ng
                  </a>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <div className="h-10 w-10 rounded-[12px] bg-[#EAF0FF] text-[#0B3CFF] flex items-center justify-center shrink-0">
                  <MessageCircle className="h-5 w-5" strokeWidth={DS_ICON_STROKE} />
                </div>
                <div className="space-y-2">
                  <p className="font-semibold text-[#111827]">Official WhatsApp Support</p>
                  <p className="text-[#6B7280]">08146557980</p>
                  <a
                    href="https://wa.me/2348146557980"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 h-10 px-4 rounded-[12px] bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-semibold transition-colors"
                  >
                    <span>Chat on WhatsApp</span>
                  </a>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <div className="h-10 w-10 rounded-[12px] bg-[#F6F8FF] border border-[#E5E7EB] text-[#071633] flex items-center justify-center shrink-0">
                  <ShieldCheck className="h-5 w-5" strokeWidth={DS_ICON_STROKE} />
                </div>
                <div className="space-y-1">
                  <p className="font-semibold text-[#111827]">Existing Account Holder?</p>
                  <p className="text-[#6B7280]">
                    Sign in to open a tracked Support Ticket with your transaction reference.
                  </p>
                </div>
              </div>
            </Card>
          </div>

          <div className="lg:col-span-7">
            <Card className="p-6 sm:p-8">
              {sentReference ? (
                <div className="py-10 text-center space-y-3">
                  <div className="h-12 w-12 rounded-[12px] bg-[#DCFCE7] text-[#16A34A] flex items-center justify-center mx-auto">
                    <CheckCircle2 className="h-6 w-6" strokeWidth={DS_ICON_STROKE} />
                  </div>
                  <h2 className="text-xl font-semibold text-[#111827]">Inquiry Submitted</h2>
                  <p className="text-xs font-semibold text-[#071633] bg-[#EAF0FF] inline-block px-3 py-1 rounded-[8px]">
                    Reference: {sentReference}
                  </p>
                  <p className="text-sm text-[#6B7280] max-w-md mx-auto">
                    Thank you for contacting SWIFTPAY DATA SUB. Our support team has received your
                    message and will respond via email or phone.
                  </p>
                  <Button variant="secondary" onClick={() => setSentReference(null)}>
                    Send Another Inquiry
                  </Button>
                </div>
              ) : (
                <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
                  {submitError && (
                    <div className="rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs font-medium text-[#DC2626]">
                      {submitError}
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label htmlFor="c-name" className="block text-[13px] font-medium text-[#111827]">
                        Full Name <span className="text-[#DC2626]">*</span>
                      </label>
                      <input
                        id="c-name"
                        placeholder="Your full name"
                        className={cn(inputBaseClass, errors.fullName && 'border-[#DC2626]')}
                        {...register('fullName')}
                      />
                      {errors.fullName?.message && (
                        <p className="text-xs text-[#DC2626]">{errors.fullName.message}</p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="c-email" className="block text-[13px] font-medium text-[#111827]">
                        Email <span className="text-[#DC2626]">*</span>
                      </label>
                      <input
                        id="c-email"
                        type="email"
                        placeholder="you@example.com"
                        className={cn(inputBaseClass, errors.email && 'border-[#DC2626]')}
                        {...register('email')}
                      />
                      {errors.email?.message && (
                        <p className="text-xs text-[#DC2626]">{errors.email.message}</p>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label htmlFor="c-phone" className="block text-[13px] font-medium text-[#111827]">
                        Phone Number <span className="text-[#DC2626]">*</span>
                      </label>
                      <input
                        id="c-phone"
                        placeholder="0803 123 4567"
                        className={cn(inputBaseClass, errors.phone && 'border-[#DC2626]')}
                        {...register('phone')}
                      />
                      {errors.phone?.message && (
                        <p className="text-xs text-[#DC2626]">{errors.phone.message}</p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="c-topic" className="block text-[13px] font-medium text-[#111827]">
                        Topic <span className="text-[#DC2626]">*</span>
                      </label>
                      <select id="c-topic" className={inputBaseClass} {...register('topic')}>
                        <option value="Customer Support">Customer Support</option>
                        <option value="Reseller Onboarding">Reseller Onboarding</option>
                        <option value="API Partnership">API Partnership</option>
                        <option value="General Enquiry">General Enquiry</option>
                      </select>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="c-msg" className="block text-[13px] font-medium text-[#111827]">
                      Message <span className="text-[#DC2626]">*</span>
                    </label>
                    <textarea
                      id="c-msg"
                      rows={5}
                      placeholder="Describe how we can assist you..."
                      className={cn(
                        'w-full px-4 py-3 rounded-[12px] border border-[#D1D5DB] bg-white text-[15px] text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#0B3CFF] focus:ring-2 focus:ring-[#0B3CFF]/15',
                        errors.message && 'border-[#DC2626]'
                      )}
                      {...register('message')}
                    />
                    {errors.message?.message && (
                      <p className="text-xs text-[#DC2626]">{errors.message.message}</p>
                    )}
                  </div>

                  <Button type="submit" variant="primary" isLoading={isSubmitting}>
                    Submit Inquiry
                  </Button>
                </form>
              )}
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}

export function PrivacyPolicyPage() {
  return (
    <div className="bg-[#F6F8FF] min-h-[calc(100vh-4rem)] font-sans">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-6">
        <Card className="p-6 sm:p-8 space-y-2">
          <h1 className="text-2xl sm:text-4xl font-bold text-[#071633] tracking-tight">
            Privacy Policy
          </h1>
          <p className="text-sm text-[#6B7280]">
            Effective Date: 23 December 2026 · Applies to swiftpaydatasub.com.ng and the SwiftPay
            DATA SUB mobile application.
          </p>
        </Card>

        <Card className="p-6 sm:p-8 space-y-6 text-sm text-[#4B5563] leading-relaxed">
          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-[#111827]">1. Information We Collect</h2>
            <p>
              When you register or use SWIFTPAY DATA SUB, we collect your full name, email address,
              phone number, and transaction/wallet history required to fulfill mobile data,
              airtime, electricity, cable TV, and exam PIN orders. Optional biometric unlock
              (fingerprint/Face ID) stays strictly on your device and is never transmitted to our
              servers.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-[#111827]">2. How We Use Your Information</h2>
            <p>
              We use your information solely to authenticate your account, process VTU and utility
              purchases, verify wallet deposits and bank transfer settlements, send transaction
              receipts and security notifications, and provide customer support. We do not sell
              your personal data.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-[#111827]">
              3. Data Security &amp; Third-Party Processors
            </h2>
            <p>
              All API traffic is encrypted via HTTPS/TLS. Authentication tokens on mobile are
              stored in hardware-backed secure storage, and transaction PINs and passwords are
              hashed on the server. Payment processing and VTU fulfillment share only the minimum
              transaction details (such as recipient phone/meter number and transaction reference)
              with licensed payment and telecom partners.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-[#111827]">
              4. Account &amp; Data Deletion Requests
            </h2>
            <p>
              You may request deletion of your account and personal profile data at any time by
              emailing{' '}
              <a
                href="mailto:support@swiftpaydatasub.com.ng"
                className="font-semibold text-[#0B3CFF] hover:underline"
              >
                support@swiftpaydatasub.com.ng
              </a>{' '}
              or contacting Support via WhatsApp on <strong>08146557980</strong> from your
              registered email or phone number. Financial ledger records required by Nigerian
              regulatory and audit obligations are retained securely for the statutory period and
              anonymized where permitted.
            </p>
          </section>
        </Card>
      </div>
    </div>
  );
}

export function TermsOfServicePage() {
  return (
    <div className="bg-[#F6F8FF] min-h-[calc(100vh-4rem)] font-sans">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-6">
        <Card className="p-6 sm:p-8 space-y-2">
          <h1 className="text-2xl sm:text-4xl font-bold text-[#071633] tracking-tight">
            Terms of Service
          </h1>
          <p className="text-sm text-[#6B7280]">
            Effective Date: 1 January 2027 · Applies to swiftpaydatasub.com.ng and the SwiftPay
            DATA SUB mobile application.
          </p>
        </Card>

        <Card className="p-6 sm:p-8 space-y-6 text-sm text-[#4B5563] leading-relaxed">
          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-[#111827]">1. Account Eligibility &amp; Security</h2>
            <p>
              You are responsible for safeguarding your login password, transaction PIN, and any
              linked devices. All orders authorized using your account credentials and transaction
              PIN are treated as valid instructions from you.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-[#111827]">2. Wallet Funding &amp; VTU Delivery</h2>
            <p>
              Wallet balances are denominated in Nigerian Naira (NGN) and credited upon verified
              settlement from our payment partners. Mobile data, airtime, electricity, cable TV,
              and exam PIN orders are fulfilled automatically through licensed telecom and utility
              providers. Always verify recipient phone numbers, meter numbers, and smartcard IUC
              numbers before confirming payment.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-[#111827]">3. Refunds &amp; Failed Transactions</h2>
            <p>
              If an order fails at the upstream provider and is not delivered, the debited amount
              is automatically reversed to your SwiftPay wallet or reconciled by our support team
              upon verification of the transaction reference. Successfully delivered digital
              top-ups to a valid recipient number cannot be reversed.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-lg font-semibold text-[#111827]">4. Contact &amp; Dispute Resolution</h2>
            <p>
              For transaction inquiries or account support, reach our support desk at{' '}
              <a
                href="mailto:support@swiftpaydatasub.com.ng"
                className="font-semibold text-[#0B3CFF] hover:underline"
              >
                support@swiftpaydatasub.com.ng
              </a>
              .
            </p>
          </section>
        </Card>
      </div>
    </div>
  );
}
