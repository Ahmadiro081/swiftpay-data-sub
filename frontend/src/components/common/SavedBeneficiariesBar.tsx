import { useCallback, useEffect, useState } from 'react';
import { BookmarkPlus, UserCheck, X } from 'lucide-react';
import { LARAVEL_API_ROUTES } from '../../../../shared/constants/api';
import type {
  BeneficiaryServiceType,
  SavedBeneficiaryItem,
} from '../../../../shared/constants/vtu';
import { useAppState } from '../../contexts/AppStateContext';
import { apiRequest } from '../../services/apiClient';
import { toast } from '../../services/notify';
import { cn } from '../../utils/cn';
import { Button, Input, Spinner } from '../ui/primitives';

const DEMO_STORAGE_KEY = 'swiftpay_demo_beneficiaries_v1';

function readDemoBeneficiaries(service: BeneficiaryServiceType): SavedBeneficiaryItem[] {
  try {
    const raw = window.localStorage.getItem(DEMO_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedBeneficiaryItem[];
    return Array.isArray(parsed) ? parsed.filter((b) => b.service === service) : [];
  } catch {
    return [];
  }
}

function writeDemoBeneficiaries(all: SavedBeneficiaryItem[]): void {
  try {
    window.localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(all));
  } catch {
    // ignore storage quota errors
  }
}

export function SavedBeneficiariesBar({
  service,
  currentRecipient,
  currentNetwork,
  onSelect,
}: {
  service: BeneficiaryServiceType;
  currentRecipient: string;
  currentNetwork?: string;
  onSelect: (beneficiary: SavedBeneficiaryItem) => void;
}) {
  const { isLiveSession } = useAppState();
  const [items, setItems] = useState<SavedBeneficiaryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [adding, setAdding] = useState(false);
  const [nickname, setNickname] = useState('');

  const loadItems = useCallback(async () => {
    if (!isLiveSession) {
      setItems(readDemoBeneficiaries(service));
      return;
    }

    setLoading(true);
    try {
      const res = await apiRequest<{
        success?: boolean;
        data?: { beneficiaries?: SavedBeneficiaryItem[] };
      }>(`${LARAVEL_API_ROUTES.BENEFICIARIES.LIST}?service=${encodeURIComponent(service)}`, {
        method: 'GET',
      });
      if (res.ok && Array.isArray(res.data?.data?.beneficiaries)) {
        setItems(res.data.data.beneficiaries);
      }
    } finally {
      setLoading(false);
    }
  }, [isLiveSession, service]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  const handleSaveCurrent = async () => {
    const cleanRecipient = currentRecipient.trim();
    const cleanNickname = nickname.trim();
    if (!cleanRecipient) {
      toast.error('Enter a recipient number before saving.');
      return;
    }
    if (cleanNickname.length < 2) {
      toast.error('Enter a short nickname (at least 2 characters).');
      return;
    }

    if (!isLiveSession) {
      const all = (() => {
        try {
          const raw = window.localStorage.getItem(DEMO_STORAGE_KEY);
          return raw ? (JSON.parse(raw) as SavedBeneficiaryItem[]) : [];
        } catch {
          return [];
        }
      })();

      const existingIdx = all.findIndex(
        (b) => b.service === service && b.recipient === cleanRecipient
      );
      const nextItem: SavedBeneficiaryItem = {
        id: existingIdx >= 0 ? all[existingIdx].id : `demo-ben-${Date.now()}`,
        service,
        network: currentNetwork ?? null,
        recipient: cleanRecipient,
        nickname: cleanNickname,
        last_used_at: new Date().toISOString(),
      };
      const updatedAll =
        existingIdx >= 0
          ? all.map((b, idx) => (idx === existingIdx ? nextItem : b))
          : [nextItem, ...all].slice(0, 25);
      writeDemoBeneficiaries(updatedAll);
      setItems(updatedAll.filter((b) => b.service === service));
      setAdding(false);
      setNickname('');
      toast.success(`Saved "${cleanNickname}" for 1-tap repeat purchase.`);
      return;
    }

    setSaving(true);
    try {
      const res = await apiRequest<{
        success?: boolean;
        message?: string;
        data?: { beneficiary?: SavedBeneficiaryItem };
      }>(LARAVEL_API_ROUTES.BENEFICIARIES.LIST, {
        method: 'POST',
        body: JSON.stringify({
          service,
          network: currentNetwork ?? null,
          recipient: cleanRecipient,
          nickname: cleanNickname,
        }),
      });
      if (!res.ok || !res.data?.data?.beneficiary) {
        toast.error(res.error || 'Could not save beneficiary.');
        return;
      }
      const saved = res.data.data.beneficiary;
      setItems((prev) => [saved, ...prev.filter((b) => b.id !== saved.id)]);
      setAdding(false);
      setNickname('');
      toast.success(res.data.message || 'Beneficiary saved.');
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async (id: string) => {
    if (!isLiveSession) {
      try {
        const raw = window.localStorage.getItem(DEMO_STORAGE_KEY);
        const all = raw ? (JSON.parse(raw) as SavedBeneficiaryItem[]) : [];
        const updated = all.filter((b) => b.id !== id);
        writeDemoBeneficiaries(updated);
        setItems(updated.filter((b) => b.service === service));
        toast.info('Beneficiary removed.');
      } catch {
        // ignore
      }
      return;
    }

    const res = await apiRequest<{ success?: boolean }>(
      LARAVEL_API_ROUTES.BENEFICIARIES.DELETE(encodeURIComponent(id)),
      { method: 'DELETE' }
    );
    if (!res.ok) {
      toast.error(res.error || 'Could not remove beneficiary.');
      return;
    }
    setItems((prev) => prev.filter((b) => b.id !== id));
    toast.info('Beneficiary removed.');
  };

  return (
    <div className="space-y-2 pt-0.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#64748B]">
          <UserCheck className="h-3.5 w-3.5 text-[#2474E8]" />
          <span>{items.length > 0 ? `Saved (${items.length})` : 'Saved Numbers'}</span>
          {loading && <Spinner size="button" tone="primary" />}
        </div>

        {!adding && (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2474E8] hover:underline cursor-pointer whitespace-nowrap"
          >
            <BookmarkPlus className="h-3.5 w-3.5" />
            Save number
          </button>
        )}
      </div>

      {adding && (
        <div className="flex flex-col sm:flex-row gap-2">
          <Input
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
            placeholder="Nickname (e.g. My MTN, Mum)"
            maxLength={60}
            disabled={saving}
            className="h-9 text-xs bg-white"
          />
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="primary"
              size="sm"
              isLoading={saving}
              loadingText="Saving..."
              onClick={() => void handleSaveCurrent()}
            >
              Save
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={saving}
              onClick={() => {
                setAdding(false);
                setNickname('');
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}

      {items.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {items.map((item) => {
            const active = item.recipient === currentRecipient.trim();
            return (
              <div
                key={item.id}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border pl-3 pr-1.5 py-1 text-xs transition-colors',
                  active
                    ? 'border-[#2474E8] bg-[#EAF2FF] text-[#101D35]'
                    : 'border-[#E5EAF2] bg-white text-[#172033] hover:border-[#2474E8]'
                )}
              >
                <button
                  type="button"
                  onClick={() => onSelect(item)}
                  className="inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <span className="font-semibold">{item.nickname}</span>
                  <span className="font-mono text-xs text-[#64748B]">
                    {item.recipient}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleRemove(item.id)}
                  className="h-4 w-4 rounded-full inline-flex items-center justify-center text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#DC2626] cursor-pointer"
                  aria-label={`Remove ${item.nickname}`}
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
