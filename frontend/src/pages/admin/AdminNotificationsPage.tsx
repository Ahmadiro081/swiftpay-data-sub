import React, { useCallback, useEffect, useState } from 'react';
import { BellRing, Eye, Mail, RefreshCw, Send, Smartphone } from 'lucide-react';
import { LARAVEL_API_ROUTES } from '../../../../shared/constants/api';
import { useAppState } from '../../contexts/AppStateContext';
import { apiRequest } from '../../services/apiClient';
import { toast } from '../../services/notify';
import { cn } from '../../utils/cn';
import { formatDateTime } from '../../utils/formatters';
import { Badge, Card } from '../../design-system';
import {
  Button,
  EmptyState,
  FieldLabel,
  InlineLoading,
  Input,
  Modal,
  Select,
  Textarea,
} from '../../components/ui/primitives';

interface NotificationTemplate {
  key: string;
  label: string;
  title: string;
  message: string;
  action_url: string | null;
}

interface AdminRecipientOption {
  id: string;
  full_name: string;
  email: string;
  role: string;
}

interface SentNotificationRecord {
  id: string;
  audience: string;
  title: string;
  message: string;
  recipient_name: string | null;
  recipient_role: string | null;
  sender_name: string | null;
  channels: string[];
  created_at: string | null;
}

export function AdminNotificationsPage() {
  const { isLiveSession } = useAppState();
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [templates, setTemplates] = useState<NotificationTemplate[]>([]);
  const [recipients, setRecipients] = useState<AdminRecipientOption[]>([]);
  const [recent, setRecent] = useState<SentNotificationRecord[]>([]);
  const [canAnnounce, setCanAnnounce] = useState(false);
  const [emailProvider, setEmailProvider] = useState('null');

  const [audience, setAudience] = useState<'user' | 'group' | 'announcement'>('group');
  const [selectedUserId, setSelectedUserId] = useState('');
  const [group, setGroup] = useState<'customers' | 'resellers'>('customers');
  const [templateKey, setTemplateKey] = useState('');
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [actionUrl, setActionUrl] = useState('');
  const [sendPush, setSendPush] = useState(true);
  const [sendEmail, setSendEmail] = useState(true);
  const [previewOpen, setPreviewOpen] = useState(false);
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

  const loadConsole = useCallback(async () => {
    if (!isLiveSession) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [res, statusRes] = await Promise.all([
        apiRequest<{
          success?: boolean;
          data?: {
            templates?: NotificationTemplate[];
            recipients?: AdminRecipientOption[];
            recent_notifications?: SentNotificationRecord[];
            can_send_announcement?: boolean;
            email_provider?: string;
          };
        }>(LARAVEL_API_ROUTES.ADMIN.NOTIFICATIONS, { method: 'GET' }),
        apiRequest<{
          data?: {
            popup_notice?: { active?: boolean; id?: string; title?: string; message?: string };
            latest_android_version_code?: number;
            android_force_update?: boolean;
            android_update_url?: string;
          };
        }>('/api/v1/platform/status', { method: 'GET' }),
      ]);

      if (statusRes.ok && statusRes.data?.data) {
        const st = statusRes.data.data;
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

      if (!res.ok || !res.data?.data) {
        toast.error(res.error || 'Unable to load admin notification console.');
        return;
      }

      const d = res.data.data;
      setTemplates(d.templates ?? []);
      setRecipients(d.recipients ?? []);
      setRecent(d.recent_notifications ?? []);
      setCanAnnounce(Boolean(d.can_send_announcement));
      setEmailProvider(d.email_provider || 'null');
      if ((d.recipients?.length ?? 0) > 0 && !selectedUserId) {
        setSelectedUserId(d.recipients![0].id);
      }
    } finally {
      setLoading(false);
    }
  }, [isLiveSession, selectedUserId]);

  useEffect(() => {
    void loadConsole();
  }, [loadConsole]);

  const handleSavePopup = async (active: boolean) => {
    if (popupSaving) return;
    if (active && (!popupTitle.trim() || !popupMessage.trim())) {
      toast.error('Enter both pop-up title and message.');
      return;
    }
    setPopupSaving(true);
    try {
      const res = await apiRequest<{
        success?: boolean;
        message?: string;
        popup_notice?: { active?: boolean; title?: string; message?: string };
      }>(LARAVEL_API_ROUTES.ADMIN.NOTIFICATIONS_POPUP, {
        method: 'PATCH',
        body: JSON.stringify({
          active,
          title: popupTitle.trim() || null,
          message: popupMessage.trim() || null,
        }),
      });
      if (!res.ok || !res.data?.success) {
        toast.error(res.error || res.data?.message || 'Unable to update pop-up service alert.');
        return;
      }
      setPopupActive(Boolean(res.data.popup_notice?.active));
      toast.success(active ? 'Pop-up service alert published.' : 'Pop-up service alert cleared.');
    } finally {
      setPopupSaving(false);
    }
  };

  const handleSaveAppUpdate = async () => {
    if (appUpdateSaving) return;
    const parsedCode = Number.parseInt(latestVersionCode, 10);
    if (!Number.isFinite(parsedCode) || parsedCode < 1) {
      toast.error('Enter a valid Android version code (e.g. 14).');
      return;
    }
    setAppUpdateSaving(true);
    try {
      const res = await apiRequest<{
        data?: {
          latest_android_version_code?: number;
          android_force_update?: boolean;
          android_update_url?: string;
        };
      }>(LARAVEL_API_ROUTES.ADMIN.NOTIFICATIONS_APP_UPDATE, {
        method: 'PATCH',
        body: JSON.stringify({
          latest_android_version_code: parsedCode,
          android_force_update: forceAppUpdate,
          android_update_url: appUpdateUrl.trim() || null,
        }),
      });
      if (!res.ok) {
        toast.error(res.error || 'Could not save Play Store update settings.');
        return;
      }
      toast.success('Play Store update prompt settings saved.');
    } finally {
      setAppUpdateSaving(false);
    }
  };

  const applyTemplate = (key: string) => {
    setTemplateKey(key);
    const tpl = templates.find((t) => t.key === key);
    if (!tpl) return;
    setTitle(tpl.title);
    setMessage(tpl.message);
    setActionUrl(tpl.action_url || '');
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sending) return;

    if (!title.trim() || !message.trim()) {
      toast.error('Notification title and message are required.');
      return;
    }

    if (audience === 'user' && !selectedUserId) {
      toast.error('Select a target user.');
      return;
    }

    setSending(true);
    try {
      const res = await apiRequest<{
        success?: boolean;
        message?: string;
        data?: {
          recipient_count?: number;
          delivery_summary?: {
            email?: { sent?: number; failed?: number; error?: string | null };
            push?: { sent?: number; failed?: number };
          };
        };
      }>(LARAVEL_API_ROUTES.ADMIN.NOTIFICATIONS_SEND, {
        method: 'POST',
        body: JSON.stringify({
          audience,
          ...(audience === 'user' ? { user_ids: [selectedUserId] } : {}),
          ...(audience === 'group' ? { group } : {}),
          ...(templateKey ? { template_key: templateKey } : {}),
          title: title.trim(),
          message: message.trim(),
          action_url: actionUrl.trim() || null,
          send_email: sendEmail,
          send_push: sendPush,
        }),
      });

      if (!res.ok) {
        toast.error(res.error || 'Failed to send notification.');
        return;
      }

      const emailErr = res.data?.data?.delivery_summary?.email?.error;
      if (sendEmail && emailErr) {
        toast.warning(
          `${res.data?.message || 'In-app notification sent.'} Email note: ${emailErr}`
        );
      } else {
        toast.success(res.data?.message || 'Notification sent.');
      }

      setTitle('');
      setMessage('');
      setActionUrl('');
      setTemplateKey('');
      void loadConsole();
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[#6B7280]">
          Send in-app, Android push, and email notifications, or manage dashboard pop-ups.
        </p>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={loading}
          onClick={() => void loadConsole()}
        >
          <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />
          Refresh
        </Button>
      </div>

      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-base font-bold text-[#111827]">
              Dashboard Pop-Up Service Alert
            </h3>
            <p className="text-xs text-[#64748B] mt-0.5">
              Display a one-time service notice modal on Customer &amp; Reseller dashboards (e.g. network outages or promos).
            </p>
          </div>
          <span
            className={cn(
              'rounded-full px-2.5 py-0.5 text-xs font-bold',
              popupActive ? 'bg-[#DCFCE7] text-[#15803D]' : 'bg-slate-100 text-[#64748B]'
            )}
          >
            {popupActive ? 'Active' : 'Inactive'}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-4">
            <FieldLabel htmlFor="popup-alert-title">Alert Title</FieldLabel>
            <Input
              id="popup-alert-title"
              value={popupTitle}
              onChange={(e) => setPopupTitle(e.target.value)}
              placeholder="e.g. MTN SERVICE UPDATE"
              maxLength={120}
            />
          </div>
          <div className="md:col-span-8">
            <FieldLabel htmlFor="popup-alert-msg">Alert Message</FieldLabel>
            <Input
              id="popup-alert-msg"
              value={popupMessage}
              onChange={(e) => setPopupMessage(e.target.value)}
              placeholder="e.g. MTN 5GB & 10GB plans are temporarily unavailable due to network maintenance."
              maxLength={600}
            />
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          {popupActive && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={popupSaving}
              onClick={() => void handleSavePopup(false)}
            >
              Clear Pop-Up
            </Button>
          )}
          <Button
            type="button"
            variant="primary"
            size="sm"
            isLoading={popupSaving}
            disabled={popupSaving}
            onClick={() => void handleSavePopup(true)}
          >
            {popupActive ? 'Update Pop-Up Alert' : 'Publish Pop-Up Alert'}
          </Button>
        </div>
      </Card>

      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-base font-bold text-[#111827]">
              Play Store App Update Prompt
            </h3>
            <p className="text-xs text-[#64748B] mt-0.5">
              Users on older Android builds see an automatic prompt linking directly to Google Play Store.
            </p>
          </div>
          <span className="rounded-full bg-[#EAF2FF] px-2.5 py-0.5 text-xs font-bold text-[#2563EB]">
            Target Build: {latestVersionCode || '—'}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-3">
            <FieldLabel htmlFor="app-version-code">Latest Android Version Code</FieldLabel>
            <Input
              id="app-version-code"
              type="number"
              min={1}
              value={latestVersionCode}
              onChange={(e) => setLatestVersionCode(e.target.value)}
              placeholder="e.g. 14"
            />
          </div>
          <div className="md:col-span-6">
            <FieldLabel htmlFor="app-update-url">Play Store URL</FieldLabel>
            <Input
              id="app-update-url"
              type="url"
              value={appUpdateUrl}
              onChange={(e) => setAppUpdateUrl(e.target.value)}
              placeholder="https://play.google.com/store/apps/details?id=ng.swiftpaydatasub.app"
            />
          </div>
          <div className="md:col-span-3 flex items-center justify-between gap-3 rounded-xl border border-[#E5EAF2] px-3 py-2.5">
            <label htmlFor="app-force-update" className="text-xs font-semibold text-[#111827] cursor-pointer">
              Force Update
            </label>
            <input
              id="app-force-update"
              type="checkbox"
              checked={forceAppUpdate}
              onChange={(e) => setForceAppUpdate(e.target.checked)}
              className="h-4 w-4 accent-[#2563EB] cursor-pointer"
            />
          </div>
        </div>

        <div className="mt-3 flex justify-end">
          <Button
            type="button"
            variant="primary"
            size="sm"
            isLoading={appUpdateSaving}
            disabled={appUpdateSaving}
            onClick={() => void handleSaveAppUpdate()}
          >
            Save Play Store Version
          </Button>
        </div>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-6 p-6">
          <h3 className="font-display text-base font-bold text-[#111827]">Compose Notification</h3>

          {loading ? (
            <div className="py-10 flex justify-center">
              <InlineLoading size="inline" label="Loading templates..." />
            </div>
          ) : (
            <form onSubmit={(e) => void handleSend(e)} className="mt-4 space-y-4">
              <div>
                <FieldLabel htmlFor="notif-template">Reusable Template (Optional)</FieldLabel>
                <Select
                  id="notif-template"
                  value={templateKey}
                  onChange={(e) => applyTemplate(e.target.value)}
                >
                  <option value="">Custom message</option>
                  {templates.map((tpl) => (
                    <option key={tpl.key} value={tpl.key}>
                      {tpl.label}
                    </option>
                  ))}
                </Select>
              </div>

              <div>
                <FieldLabel required>Target Audience</FieldLabel>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setAudience('user')}
                    className={cn(
                      'px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer',
                      audience === 'user'
                        ? 'border-[#2563EB] bg-[#EAF2FF] text-[#2563EB]'
                        : 'border-[#E5EAF2] text-[#64748B]'
                    )}
                  >
                    Single User
                  </button>
                  <button
                    type="button"
                    onClick={() => setAudience('group')}
                    className={cn(
                      'px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer',
                      audience === 'group'
                        ? 'border-[#2563EB] bg-[#EAF2FF] text-[#2563EB]'
                        : 'border-[#E5EAF2] text-[#64748B]'
                    )}
                  >
                    User Group
                  </button>
                  <button
                    type="button"
                    disabled={!canAnnounce}
                    onClick={() => setAudience('announcement')}
                    className={cn(
                      'px-3 py-2 rounded-xl border text-xs font-semibold',
                      !canAnnounce ? 'opacity-45 cursor-not-allowed border-[#E5EAF2]' : 'cursor-pointer',
                      audience === 'announcement'
                        ? 'border-[#2563EB] bg-[#EAF2FF] text-[#2563EB]'
                        : 'border-[#E5EAF2] text-[#64748B]'
                    )}
                  >
                    Announcement
                  </button>
                </div>
                {!canAnnounce && (
                  <p className="mt-1 text-xs text-[#64748B]">
                    Platform-wide announcements require Super Admin privileges.
                  </p>
                )}
              </div>

              {audience === 'user' && (
                <div>
                  <FieldLabel htmlFor="notif-user" required>Recipient</FieldLabel>
                  <Select
                    id="notif-user"
                    value={selectedUserId}
                    onChange={(e) => setSelectedUserId(e.target.value)}
                  >
                    {recipients.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.full_name} ({u.email}) — {u.role}
                      </option>
                    ))}
                  </Select>
                </div>
              )}

              {audience === 'group' && (
                <div>
                  <FieldLabel htmlFor="notif-group" required>Group</FieldLabel>
                  <Select
                    id="notif-group"
                    value={group}
                    onChange={(e) => setGroup(e.target.value as 'customers' | 'resellers')}
                  >
                    <option value="customers">All Active Customers</option>
                    <option value="resellers">All Active Resellers</option>
                  </Select>
                </div>
              )}

              <div>
                <FieldLabel htmlFor="notif-title" required>Title</FieldLabel>
                <Input
                  id="notif-title"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Updated MTN Data Pricing"
                  maxLength={160}
                />
              </div>

              <div>
                <FieldLabel htmlFor="notif-message" required>Message</FieldLabel>
                <Textarea
                  id="notif-message"
                  rows={4}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Write a clear, concise notification message..."
                  maxLength={2000}
                />
              </div>

              <div>
                <FieldLabel htmlFor="notif-action">Action Link (Optional)</FieldLabel>
                <Input
                  id="notif-action"
                  value={actionUrl}
                  onChange={(e) => setActionUrl(e.target.value)}
                  placeholder="/dashboard/wallet or https://..."
                />
              </div>

              <div className="rounded-xl border border-[#E5EAF2] bg-[#F8FAFC] p-3.5 space-y-2.5 text-xs">
                <p className="font-semibold text-[#111827]">Delivery Channels</p>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sendPush}
                    onChange={(e) => setSendPush(e.target.checked)}
                  />
                  <Smartphone className="h-3.5 w-3.5 text-[#2563EB]" />
                  <span>Android Push Notification (Expo Push)</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sendEmail}
                    onChange={(e) => setSendEmail(e.target.checked)}
                  />
                  <Mail className="h-3.5 w-3.5 text-[#2563EB]" />
                  <span>
                    Branded Email Notification (Driver: <span className="font-mono">{emailProvider}</span>)
                  </span>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <Button type="submit" variant="primary" size="lg" isLoading={sending} loadingText="Sending...">
                  <Send className="h-4 w-4" />
                  Send Notification
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="lg"
                  onClick={() => setPreviewOpen(true)}
                >
                  <Eye className="h-4 w-4" />
                  Preview Email Template
                </Button>
              </div>
            </form>
          )}
        </Card>

        <Card className="lg:col-span-6 overflow-hidden">
          <div className="px-6 py-4 border-b border-[#E5EAF2]">
            <h3 className="font-display font-bold text-base text-[#111827]">Recent Dispatches</h3>
          </div>
          {recent.length === 0 ? (
            <EmptyState
              icon={<BellRing className="h-5 w-5" />}
              title="No sent notifications yet"
              description="Notifications sent from this console will appear here."
            />
          ) : (
            <div className="divide-y divide-[#E5EAF2] max-h-[620px] overflow-y-auto">
              {recent.map((item) => (
                <div key={item.id} className="p-4 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-semibold text-sm text-[#111827]">{item.title}</p>
                    <span className="rounded-full bg-[#EAF2FF] px-2 py-0.5 text-xs font-bold text-[#2563EB] uppercase">
                      {item.audience}
                    </span>
                  </div>
                  <p className="text-xs text-[#475569]">{item.message}</p>
                  <p className="text-xs font-mono text-[#64748B]">
                    To: {item.recipient_name || 'User'} · Channels: {item.channels.join(', ')} ·{' '}
                    {item.created_at ? formatDateTime(item.created_at) : '—'}
                  </p>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <Modal
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        title="Email Template Preview"
        subtitle="Light-mode email layout preview"
        maxWidth="max-w-2xl"
      >
        <div className="rounded-[16px] bg-[#F8FAFC] p-3 sm:p-6 border border-[#E5E7EB]">
          <div className="mx-auto max-w-[600px] overflow-hidden rounded-[16px] border border-[#E5E7EB] bg-white">
            {/* Header: Small logo/wordmark left only */}
            <div className="flex items-center gap-2.5 bg-white px-6 py-5 border-b border-[#E5E7EB]">
              <img
                src="/images/danmusa-logo-3-icon.png"
                alt="SWIFTPAY DATA SUB"
                className="h-6 w-6 shrink-0 rounded-[6px] object-contain"
              />
              <span className="text-[20px] font-bold tracking-tight text-[#0B1F4A]">
                SWIFTPAY DATA SUB
              </span>
            </div>

            {/* Body */}
            <div className="p-6 sm:p-8 text-[15px] leading-[1.6] text-[#111827] space-y-3.5">
              <h4 className="text-[22px] font-bold leading-snug text-[#0B1F4A]">
                {title.trim() || 'What changed on SWIFTPAY DATA SUB'}
              </h4>
              <p className="font-semibold">
                Hello{' '}
                {audience === 'user'
                  ? recipients.find((u) => u.id === selectedUserId)?.full_name || 'Customer'
                  : audience === 'group'
                  ? group === 'resellers'
                    ? 'Reseller Partner'
                    : 'Customer'
                  : 'Customer'}
                ,
              </p>
              <p className="whitespace-pre-line text-[#111827]">
                {message.trim() ||
                  'List the specific updates, resolved issues, or account actions here.'}
              </p>

              {actionUrl.trim() !== '' && (
                <div className="pt-2">
                  <span className="inline-block rounded-[12px] bg-[#2563EB] px-6 py-3 text-[15px] font-semibold text-white">
                    Open Dashboard
                  </span>
                </div>
              )}

              <p className="pt-2 text-sm font-semibold text-[#111827]">
                SWIFTPAY DATA SUB Support
              </p>
            </div>

            {/* Footer */}
            <div className="border-t border-[#E5E7EB] bg-[#F8FAFC] px-6 py-5 text-xs text-[#6B7280] space-y-1.5">
              <p className="font-bold text-[#0B1F4A]">SWIFTPAY DATA SUB</p>
              <p>
                Support:{' '}
                <span className="text-[#2563EB]">support@swiftpaydatasub.com.ng</span> · WhatsApp:{' '}
                <span className="text-[#2563EB]">08111335568</span> ·{' '}
                <span className="text-[#2563EB]">Privacy Policy</span>
              </p>
              <p className="text-[11px]">
                You received this email because you have an account on SWIFTPAY DATA SUB.
              </p>
            </div>
          </div>
        </div>
      </Modal>
    </div>
  );
}
