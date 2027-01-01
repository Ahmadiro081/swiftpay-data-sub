import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { LARAVEL_API_ROUTES } from '../../../shared/constants/api';
import type {
  BeneficiaryServiceType,
  SavedBeneficiaryItem,
} from '../../../shared/constants/vtu';
import { useMobileAuth } from '../contexts/AuthContext';
import { mobileApiRequest } from '../services/mobileApiClient';
import { mobileNotify } from '../services/notify';
import { THEME } from '../theme/tokens';
import { ButtonLoadingContent, FintechInput, LoadingSpinner } from './FintechUI';

const demoBeneficiaryStore: Record<BeneficiaryServiceType, SavedBeneficiaryItem[]> = {
  airtime: [],
  data: [],
  electricity: [],
  cable: [],
};

export function SavedBeneficiariesBar({
  service,
  currentRecipient,
  currentNetwork,
  onSelect,
}: {
  service: BeneficiaryServiceType;
  currentRecipient: string;
  currentNetwork?: string;
  onSelect: (item: SavedBeneficiaryItem) => void;
}) {
  const { isDemoMode, authSource } = useMobileAuth();
  const isLive = !isDemoMode && authSource === 'laravel';
  const [items, setItems] = useState<SavedBeneficiaryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [nickname, setNickname] = useState('');

  const loadItems = useCallback(async () => {
    if (!isLive) {
      setItems([...demoBeneficiaryStore[service]]);
      return;
    }

    setLoading(true);
    try {
      const res = await mobileApiRequest<{ beneficiaries?: SavedBeneficiaryItem[] }>(
        `${LARAVEL_API_ROUTES.BENEFICIARIES.LIST}?service=${encodeURIComponent(service)}`,
        { method: 'GET' }
      );
      if (res.success && Array.isArray(res.data?.beneficiaries)) {
        setItems(res.data.beneficiaries);
      }
    } finally {
      setLoading(false);
    }
  }, [isLive, service]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  const handleSaveCurrent = async () => {
    const cleanRecipient = currentRecipient.trim();
    const cleanNickname = nickname.trim();
    if (!cleanRecipient) {
      mobileNotify.error('Enter a recipient number before saving.');
      return;
    }
    if (cleanNickname.length < 2) {
      mobileNotify.error('Enter a short nickname (at least 2 characters).');
      return;
    }

    if (!isLive) {
      const list = demoBeneficiaryStore[service];
      const existingIdx = list.findIndex((b) => b.recipient === cleanRecipient);
      const nextItem: SavedBeneficiaryItem = {
        id: existingIdx >= 0 ? list[existingIdx].id : `demo-ben-${Date.now()}`,
        service,
        network: currentNetwork ?? null,
        recipient: cleanRecipient,
        nickname: cleanNickname,
        last_used_at: new Date().toISOString(),
      };
      demoBeneficiaryStore[service] =
        existingIdx >= 0
          ? list.map((b, idx) => (idx === existingIdx ? nextItem : b))
          : [nextItem, ...list].slice(0, 25);
      setItems([...demoBeneficiaryStore[service]]);
      setAdding(false);
      setNickname('');
      mobileNotify.success(`Saved "${cleanNickname}" for 1-tap repeat purchase.`);
      return;
    }

    setSaving(true);
    try {
      const res = await mobileApiRequest<{ beneficiary?: SavedBeneficiaryItem }>(
        LARAVEL_API_ROUTES.BENEFICIARIES.LIST,
        {
          method: 'POST',
          body: JSON.stringify({
            service,
            network: currentNetwork ?? null,
            recipient: cleanRecipient,
            nickname: cleanNickname,
          }),
        }
      );
      if (!res.success || !res.data?.beneficiary) {
        mobileNotify.error(res.message || 'Could not save beneficiary.');
        return;
      }
      const saved = res.data.beneficiary;
      setItems((prev) => [saved, ...prev.filter((b) => b.id !== saved.id)]);
      setAdding(false);
      setNickname('');
      mobileNotify.success(res.message || 'Beneficiary saved.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!isLive) {
      demoBeneficiaryStore[service] = demoBeneficiaryStore[service].filter((b) => b.id !== id);
      setItems([...demoBeneficiaryStore[service]]);
      mobileNotify.info('Beneficiary removed.');
      return;
    }

    const res = await mobileApiRequest<Record<string, unknown>>(
      LARAVEL_API_ROUTES.BENEFICIARIES.DELETE(encodeURIComponent(id)),
      { method: 'DELETE' }
    );
    if (!res.success) {
      mobileNotify.error(res.message || 'Could not remove beneficiary.');
      return;
    }
    setItems((prev) => prev.filter((b) => b.id !== id));
    mobileNotify.info('Beneficiary removed.');
  };

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <View style={styles.titleRow}>
          <Text style={styles.title}>Saved Beneficiaries</Text>
          {loading ? <LoadingSpinner size="button" color={THEME.colors.electricBlue} /> : null}
        </View>
        {!adding ? (
          <Pressable onPress={() => setAdding(true)} hitSlop={8}>
            <Text style={styles.saveLink}>+ Save Current</Text>
          </Pressable>
        ) : null}
      </View>

      {adding ? (
        <View style={styles.addBox}>
          <FintechInput
            value={nickname}
            onChangeText={setNickname}
            placeholder="Nickname (e.g. My MTN, Mum)"
            editable={!saving}
          />
          <View style={styles.addActions}>
            <Pressable
              disabled={saving}
              style={styles.cancelBtn}
              onPress={() => {
                setAdding(false);
                setNickname('');
              }}
            >
              <Text style={styles.cancelBtnText}>Cancel</Text>
            </Pressable>
            <Pressable
              disabled={saving}
              style={styles.saveBtn}
              onPress={() => void handleSaveCurrent()}
            >
              {saving ? (
                <ButtonLoadingContent label="Saving..." />
              ) : (
                <Text style={styles.saveBtnText}>Save</Text>
              )}
            </Pressable>
          </View>
        </View>
      ) : null}

      {items.length === 0 ? (
        <Text style={styles.emptyText}>
          Save frequent numbers here for 1-tap repeat purchases.
        </Text>
      ) : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipList}
        >
          {items.map((item) => {
            const active = item.recipient === currentRecipient.trim();
            return (
              <View key={item.id} style={[styles.chip, active && styles.chipActive]}>
                <Pressable onPress={() => onSelect(item)} style={styles.chipBody}>
                  <Text style={styles.chipName}>{item.nickname}</Text>
                  <Text style={styles.chipPhone}>{item.recipient}</Text>
                </Pressable>
                <Pressable
                  onPress={() => void handleDelete(item.id)}
                  hitSlop={8}
                  style={styles.chipRemove}
                >
                  <Text style={styles.chipRemoveText}>✕</Text>
                </Pressable>
              </View>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.background,
    padding: 10,
    marginBottom: 8,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  title: {
    fontFamily: THEME.fonts.bold,
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
  },
  saveLink: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 11,
    fontWeight: '600',
    color: THEME.colors.electricBlue,
  },
  addBox: {
    gap: 8,
    marginBottom: 8,
  },
  addActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
  },
  cancelBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: THEME.radius.sm,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.white,
  },
  cancelBtnText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 11,
    color: THEME.colors.secondaryText,
  },
  saveBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: THEME.radius.sm,
    backgroundColor: THEME.colors.electricBlue,
  },
  saveBtnText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 11,
    color: THEME.colors.white,
  },
  emptyText: {
    fontFamily: THEME.fonts.regular,
    fontSize: 11,
    color: THEME.colors.secondaryText,
  },
  chipList: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 2,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.white,
    paddingLeft: 10,
    paddingRight: 6,
    paddingVertical: 5,
    gap: 6,
  },
  chipActive: {
    borderColor: THEME.colors.electricBlue,
    backgroundColor: THEME.colors.softBlue,
  },
  chipBody: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  chipName: {
    fontFamily: THEME.fonts.bold,
    fontSize: 11,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
  },
  chipPhone: {
    fontFamily: THEME.fonts.mono,
    fontSize: 10,
    color: THEME.colors.secondaryText,
  },
  chipRemove: {
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: THEME.colors.background,
  },
  chipRemoveText: {
    fontSize: 9,
    fontWeight: '700',
    color: THEME.colors.secondaryText,
  },
});
