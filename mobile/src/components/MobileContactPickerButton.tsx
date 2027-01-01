import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Contacts from 'expo-contacts';
import { normalizeNigerianPhone } from '../../../shared/constants/vtu';
import { mobileNotify } from '../services/notify';
import { THEME } from '../theme/tokens';

interface ContactItem {
  id: string;
  name: string;
  phone: string;
}

/**
 * OPay-style Contact Book button + searchable device contacts modal.
 */
export function MobileContactPickerButton({
  disabled = false,
  onSelectPhone,
}: {
  disabled?: boolean;
  onSelectPhone: (normalizedPhone: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [contacts, setContacts] = useState<ContactItem[]>([]);

  const handleOpen = async () => {
    if (disabled || loading) return;
    try {
      const { status } = await Contacts.requestPermissionsAsync();
      if (status !== 'granted') {
        mobileNotify.info('Allow Contacts permission in your phone settings to pick a contact.');
        return;
      }
      setOpen(true);
      setLoading(true);
      const { data } = await Contacts.getContactsAsync({
        fields: [Contacts.Fields.PhoneNumbers, Contacts.Fields.Name],
        sort: Contacts.SortTypes.FirstName,
      });

      const seen = new Set<string>();
      const parsed: ContactItem[] = [];
      for (const c of data) {
        const firstTel = c.phoneNumbers?.[0]?.number;
        if (!firstTel) continue;
        const normalized = normalizeNigerianPhone(firstTel);
        if (!normalized || seen.has(normalized)) continue;
        seen.add(normalized);
        parsed.push({
          id: `${c.id || normalized}-${parsed.length}`,
          name: (c.name || 'Unnamed Contact').trim(),
          phone: normalized,
        });
      }
      setContacts(parsed);
    } catch {
      mobileNotify.error('Unable to read device contacts right now.');
    } finally {
      setLoading(false);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter(
      (item) =>
        item.name.toLowerCase().includes(q) || item.phone.toLowerCase().includes(q)
    );
  }, [contacts, search]);

  return (
    <>
      <Pressable
        disabled={disabled}
        onPress={() => void handleOpen()}
        style={[styles.iconBtn, disabled && styles.disabled]}
        accessibilityLabel="Import from Contacts"
        hitSlop={6}
      >
        <Ionicons name="person-add-outline" size={18} color={THEME.colors.electricBlue} />
      </Pressable>

      <Modal
        visible={open}
        transparent
        animationType="slide"
        onRequestClose={() => setOpen(false)}
      >
        <View style={styles.backdrop}>
          <View style={styles.sheet}>
            <View style={styles.header}>
              <Text style={styles.title}>Select Contact</Text>
              <Pressable onPress={() => setOpen(false)} hitSlop={8}>
                <Ionicons name="close" size={22} color={THEME.colors.deepNavy} />
              </Pressable>
            </View>

            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder="Search name or phone number..."
              placeholderTextColor={THEME.colors.secondaryText}
              style={styles.searchInput}
            />

            {loading ? (
              <View style={styles.centerBox}>
                <ActivityIndicator color={THEME.colors.electricBlue} />
                <Text style={styles.helperText}>Loading contacts...</Text>
              </View>
            ) : filtered.length === 0 ? (
              <View style={styles.centerBox}>
                <Text style={styles.helperText}>No matching contacts found.</Text>
              </View>
            ) : (
              <FlatList
                data={filtered}
                keyExtractor={(item) => item.id}
                keyboardShouldPersistTaps="handled"
                renderItem={({ item }) => (
                  <Pressable
                    onPress={() => {
                      onSelectPhone(item.phone);
                      setOpen(false);
                      setSearch('');
                    }}
                    style={styles.row}
                  >
                    <View style={styles.avatar}>
                      <Text style={styles.avatarText}>
                        {item.name.slice(0, 1).toUpperCase()}
                      </Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.name} numberOfLines={1}>
                        {item.name}
                      </Text>
                      <Text style={styles.phone}>{item.phone}</Text>
                    </View>
                    <Ionicons
                      name="chevron-forward"
                      size={16}
                      color={THEME.colors.secondaryText}
                    />
                  </Pressable>
                )}
              />
            )}
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  iconBtn: {
    width: 42,
    height: 46,
    borderRadius: 12,
    backgroundColor: THEME.colors.softBlue,
    borderWidth: 1,
    borderColor: '#BFDBFE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: {
    opacity: 0.5,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: THEME.colors.white,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 18,
    maxHeight: '78%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  title: {
    fontFamily: THEME.fonts.bold,
    fontSize: 16,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
  },
  searchInput: {
    borderWidth: 1,
    borderColor: THEME.colors.border,
    borderRadius: 12,
    backgroundColor: THEME.colors.background,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: THEME.colors.deepNavy,
    marginBottom: 10,
  },
  centerBox: {
    paddingVertical: 32,
    alignItems: 'center',
    gap: 8,
  },
  helperText: {
    fontFamily: THEME.fonts.medium,
    fontSize: 13,
    color: THEME.colors.secondaryText,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: THEME.colors.border,
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: THEME.colors.softBlue,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
    fontWeight: '700',
    color: THEME.colors.electricBlue,
  },
  name: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 14,
    fontWeight: '600',
    color: THEME.colors.deepNavy,
  },
  phone: {
    fontFamily: THEME.fonts.mono,
    fontSize: 12.5,
    color: THEME.colors.secondaryText,
    marginTop: 2,
  },
});
