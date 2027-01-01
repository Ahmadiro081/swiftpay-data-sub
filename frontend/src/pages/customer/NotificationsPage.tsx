import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, CheckCheck, ExternalLink, RefreshCw } from 'lucide-react';
import { LARAVEL_API_ROUTES } from '../../../../shared/constants/api';
import { useAppState } from '../../contexts/AppStateContext';
import { apiRequest } from '../../services/apiClient';
import { toast } from '../../services/notify';
import { cn } from '../../utils/cn';
import { formatDateTime } from '../../utils/formatters';
import {
  Button,
  Card,
  DS_ICON_STROKE,
  EmptyState,
} from '../../design-system';
import { InlineLoading } from '../../components/ui/primitives';

export interface LiveUserNotificationItem {
  id: string;
  audience: string;
  template_key: string | null;
  title: string;
  message: string;
  action_url: string | null;
  channels: string[];
  read: boolean;
  read_at: string | null;
  created_at: string | null;
}

export function NotificationsPage() {
  const { isLiveSession } = useAppState();
  const navigate = useNavigate();
  const [items, setItems] = useState<LiveUserNotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);

  const loadNotifications = useCallback(async () => {
    if (!isLiveSession) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{
        success?: boolean;
        data?: {
          unread_count?: number;
          notifications?: LiveUserNotificationItem[];
        };
      }>(`${LARAVEL_API_ROUTES.NOTIFICATIONS.LIST}?per_page=30`, { method: 'GET' });

      if (!res.ok || !res.data?.data) {
        setError(res.error || 'Unable to load notifications.');
        return;
      }

      setItems(res.data.data.notifications ?? []);
      setUnreadCount(Number(res.data.data.unread_count ?? 0));
    } finally {
      setLoading(false);
    }
  }, [isLiveSession]);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  const handleMarkRead = async (item: LiveUserNotificationItem) => {
    if (item.read || !isLiveSession) return;
    const res = await apiRequest<{ data?: { unread_count?: number } }>(
      LARAVEL_API_ROUTES.NOTIFICATIONS.MARK_READ(encodeURIComponent(item.id)),
      { method: 'POST' }
    );
    if (res.ok) {
      setItems((prev) => prev.map((n) => (n.id === item.id ? { ...n, read: true } : n)));
      if (typeof res.data?.data?.unread_count === 'number') {
        setUnreadCount(res.data.data.unread_count);
      } else {
        setUnreadCount((c) => Math.max(0, c - 1));
      }
    }
  };

  const handleMarkAllRead = async () => {
    if (!isLiveSession || unreadCount === 0 || markingAll) return;
    setMarkingAll(true);
    try {
      const res = await apiRequest<{ success?: boolean }>(
        LARAVEL_API_ROUTES.NOTIFICATIONS.MARK_ALL_READ,
        { method: 'POST' }
      );
      if (!res.ok) {
        toast.error(res.error || 'Could not mark notifications as read.');
        return;
      }
      setItems((prev) => prev.map((n) => ({ ...n, read: true })));
      setUnreadCount(0);
      toast.success('All notifications marked as read.');
    } finally {
      setMarkingAll(false);
    }
  };

  const handleOpenAction = async (item: LiveUserNotificationItem) => {
    await handleMarkRead(item);
    if (!item.action_url) return;
    if (item.action_url.startsWith('https://')) {
      window.open(item.action_url, '_blank', 'noopener,noreferrer');
      return;
    }
    navigate(item.action_url);
  };

  return (
    <div className="w-full max-w-5xl mx-auto space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-[#6B7280]">
          {isLiveSession
            ? `${unreadCount} unread update${unreadCount === 1 ? '' : 's'}`
            : 'Sign in with a live account to receive notifications.'}
        </p>
        {isLiveSession && (
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              fullWidth={false}
              className="h-9 px-3 text-xs"
              disabled={loading}
              onClick={() => void loadNotifications()}
            >
              <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} strokeWidth={DS_ICON_STROKE} />
              Refresh
            </Button>
            {unreadCount > 0 && (
              <Button
                type="button"
                variant="primary"
                fullWidth={false}
                className="h-9 px-3 text-xs"
                isLoading={markingAll}
                onClick={() => void handleMarkAllRead()}
              >
                <CheckCheck className="h-3.5 w-3.5" strokeWidth={DS_ICON_STROKE} />
                Mark All Read
              </Button>
            )}
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#DC2626] flex items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadNotifications()}
            className="font-semibold underline cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      <Card className="p-0 divide-y divide-[#E5E7EB] overflow-hidden">
        {loading && items.length === 0 ? (
          <div className="py-10 flex justify-center">
            <InlineLoading size="page" label="Loading notifications..." />
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            icon={<Bell className="h-5 w-5" strokeWidth={DS_ICON_STROKE} />}
            title="No notifications yet"
            description="Platform updates, security notices, and announcements will appear here."
          />
        ) : (
          items.map((item) => (
            <div
              key={item.id}
              onClick={() => {
                if (item.action_url) {
                  void handleOpenAction(item);
                } else if (!item.read) {
                  void handleMarkRead(item);
                }
              }}
              className={cn(
                'min-h-[56px] px-4 py-3.5 flex items-start justify-between gap-3 transition-colors cursor-pointer hover:bg-[#F6F8FF]',
                !item.read && 'bg-[#EAF0FF]/70'
              )}
            >
              <div className="flex items-start gap-3 min-w-0">
                <div
                  className={cn(
                    'h-9 w-9 rounded-full flex items-center justify-center shrink-0 mt-0.5',
                    !item.read
                      ? 'bg-[#EAF0FF] text-[#0B3CFF]'
                      : 'bg-[#F3F4F6] text-[#6B7280]'
                  )}
                >
                  <Bell className="h-4 w-4" strokeWidth={DS_ICON_STROKE} />
                </div>
                <div className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-[15px] text-[#111827] truncate">
                      {item.title}
                    </span>
                    {!item.read && (
                      <span
                        className="h-2 w-2 rounded-full bg-[#0B3CFF] shrink-0"
                        aria-label="Unread notification"
                      />
                    )}
                  </div>
                  <p className="text-[13px] text-[#6B7280] leading-snug line-clamp-2">{item.message}</p>
                  <p className="text-[12px] tabular-nums text-[#6B7280]">
                    {item.created_at ? formatDateTime(item.created_at) : '—'}
                  </p>
                </div>
              </div>

              {item.action_url && (
                <ExternalLink className="h-3.5 w-3.5 text-[#0B3CFF] shrink-0 mt-1" strokeWidth={DS_ICON_STROKE} />
              )}
            </div>
          ))
        )}
      </Card>
    </div>
  );
}
