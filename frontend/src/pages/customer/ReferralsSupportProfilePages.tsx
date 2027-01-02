import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  AlertCircle,
  Award,
  CheckCircle2,
  Clock,
  Copy,
  Gift,
  HelpCircle,
  KeyRound,
  Lock,
  Monitor,
  Paperclip,
  Plus,
  RefreshCw,
  Send,
  Share2,
  ShieldCheck,
  User,
  Users,
} from 'lucide-react';
import { toast } from '../../services/notify';
import { LARAVEL_API_ROUTES } from '../../../../shared/constants/api';
import { useAppState } from '../../contexts/AppStateContext';
import { apiRequest } from '../../services/apiClient';
import { formatKobo, NIGERIAN_STATES } from '../../../../shared/constants/vtu';
import type { SupportTicket } from '../../types';
import { cn } from '../../utils/cn';
import { formatDateTime, formatNaira, formatShortDate } from '../../utils/formatters';
import {
  passwordChangeSchema,
  profileUpdateSchema,
  supportTicketSchema,
  type PasswordChangeFormValues,
  type ProfileUpdateFormValues,
  type SupportTicketFormValues,
} from '../../utils/validation';
import { DemoNotice } from '../../components/common/BrandAndNetwork';
import { Badge, Card } from '../../design-system';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  FieldError,
  FieldLabel,
  InlineLoading,
  Input,
  Modal,
  Select,
  StatCard,
  Textarea,
} from '../../components/ui/primitives';

interface LiveReferralOverview {
  referral_code: string;
  total_referrals: number;
  active_referrals: number;
  total_commission_kobo: number;
  referrals: Array<{
    id: string;
    name?: string;
    full_name?: string;
    account_type?: string;
    role?: string;
    status: string;
    joined_at?: string | null;
    created_at?: string | null;
  }>;
  commissions: Array<{
    id: string;
    reference: string;
    amount_kobo: number;
    status: string;
    description: string | null;
    created_at: string | null;
  }>;
}

export function ReferralsPage() {
  const { state, currentUser, isLiveSession, claimPendingCommissions } = useAppState();
  const [liveData, setLiveData] = useState<LiveReferralOverview | null>(null);
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);

  const loadLiveReferrals = useCallback(async () => {
    if (!isLiveSession) return;
    setLiveLoading(true);
    setLiveError(null);
    try {
      const res = await apiRequest<{ success?: boolean; data?: LiveReferralOverview }>(
        LARAVEL_API_ROUTES.REFERRALS.OVERVIEW,
        { method: 'GET' }
      );
      if (!res.ok || !res.data?.data) {
        setLiveError(res.error || 'Could not load referral data.');
        return;
      }
      setLiveData(res.data.data);
    } finally {
      setLiveLoading(false);
    }
  }, [isLiveSession]);

  useEffect(() => {
    if (isLiveSession) {
      void loadLiveReferrals();
    } else {
      setLiveData(null);
      setLiveError(null);
    }
  }, [isLiveSession, loadLiveReferrals]);

  const myReferrals = state.referrals.filter((r) => r.referrerId === currentUser?.id);
  const myCommissions = state.commissions.filter((c) => c.userId === currentUser?.id);

  const activeReferrals = isLiveSession
    ? liveData?.active_referrals ?? 0
    : myReferrals.filter((r) => r.status === 'Active').length;
  const totalReferralsCount = isLiveSession ? liveData?.total_referrals ?? 0 : myReferrals.length;
  const totalCommissions = myCommissions.reduce((s, c) => s + c.amount, 0);
  const pendingCommissions = myCommissions
    .filter((c) => c.status === 'Pending')
    .reduce((s, c) => s + c.amount, 0);

  const referralCode =
    (isLiveSession ? liveData?.referral_code : undefined) ||
    currentUser?.referralCode ||
    '—';
  const referralLink = `${window.location.origin}/register?ref=${referralCode}`;

  const copyText = (text: string, label: string) => {
    navigator.clipboard?.writeText(text);
    toast.success(`${label} copied to clipboard.`);
  };

  const shareOnWhatsApp = () => {
    const text = `Join me on SWIFTPAY DATA SUB for fast data, airtime & bill payments! Register with my referral code ${referralCode}: ${referralLink}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
  };

  const handleClaim = () => {
    const res = claimPendingCommissions();
    if (!res.ok) {
      toast.info(res.error || 'No pending commissions.');
      return;
    }
    toast.success(`Simulated ${formatNaira(res.amount)} commission credited to demo wallet.`);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[#6B7280]">
          {isLiveSession
            ? 'Invite friends and track verified referrals and commission payouts.'
            : 'Track simulated referral rewards.'}
        </p>
        <div className="flex items-center gap-2">
          {isLiveSession && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={liveLoading}
              onClick={() => void loadLiveReferrals()}
            >
              <RefreshCw className={cn('h-4 w-4', liveLoading && 'animate-spin')} />
              Refresh
            </Button>
          )}
          {!isLiveSession && pendingCommissions > 0 && (
            <Button type="button" variant="primary" size="md" onClick={handleClaim}>
              Claim {formatNaira(pendingCommissions)} to Demo Wallet
            </Button>
          )}
        </div>
      </div>

      {!isLiveSession && (
        <DemoNotice
          compact
          message="Referral counts and commissions shown below use clearly identified simulated demo records."
        />
      )}

      {isLiveSession && liveError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 flex items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{liveError}</span>
          </div>
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadLiveReferrals()}>
            Retry
          </Button>
        </div>
      )}

      {/* Referral Code & Link Card */}
      <Card className="p-6 ">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
          <div className="lg:col-span-4">
            <p className="text-xs font-semibold text-[#64748B]">Your Unique Referral Code</p>
            <div className="mt-2 flex items-center gap-2">
              <span className="tabular-nums text-xl font-bold text-[#0B3CFF] bg-[#EAF0FF] border border-[#0B3CFF]/25 px-3.5 py-2 rounded-xl">
                {referralCode}
              </span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => copyText(referralCode, 'Referral code')}
              >
                <Copy className="h-3.5 w-3.5" />
                Copy
              </Button>
            </div>
          </div>

          <div className="lg:col-span-8">
            <p className="text-xs font-semibold text-[#64748B]">Shareable Referral Link</p>
            <div className="mt-2 flex flex-col sm:flex-row gap-2">
              <Input value={referralLink} readOnly className="tabular-nums text-xs bg-[#F6F8FF]" />
              <Button
                type="button"
                variant="primary"
                onClick={() => copyText(referralLink, 'Referral link')}
              >
                <Copy className="h-4 w-4" />
                Copy Link
              </Button>
              <Button type="button" variant="soft" onClick={shareOnWhatsApp}>
                <Share2 className="h-4 w-4" />
                WhatsApp
              </Button>
            </div>
          </div>
        </div>
      </Card>

      {/* KPI Grid (only non-zero metrics shown) */}
      {(totalReferralsCount > 0 ||
        activeReferrals > 0 ||
        (isLiveSession ? (liveData?.total_commission_kobo ?? 0) > 0 : totalCommissions > 0) ||
        (isLiveSession ? (liveData?.commissions.length ?? 0) > 0 : pendingCommissions > 0)) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {totalReferralsCount > 0 && (
            <StatCard
              label="Total Referrals"
              value={totalReferralsCount}
              icon={<Users className="h-4 w-4" />}
              iconTone="blue"
            />
          )}
          {activeReferrals > 0 && (
            <StatCard
              label="Active Referrals"
              value={activeReferrals}
              icon={<CheckCircle2 className="h-4 w-4" />}
              iconTone="teal"
              valueClassName="text-[#16A34A]"
            />
          )}
          {(isLiveSession ? (liveData?.total_commission_kobo ?? 0) > 0 : totalCommissions > 0) && (
            <StatCard
              label={isLiveSession ? 'Total Commissions' : 'Total Commissions (Demo)'}
              value={
                isLiveSession
                  ? formatKobo(liveData?.total_commission_kobo ?? 0)
                  : formatNaira(totalCommissions)
              }
              icon={<Award className="h-4 w-4" />}
              iconTone="violet"
              valueClassName="text-[#0B3CFF]"
            />
          )}
          {(isLiveSession ? (liveData?.commissions.length ?? 0) > 0 : pendingCommissions > 0) && (
            <StatCard
              label={isLiveSession ? 'Commission Payouts' : 'Pending Commissions'}
              value={
                isLiveSession
                  ? String(liveData?.commissions.length ?? 0)
                  : formatNaira(pendingCommissions)
              }
              icon={<Clock className="h-4 w-4" />}
              iconTone="amber"
              valueClassName="text-[#B45309]"
            />
          )}
        </div>
      )}

      {/* Referral History + Commission History */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="overflow-hidden">
          <div className="px-6 py-4 border-b border-[#E5EAF2]">
            <h3 className="font-sans font-semibold text-base text-[#0A1633]">Referral History</h3>
          </div>
          {isLiveSession ? (
            liveLoading && !liveData ? (
              <div className="py-10 flex justify-center">
                <InlineLoading size="inline" label="Loading referrals..." />
              </div>
            ) : (liveData?.referrals.length ?? 0) === 0 ? (
              <EmptyState
                icon={<Gift className="h-5 w-5" />}
                title="No referrals recorded yet"
                description="Share your referral link above to invite friends and track sign-ups."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-[#E5EAF2] bg-[#F6F8FF] text-xs font-semibold text-[#64748B]">
                      <th className="py-3 px-4">Invited User</th>
                      <th className="py-3 px-4">Type</th>
                      <th className="py-3 px-4">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5EAF2]/80">
                    {liveData?.referrals.map((r) => (
                      <tr key={r.id} className="hover:bg-[#F6F8FF]/70 transition-colors">
                        <td className="py-3 px-4">
                          <p className="font-semibold text-[#111827]">{r.name || r.full_name || 'Invited User'}</p>
                          <p className="text-xs text-[#64748B]">
                            {(r.joined_at || r.created_at) ? formatShortDate(r.joined_at || r.created_at || '') : '—'}
                          </p>
                        </td>
                        <td className="py-3 px-4 text-xs capitalize text-[#64748B]">
                          {r.account_type || r.role || 'customer'}
                        </td>
                        <td className="py-3 px-4">
                          <Badge
                            status={
                              r.status === 'Active' || r.status === 'Suspended'
                                ? r.status
                                : 'Pending Verification'
                            }
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : myReferrals.length === 0 ? (
            <EmptyState
              icon={<Gift className="h-5 w-5" />}
              title="No referrals recorded yet"
              description="Share your referral link above to start tracking invited users."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[#E5EAF2] bg-[#F6F8FF] text-xs font-semibold text-[#64748B]">
                    <th className="py-3 px-4">Invited User</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4 text-right">Commission</th>
                    <th className="py-3 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5EAF2]/80">
                  {myReferrals.map((r) => (
                    <tr key={r.id} className="hover:bg-[#F6F8FF]/70 transition-colors">
                      <td className="py-3 px-4">
                        <p className="font-semibold text-[#111827]">{r.referredName}</p>
                        <p className="text-xs text-[#64748B]">{formatShortDate(r.joinedAt)}</p>
                      </td>
                      <td className="py-3 px-4 text-xs text-[#64748B]">{r.accountType}</td>
                      <td className="py-3 px-4 text-right tabular-nums tabular-nums font-semibold text-[#111827]">
                        {formatNaira(r.commissionEarned)}
                      </td>
                      <td className="py-3 px-4">
                        <Badge status={r.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card className="overflow-hidden">
          <div className="px-6 py-4 border-b border-[#E5EAF2]">
            <h3 className="font-display font-bold text-base text-[#111827]">Commission History</h3>
          </div>
          {isLiveSession ? (
            liveLoading && !liveData ? (
              <div className="py-10 flex justify-center">
                <InlineLoading size="inline" label="Loading commissions..." />
              </div>
            ) : (liveData?.commissions.length ?? 0) === 0 ? (
              <EmptyState
                title="No commission payouts yet"
                description="Verified referral bonuses credited to your wallet will appear here."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-[#E5EAF2] bg-[#F6F8FF] text-xs font-semibold text-[#64748B]">
                      <th className="py-3 px-4">Reference</th>
                      <th className="py-3 px-4 text-right">Amount</th>
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5EAF2]/80">
                    {liveData?.commissions.map((c) => (
                      <tr key={c.id} className="hover:bg-[#F6F8FF]/70 transition-colors">
                        <td className="py-3 px-4">
                          <p className="tabular-nums text-xs font-semibold text-[#111827]">{c.reference}</p>
                          <p className="text-xs text-[#64748B]">{c.description || 'Commission payout'}</p>
                        </td>
                        <td className="py-3 px-4 text-right tabular-nums tabular-nums font-semibold text-[#16A34A]">
                          +{formatKobo(c.amount_kobo)}
                        </td>
                        <td className="py-3 px-4 tabular-nums text-xs text-[#64748B]">
                          {c.created_at ? formatShortDate(c.created_at) : '—'}
                        </td>
                        <td className="py-3 px-4">
                          <Badge status="Successful" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : myCommissions.length === 0 ? (
            <EmptyState
              title="No commission payouts yet"
              description="Earned referral bonuses will appear here."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[#E5EAF2] bg-[#F6F8FF] text-xs font-semibold text-[#64748B]">
                    <th className="py-3 px-4">Source</th>
                    <th className="py-3 px-4 text-right">Amount</th>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5EAF2]/80">
                  {myCommissions.map((c) => (
                    <tr key={c.id} className="hover:bg-[#F6F8FF]/70 transition-colors">
                      <td className="py-3 px-4">
                        <p className="font-semibold text-[#111827]">{c.source}</p>
                        <p className="text-xs text-[#64748B]">{c.referredUser}</p>
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums tabular-nums font-semibold text-[#16A34A]">
                        +{formatNaira(c.amount)}
                      </td>
                      <td className="py-3 px-4 tabular-nums text-xs text-[#64748B]">
                        {formatShortDate(c.createdAt)}
                      </td>
                      <td className="py-3 px-4">
                        <Badge status={c.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

interface LiveSupportTicket {
  id: string;
  ticket_number: string;
  subject: string;
  category: string;
  priority: string;
  status: string;
  created_at: string | null;
}

interface LiveSupportMessage {
  id: string;
  message: string;
  is_staff?: boolean;
  sender?: { full_name?: string; role?: string } | null;
  created_at: string | null;
}

function mapLiveTicketBadge(raw: string): SupportTicket['status'] {
  const s = raw.toLowerCase();
  if (s === 'in_progress') return 'In Progress';
  if (s === 'resolved') return 'Resolved';
  if (s === 'closed') return 'Closed';
  return 'Open';
}

export function SupportPage() {
  const { state, currentUser, isLiveSession, createSupportTicket, replyToTicket } = useAppState();
  const [searchParams, setSearchParams] = useSearchParams();
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [attachmentLabel, setAttachmentLabel] = useState('');
  const [liveTickets, setLiveTickets] = useState<LiveSupportTicket[]>([]);
  const [liveMessages, setLiveMessages] = useState<LiveSupportMessage[]>([]);
  const [liveLoading, setLiveLoading] = useState(false);
  const [sendingReply, setSendingReply] = useState(false);

  const loadLiveTickets = useCallback(async () => {
    if (!isLiveSession) return;
    setLiveLoading(true);
    try {
      const res = await apiRequest<{
        success?: boolean;
        data?: { items?: LiveSupportTicket[] };
      }>(LARAVEL_API_ROUTES.SUPPORT.TICKETS, { method: 'GET' });
      if (res.ok && res.data?.success && Array.isArray(res.data.data?.items)) {
        const items = res.data.data.items;
        setLiveTickets(items);
        setSelectedTicketId((prev) => (prev && items.some((t) => t.id === prev) ? prev : items[0]?.id ?? null));
      }
    } finally {
      setLiveLoading(false);
    }
  }, [isLiveSession]);

  useEffect(() => {
    if (isLiveSession) {
      void loadLiveTickets();
    }
  }, [isLiveSession, loadLiveTickets]);

  const activeLiveTicket = liveTickets.find((t) => t.id === selectedTicketId) ?? liveTickets[0] ?? null;

  const loadLiveMessages = useCallback(
    async (ticketId: string) => {
      if (!isLiveSession) return;
      const res = await apiRequest<{
        success?: boolean;
        data?: { messages?: LiveSupportMessage[] };
      }>(LARAVEL_API_ROUTES.SUPPORT.TICKET_DETAIL(ticketId), { method: 'GET' });
      if (res.ok && res.data?.success && res.data.data) {
        setLiveMessages(res.data.data.messages ?? []);
      }
    },
    [isLiveSession]
  );

  useEffect(() => {
    if (isLiveSession && activeLiveTicket?.id) {
      void loadLiveMessages(activeLiveTicket.id);
    } else {
      setLiveMessages([]);
    }
  }, [isLiveSession, activeLiveTicket?.id, loadLiveMessages]);

  const myTickets = isLiveSession ? [] : state.tickets.filter((t) => t.userId === currentUser?.id);
  const myTransactions = isLiveSession
    ? []
    : state.transactions.filter((t) => t.userId === currentUser?.id).slice(0, 15);
  const activeTicket: SupportTicket | undefined = myTickets.find((t) => t.id === selectedTicketId) ?? myTickets[0];

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<SupportTicketFormValues>({
    resolver: zodResolver(supportTicketSchema),
    defaultValues: { category: 'Delayed Delivery' },
  });

  useEffect(() => {
    const refParam = searchParams.get('ref')?.trim();
    if (!refParam) return;
    const serviceParam = searchParams.get('service')?.trim() || 'Transaction';
    const amountParam = searchParams.get('amount')?.trim();
    const statusParam = searchParams.get('status')?.trim() || '';
    const lowerStatus = statusParam.toLowerCase();
    const category =
      lowerStatus === 'failed' || lowerStatus === 'reversed'
        ? 'Failed Transaction'
        : lowerStatus === 'pending'
          ? 'Delayed Delivery'
          : serviceParam.toLowerCase().includes('wallet')
            ? 'Wallet Funding'
            : 'General Enquiry';

    reset({
      category,
      transactionRef: refParam,
      subject: `Issue with ${serviceParam} (${refParam})`,
      description: `Reporting ${serviceParam} transaction ${refParam}${amountParam ? ` (₦${amountParam})` : ''}${statusParam ? `, status: ${statusParam}` : ''}. Please assist.`,
    });
    setCreateOpen(true);
    setSearchParams({}, { replace: true });
  }, [reset, searchParams, setSearchParams]);

  const onCreateTicket = async (values: SupportTicketFormValues) => {
    if (isLiveSession) {
      const subjectText = values.transactionRef?.trim()
        ? `${values.subject.trim()} (${values.transactionRef.trim()})`
        : values.subject.trim();
      const res = await apiRequest<{
        success?: boolean;
        message?: string;
        data?: { ticket?: LiveSupportTicket };
      }>(LARAVEL_API_ROUTES.SUPPORT.TICKETS, {
        method: 'POST',
        body: JSON.stringify({
          category: values.category,
          subject: subjectText,
          message: values.description.trim(),
        }),
      });
      if (!res.ok || !res.data?.success || !res.data.data?.ticket) {
        toast.error(res.error || res.data?.message || 'Unable to submit support ticket.');
        return;
      }
      const created = res.data.data.ticket;
      setCreateOpen(false);
      setAttachmentLabel('');
      reset();
      toast.success(`Support ticket ${created.ticket_number} created.`);
      setSelectedTicketId(created.id);
      void loadLiveTickets();
      return;
    }

    await new Promise((r) => setTimeout(r, 300));
    const created = createSupportTicket({
      category: values.category,
      transactionRef: values.transactionRef,
      subject: values.subject,
      description: values.description,
      attachmentName: attachmentLabel || undefined,
    });
    setSelectedTicketId(created.id);
    setCreateOpen(false);
    setAttachmentLabel('');
    reset();
    toast.success(`Support ticket ${created.ticketNumber} created.`);
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyText.trim()) return;

    if (isLiveSession) {
      if (!activeLiveTicket || sendingReply) return;
      setSendingReply(true);
      try {
        const res = await apiRequest<{ success?: boolean; message?: string }>(
          LARAVEL_API_ROUTES.SUPPORT.TICKET_MESSAGES(activeLiveTicket.id),
          {
            method: 'POST',
            body: JSON.stringify({ message: replyText.trim() }),
          }
        );
        if (!res.ok || !res.data?.success) {
          toast.error(res.error || res.data?.message || 'Unable to send reply.');
          return;
        }
        setReplyText('');
        toast.success('Reply sent.');
        void loadLiveMessages(activeLiveTicket.id);
      } finally {
        setSendingReply(false);
      }
      return;
    }

    if (!activeTicket) return;
    replyToTicket(activeTicket.id, replyText.trim());
    setReplyText('');
    toast.success('Reply added to ticket conversation.');
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[#6B7280]">
          Open a tracked support ticket or chat with support on WhatsApp.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href="https://wa.me/2348146557980"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 rounded-[12px] bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-semibold px-3.5 py-2.5 transition-colors"
          >
            Chat on WhatsApp
          </a>
          <Button type="button" variant="primary" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" />
            New Support Ticket
          </Button>
        </div>
      </div>

      {isLiveSession ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Card className="lg:col-span-5 overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E5EAF2]">
              <h3 className="font-display font-bold text-sm text-[#111827]">
                Your Tickets ({liveTickets.length})
              </h3>
            </div>
            {liveLoading && liveTickets.length === 0 ? (
              <div className="p-8 flex justify-center">
                <InlineLoading size="inline" label="Loading tickets..." />
              </div>
            ) : liveTickets.length === 0 ? (
              <EmptyState
                icon={<HelpCircle className="h-5 w-5" />}
                title="No support tickets yet"
                description="Need help with a transaction or account? Open a support ticket or message us on WhatsApp."
                action={
                  <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
                    Create Ticket
                  </Button>
                }
              />
            ) : (
              <div className="divide-y divide-[#E5EAF2]">
                {liveTickets.map((t) => {
                  const isSelected = activeLiveTicket?.id === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setSelectedTicketId(t.id)}
                      className={cn(
                        'w-full p-4 text-left transition-colors cursor-pointer hover:bg-[#F6F8FF]',
                        isSelected && 'bg-[#EAF0FF] border-l-2 border-l-[#0B3CFF]'
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="tabular-nums text-xs text-[#64748B]">{t.ticket_number}</span>
                        <Badge status={mapLiveTicketBadge(t.status)} />
                      </div>
                      <p className="font-bold text-sm text-[#111827] mt-1 line-clamp-1">{t.subject}</p>
                      <p className="text-xs text-[#64748B] mt-1">{t.category}</p>
                    </button>
                  );
                })}
              </div>
            )}
          </Card>

          <Card className="lg:col-span-7 flex flex-col min-h-[380px]">
            {!activeLiveTicket ? (
              <EmptyState
                title="Select a ticket to view conversation"
                description="Choose a support ticket on the left or create a new request."
              />
            ) : (
              <>
                <div className="px-6 py-4 border-b border-[#E5EAF2] flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-xs tabular-nums text-[#64748B]">
                      {activeLiveTicket.ticket_number} · {activeLiveTicket.category}
                    </p>
                    <h3 className="font-display font-bold text-base text-[#111827] mt-1">
                      {activeLiveTicket.subject}
                    </h3>
                  </div>
                  <Badge status={mapLiveTicketBadge(activeLiveTicket.status)} />
                </div>

                <div className="flex-1 p-6 space-y-4 overflow-y-auto max-h-[380px]">
                  {liveMessages.map((m) => {
                    const isStaff = Boolean(m.is_staff);
                    return (
                      <div
                        key={m.id}
                        className={cn(
                          'p-4 rounded-[16px] text-sm max-w-[90%]',
                          isStaff
                            ? 'bg-[#071633] text-white mr-auto shadow-[0_8px_20px_rgba(16,29,53,0.12)]'
                            : 'bg-[#F6F8FF] border border-[#E5EAF2] text-[#172033] ml-auto'
                        )}
                      >
                        <div className="flex items-center justify-between gap-4 text-xs mb-1.5">
                          <span className={cn('font-semibold', isStaff ? 'text-[#5EEAD4]' : 'text-[#0B3CFF]')}>
                            {m.sender?.full_name || 'User'} {isStaff ? '(Support Desk)' : '(You)'}
                          </span>
                          <span className={cn('tabular-nums text-xs', isStaff ? 'text-white/70' : 'text-[#64748B]')}>
                            {m.created_at ? formatDateTime(m.created_at) : '—'}
                          </span>
                        </div>
                        <p className="leading-relaxed">{m.message}</p>
                      </div>
                    );
                  })}
                </div>

                {mapLiveTicketBadge(activeLiveTicket.status) !== 'Closed' && (
                  <form
                    onSubmit={(e) => void handleSendReply(e)}
                    className="p-4 border-t border-[#E5EAF2] flex flex-col sm:flex-row gap-2.5"
                  >
                    <Input
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder="Write a follow-up message..."
                      disabled={sendingReply}
                    />
                    <Button
                      type="submit"
                      variant="primary"
                      className="shrink-0"
                      isLoading={sendingReply}
                      disabled={!replyText.trim()}
                    >
                      <Send className="h-4 w-4" />
                      Send
                    </Button>
                  </form>
                )}
              </>
            )}
          </Card>
        </div>
      ) : (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Ticket List */}
        <Card className="lg:col-span-5 overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E5EAF2]">
            <h3 className="font-display font-bold text-sm text-[#111827]">
              Your Tickets ({myTickets.length})
            </h3>
          </div>
          {myTickets.length === 0 ? (
            <EmptyState
              icon={<HelpCircle className="h-5 w-5" />}
              title="No support tickets"
              description="Need help with a transaction or wallet entry? Create a support ticket."
              action={
                <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
                  Create Ticket
                </Button>
              }
            />
          ) : (
            <div className="divide-y divide-[#E5EAF2]">
              {myTickets.map((t) => {
                const isSelected = activeTicket?.id === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSelectedTicketId(t.id)}
                    className={cn(
                      'w-full p-4 text-left transition-colors cursor-pointer hover:bg-[#F6F8FF]',
                      isSelected && 'bg-[#EAF0FF] border-l-2 border-l-[#0B3CFF]'
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="tabular-nums text-xs text-[#64748B]">{t.ticketNumber}</span>
                      <Badge status={t.status} />
                    </div>
                    <p className="font-bold text-sm text-[#111827] mt-1 line-clamp-1">
                      {t.subject}
                    </p>
                    <p className="text-xs text-[#64748B] mt-1">
                      {t.category}
                      {t.transactionRef && ` · ${t.transactionRef}`}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </Card>

        {/* Conversation Viewer */}
        <Card className="lg:col-span-7 flex flex-col min-h-[420px]">
          {!activeTicket ? (
            <EmptyState
              title="Select a ticket to view conversation"
              description="Choose any support ticket on the left or create a new request."
            />
          ) : (
            <>
              <div className="px-6 py-4 border-b border-[#E5EAF2] flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs tabular-nums text-[#64748B]">
                    {activeTicket.ticketNumber} · {activeTicket.category}
                    {activeTicket.transactionRef && ` · Ref: ${activeTicket.transactionRef}`}
                  </p>
                  <h3 className="font-display font-bold text-base text-[#111827] mt-1">
                    {activeTicket.subject}
                  </h3>
                </div>
                <Badge status={activeTicket.status} />
              </div>

              <div className="flex-1 p-6 space-y-4 overflow-y-auto max-h-[380px]">
                {activeTicket.messages.map((m) => {
                  const isStaff = m.senderRole === 'admin';
                  return (
                    <div
                      key={m.id}
                      className={cn(
                        'p-4 rounded-[16px] text-sm max-w-[90%]',
                        isStaff
                          ? 'bg-[#071633] text-white mr-auto shadow-[0_8px_20px_rgba(16,29,53,0.12)]'
                          : 'bg-[#F6F8FF] border border-[#E5EAF2] text-[#172033] ml-auto'
                      )}
                    >
                      <div className="flex items-center justify-between gap-4 text-xs mb-1.5">
                        <span className={cn('font-semibold', isStaff ? 'text-[#5EEAD4]' : 'text-[#0B3CFF]')}>
                          {m.senderName} {isStaff ? '(Support Desk)' : '(You)'}
                        </span>
                        <span className={cn('tabular-nums text-xs', isStaff ? 'text-white/70' : 'text-[#64748B]')}>
                          {formatDateTime(m.createdAt)}
                        </span>
                      </div>
                      <p className="leading-relaxed">{m.message}</p>
                      {m.attachmentName && (
                        <p className="mt-2 text-xs opacity-80 flex items-center gap-1">
                          <Paperclip className="h-3 w-3" />
                          <span>Attachment: {m.attachmentName}</span>
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>

              {activeTicket.status !== 'Closed' && (
                <form
                  onSubmit={handleSendReply}
                  className="p-4 border-t border-[#E5EAF2] flex flex-col sm:flex-row gap-2.5"
                >
                  <Input
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Write a follow-up message..."
                  />
                  <Button type="submit" variant="primary" className="shrink-0" disabled={!replyText.trim()}>
                    <Send className="h-4 w-4" />
                    Send
                  </Button>
                </form>
              )}
            </>
          )}
        </Card>
      </div>
      )}

      {/* Create Ticket Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Support Ticket"
        subtitle="Provide your transaction reference for faster resolution"
      >
        <form onSubmit={handleSubmit(onCreateTicket)} className="space-y-4" noValidate>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <FieldLabel htmlFor="tkt-cat" required>Issue Category</FieldLabel>
              <Select id="tkt-cat" disabled={isSubmitting} {...register('category')}>
                <option value="Failed Transaction">Failed Transaction</option>
                <option value="Delayed Delivery">Delayed Delivery</option>
                <option value="Wallet Funding">Wallet Funding</option>
                <option value="Account & Verification">Account &amp; Verification</option>
                <option value="Reseller & API">Reseller &amp; API</option>
                <option value="General Enquiry">General Enquiry</option>
              </Select>
            </div>
            <div>
              <FieldLabel htmlFor="tkt-ref">Transaction Reference (Optional)</FieldLabel>
              {isLiveSession ? (
                <Input
                  id="tkt-ref"
                  disabled={isSubmitting}
                  placeholder="e.g. DMS-DAT-..."
                  {...register('transactionRef')}
                />
              ) : (
                <Select id="tkt-ref" disabled={isSubmitting} {...register('transactionRef')}>
                  <option value="">None / General</option>
                  {myTransactions.map((tx) => (
                    <option key={tx.id} value={tx.reference}>
                      {tx.reference} — {tx.service} ({formatNaira(tx.totalCost)})
                    </option>
                  ))}
                </Select>
              )}
            </div>
          </div>

          <div>
            <FieldLabel htmlFor="tkt-sub" required>Subject</FieldLabel>
            <Input
              id="tkt-sub"
              disabled={isSubmitting}
              placeholder="Brief summary of the issue"
              error={errors.subject?.message}
              {...register('subject')}
            />
            <FieldError message={errors.subject?.message} />
          </div>

          <div>
            <FieldLabel htmlFor="tkt-desc" required>Describe the Problem</FieldLabel>
            <Textarea
              id="tkt-desc"
              rows={4}
              disabled={isSubmitting}
              placeholder="Include recipient number, time of order, and details..."
              error={errors.description?.message}
              {...register('description')}
            />
            <FieldError message={errors.description?.message} />
          </div>

          <div>
            <FieldLabel htmlFor="tkt-file">Supporting Document (Optional Demo Metadata)</FieldLabel>
            <input
              id="tkt-file"
              type="file"
              disabled={isSubmitting}
              onChange={(e) => setAttachmentLabel(e.target.files?.[0]?.name || '')}
              className="block w-full text-xs text-[#64748B] file:mr-3 file:py-2 file:px-3 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-[#EAF0FF] file:text-[#0B3CFF] hover:file:bg-[#DCE6FF]"
            />
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <Button type="button" variant="secondary" disabled={isSubmitting} onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" isLoading={isSubmitting}>
              Submit Ticket
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function ProfilePage() {
  const { currentUser, logout } = useAppState();
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  if (!currentUser) return null;

  const isReseller = currentUser.role === 'reseller';
  const isAdmin = currentUser.role === 'admin' || currentUser.role === 'super_admin';
  const basePrefix = isReseller ? '/reseller' : isAdmin ? '/admin' : '/dashboard';
  const settingsPath = `${basePrefix}/settings`;

  return (
    <div className="w-full max-w-5xl mx-auto space-y-4">
      <Card className="p-5">
        <div className="flex items-center justify-between gap-3 pb-4 border-b border-[#E5E7EB]">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={currentUser.gender === 'female' ? '/images/avatar-female.png' : '/images/avatar-male.png'}
              alt="Profile avatar"
              className="h-12 w-12 rounded-full object-cover border border-[#E5E7EB] shrink-0 bg-white"
            />
            <div className="min-w-0">
              <h2 className="font-sans text-[18px] font-bold text-[#0A1633] truncate">
                {currentUser.fullName}
              </h2>
              <p className="text-[13px] text-[#64748B] truncate">{currentUser.phone || currentUser.email}</p>
              <span className="mt-1 inline-flex items-center rounded-full bg-[#EAF0FF] text-[#0B3CFF] px-2.5 py-0.5 text-[11px] font-semibold capitalize">
                {currentUser.role.replace(/_/g, ' ')}
                {currentUser.resellerLevel ? ` · ${currentUser.resellerLevel}` : ''}
              </span>
            </div>
          </div>
          <Link to={settingsPath} className="shrink-0">
            <Button variant="primary" size="sm">
              Edit &amp; Security
            </Button>
          </Link>
        </div>

        <dl className="mt-2 divide-y divide-[#E5EAF2]/80 text-xs sm:text-sm">
          <div className="py-2.5 flex items-center justify-between gap-3">
            <dt className="text-[#64748B] shrink-0">Full Name</dt>
            <dd className="font-semibold text-[#111827] text-right truncate">{currentUser.fullName}</dd>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-3">
            <dt className="text-[#64748B] shrink-0">Email</dt>
            <dd className="font-semibold text-[#111827] text-right break-all">{currentUser.email}</dd>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-3">
            <dt className="text-[#64748B] shrink-0">Phone</dt>
            <dd className="tabular-nums font-semibold text-[#111827]">{currentUser.phone}</dd>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-3">
            <dt className="text-[#64748B] shrink-0">Joined</dt>
            <dd className="tabular-nums text-xs text-[#111827]">
              {formatShortDate(currentUser.createdAt)}
            </dd>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-3">
            <dt className="text-[#64748B] shrink-0">Verification</dt>
            <dd className="flex items-center gap-2">
              <Badge status={currentUser.emailVerified ? 'Active' : 'Pending Verification'} />
            </dd>
          </div>
        </dl>
      </Card>

      {/* Grouped Account Navigation */}
      <Card className="p-0 overflow-hidden divide-y divide-[#E5E7EB]">
        <Link
          to={settingsPath}
          className="min-h-[56px] px-4 py-3 flex items-center justify-between gap-3 hover:bg-[#F6F8FF] transition-colors"
        >
          <div className="flex items-center gap-3">
            <span className="h-9 w-9 rounded-full bg-[#EAF0FF] text-[#0B3CFF] flex items-center justify-center shrink-0">
              <ShieldCheck className="h-4 w-4" />
            </span>
            <div>
              <p className="text-[15px] font-semibold text-[#0A1633]">Account &amp; Security</p>
              <p className="text-[12px] text-[#64748B]">Edit profile, Transaction PIN &amp; password</p>
            </div>
          </div>
          <span className="text-[#64748B] text-sm">›</span>
        </Link>

        {!isAdmin && (
          <>
            <Link
              to={`${basePrefix}/notifications`}
              className="min-h-[56px] px-4 py-3 flex items-center justify-between gap-3 hover:bg-[#F6F8FF] transition-colors"
            >
              <div className="flex items-center gap-3">
                <span className="h-9 w-9 rounded-full bg-[#EAF0FF] text-[#0B3CFF] flex items-center justify-center shrink-0">
                  <Monitor className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-[15px] font-semibold text-[#0A1633]">Notifications</p>
                  <p className="text-[12px] text-[#64748B]">Platform updates and security alerts</p>
                </div>
              </div>
              <span className="text-[#64748B] text-sm">›</span>
            </Link>

            {!isReseller && (
              <Link
                to="/dashboard/referrals"
                className="min-h-[56px] px-4 py-3 flex items-center justify-between gap-3 hover:bg-[#F6F8FF] transition-colors"
              >
                <div className="flex items-center gap-3">
                  <span className="h-9 w-9 rounded-full bg-[#EAF0FF] text-[#0B3CFF] flex items-center justify-center shrink-0">
                    <Gift className="h-4 w-4" />
                  </span>
                  <div>
                    <p className="text-[15px] font-semibold text-[#0A1633]">Referrals &amp; Rewards</p>
                    <p className="text-[12px] text-[#64748B]">Share your code and track commissions</p>
                  </div>
                </div>
                <span className="text-[#64748B] text-sm">›</span>
              </Link>
            )}

            <Link
              to={`${basePrefix}/support`}
              className="min-h-[56px] px-4 py-3 flex items-center justify-between gap-3 hover:bg-[#F6F8FF] transition-colors"
            >
              <div className="flex items-center gap-3">
                <span className="h-9 w-9 rounded-full bg-[#EAF0FF] text-[#0B3CFF] flex items-center justify-center shrink-0">
                  <HelpCircle className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-[15px] font-semibold text-[#0A1633]">Support &amp; Help</p>
                  <p className="text-[12px] text-[#64748B]">Contact channels, FAQ &amp; support tickets</p>
                </div>
              </div>
              <span className="text-[#64748B] text-sm">›</span>
            </Link>
          </>
        )}
      </Card>

      {/* Danger Logout Last */}
      <div className="pt-1">
        <Button
          type="button"
          variant="danger"
          size="lg"
          className="w-full h-12 rounded-[14px]"
          onClick={() => setLogoutConfirmOpen(true)}
        >
          Sign Out
        </Button>
      </div>

      <ConfirmDialog
        open={logoutConfirmOpen}
        onClose={() => setLogoutConfirmOpen(false)}
        onConfirm={() => void logout()}
        title="Log out?"
        description="You will be signed out of your SWIFTPAY DATA SUB session on this browser."
        confirmLabel="Log out"
        variant="danger"
      />
    </div>
  );
}

export function SettingsPage() {
  const { currentUser, state, isLiveSession, updateUserProfile, saveUserProfile, saveUserGender, revokeSession, resetDemoData } =
    useAppState();
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [currentPinInput, setCurrentPinInput] = useState('');
  const [newPinInput, setNewPinInput] = useState('');
  const [confirmPinInput, setConfirmPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [savingPin, setSavingPin] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [profileSuccess, setProfileSuccess] = useState('');

  const profileForm = useForm<ProfileUpdateFormValues>({
    resolver: zodResolver(profileUpdateSchema),
    defaultValues: {
      fullName: currentUser?.fullName || '',
      phone: currentUser?.phone || '',
      state: currentUser?.state || 'Katsina',
      businessName: currentUser?.businessName || '',
    },
  });

  const passwordForm = useForm<PasswordChangeFormValues>({
    resolver: zodResolver(passwordChangeSchema),
  });

  useEffect(() => {
    if (!currentUser) return;
    profileForm.reset({
      fullName: currentUser.fullName,
      phone: currentUser.phone,
      state: currentUser.state || 'Katsina',
      businessName: currentUser.businessName || '',
    });
  }, [currentUser?.id, currentUser?.fullName, currentUser?.phone, currentUser?.state, currentUser?.businessName, profileForm]);

  if (!currentUser) return null;

  const openPinModal = () => {
    setCurrentPinInput('');
    setNewPinInput('');
    setConfirmPinInput('');
    setPinError('');
    setPinModalOpen(true);
  };

  const handleSaveTransactionPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingPin || !currentUser) return;
    setPinError('');

    if (currentUser.transactionPinSet && !/^\d{4}$/.test(currentPinInput.trim())) {
      setPinError('Enter your current 4-digit transaction PIN.');
      return;
    }
    if (!/^\d{4}$/.test(newPinInput.trim())) {
      setPinError('New transaction PIN must be exactly 4 digits.');
      return;
    }
    if (newPinInput.trim() !== confirmPinInput.trim()) {
      setPinError('Transaction PIN confirmation does not match.');
      return;
    }

    if (!isLiveSession) {
      updateUserProfile({ transactionPinSet: true });
      setPinModalOpen(false);
      toast.success('Demo transaction PIN configured.');
      return;
    }

    setSavingPin(true);
    try {
      const res = await apiRequest<{ success?: boolean; message?: string }>(
        LARAVEL_API_ROUTES.AUTH.TRANSACTION_PIN,
        {
          method: 'POST',
          body: JSON.stringify({
            ...(currentUser.transactionPinSet ? { current_pin: currentPinInput.trim() } : {}),
            pin: newPinInput.trim(),
            pin_confirmation: confirmPinInput.trim(),
          }),
        }
      );

      if (!res.ok) {
        const msg = res.error || 'Unable to update transaction PIN.';
        if (msg.toLowerCase().includes('current')) {
          updateUserProfile({ transactionPinSet: true });
        }
        setPinError(msg);
        return;
      }

      updateUserProfile({ transactionPinSet: true });
      setCurrentPinInput('');
      setNewPinInput('');
      setConfirmPinInput('');
      setPinModalOpen(false);
      toast.success(res.data?.message || 'Transaction PIN saved.');
    } finally {
      setSavingPin(false);
    }
  };

  const onSaveProfile = async (values: ProfileUpdateFormValues) => {
    setProfileError('');
    setProfileSuccess('');
    const result = await saveUserProfile({
      fullName: values.fullName,
      phone: values.phone,
      state: values.state,
      ...(currentUser.role === 'reseller' ? { businessName: values.businessName } : {}),
    });

    if (!result.ok) {
      const msg = result.error || 'Unable to update profile.';
      setProfileError(msg);
      toast.error(msg);
      return;
    }

    const successMsg = isLiveSession
      ? 'Profile updated successfully.'
      : 'Profile details updated in demo storage.';
    setProfileSuccess(successMsg);
    toast.success(successMsg);
  };

  const onChangePassword = async () => {
    await new Promise((r) => setTimeout(r, 350));
    passwordForm.reset();
    toast.success('Simulated password change recorded.');
  };

  const togglePref = (key: keyof typeof currentUser.notificationPrefs) => {
    updateUserProfile({
      notificationPrefs: {
        ...currentUser.notificationPrefs,
        [key]: !currentUser.notificationPrefs[key],
      },
    });
    toast.success('Notification preference saved.');
  };

  return (
    <div className="w-full max-w-5xl mx-auto space-y-4">
      {/* Update Profile */}
      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-3">
            <img
              src={currentUser.gender === 'female' ? '/images/avatar-female.png' : '/images/avatar-male.png'}
              alt="Profile avatar"
              className="h-10 w-10 rounded-[12px] object-cover border border-[#E5E7EB] shrink-0 bg-white"
            />
            <div>
              <h3 className="font-display text-base font-bold text-[#111827]">Edit Profile</h3>
              <p className="text-xs text-[#64748B] truncate">{currentUser.email}</p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {(['male', 'female'] as const).map((g) => {
              const active = (currentUser.gender ?? 'male') === g;
              return (
                <button
                  key={g}
                  type="button"
                  onClick={() => {
                    void saveUserGender(g).then((res) => {
                      if (res.ok) toast.success(`Avatar updated (${g === 'female' ? 'Female' : 'Male'}).`);
                      else if (res.error) toast.error(res.error);
                    });
                  }}
                  className={cn(
                    'rounded-full px-3 py-1 text-xs font-bold border transition-colors cursor-pointer',
                    active
                      ? 'border-[#0B3CFF] bg-[#EAF0FF] text-[#0B3CFF]'
                      : 'border-[#E5EAF2] bg-[#F6F8FF] text-[#64748B] hover:border-[#CBD5E1]'
                  )}
                >
                  {g === 'female' ? 'Female' : 'Male'}
                </button>
              );
            })}
          </div>
        </div>

        {profileError && (
          <div
            className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-[#DC2626]"
            role="alert"
          >
            {profileError}
          </div>
        )}

        {profileSuccess && (
          <div
            className="mb-4 rounded-xl border border-[#99F6E4] bg-[#F0FDFA] px-3.5 py-2.5 text-xs font-medium text-[#16A34A]"
            role="status"
          >
            {profileSuccess}
          </div>
        )}

        <form onSubmit={profileForm.handleSubmit(onSaveProfile)} className="space-y-4" noValidate>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <FieldLabel htmlFor="set-name" required>Full Name</FieldLabel>
              <Input
                id="set-name"
                disabled={profileForm.formState.isSubmitting}
                error={profileForm.formState.errors.fullName?.message}
                {...profileForm.register('fullName')}
              />
              <FieldError message={profileForm.formState.errors.fullName?.message} />
            </div>
            <div>
              <FieldLabel htmlFor="set-phone" required>Phone Number</FieldLabel>
              <Input
                id="set-phone"
                className="tabular-nums"
                disabled={profileForm.formState.isSubmitting}
                error={profileForm.formState.errors.phone?.message}
                {...profileForm.register('phone')}
              />
              <FieldError message={profileForm.formState.errors.phone?.message} />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <FieldLabel htmlFor="set-state" required>State</FieldLabel>
              <Select
                id="set-state"
                disabled={profileForm.formState.isSubmitting}
                error={profileForm.formState.errors.state?.message}
                {...profileForm.register('state')}
              >
                {NIGERIAN_STATES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </Select>
              <FieldError message={profileForm.formState.errors.state?.message} />
            </div>
            {currentUser.role === 'reseller' && (
              <div>
                <FieldLabel htmlFor="set-biz">Business / Agency Name</FieldLabel>
                <Input
                  id="set-biz"
                  disabled={profileForm.formState.isSubmitting}
                  error={profileForm.formState.errors.businessName?.message}
                  {...profileForm.register('businessName')}
                />
                <FieldError message={profileForm.formState.errors.businessName?.message} />
              </div>
            )}
          </div>
          <Button
            type="submit"
            variant="primary"
            disabled={profileForm.formState.isSubmitting}
            isLoading={profileForm.formState.isSubmitting}
            loadingText="Saving..."
          >
            Save Profile Changes
          </Button>
        </form>
      </Card>

      {/* Change Password */}
      <Card className="p-6">
        <div className="flex items-center gap-2.5 mb-5">
          <KeyRound className="h-5 w-5 text-[#0B3CFF]" />
          <h3 className="font-display text-base font-bold text-[#111827]">Change Password</h3>
        </div>
        <form onSubmit={passwordForm.handleSubmit(onChangePassword)} className="space-y-4 max-w-xl" noValidate>
          <div>
            <FieldLabel htmlFor="pw-cur" required>Current Password</FieldLabel>
            <Input id="pw-cur" type="password" disabled={passwordForm.formState.isSubmitting} error={passwordForm.formState.errors.currentPassword?.message} {...passwordForm.register('currentPassword')} />
            <FieldError message={passwordForm.formState.errors.currentPassword?.message} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <FieldLabel htmlFor="pw-new" required>New Password</FieldLabel>
              <Input id="pw-new" type="password" disabled={passwordForm.formState.isSubmitting} error={passwordForm.formState.errors.newPassword?.message} {...passwordForm.register('newPassword')} />
              <FieldError message={passwordForm.formState.errors.newPassword?.message} />
            </div>
            <div>
              <FieldLabel htmlFor="pw-conf" required>Confirm New Password</FieldLabel>
              <Input id="pw-conf" type="password" disabled={passwordForm.formState.isSubmitting} error={passwordForm.formState.errors.confirmPassword?.message} {...passwordForm.register('confirmPassword')} />
              <FieldError message={passwordForm.formState.errors.confirmPassword?.message} />
            </div>
          </div>
          <Button type="submit" variant="secondary" isLoading={passwordForm.formState.isSubmitting}>
            Update Password (Demo)
          </Button>
        </form>
      </Card>

      {/* Notification Preferences & Security Settings */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card className="p-6 space-y-4">
          <h3 className="font-display text-base font-bold text-[#111827]">Notification Preferences</h3>
          {(
            [
              ['emailReceipts', 'Email Transaction Receipts', 'Receive itemized receipts for completed orders'],
              ['smsAlerts', 'SMS Delivery Alerts', 'Get SMS summaries for wallet funding and bills'],
              ['securityAlerts', 'Login & Security Alerts', 'Immediate notice on new device sessions'],
              ['promoUpdates', 'Tariff & Promo Updates', 'Occasional data bundle pricing announcements'],
            ] as const
          ).map(([key, title, desc]) => (
            <label key={key} className="flex items-start justify-between gap-4 cursor-pointer py-1">
              <div>
                <p className="text-sm font-semibold text-[#111827]">{title}</p>
                <p className="text-xs text-[#64748B]">{desc}</p>
              </div>
              <input
                type="checkbox"
                checked={currentUser.notificationPrefs[key]}
                onChange={() => togglePref(key)}
                className="mt-1 h-4 w-4 rounded border-[#E5EAF2] text-[#0B3CFF]"
              />
            </label>
          ))}
        </Card>

        <Card className="p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-[#0B3CFF]" />
            <h3 className="font-display text-base font-bold text-[#111827]">Security Settings</h3>
          </div>
          <div className="flex items-center justify-between py-2 border-b border-[#E5EAF2]">
            <div>
              <p className="text-sm font-semibold text-[#111827]">Two-Factor Authentication (2FA)</p>
              <p className="text-xs text-[#64748B]">Require OTP verification on sign-in</p>
            </div>
            <Button
              type="button"
              variant={currentUser.twoFactorEnabled ? 'secondary' : 'primary'}
              size="sm"
              onClick={() => {
                updateUserProfile({ twoFactorEnabled: !currentUser.twoFactorEnabled });
                toast.success(
                  !currentUser.twoFactorEnabled ? 'Demo 2FA enabled.' : 'Demo 2FA disabled.'
                );
              }}
            >
              {currentUser.twoFactorEnabled ? 'Enabled' : 'Enable'}
            </Button>
          </div>
          <div className="flex items-center justify-between py-2">
            <div>
              <p className="text-sm font-semibold text-[#111827]">4-Digit Transaction PIN</p>
              <p className="text-xs text-[#64748B]">
                {currentUser.transactionPinSet
                  ? 'Configured — used to authorize wallet debit orders'
                  : 'Set a 4-digit PIN to authorize wallet debits'}
              </p>
            </div>
            <Button
              type="button"
              variant={currentUser.transactionPinSet ? 'secondary' : 'primary'}
              size="sm"
              onClick={openPinModal}
            >
              {currentUser.transactionPinSet ? 'Change PIN' : 'Set PIN'}
            </Button>
          </div>
          <div className="pt-3 border-t border-[#E5EAF2] flex items-start gap-2 text-xs text-[#64748B]">
            <ShieldCheck className="h-4 w-4 text-[#16A34A] shrink-0 mt-0.5" />
            <span>
              Account role privileges ({currentUser.role}) are controlled server-side in production and cannot be escalated from client settings.
            </span>
          </div>
        </Card>
      </div>

      {/* Demo Session Management + Reset Demo */}
      {!isLiveSession && (
        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <Monitor className="h-4 w-4 text-[#0B3CFF]" />
              <h3 className="font-display text-sm font-bold text-[#111827]">Active Sessions (Demo)</h3>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setResetConfirmOpen(true)}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Reset Demo Data
            </Button>
          </div>

          <div className="divide-y divide-[#E5EAF2]">
            {state.sessions.map((s) => (
              <div key={s.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm">
                <div>
                  <p className="font-semibold text-[#111827]">
                    {s.device} {s.current && <span className="text-xs text-[#16A34A] font-semibold ml-1">· Current</span>}
                  </p>
                  <p className="text-xs text-[#64748B] tabular-nums">
                    {s.location} · IP {s.ipMasked} · {s.lastActive}
                  </p>
                </div>
                {!s.current && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      revokeSession(s.id);
                      toast.success('Session revoked (Demo).');
                    }}
                  >
                    Revoke
                  </Button>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}

      <Modal
        open={pinModalOpen}
        onClose={() => !savingPin && setPinModalOpen(false)}
        title={currentUser.transactionPinSet ? 'Change Transaction PIN' : 'Set Transaction PIN'}
        subtitle="Use a 4-digit numeric PIN to confirm wallet purchases."
        maxWidth="max-w-md"
      >
        <form onSubmit={(e) => void handleSaveTransactionPin(e)} className="space-y-4">
          {pinError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
              {pinError}
            </div>
          )}

          {currentUser.transactionPinSet && (
            <div>
              <FieldLabel htmlFor="pin-current" required>Current 4-Digit PIN</FieldLabel>
              <Input
                id="pin-current"
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={currentPinInput}
                onChange={(e) => setCurrentPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="••••"
                className="tabular-nums tracking-[0.35em]"
                disabled={savingPin}
              />
            </div>
          )}

          <div>
            <FieldLabel htmlFor="pin-new" required>New 4-Digit PIN</FieldLabel>
            <Input
              id="pin-new"
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={newPinInput}
              onChange={(e) => setNewPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="••••"
              className="tabular-nums tracking-[0.35em]"
              disabled={savingPin}
            />
          </div>

          <div>
            <FieldLabel htmlFor="pin-confirm" required>Confirm 4-Digit PIN</FieldLabel>
            <Input
              id="pin-confirm"
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={confirmPinInput}
              onChange={(e) => setConfirmPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="••••"
              className="tabular-nums tracking-[0.35em]"
              disabled={savingPin}
            />
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <Button
              type="button"
              variant="secondary"
              disabled={savingPin}
              onClick={() => setPinModalOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" isLoading={savingPin} loadingText="Saving...">
              {currentUser.transactionPinSet ? 'Update PIN' : 'Save PIN'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={resetConfirmOpen}
        onClose={() => setResetConfirmOpen(false)}
        onConfirm={() => {
          resetDemoData();
          toast.success('All local demo data restored to initial state.');
        }}
        title="Reset All Local Demo Data?"
        description="This clears your simulated transactions, tickets, and custom wallet changes in this browser and signs you out."
        confirmLabel="Reset Demo State"
        variant="danger"
      />
    </div>
  );
}
