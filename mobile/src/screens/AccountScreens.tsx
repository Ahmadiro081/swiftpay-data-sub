import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  Image,
  Linking,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { LARAVEL_API_ROUTES } from '../../../shared/constants/api';
import { BUSINESS_IDENTITY, formatKobo, NIGERIAN_STATES } from '../../../shared/constants/vtu';
import { profileUpdateSchema, supportTicketSchema } from '../../../shared/validation';
import {
  canAccessAdminPortal,
  canAccessResellerPortal,
  canAccessSuperAdminPortal,
  useMobileAuth,
} from '../contexts/AuthContext';
import { getProfileAvatarSource } from '../utils/avatar';
import { useAppTheme } from '../contexts/ThemeContext';
import type { MainStackParamList } from '../navigation/AppNavigator';
import { ButtonLoadingContent, FintechInput, LoadingSpinner, StatusBadge } from '../components/FintechUI';
import { mobileApiRequest } from '../services/mobileApiClient';
import { showConfirmDialog } from '../services/confirmDialog';
import { mobileNotify } from '../services/notify';
import { THEME } from '../theme/tokens';

interface AccountNavItem {
  route: keyof MainStackParamList;
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  sub: string;
}

function AccountNavGroup({
  title,
  items,
  onNavigate,
}: {
  title: string;
  items: AccountNavItem[];
  onNavigate: (route: keyof MainStackParamList) => void;
}) {
  const { colors } = useAppTheme();
  return (
    <View style={styles.accountGroupWrap}>
      <Text style={[styles.accountGroupLabel, { color: colors.textSecondary }]}>{title}</Text>
      <View
        style={[
          styles.navGroupCard,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        {items.map((item, idx) => (
          <Pressable
            key={item.route}
            style={({ pressed }) => [
              styles.navCardRow,
              idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
              pressed && { opacity: 0.82 },
            ]}
            onPress={() => onNavigate(item.route)}
          >
            <View style={[styles.navCardIconBox, { backgroundColor: colors.surfaceElevated }]}>
              <Ionicons name={item.icon} size={17} color={colors.primary} />
            </View>
            <View style={styles.navCardTextCol}>
              <Text style={[styles.menuBtnText, { color: colors.textPrimary }]}>{item.title}</Text>
              <Text style={[styles.navCardSub, { color: colors.textSecondary }]} numberOfLines={1}>
                {item.sub}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
          </Pressable>
        ))}
      </View>
    </View>
  );
}

export function ProfileScreen() {
  const {
    user,
    biometricEnabledForCurrentUser,
    signOut,
    updateUserGender,
  } = useMobileAuth();
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>();
  const { colors } = useAppTheme();
  const [signingOut, setSigningOut] = useState(false);
  const isReseller = canAccessResellerPortal(user);
  const isSuperAdmin = canAccessSuperAdminPortal(user);

  const handleConfirmSignOut = () => {
    if (signingOut) return;
    showConfirmDialog({
      title: 'Sign Out?',
      description: 'You will be signed out of your SWIFTPAY DATA SUB session on this device.',
      confirmLabel: 'Sign Out',
      variant: 'danger',
      onConfirm: () => {
        setSigningOut(true);
        void signOut().finally(() => setSigningOut(false));
      },
    });
  };

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.profileHero}>
        <View style={styles.heroGlowBlue} />
        <View style={styles.profileHeroTopRow}>
          <View style={styles.avatar}>
            <Image
              source={getProfileAvatarSource(user?.gender)}
              style={styles.avatarImage}
              resizeMode="cover"
            />
          </View>
          <View style={styles.profileHeroTextCol}>
            <Text style={styles.heroName} numberOfLines={1}>
              {user?.fullName || 'SwiftPay User'}
            </Text>
            <Text style={styles.heroMeta} numberOfLines={1}>
              {user?.email || 'No email available'}
            </Text>
            <Text style={styles.heroMeta} numberOfLines={1}>
              {user?.phone || 'No phone'} · {user?.state || 'Katsina'}, Nigeria
            </Text>
          </View>
        </View>
        <View style={styles.heroPillRow}>
          <View style={styles.heroPill}>
            <Text style={styles.heroPillText}>
              {(user?.role || 'customer')
                .replace(/_/g, ' ')
                .replace(/\b\w/g, (c) => c.toUpperCase())}{' '}
              · Ref: {user?.referralCode || 'N/A'}
            </Text>
          </View>
          {user?.status ? <StatusBadge status={user.status} /> : null}
        </View>
      </View>

      {isSuperAdmin ? (
        <View style={[styles.card, styles.compactCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <View style={styles.sectionHeaderRow}>
            <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>Platform-Wide Admin Settings</Text>
            <View style={styles.adminSettingsBadge}>
              <Text style={styles.adminSettingsBadgeText}>SUPER ADMIN</Text>
            </View>
          </View>
          <View style={styles.adminSettingsBtnRow}>
            <Pressable
              style={styles.adminSettingsPrimaryBtn}
              onPress={() => navigation.navigate('AdminPlatformSettings')}
              accessibilityRole="button"
              accessibilityLabel="Open Platform Settings"
            >
              <Text style={styles.adminSettingsPrimaryBtnText}>Platform Settings</Text>
            </Pressable>
            <Pressable
              style={styles.adminSettingsSecondaryBtn}
              onPress={() => navigation.navigate('MainTabs', { screen: 'AdminConsole' })}
              accessibilityRole="button"
              accessibilityLabel="Open Admin Console"
            >
              <Text style={styles.adminSettingsSecondaryBtnText}>Admin Console</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      <AccountNavGroup
        title="Account & Security"
        onNavigate={(route) => navigation.navigate(route as never)}
        items={[
          {
            route: 'AccountDetails',
            icon: 'person-outline',
            title: 'Account Details',
            sub: 'Profile info, phone, state & edit',
          },
          {
            route: 'SecuritySettings',
            icon: 'shield-checkmark-outline',
            title: 'Security',
            sub: `${biometricEnabledForCurrentUser ? 'Fingerprint on' : 'Fingerprint off'} · ${user?.transactionPinSet ? 'PIN set' : 'PIN not set'}`,
          },
          {
            route: 'Preferences',
            icon: 'options-outline',
            title: 'Preferences',
            sub: 'Device alerts & balance visibility',
          },
        ]}
      />

      <AccountNavGroup
        title="Services & Support"
        onNavigate={(route) => navigation.navigate(route as never)}
        items={[
          ...(isReseller
            ? [
                {
                  route: 'ResellerPortal' as const,
                  icon: 'storefront-outline' as const,
                  title: 'Open Reseller Portal',
                  sub: 'Sub-agents, bulk tools & API',
                },
              ]
            : []),
          {
            route: 'Referrals',
            icon: 'gift-outline',
            title: 'Referrals & Rewards',
            sub: 'Share code & track commissions',
          },
          {
            route: 'Notifications',
            icon: 'notifications-outline',
            title: 'Notifications',
            sub: 'Alerts, receipts & announcements',
          },
          {
            route: 'Support',
            icon: 'help-circle-outline',
            title: 'Support Tickets',
            sub: 'Get help or report an issue',
          },
          {
            route: 'AboutApp',
            icon: 'information-circle-outline',
            title: 'About SwiftPay',
            sub: 'App version, headquarters & contact',
          },
        ]}
      />

      <View style={styles.signOutSection}>
        <Pressable
          style={({ pressed }) => [
            styles.logoutBtn,
            signingOut && styles.disabledBtn,
            pressed && !signingOut && { opacity: 0.85 },
          ]}
          disabled={signingOut}
          onPress={handleConfirmSignOut}
        >
          {signingOut ? (
            <ButtonLoadingContent label="Signing out..." color={THEME.colors.danger} />
          ) : (
            <View style={styles.logoutInnerRow}>
              <Ionicons name="log-out-outline" size={17} color={THEME.colors.danger} />
              <Text style={styles.logoutText}>Sign Out</Text>
            </View>
          )}
        </Pressable>
      </View>
    </ScrollView>
  );
}

export function AccountDetailsScreen() {
  const { user, isDemoMode, authSource, updateUserProfile, updateUserGender } = useMobileAuth();
  const { colors } = useAppTheme();
  const isReseller = canAccessResellerPortal(user);
  const isAdmin = canAccessAdminPortal(user);
  const isLiveLaravelSession = !isDemoMode && authSource === 'laravel';

  const [editingProfile, setEditingProfile] = useState(false);
  const [profileFullName, setProfileFullName] = useState(user?.fullName || '');
  const [profilePhone, setProfilePhone] = useState(user?.phone || '');
  const [profileState, setProfileState] = useState(user?.state || 'Katsina');
  const [profileBusinessName, setProfileBusinessName] = useState(
    isReseller ? user.businessName || '' : ''
  );
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [profileSuccess, setProfileSuccess] = useState('');
  const [statePickerOpen, setStatePickerOpen] = useState(false);
  const [stateSearch, setStateSearch] = useState('');

  useEffect(() => {
    if (!user || editingProfile) return;
    setProfileFullName(user.fullName || '');
    setProfilePhone(user.phone || '');
    setProfileState(user.state || 'Katsina');
    setProfileBusinessName(canAccessResellerPortal(user) ? user.businessName || '' : '');
  }, [user, editingProfile]);

  const filteredStates = useMemo(() => {
    const q = stateSearch.trim().toLowerCase();
    if (!q) return [...NIGERIAN_STATES];
    return NIGERIAN_STATES.filter((st) => st.toLowerCase().includes(q));
  }, [stateSearch]);

  const handleOpenProfileEditor = () => {
    setProfileError('');
    setProfileSuccess('');
    setProfileFullName(user?.fullName || '');
    setProfilePhone(user?.phone || '');
    setProfileState(user?.state || 'Katsina');
    setProfileBusinessName(isReseller ? user.businessName || '' : '');
    setEditingProfile(true);
  };

  const handleSaveProfile = async () => {
    if (profileSaving || !user) return;
    setProfileError('');
    setProfileSuccess('');

    const parsed = profileUpdateSchema.safeParse({
      fullName: profileFullName,
      phone: profilePhone,
      state: profileState,
      ...(isReseller ? { businessName: profileBusinessName } : {}),
    });

    if (!parsed.success) {
      setProfileError(parsed.error.issues[0]?.message || 'Check your profile details.');
      return;
    }

    setProfileSaving(true);
    try {
      const result = await updateUserProfile(parsed.data);
      if (!result.ok) {
        setProfileError(result.error || 'Could not update profile.');
        return;
      }
      setEditingProfile(false);
      setProfileSuccess(
        isLiveLaravelSession
          ? 'Profile updated successfully.'
          : 'Profile updated in local demo session.'
      );
    } finally {
      setProfileSaving(false);
    }
  };

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      <View style={[styles.card, styles.compactCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <View style={styles.sectionHeaderRow}>
          <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>Account Details</Text>
          {!editingProfile ? (
            <Pressable
              onPress={handleOpenProfileEditor}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Edit profile"
            >
              <Text style={styles.recheckLink}>Edit Profile</Text>
            </Pressable>
          ) : (
            <Pressable
              onPress={() => {
                setProfileError('');
                setEditingProfile(false);
              }}
              disabled={profileSaving}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Cancel editing profile"
            >
              <Text style={styles.cancelEditLink}>Cancel</Text>
            </Pressable>
          )}
        </View>

        {profileSuccess && !editingProfile ? (
          <View style={[styles.biometricFeedbackBox, styles.biometricFeedbackInfo, { marginTop: 0, marginBottom: 10 }]}>
            <Text style={styles.biometricFeedbackText}>{profileSuccess}</Text>
          </View>
        ) : null}

        {editingProfile ? (
          <View style={styles.editProfileForm}>
            <Text style={styles.editFieldLabel}>FULL NAME</Text>
            <FintechInput
              value={profileFullName}
              onChangeText={(text) => {
                setProfileFullName(text);
                if (profileError) setProfileError('');
              }}
              editable={!profileSaving}
              placeholder="Enter your full name"
              autoCapitalize="words"
              accessibilityLabel="Full Name"
            />

            <Text style={[styles.editFieldLabel, styles.fieldGap]}>PHONE NUMBER</Text>
            <FintechInput
              value={profilePhone}
              onChangeText={(text) => {
                setProfilePhone(text);
                if (profileError) setProfileError('');
              }}
              editable={!profileSaving}
              placeholder="0803 123 4567"
              keyboardType="phone-pad"
              accessibilityLabel="Phone Number"
            />

            <Text style={[styles.editFieldLabel, styles.fieldGap]}>STATE</Text>
            <Pressable
              style={styles.stateTrigger}
              disabled={profileSaving}
              onPress={() => {
                setStateSearch('');
                setStatePickerOpen(true);
              }}
              accessibilityRole="button"
              accessibilityLabel="Select State"
            >
              <Text style={styles.stateTriggerText} numberOfLines={1}>
                {profileState || 'Select your State'}
              </Text>
              <Text style={styles.stateTriggerChevron}>▾</Text>
            </Pressable>

            {isReseller ? (
              <>
                <Text style={[styles.editFieldLabel, styles.fieldGap]}>
                  BUSINESS / AGENCY NAME
                </Text>
                <FintechInput
                  value={profileBusinessName}
                  onChangeText={(text) => {
                    setProfileBusinessName(text);
                    if (profileError) setProfileError('');
                  }}
                  editable={!profileSaving}
                  placeholder="Optional business name"
                  autoCapitalize="words"
                  accessibilityLabel="Business Name"
                />
              </>
            ) : null}

            <Text style={[styles.editFieldLabel, styles.fieldGap]}>
              PROFILE AVATAR
            </Text>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
              {(['male', 'female'] as const).map((g) => {
                const selected = (user?.gender ?? 'male') === g;
                return (
                  <Pressable
                    key={g}
                    disabled={profileSaving}
                    onPress={() => {
                      void updateUserGender(g).then((res) => {
                        if (res.ok) mobileNotify.success(`Avatar updated (${g === 'female' ? 'Female' : 'Male'}).`);
                        else if (res.error) mobileNotify.error(res.error);
                      });
                    }}
                    style={{
                      flex: 1,
                      paddingVertical: 10,
                      borderRadius: 12,
                      borderWidth: 1.5,
                      borderColor: selected ? '#2474E8' : colors.border,
                      backgroundColor: selected ? '#EAF2FF' : colors.background,
                      alignItems: 'center',
                    }}
                  >
                    <Text
                      style={{
                        fontFamily: THEME.fonts.bold,
                        fontSize: 12.5,
                        fontWeight: '700',
                        color: selected ? '#101D35' : colors.textSecondary,
                      }}
                    >
                      {g === 'female' ? 'Female' : 'Male'}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {profileError ? (
              <View style={styles.errorBanner} accessibilityRole="alert">
                <Text style={styles.errorText}>{profileError}</Text>
              </View>
            ) : null}

            <Pressable
              style={[styles.primaryBtn, profileSaving && styles.disabledBtn]}
              disabled={profileSaving}
              onPress={() => void handleSaveProfile()}
              accessibilityRole="button"
              accessibilityLabel="Save Profile Changes"
            >
              {profileSaving ? (
                <ButtonLoadingContent label="Saving..." color={THEME.colors.white} />
              ) : (
                <Text style={styles.primaryBtnText}>Save Profile Changes</Text>
              )}
            </Pressable>
          </View>
        ) : (
          <>
            <View style={styles.infoRow}>
              <Text style={[styles.infoKey, { color: colors.textSecondary }]}>Full Name</Text>
              <Text style={[styles.infoVal, { color: colors.textPrimary }]}>{user?.fullName || '—'}</Text>
            </View>
            <View style={styles.infoRow}>
              <Text style={[styles.infoKey, { color: colors.textSecondary }]}>Email</Text>
              <Text style={[styles.infoVal, { color: colors.textPrimary }]}>{user?.email || '—'}</Text>
            </View>
            <View style={styles.infoRow}>
              <Text style={[styles.infoKey, { color: colors.textSecondary }]}>Phone</Text>
              <Text style={[styles.infoValMono, { color: colors.textPrimary }]}>{user?.phone || '—'}</Text>
            </View>
            <View style={styles.infoRow}>
              <Text style={[styles.infoKey, { color: colors.textSecondary }]}>State</Text>
              <Text style={[styles.infoVal, { color: colors.textPrimary }]}>{user?.state || '—'}</Text>
            </View>
            <View style={styles.infoRow}>
              <Text style={[styles.infoKey, { color: colors.textSecondary }]}>Account Type</Text>
              <Text style={[styles.infoVal, { color: colors.textPrimary }]}>
                {isAdmin
                  ? 'Administrator'
                  : isReseller
                  ? `Reseller (${user.resellerLevel})`
                  : 'Customer'}
              </Text>
            </View>
            {isReseller ? (
              <View style={styles.infoRow}>
                <Text style={[styles.infoKey, { color: colors.textSecondary }]}>Business Name</Text>
                <Text style={[styles.infoVal, { color: colors.textPrimary }]}>{user.businessName || '—'}</Text>
              </View>
            ) : null}
            <View style={styles.infoRow}>
              <Text style={[styles.infoKey, { color: colors.textSecondary }]}>Verification</Text>
              <Text style={[styles.infoVal, { color: colors.textPrimary }]}>
                {user?.emailVerified ? 'Email Verified' : 'Email Pending'} ·{' '}
                {user?.kycVerified ? 'KYC Verified' : 'KYC Pending'}
              </Text>
            </View>
          </>
        )}
      </View>

      <Modal
        visible={statePickerOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setStatePickerOpen(false)}
      >
        <View style={styles.stateModalBackdrop}>
          <SafeAreaView style={styles.stateModalSheet} edges={['bottom']}>
            <View style={styles.stateModalHeader}>
              <Text style={styles.sectionTitle}>Select State</Text>
              <Pressable onPress={() => setStatePickerOpen(false)} hitSlop={10}>
                <Text style={styles.recheckLink}>Close</Text>
              </Pressable>
            </View>
            <FintechInput
              value={stateSearch}
              onChangeText={setStateSearch}
              placeholder="Search Nigerian state or FCT..."
              autoCapitalize="words"
              autoCorrect={false}
            />
            <FlatList
              data={filteredStates}
              keyExtractor={(item) => item}
              keyboardShouldPersistTaps="handled"
              style={styles.stateModalList}
              renderItem={({ item }) => {
                const selected = item === profileState;
                return (
                  <Pressable
                    style={[styles.stateOption, selected && styles.stateOptionSelected]}
                    onPress={() => {
                      setProfileState(item);
                      setStatePickerOpen(false);
                      if (profileError) setProfileError('');
                    }}
                  >
                    <Text
                      style={[
                        styles.stateOptionText,
                        selected && styles.stateOptionTextSelected,
                      ]}
                    >
                      {item}
                    </Text>
                    {selected ? <Text style={styles.stateOptionCheck}>✓</Text> : null}
                  </Pressable>
                );
              }}
            />
          </SafeAreaView>
        </View>
      </Modal>
    </ScrollView>
  );
}

export function PreferencesScreen() {
  const { user, localPreferences, updateLocalPreference } = useMobileAuth();
  const { colors } = useAppTheme();
  const isAdmin = canAccessAdminPortal(user);

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      <View style={[styles.card, styles.compactCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <View style={styles.sectionHeaderRow}>
          <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
            {isAdmin ? 'Device Preferences' : 'Preferences'}
          </Text>
        </View>
        <Text style={[styles.sectionHint, { color: colors.textSecondary }]}>
          {isAdmin
            ? 'Customize display preferences on this device.'
            : 'Customize how your balance and alerts appear on this device.'}
        </Text>

        <View style={styles.settingRow}>
          <View style={styles.settingTextCol}>
            <Text style={[styles.settingLabel, { color: colors.textPrimary }]}>Order &amp; Wallet Alerts</Text>
            <Text style={[styles.settingDesc, { color: colors.textSecondary }]}>Show alerts for orders and wallet credits</Text>
          </View>
          <Switch
            value={localPreferences.orderAlertsEnabled}
            onValueChange={(v) => updateLocalPreference('orderAlertsEnabled', v)}
            trackColor={{ false: THEME.colors.border, true: THEME.colors.softBlue }}
            thumbColor={
              localPreferences.orderAlertsEnabled ? THEME.colors.electricBlue : '#94A3B8'
            }
          />
        </View>

        <View style={styles.settingRow}>
          <View style={styles.settingTextCol}>
            <Text style={[styles.settingLabel, { color: colors.textPrimary }]}>Hide Balance on Home</Text>
            <Text style={[styles.settingDesc, { color: colors.textSecondary }]}>Mask wallet balance on the Dashboard screen</Text>
          </View>
          <Switch
            value={localPreferences.hideBalanceOnHome}
            onValueChange={(v) => updateLocalPreference('hideBalanceOnHome', v)}
            trackColor={{ false: THEME.colors.border, true: THEME.colors.softBlue }}
            thumbColor={
              localPreferences.hideBalanceOnHome ? THEME.colors.electricBlue : '#94A3B8'
            }
          />
        </View>

        <View style={[styles.settingRow, styles.settingRowLast]}>
          <View style={styles.settingTextCol}>
            <Text style={[styles.settingLabel, { color: colors.textPrimary }]}>Promotional Offers</Text>
            <Text style={[styles.settingDesc, { color: colors.textSecondary }]}>Local preview toggle for tariff announcements</Text>
          </View>
          <Switch
            value={localPreferences.promoAlertsEnabled}
            onValueChange={(v) => updateLocalPreference('promoAlertsEnabled', v)}
            trackColor={{ false: THEME.colors.border, true: THEME.colors.softBlue }}
            thumbColor={
              localPreferences.promoAlertsEnabled ? THEME.colors.electricBlue : '#94A3B8'
            }
          />
        </View>
      </View>
    </ScrollView>
  );
}

export function SecuritySettingsScreen() {
  const {
    user,
    isDemoMode,
    authSource,
    biometricAvailability,
    biometricEnabledForCurrentUser,
    biometricAccountHint,
    biometricBusy,
    enableBiometricLogin,
    disableBiometricLogin,
    refreshBiometricStatus,
    refreshLaravelWalletData,
    markTransactionPinSet,
  } = useMobileAuth();
  const { colors } = useAppTheme();
  const isLiveLaravelSession = !isDemoMode && authSource === 'laravel';

  const [pinEditorOpen, setPinEditorOpen] = useState(false);
  const [currentPinInput, setCurrentPinInput] = useState('');
  const [newPinInput, setNewPinInput] = useState('');
  const [confirmPinInput, setConfirmPinInput] = useState('');
  const [pinSaving, setPinSaving] = useState(false);
  const [pinFeedback, setPinFeedback] = useState('');
  const [pinIsError, setPinIsError] = useState(false);
  const [biometricMessage, setBiometricMessage] = useState('');
  const [biometricIsError, setBiometricIsError] = useState(false);

  const handleToggleBiometric = async () => {
    setBiometricMessage('');
    setBiometricIsError(false);

    if (biometricEnabledForCurrentUser) {
      await disableBiometricLogin();
      setBiometricMessage('Fingerprint login disabled and stored session credential removed.');
      return;
    }

    const result = await enableBiometricLogin();
    if (!result.ok) {
      setBiometricIsError(true);
      setBiometricMessage(result.error || 'Could not enable fingerprint login.');
      return;
    }

    setBiometricMessage(
      'Fingerprint login enabled for your account. Your enrollment persists across sign-out and app restarts.'
    );
  };

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      <View style={[styles.card, styles.compactCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <View style={styles.sectionHeaderRow}>
          <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>Security &amp; Fingerprint Login</Text>
          <Pressable
            onPress={() => void refreshBiometricStatus()}
            disabled={biometricBusy}
          >
            <Text style={styles.recheckLink}>Re-check</Text>
          </Pressable>
        </View>

        <View style={styles.infoRow}>
          <Text style={[styles.infoKey, { color: colors.textSecondary }]}>Biometric Sensor</Text>
          <Text style={[styles.infoVal, { color: colors.textPrimary }]}>
            {biometricAvailability?.statusLabel || 'Checking device...'}
          </Text>
        </View>
        <View style={styles.infoRow}>
          <Text style={[styles.infoKey, { color: colors.textSecondary }]}>Fingerprint Login</Text>
          <Text style={[styles.infoVal, { color: colors.textPrimary }]}>
            {biometricEnabledForCurrentUser ? 'Enabled (This Account)' : 'Disabled'}
          </Text>
        </View>
        <View style={styles.infoRow}>
          <Text style={[styles.infoKey, { color: colors.textSecondary }]}>Two-Factor Auth</Text>
          <Text style={[styles.infoVal, { color: colors.textPrimary }]}>
            {user?.twoFactorEnabled ? 'Enabled (Account Flag)' : 'Not Enabled'}
          </Text>
        </View>
        <View style={styles.infoRow}>
          <Text style={[styles.infoKey, { color: colors.textSecondary }]}>Transaction PIN</Text>
          <Text style={[styles.infoVal, { color: colors.textPrimary }]}>
            {user?.transactionPinSet ? 'Configured (Hidden)' : 'Not Set'}
          </Text>
        </View>
        {isLiveLaravelSession ? (
          <View style={styles.fieldGap}>
            <Pressable
              style={styles.enableBiometricBtn}
              onPress={() => {
                setPinEditorOpen((prev) => !prev);
                setPinFeedback('');
                setPinIsError(false);
              }}
            >
              <Text style={styles.enableBiometricText}>
                {pinEditorOpen
                  ? 'Cancel PIN Edit'
                  : user?.transactionPinSet
                    ? 'Change Transaction PIN'
                    : 'Set 4-Digit Transaction PIN'}
              </Text>
            </Pressable>

            {pinEditorOpen ? (
              <View style={styles.fieldGap}>
                {user?.transactionPinSet ? (
                  <>
                    <Text style={styles.editFieldLabel}>CURRENT 4-DIGIT PIN</Text>
                    <FintechInput
                      value={currentPinInput}
                      onChangeText={(text) =>
                        setCurrentPinInput(text.replace(/\D/g, '').slice(0, 4))
                      }
                      keyboardType="number-pad"
                      secureTextEntry
                      maxLength={4}
                      placeholder="••••"
                      editable={!pinSaving}
                    />
                  </>
                ) : null}

                <Text style={[styles.editFieldLabel, styles.fieldGap]}>NEW 4-DIGIT PIN</Text>
                <FintechInput
                  value={newPinInput}
                  onChangeText={(text) => setNewPinInput(text.replace(/\D/g, '').slice(0, 4))}
                  keyboardType="number-pad"
                  secureTextEntry
                  maxLength={4}
                  placeholder="••••"
                  editable={!pinSaving}
                />

                <Text style={[styles.editFieldLabel, styles.fieldGap]}>CONFIRM 4-DIGIT PIN</Text>
                <FintechInput
                  value={confirmPinInput}
                  onChangeText={(text) =>
                    setConfirmPinInput(text.replace(/\D/g, '').slice(0, 4))
                  }
                  keyboardType="number-pad"
                  secureTextEntry
                  maxLength={4}
                  placeholder="••••"
                  editable={!pinSaving}
                />

                {pinFeedback ? (
                  <View
                    style={[
                      styles.biometricFeedbackBox,
                      pinIsError ? styles.biometricFeedbackError : styles.biometricFeedbackInfo,
                    ]}
                  >
                    <Text
                      style={[
                        styles.biometricFeedbackText,
                        pinIsError && styles.biometricFeedbackErrorText,
                      ]}
                    >
                      {pinFeedback}
                    </Text>
                  </View>
                ) : null}

                <Pressable
                  disabled={pinSaving}
                  style={[styles.enableBiometricBtn, styles.fieldGap]}
                  onPress={async () => {
                    if (pinSaving) return;
                    setPinFeedback('');
                    setPinIsError(false);

                    if (user?.transactionPinSet && !/^\d{4}$/.test(currentPinInput.trim())) {
                      setPinIsError(true);
                      setPinFeedback('Enter your current 4-digit transaction PIN.');
                      return;
                    }
                    if (!/^\d{4}$/.test(newPinInput.trim())) {
                      setPinIsError(true);
                      setPinFeedback('New transaction PIN must be exactly 4 digits.');
                      return;
                    }
                    if (newPinInput.trim() !== confirmPinInput.trim()) {
                      setPinIsError(true);
                      setPinFeedback('Transaction PIN confirmation does not match.');
                      return;
                    }

                    setPinSaving(true);
                    try {
                      const res = await mobileApiRequest<{ transaction_pin_set?: boolean }>(
                        LARAVEL_API_ROUTES.AUTH.TRANSACTION_PIN,
                        {
                          method: 'POST',
                          body: JSON.stringify({
                            ...(user?.transactionPinSet
                              ? { current_pin: currentPinInput.trim() }
                              : {}),
                            pin: newPinInput.trim(),
                            pin_confirmation: confirmPinInput.trim(),
                          }),
                        }
                      );
                      if (!res.success) {
                        const msg = res.message || 'Unable to save transaction PIN.';
                        if (msg.toLowerCase().includes('current')) {
                          markTransactionPinSet();
                        }
                        setPinIsError(true);
                        setPinFeedback(msg);
                        mobileNotify.error(msg);
                        return;
                      }
                      setCurrentPinInput('');
                      setNewPinInput('');
                      setConfirmPinInput('');
                      setPinEditorOpen(false);
                      markTransactionPinSet();
                      const msg = res.message || 'Transaction PIN saved.';
                      setPinFeedback(msg);
                      mobileNotify.success(msg);
                      void refreshLaravelWalletData();
                    } finally {
                      setPinSaving(false);
                    }
                  }}
                >
                  {pinSaving ? (
                    <ButtonLoadingContent label="Saving..." color={THEME.colors.electricBlue} />
                  ) : (
                    <Text style={styles.enableBiometricText}>
                      {user?.transactionPinSet ? 'Update Transaction PIN' : 'Save Transaction PIN'}
                    </Text>
                  )}
                </Pressable>
              </View>
            ) : pinFeedback ? (
              <View
                style={[
                  styles.biometricFeedbackBox,
                  pinIsError ? styles.biometricFeedbackError : styles.biometricFeedbackInfo,
                ]}
              >
                <Text
                  style={[
                    styles.biometricFeedbackText,
                    pinIsError && styles.biometricFeedbackErrorText,
                  ]}
                >
                  {pinFeedback}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}
        {!isLiveLaravelSession ? (
          <View style={styles.biometricNoticeBox}>
            <Text style={styles.biometricNoticeText}>
              Sign in with your account to enable device fingerprint login.
            </Text>
          </View>
        ) : (
          <>
            {biometricMessage ? (
              <View
                style={[
                  styles.biometricFeedbackBox,
                  biometricIsError ? styles.biometricFeedbackError : styles.biometricFeedbackInfo,
                ]}
              >
                <Text
                  style={[
                    styles.biometricFeedbackText,
                    biometricIsError && styles.biometricFeedbackErrorText,
                  ]}
                >
                  {biometricMessage}
                </Text>
              </View>
            ) : null}

            {!biometricEnabledForCurrentUser &&
            biometricAccountHint &&
            user &&
            biometricAccountHint.userId !== user.id ? (
              <View style={styles.biometricNoticeBox}>
                <Text style={styles.biometricNoticeText}>
                  Another account ({biometricAccountHint.maskedIdentifier}) has fingerprint login enabled on this device. Enabling it here will switch to your account.
                </Text>
              </View>
            ) : null}

            <Pressable
              style={[
                biometricEnabledForCurrentUser
                  ? styles.disableBiometricBtn
                  : styles.enableBiometricBtn,
                (biometricBusy ||
                  (!biometricEnabledForCurrentUser && !biometricAvailability?.isAvailable)) &&
                  styles.disabledBtn,
              ]}
              disabled={
                biometricBusy ||
                (!biometricEnabledForCurrentUser && !biometricAvailability?.isAvailable)
              }
              onPress={() => void handleToggleBiometric()}
            >
              {biometricBusy ? (
                <ButtonLoadingContent
                  label="Verifying..."
                  color={
                    biometricEnabledForCurrentUser ? THEME.colors.danger : THEME.colors.electricBlue
                  }
                />
              ) : (
                <Text
                  style={
                    biometricEnabledForCurrentUser
                      ? styles.disableBiometricText
                      : styles.enableBiometricText
                  }
                >
                  {biometricEnabledForCurrentUser
                    ? 'Disable Fingerprint Login'
                    : 'Enable Fingerprint Login'}
                </Text>
              )}
            </Pressable>

            <Text style={[styles.biometricFootnote, { color: colors.textSecondary }]}>
              Protected by your 4-digit PIN and device fingerprint.
            </Text>
          </>
        )}
      </View>
    </ScrollView>
  );
}

export function AboutAppScreen() {
  const { colors } = useAppTheme();
  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      <View style={[styles.card, styles.compactCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>About {BUSINESS_IDENTITY.name}</Text>
        <View style={styles.infoRow}>
          <Text style={[styles.infoKey, { color: colors.textSecondary }]}>Platform</Text>
          <Text style={[styles.infoVal, { color: colors.textPrimary }]}>{BUSINESS_IDENTITY.name}</Text>
        </View>
        <View style={styles.infoRow}>
          <Text style={[styles.infoKey, { color: colors.textSecondary }]}>App Version</Text>
          <Text style={[styles.infoValMono, { color: colors.textPrimary }]}>
            v{Constants.expoConfig?.version || '1.0.4'}
          </Text>
        </View>
        <View style={styles.infoRow}>
          <Text style={[styles.infoKey, { color: colors.textSecondary }]}>Headquarters</Text>
          <Text style={[styles.infoVal, { color: colors.textPrimary }]}>{BUSINESS_IDENTITY.headquarters}</Text>
        </View>
        <View style={styles.infoRow}>
          <Text style={[styles.infoKey, { color: colors.textSecondary }]}>Support Contact</Text>
          <Text style={[styles.infoVal, { color: colors.textPrimary }]}>{BUSINESS_IDENTITY.supportEmail}</Text>
        </View>
        <Pressable
          style={styles.infoRow}
          onPress={() => void Linking.openURL(BUSINESS_IDENTITY.whatsappUrl)}
        >
          <Text style={[styles.infoKey, { color: colors.textSecondary }]}>WhatsApp Support</Text>
          <Text style={[styles.infoValMono, { color: '#16A34A' }]}>
            {BUSINESS_IDENTITY.whatsappNumber} ›
          </Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

interface LiveMobileReferralOverview {
  referral_code: string;
  total_referrals: number;
  active_referrals: number;
  total_commission_kobo: number;
  referrals: Array<{
    id: string;
    name: string;
    account_type: string;
    status: string;
    joined_at: string | null;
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

export function ReferralsScreen() {
  const { user, isDemoMode, authSource } = useMobileAuth();
  const isLive = !isDemoMode && authSource === 'laravel';
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState<LiveMobileReferralOverview | null>(null);

  const loadReferrals = useCallback(async () => {
    if (!isLive) return;
    setLoading(true);
    setError('');
    try {
      const res = await mobileApiRequest<LiveMobileReferralOverview>(
        LARAVEL_API_ROUTES.REFERRALS.OVERVIEW,
        { method: 'GET' }
      );
      if (!res.success || !res.data) {
        setError(res.message || 'Unable to load referrals.');
        return;
      }
      setData(res.data);
    } finally {
      setLoading(false);
    }
  }, [isLive]);

  useEffect(() => {
    void loadReferrals();
  }, [loadReferrals]);

  const code = (isLive ? data?.referral_code : undefined) || user?.referralCode || 'DMS-DEMO';

  const handleShare = () => {
    void Share.share({
      message: `Join me on ${BUSINESS_IDENTITY.name} for instant data, airtime & bill payments! Register with my referral code ${code}.`,
    });
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={
        isLive ? (
          <RefreshControl
            refreshing={loading}
            onRefresh={() => void loadReferrals()}
            tintColor={THEME.colors.electricBlue}
            colors={[THEME.colors.electricBlue]}
          />
        ) : undefined
      }
    >
      <View style={styles.profileHero}>
        <View style={styles.heroGlowBlue} />
        <Text style={styles.heroMeta}>YOUR REFERRAL CODE</Text>
        <Text style={styles.heroName}>{code}</Text>
        <Text style={styles.heroMeta}>
          Invite friends &amp; agents to earn verified commission rewards.
        </Text>
        <Pressable style={[styles.primaryBtn, { marginTop: 14 }]} onPress={handleShare}>
          <Text style={styles.primaryBtnText}>Share Referral Invite (WhatsApp)</Text>
        </Pressable>
      </View>

      {error ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{error}</Text>
          <Pressable onPress={() => void loadReferrals()} hitSlop={8}>
            <Text style={styles.recheckLink}>Retry</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Referral Summary</Text>
        <View style={styles.infoRow}>
          <Text style={styles.infoKey}>Total Referrals</Text>
          <Text style={styles.infoValMono}>{isLive ? data?.total_referrals ?? 0 : 0}</Text>
        </View>
        <View style={styles.infoRow}>
          <Text style={styles.infoKey}>Active Referrals</Text>
          <Text style={styles.infoValMono}>{isLive ? data?.active_referrals ?? 0 : 0}</Text>
        </View>
        <View style={styles.infoRow}>
          <Text style={styles.infoKey}>Total Commissions</Text>
          <Text style={styles.infoValMono}>
            {formatKobo(isLive ? data?.total_commission_kobo ?? 0 : 0)}
          </Text>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Invited Users</Text>
        {loading && !data ? (
          <LoadingSpinner size="inline" color={THEME.colors.electricBlue} />
        ) : !isLive ? (
          <Text style={styles.meta}>
            Demo mode preview. Sign in with a live account to track referred users.
          </Text>
        ) : (data?.referrals.length ?? 0) === 0 ? (
          <Text style={styles.meta}>No referrals yet. Share your code above to get started.</Text>
        ) : (
          data?.referrals.map((r) => (
            <View key={r.id} style={styles.infoRow}>
              <View>
                <Text style={styles.infoVal}>{r.name}</Text>
                <Text style={styles.meta}>{r.account_type}</Text>
              </View>
              <StatusBadge status={r.status} />
            </View>
          ))
        )}
      </View>
    </ScrollView>
  );
}

interface LiveMobileNotification {
  id: string;
  audience: string;
  title: string;
  message: string;
  action_url: string | null;
  read: boolean;
  created_at: string | null;
}

type NotificationCategory = 'Transactions' | 'Wallet' | 'Services' | 'Account';
type NotificationTab = 'All' | NotificationCategory;

interface NormalizedNotificationView {
  id: string;
  title: string;
  message: string;
  category: NotificationCategory;
  read: boolean;
  createdAt: string | null;
  actionUrl: string | null;
  reference?: string;
  rawLive?: LiveMobileNotification;
}

function classifyNotificationCategory(input: {
  categoryHint?: string;
  title: string;
  message: string;
  actionUrl?: string | null;
}): NotificationCategory {
  if (input.categoryHint === 'wallet') return 'Wallet';
  if (input.categoryHint === 'order') return 'Transactions';
  const haystack = `${input.title} ${input.message} ${input.actionUrl ?? ''}`.toLowerCase();
  if (/(wallet|deposit|fund|withdraw|virtual account|bank transfer|credit|debit)/.test(haystack)) {
    return 'Wallet';
  }
  if (/(transaction|receipt|order|purchase|refund|failed|successful|ref[:#\s])/.test(haystack)) {
    return 'Transactions';
  }
  if (/(data|airtime|electricity|cable|dstv|gotv|startimes|mtn|airtel|glo|9mobile|plan|service|maintenance)/.test(haystack)) {
    return 'Services';
  }
  return 'Account';
}

function formatNotifTimestamp(iso: string | null): string {
  if (!iso) return 'Just now';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-NG', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getCategoryMeta(category: NotificationCategory): {
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
  bg: string;
} {
  switch (category) {
    case 'Transactions':
      return { icon: 'receipt-outline', color: THEME.colors.electricBlue, bg: THEME.colors.softBlue };
    case 'Wallet':
      return { icon: 'wallet-outline', color: THEME.colors.tealDark, bg: THEME.colors.tealSoft };
    case 'Services':
      return { icon: 'flash-outline', color: THEME.colors.warning, bg: THEME.colors.warningSoft };
    case 'Account':
      return { icon: 'person-circle-outline', color: THEME.colors.violet, bg: '#F1EDFF' };
  }
}

export function NotificationsScreen() {
  const { notifications, markNotificationRead, isDemoMode, authSource } = useMobileAuth();
  const { colors, isDark } = useAppTheme();
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>();
  const isLive = !isDemoMode && authSource === 'laravel';
  const [liveItems, setLiveItems] = useState<LiveMobileNotification[]>([]);
  const [liveUnreadCount, setLiveUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState<NotificationTab>('All');
  const [selectedNotif, setSelectedNotif] = useState<NormalizedNotificationView | null>(null);

  const loadNotifications = useCallback(async () => {
    if (!isLive) return;
    setLoading(true);
    setError('');
    try {
      const res = await mobileApiRequest<{
        unread_count?: number;
        notifications?: LiveMobileNotification[];
      }>(`${LARAVEL_API_ROUTES.NOTIFICATIONS.LIST}?per_page=40`, { method: 'GET' });
      if (!res.success || !res.data) {
        setError(res.message || 'Unable to load notifications.');
        return;
      }
      setLiveItems(res.data.notifications ?? []);
      setLiveUnreadCount(Number(res.data.unread_count ?? 0));
    } finally {
      setLoading(false);
    }
  }, [isLive]);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  // Refresh automatically when an Expo push notification arrives while this screen is mounted.
  useEffect(() => {
    if (!isLive) return;
    const sub = Notifications.addNotificationReceivedListener(() => {
      void loadNotifications();
    });
    return () => sub.remove();
  }, [isLive, loadNotifications]);

  const normalizedItems = useMemo<NormalizedNotificationView[]>(() => {
    if (isLive) {
      return liveItems.map((n) => ({
        id: n.id,
        title: n.title,
        message: n.message,
        category: classifyNotificationCategory({
          title: n.title,
          message: n.message,
          actionUrl: n.action_url,
        }),
        read: n.read,
        createdAt: n.created_at,
        actionUrl: n.action_url,
        rawLive: n,
      }));
    }
    return notifications.map((n) => ({
      id: n.id,
      title: n.title,
      message: n.body,
      category: classifyNotificationCategory({
        categoryHint: n.category,
        title: n.title,
        message: n.body,
      }),
      read: n.read,
      createdAt: n.createdAt,
      actionUrl: null,
      reference: n.reference,
    }));
  }, [isLive, liveItems, notifications]);

  const unreadCount = isLive
    ? liveUnreadCount
    : normalizedItems.filter((n) => !n.read).length;

  const filteredItems = useMemo(() => {
    if (activeTab === 'All') return normalizedItems;
    return normalizedItems.filter((n) => n.category === activeTab);
  }, [activeTab, normalizedItems]);

  const handleMarkRead = async (item: NormalizedNotificationView) => {
    if (item.read) return;
    if (!isLive) {
      markNotificationRead(item.id);
      return;
    }
    const res = await mobileApiRequest<{ unread_count?: number }>(
      LARAVEL_API_ROUTES.NOTIFICATIONS.MARK_READ(encodeURIComponent(item.id)),
      { method: 'POST' }
    );
    if (res.success) {
      setLiveItems((prev) => prev.map((n) => (n.id === item.id ? { ...n, read: true } : n)));
      setLiveUnreadCount(
        typeof res.data?.unread_count === 'number'
          ? res.data.unread_count
          : Math.max(0, liveUnreadCount - 1)
      );
      setSelectedNotif((prev) => (prev && prev.id === item.id ? { ...prev, read: true } : prev));
    }
  };

  const handleMarkAllRead = async () => {
    if (unreadCount === 0) return;
    if (!isLive) {
      notifications.filter((n) => !n.read).forEach((n) => markNotificationRead(n.id));
      mobileNotify.success('All notifications marked as read.');
      return;
    }
    const res = await mobileApiRequest<Record<string, unknown>>(
      LARAVEL_API_ROUTES.NOTIFICATIONS.MARK_ALL_READ,
      { method: 'POST' }
    );
    if (res.success) {
      setLiveItems((prev) => prev.map((n) => ({ ...n, read: true })));
      setLiveUnreadCount(0);
      mobileNotify.success('All notifications marked as read.');
    }
  };

  const handleOpenNotification = (item: NormalizedNotificationView) => {
    setSelectedNotif(item);
    if (!item.read) {
      void handleMarkRead(item);
    }
  };

  const resolveActionTarget = (actionUrl: string | null): (() => void) | null => {
    if (!actionUrl) return null;
    const clean = actionUrl.toLowerCase();
    if (clean.includes('wallet')) {
      return () => navigation.navigate('MainTabs', { screen: 'Wallet' });
    }
    if (clean.includes('transaction')) {
      return () => navigation.navigate('MainTabs', { screen: 'Transactions' });
    }
    if (clean.includes('buy-data')) {
      return () => navigation.navigate('BuyData');
    }
    if (clean.includes('buy-airtime')) {
      return () => navigation.navigate('BuyAirtime');
    }
    if (clean.includes('support')) {
      return () => navigation.navigate('Support');
    }
    if (clean.includes('referral')) {
      return () => navigation.navigate('Referrals');
    }
    if (clean.includes('profile') || clean.includes('setting')) {
      return () => navigation.navigate('MainTabs', { screen: 'Profile' });
    }
    return null;
  };

  const actionHandler = selectedNotif ? resolveActionTarget(selectedNotif.actionUrl) : null;

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={styles.content}
      refreshControl={
        isLive ? (
          <RefreshControl
            refreshing={loading}
            onRefresh={() => void loadNotifications()}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        ) : undefined
      }
    >
      {/* Header Summary Card */}
      <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <View style={styles.notifTopRow}>
          <View style={styles.notifTitleCol}>
            <Text style={[styles.notifCentreTitle, { color: colors.textPrimary }]}>
              Notification Centre
            </Text>
            <Text style={[styles.meta, { color: colors.textSecondary }]}>
              {unreadCount > 0 ? `${unreadCount} unread alert${unreadCount === 1 ? '' : 's'}` : 'All caught up'}
            </Text>
          </View>
          <Pressable
            disabled={unreadCount === 0}
            onPress={() => void handleMarkAllRead()}
            hitSlop={8}
            style={({ pressed }) => [
              styles.markAllBtn,
              unreadCount === 0 && { opacity: 0.45 },
              pressed && { opacity: 0.8 },
            ]}
          >
            <Ionicons name="checkmark-done-outline" size={14} color={THEME.colors.electricBlue} />
            <Text style={styles.recheckLink}>Mark All Read</Text>
          </Pressable>
        </View>

        {/* Category Filter Tabs */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.notifTabRow}
        >
          {(['All', 'Transactions', 'Wallet', 'Services', 'Account'] as const).map((tab) => {
            const active = activeTab === tab;
            const count =
              tab === 'All'
                ? normalizedItems.length
                : normalizedItems.filter((n) => n.category === tab).length;
            return (
              <Pressable
                key={tab}
                onPress={() => setActiveTab(tab)}
                style={[
                  styles.notifTabChip,
                  {
                    backgroundColor: active ? THEME.colors.electricBlue : colors.background,
                    borderColor: active ? THEME.colors.electricBlue : colors.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.notifTabText,
                    { color: active ? '#FFFFFF' : colors.textSecondary },
                  ]}
                >
                  {tab} ({count})
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {error ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable onPress={() => void loadNotifications()} hitSlop={8}>
              <Text style={styles.recheckLink}>Retry</Text>
            </Pressable>
          </View>
        ) : null}
      </View>

      {isLive && loading && liveItems.length === 0 ? (
        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <LoadingSpinner size="inline" color={colors.primary} label="Loading notifications..." />
        </View>
      ) : filteredItems.length === 0 ? (
        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={[styles.name, { color: colors.textPrimary }]}>No notifications here</Text>
          <Text style={[styles.meta, { color: colors.textSecondary }]}>
            {activeTab === 'All'
              ? 'Platform announcements, transaction alerts, and account updates will appear here.'
              : `No ${activeTab.toLowerCase()} notifications recorded yet.`}
          </Text>
        </View>
      ) : (
        filteredItems.map((item) => {
          const catMeta = getCategoryMeta(item.category);
          return (
            <Pressable
              key={item.id}
              onPress={() => handleOpenNotification(item)}
              style={({ pressed }) => [
                styles.card,
                {
                  backgroundColor: !item.read
                    ? isDark
                      ? '#13213D'
                      : '#F4F8FF'
                    : colors.surface,
                  borderColor: !item.read ? THEME.colors.electricBlue : colors.border,
                },
                pressed && { opacity: 0.9 },
              ]}
            >
              <View style={styles.notifItemRow}>
                <View style={[styles.notifCatIcon, { backgroundColor: catMeta.bg }]}>
                  <Ionicons name={catMeta.icon} size={18} color={catMeta.color} />
                </View>

                <View style={styles.notifItemBody}>
                  <View style={styles.notifItemHeader}>
                    <Text
                      style={[
                        styles.notifItemTitle,
                        { color: colors.textPrimary, fontWeight: item.read ? '600' : '700' },
                      ]}
                      numberOfLines={1}
                    >
                      {item.title}
                    </Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Text style={[styles.meta, { color: colors.textSecondary }]}>
                        {formatNotifTimestamp(item.createdAt)}
                      </Text>
                      {!item.read ? (
                        <View style={[styles.unreadDot, { backgroundColor: THEME.colors.primary }]} />
                      ) : null}
                    </View>
                  </View>

                  <Text
                    style={[styles.body, { color: colors.textSecondary }]}
                    numberOfLines={2}
                  >
                    {item.message}
                  </Text>
                </View>
              </View>
            </Pressable>
          );
        })
      )}

      {/* Notification Details Modal */}
      <Modal
        visible={Boolean(selectedNotif)}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedNotif(null)}
      >
        <View style={styles.stateModalBackdrop}>
          <View style={[styles.stateModalSheet, { backgroundColor: colors.surface }]}>
            {selectedNotif ? (
              <>
                <View style={styles.stateModalHeader}>
                  <View style={styles.notifModalPillRow}>
                    <View
                      style={[
                        styles.notifModalCatPill,
                        { backgroundColor: getCategoryMeta(selectedNotif.category).bg },
                      ]}
                    >
                      <Text
                        style={[
                          styles.notifModalCatText,
                          { color: getCategoryMeta(selectedNotif.category).color },
                        ]}
                      >
                        {selectedNotif.category}
                      </Text>
                    </View>
                    <StatusBadge status={selectedNotif.read ? 'Closed' : 'Open'} />
                  </View>
                  <Pressable onPress={() => setSelectedNotif(null)} hitSlop={10}>
                    <Ionicons name="close" size={22} color={colors.textSecondary} />
                  </Pressable>
                </View>

                <Text style={[styles.notifModalTitle, { color: colors.textPrimary }]}>
                  {selectedNotif.title}
                </Text>
                <Text style={[styles.meta, { color: colors.textSecondary, marginBottom: 12 }]}>
                  {formatNotifTimestamp(selectedNotif.createdAt)}
                  {selectedNotif.reference ? ` · Ref: ${selectedNotif.reference}` : ''}
                </Text>

                <View
                  style={[
                    styles.notifModalBodyBox,
                    { backgroundColor: colors.background, borderColor: colors.border },
                  ]}
                >
                  <Text style={[styles.notifModalBodyText, { color: colors.textPrimary }]}>
                    {selectedNotif.message}
                  </Text>
                </View>

                <View style={styles.notifModalActions}>
                  {actionHandler ? (
                    <Pressable
                      onPress={() => {
                        setSelectedNotif(null);
                        actionHandler();
                      }}
                      style={styles.notifModalPrimaryBtn}
                    >
                      <Text style={styles.notifModalPrimaryText}>Open Related Page</Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    onPress={() => setSelectedNotif(null)}
                    style={[
                      styles.notifModalCloseBtn,
                      { borderColor: colors.border },
                    ]}
                  >
                    <Text style={[styles.notifModalCloseText, { color: colors.textPrimary }]}>
                      Close
                    </Text>
                  </Pressable>
                </View>
              </>
            ) : null}
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

interface LiveSupportTicketItem {
  id: string;
  ticket_number?: string;
  subject: string;
  category?: string | null;
  priority?: string | null;
  status: string;
  created_at?: string | null;
  updated_at?: string | null;
}

interface LiveSupportTicketMessage {
  id: string;
  message: string;
  is_staff?: boolean;
  sender?: {
    full_name?: string;
    role?: string;
  } | null;
  created_at?: string | null;
}

export function SupportScreen() {
  const { tickets, recordDemoTicket, isDemoMode, authSource } = useMobileAuth();
  const isLive = !isDemoMode && authSource === 'laravel';
  const route = useRoute<RouteProp<MainStackParamList, 'Support'>>();
  const params = route.params;
  const [category, setCategory] = useState<
    | 'Failed Transaction'
    | 'Delayed Delivery'
    | 'Wallet Funding'
    | 'Account & Verification'
    | 'Reseller & API'
    | 'General Enquiry'
  >(params?.prefillCategory ?? 'General Enquiry');
  const [subject, setSubject] = useState(params?.prefillSubject ?? '');
  const [description, setDescription] = useState(params?.prefillDescription ?? '');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [liveTickets, setLiveTickets] = useState<LiveSupportTicketItem[]>([]);
  const [loadingTickets, setLoadingTickets] = useState(false);
  const [expandedTicketId, setExpandedTicketId] = useState<string | null>(null);
  const [ticketMessages, setTicketMessages] = useState<Record<string, LiveSupportTicketMessage[]>>({});
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);

  useEffect(() => {
    if (!params) return;
    if (params.prefillCategory) setCategory(params.prefillCategory);
    if (params.prefillSubject) setSubject(params.prefillSubject);
    if (params.prefillDescription) setDescription(params.prefillDescription);
  }, [params]);

  const loadLiveTickets = useCallback(async () => {
    if (!isLive) return;
    setLoadingTickets(true);
    try {
      const res = await mobileApiRequest<{ items?: LiveSupportTicketItem[] }>(
        LARAVEL_API_ROUTES.SUPPORT.TICKETS,
        { method: 'GET' }
      );
      if (res.success && Array.isArray(res.data?.items)) {
        setLiveTickets(res.data.items);
      }
    } finally {
      setLoadingTickets(false);
    }
  }, [isLive]);

  useEffect(() => {
    void loadLiveTickets();
  }, [loadLiveTickets]);

  const toggleLiveTicket = async (ticketId: string) => {
    if (expandedTicketId === ticketId) {
      setExpandedTicketId(null);
      return;
    }
    setExpandedTicketId(ticketId);
    const res = await mobileApiRequest<{ messages?: LiveSupportTicketMessage[] }>(
      LARAVEL_API_ROUTES.SUPPORT.TICKET_DETAIL(ticketId),
      { method: 'GET' }
    );
    if (res.success && Array.isArray(res.data?.messages)) {
      setTicketMessages((prev) => ({ ...prev, [ticketId]: res.data?.messages || [] }));
    }
  };

  const handleSendLiveReply = async (ticketId: string) => {
    const cleanReply = replyText.trim();
    if (!cleanReply || sendingReply) return;
    setSendingReply(true);
    try {
      const res = await mobileApiRequest<{ message_item?: LiveSupportTicketMessage }>(
        LARAVEL_API_ROUTES.SUPPORT.TICKET_MESSAGES(ticketId),
        {
          method: 'POST',
          body: JSON.stringify({ message: cleanReply }),
        }
      );
      if (!res.success) {
        mobileNotify.error(res.message || 'Unable to send reply.');
        return;
      }
      setReplyText('');
      mobileNotify.success('Reply sent.');
      const detail = await mobileApiRequest<{ messages?: LiveSupportTicketMessage[] }>(
        LARAVEL_API_ROUTES.SUPPORT.TICKET_DETAIL(ticketId),
        { method: 'GET' }
      );
      if (detail.success && Array.isArray(detail.data?.messages)) {
        setTicketMessages((prev) => ({ ...prev, [ticketId]: detail.data?.messages || [] }));
      }
      void loadLiveTickets();
    } finally {
      setSendingReply(false);
    }
  };

  const openSupportLink = async (url: string, fallbackError: string) => {
    try {
      await Linking.openURL(url);
    } catch {
      mobileNotify.error(fallbackError);
    }
  };

  const supportSummary = [
    params?.prefillSubject ? `Subject: ${params.prefillSubject}` : null,
    params?.prefillRef ? `Reference: ${params.prefillRef}` : null,
    params?.prefillDescription ? params.prefillDescription : null,
  ]
    .filter(Boolean)
    .join('\n');

  const whatsappHref = supportSummary
    ? `${BUSINESS_IDENTITY.whatsappUrl}?text=${encodeURIComponent(supportSummary)}`
    : BUSINESS_IDENTITY.whatsappUrl;

  const emailSubject = params?.prefillSubject || `${BUSINESS_IDENTITY.name} Support Request`;
  const emailHref = `mailto:${BUSINESS_IDENTITY.supportEmail}?subject=${encodeURIComponent(emailSubject)}${
    supportSummary ? `&body=${encodeURIComponent(supportSummary)}` : ''
  }`;

  const handleSubmit = async () => {
    if (submitting) return;
    setError('');
    const parsed = supportTicketSchema.safeParse({
      category,
      transactionRef: params?.prefillRef,
      subject,
      description,
    });
    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message || 'Check ticket details.';
      setError(msg);
      mobileNotify.error(msg);
      return;
    }

    if (isLive) {
      setSubmitting(true);
      try {
        const res = await mobileApiRequest<{ ticket?: LiveSupportTicketItem }>(
          LARAVEL_API_ROUTES.SUPPORT.TICKETS,
          {
            method: 'POST',
            body: JSON.stringify({
              subject: parsed.data.subject,
              category: parsed.data.category,
              priority: 'normal',
              message: parsed.data.description,
            }),
          }
        );
        if (!res.success) {
          const msg = res.message || 'Unable to submit support ticket.';
          setError(msg);
          mobileNotify.error(msg);
          return;
        }
        setSubject('');
        setDescription('');
        mobileNotify.success(res.message || 'Support ticket submitted.');
        void loadLiveTickets();
      } finally {
        setSubmitting(false);
      }
      return;
    }

    recordDemoTicket(parsed.data.subject, parsed.data.category, parsed.data.description);
    setSubject('');
    setDescription('');
    mobileNotify.success('Support ticket submitted.');
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.card}>
        <Text style={styles.name}>Open Support Ticket</Text>
        <Text style={styles.meta}>
          Direct support desk for {BUSINESS_IDENTITY.name} ({BUSINESS_IDENTITY.headquarters}).
        </Text>

        {params?.prefillRef ? (
          <View style={styles.supportRefBanner}>
            <Text style={styles.supportRefBannerText}>
              Reference {params.prefillRef} is attached to this support request.
            </Text>
          </View>
        ) : null}

        {error ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}

        <FintechInput
          style={styles.fieldGap}
          value={subject}
          onChangeText={setSubject}
          placeholder="Ticket subject"
        />
        <FintechInput
          style={[styles.fieldGap, { height: 96, textAlignVertical: 'top' }]}
          value={description}
          onChangeText={setDescription}
          placeholder="Describe your issue..."
          multiline
        />
        <Pressable
          style={[styles.primaryBtn, submitting && { opacity: 0.7 }]}
          onPress={() => void handleSubmit()}
          disabled={submitting}
        >
          <Text style={styles.primaryBtnText}>
            {submitting ? 'Submitting...' : 'Submit Support Ticket'}
          </Text>
        </Pressable>

        <Pressable
          style={({ pressed }) => [styles.whatsappBtn, pressed && { opacity: 0.85 }]}
          onPress={() => void openSupportLink(whatsappHref, `WhatsApp could not be opened. Message ${BUSINESS_IDENTITY.whatsappNumber}.`)}
        >
          <Ionicons name="logo-whatsapp" size={18} color="#FFFFFF" />
          <Text style={styles.whatsappBtnText}>
            Chat on WhatsApp ({BUSINESS_IDENTITY.whatsappNumber})
          </Text>
        </Pressable>

        <Pressable
          style={({ pressed }) => [styles.supportCallBtn, pressed && { opacity: 0.85 }]}
          onPress={() =>
            void openSupportLink(
              `tel:${BUSINESS_IDENTITY.whatsappNumber}`,
              `Unable to start call. Dial ${BUSINESS_IDENTITY.supportPhone}.`
            )
          }
        >
          <Ionicons name="call-outline" size={18} color={THEME.colors.white} />
          <Text style={styles.supportCallBtnText}>
            Call Support ({BUSINESS_IDENTITY.supportPhone})
          </Text>
        </Pressable>

        <Pressable
          style={({ pressed }) => [styles.supportEmailBtn, pressed && { opacity: 0.85 }]}
          onPress={() =>
            void openSupportLink(
              emailHref,
              `No email app available. Send to ${BUSINESS_IDENTITY.supportEmail}.`
            )
          }
        >
          <Ionicons name="mail-outline" size={18} color={THEME.colors.electricBlue} />
          <Text style={styles.supportEmailBtnText}>
            Email Support ({BUSINESS_IDENTITY.supportEmail})
          </Text>
        </Pressable>
      </View>

      {isLive ? (
        loadingTickets ? (
          <View style={styles.card}>
            <Text style={styles.meta}>Loading your support tickets...</Text>
          </View>
        ) : (
          liveTickets.map((t) => {
            const isExpanded = expandedTicketId === t.id;
            const msgs = ticketMessages[t.id] || [];
            return (
              <View key={t.id} style={styles.card}>
                <Pressable onPress={() => void toggleLiveTicket(t.id)}>
                  <View style={styles.ticketRow}>
                    <Text style={styles.ticketNumber}>
                      {t.ticket_number || t.id.slice(0, 8).toUpperCase()}
                    </Text>
                    <StatusBadge status={t.status} />
                  </View>
                  <Text style={[styles.name, { marginTop: 6 }]}>{t.subject}</Text>
                  <Text style={[styles.meta, { marginTop: 2 }]}>
                    {t.category || 'General Enquiry'} · Tap to {isExpanded ? 'hide' : 'view'} replies
                  </Text>
                </Pressable>

                {isExpanded ? (
                  <View style={{ marginTop: 12, gap: 8 }}>
                    {msgs.map((m) => (
                      <View
                        key={m.id}
                        style={{
                          padding: 10,
                          borderRadius: 10,
                          backgroundColor: m.is_staff ? '#EFF6FF' : '#F8FAFC',
                          borderWidth: 1,
                          borderColor: m.is_staff ? '#BFDBFE' : '#E2E8F0',
                        }}
                      >
                        <Text style={{ fontSize: 11, fontWeight: '700', color: '#1E293B' }}>
                          {m.is_staff ? 'Support Team' : m.sender?.full_name || 'You'}
                        </Text>
                        <Text style={{ fontSize: 13, color: '#334155', marginTop: 3 }}>
                          {m.message}
                        </Text>
                      </View>
                    ))}
                    <FintechInput
                      style={styles.fieldGap}
                      value={replyText}
                      onChangeText={setReplyText}
                      placeholder="Write a reply..."
                    />
                    <Pressable
                      style={[styles.primaryBtn, sendingReply && { opacity: 0.7 }]}
                      onPress={() => void handleSendLiveReply(t.id)}
                      disabled={sendingReply}
                    >
                      <Text style={styles.primaryBtnText}>
                        {sendingReply ? 'Sending...' : 'Send Reply'}
                      </Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>
            );
          })
        )
      ) : (
        tickets.map((t) => (
          <View key={t.id} style={styles.card}>
            <View style={styles.ticketRow}>
              <Text style={styles.ticketNumber}>{t.ticketNumber}</Text>
              <StatusBadge status={t.status} />
            </View>
            <Text style={[styles.name, { marginTop: 6 }]}>{t.subject}</Text>
          </View>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.colors.background },
  content: { padding: THEME.spacing.md, paddingBottom: 32 },
  profileHero: {
    position: 'relative',
    overflow: 'hidden',
    backgroundColor: THEME.colors.deepNavy,
    padding: 15,
    borderRadius: 18,
    marginBottom: 10,
    ...THEME.shadows.hero,
  },
  profileHeroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  profileHeroTextCol: {
    flex: 1,
    gap: 1,
  },
  heroGlowBlue: {
    position: 'absolute',
    top: -32,
    right: -24,
    width: 130,
    height: 130,
    borderRadius: 65,
    backgroundColor: THEME.colors.brightBlue,
    opacity: 0.34,
  },
  avatar: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: '#E5E7EB',
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.45)',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarImage: {
    width: '100%',
    height: '100%',
    transform: [{ scale: 1.06 }],
  },
  avatarText: {
    fontFamily: THEME.fonts.extrabold,
    fontSize: 17,
    fontWeight: '800',
    color: THEME.colors.white,
  },
  heroName: {
    fontFamily: THEME.fonts.bold,
    fontSize: 16.5,
    fontWeight: '700',
    color: THEME.colors.white,
  },
  heroMeta: {
    fontFamily: THEME.fonts.regular,
    fontSize: 11.5,
    color: '#CBD5E1',
  },
  heroPillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
  },
  heroPill: {
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: THEME.radius.pill,
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  heroPillText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 11,
    fontWeight: '600',
    color: THEME.colors.teal,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  sectionTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
    marginBottom: 8,
  },
  sectionHint: {
    fontFamily: THEME.fonts.regular,
    fontSize: 11,
    color: THEME.colors.secondaryText,
    marginBottom: 10,
    lineHeight: 16,
  },
  localBadge: {
    backgroundColor: THEME.colors.softLavender,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    marginBottom: 8,
  },
  localBadgeText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 9,
    fontWeight: '700',
    color: THEME.colors.violet,
  },
  recheckLink: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    fontWeight: '600',
    color: THEME.colors.electricBlue,
    marginBottom: 8,
  },
  biometricDetail: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
    color: THEME.colors.secondaryText,
    marginTop: 10,
    lineHeight: 17,
  },
  biometricNoticeBox: {
    backgroundColor: THEME.colors.softLavender,
    borderWidth: 1,
    borderColor: '#DDD6FE',
    borderRadius: THEME.radius.md,
    padding: 10,
    marginTop: 10,
  },
  biometricNoticeText: {
    fontFamily: THEME.fonts.medium,
    fontSize: 11,
    color: THEME.colors.deepNavy,
    lineHeight: 16,
  },
  biometricFeedbackBox: {
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    padding: 10,
    marginTop: 10,
  },
  biometricFeedbackInfo: {
    backgroundColor: THEME.colors.softBlue,
    borderColor: '#BFDBFE',
  },
  biometricFeedbackError: {
    backgroundColor: THEME.colors.dangerSoft,
    borderColor: '#FECACA',
  },
  biometricFeedbackText: {
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
    color: THEME.colors.deepNavy,
    lineHeight: 17,
  },
  biometricFeedbackErrorText: {
    color: THEME.colors.danger,
  },
  enableBiometricBtn: {
    backgroundColor: THEME.colors.electricBlue,
    borderRadius: THEME.radius.md,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 12,
    ...THEME.shadows.primaryButton,
  },
  enableBiometricText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.white,
  },
  disableBiometricBtn: {
    backgroundColor: THEME.colors.background,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    borderRadius: THEME.radius.md,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 12,
  },
  disableBiometricText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13,
    fontWeight: '600',
    color: THEME.colors.danger,
  },
  disabledBtn: {
    opacity: 0.5,
  },
  biometricFootnote: {
    fontFamily: THEME.fonts.regular,
    fontSize: 11,
    color: THEME.colors.secondaryText,
    marginTop: 10,
    lineHeight: 16,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6.5,
    borderTopWidth: 1,
    borderTopColor: THEME.colors.border,
    gap: 12,
  },
  infoKey: {
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
    color: THEME.colors.secondaryText,
  },
  infoVal: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    fontWeight: '600',
    color: THEME.colors.deepNavy,
    flexShrink: 1,
    textAlign: 'right',
  },
  infoValMono: {
    fontFamily: THEME.fonts.mono,
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
    flexShrink: 1,
    textAlign: 'right',
  },
  settingRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: THEME.colors.border,
    gap: 12,
  },
  settingRowLast: {
    paddingBottom: 2,
  },
  settingTextCol: {
    flex: 1,
  },
  settingLabel: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13,
    fontWeight: '600',
    color: THEME.colors.deepNavy,
  },
  settingDesc: {
    fontFamily: THEME.fonts.regular,
    fontSize: 11,
    color: THEME.colors.secondaryText,
    marginTop: 2,
  },
  logoutConfirmBox: {
    backgroundColor: THEME.colors.white,
    borderRadius: THEME.radius.lg,
    borderWidth: 1,
    borderColor: '#FECACA',
    padding: 16,
    marginTop: 8,
  },
  logoutConfirmTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
    fontWeight: '700',
    color: THEME.colors.danger,
  },
  logoutConfirmText: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
    color: THEME.colors.secondaryText,
    marginTop: 4,
    lineHeight: 17,
  },
  logoutConfirmRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  cancelBtn: {
    flex: 1,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    paddingVertical: 11,
    alignItems: 'center',
    backgroundColor: THEME.colors.background,
  },
  cancelBtnText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13,
    color: THEME.colors.deepNavy,
  },
  confirmLogoutBtn: {
    flex: 1,
    borderRadius: THEME.radius.md,
    paddingVertical: 11,
    alignItems: 'center',
    backgroundColor: THEME.colors.danger,
  },
  confirmLogoutText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.white,
  },
  card: {
    backgroundColor: THEME.colors.white,
    padding: 16,
    borderRadius: THEME.radius.lg,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    marginBottom: 12,
    ...THEME.shadows.card,
  },
  unreadCard: {
    borderColor: THEME.colors.electricBlue,
    backgroundColor: '#F8FBFF',
  },
  notifHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  name: {
    fontFamily: THEME.fonts.bold,
    fontSize: 15,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
    flexShrink: 1,
  },
  body: {
    fontFamily: THEME.fonts.regular,
    fontSize: 13,
    color: THEME.colors.secondaryText,
    marginTop: 6,
    lineHeight: 18,
  },
  meta: {
    fontFamily: THEME.fonts.regular,
    fontSize: 12,
    color: THEME.colors.secondaryText,
    marginTop: 6,
  },
  unreadAction: {
    fontFamily: THEME.fonts.semibold,
    color: THEME.colors.electricBlue,
    fontWeight: '600',
  },
  menuBtn: {
    backgroundColor: THEME.colors.white,
    paddingHorizontal: 16,
    paddingVertical: 15,
    borderRadius: THEME.radius.lg,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    marginBottom: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    ...THEME.shadows.card,
  },
  menuBtnText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 14,
    fontWeight: '600',
    color: THEME.colors.deepNavy,
  },
  menuBtnArrow: {
    fontFamily: THEME.fonts.bold,
    fontSize: 18,
    color: THEME.colors.secondaryText,
  },
  compactCard: {
    padding: 14,
    borderRadius: 16,
    marginBottom: 10,
  },
  accountGroupWrap: {
    marginBottom: 10,
  },
  accountGroupLabel: {
    fontFamily: THEME.fonts.bold,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    marginBottom: 6,
    marginLeft: 4,
  },
  signOutSection: {
    marginTop: 6,
    paddingTop: 6,
  },
  navGroupCard: {
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: 10,
    overflow: 'hidden',
    ...THEME.shadows.card,
  },
  navSingleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 14,
    marginBottom: 10,
    gap: 14,
    ...THEME.shadows.card,
  },
  navCardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 12,
  },
  navCardIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: THEME.colors.softBlue,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navCardTextCol: {
    flex: 1,
    gap: 1,
  },
  navCardSub: {
    fontFamily: THEME.fonts.regular,
    fontSize: 11,
  },
  logoutBtn: {
    backgroundColor: 'rgba(239, 68, 68, 0.10)',
    borderWidth: 1,
    borderColor: '#EF4444',
    paddingVertical: 14,
    borderRadius: 16,
    alignItems: 'center',
    marginTop: 6,
  },
  logoutInnerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  logoutText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
    fontWeight: '700',
    color: THEME.colors.danger,
  },
  fieldGap: {
    marginTop: 12,
  },
  errorBanner: {
    backgroundColor: THEME.colors.dangerSoft,
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: THEME.radius.md,
    padding: 10,
    marginTop: 10,
  },
  errorText: {
    fontFamily: THEME.fonts.medium,
    fontSize: 12,
    color: THEME.colors.danger,
  },
  primaryBtn: {
    backgroundColor: THEME.colors.electricBlue,
    paddingVertical: 13,
    borderRadius: THEME.radius.md,
    alignItems: 'center',
    marginTop: 14,
    ...THEME.shadows.primaryButton,
  },
  primaryBtnText: {
    fontFamily: THEME.fonts.bold,
    color: THEME.colors.white,
    fontWeight: '700',
    fontSize: 14,
  },
  whatsappBtn: {
    marginTop: 10,
    backgroundColor: '#16A34A',
    paddingVertical: 12,
    borderRadius: THEME.radius.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  whatsappBtnText: {
    fontFamily: THEME.fonts.bold,
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13.5,
  },
  supportCallBtn: {
    marginTop: 10,
    backgroundColor: THEME.colors.electricBlue,
    paddingVertical: 12,
    borderRadius: THEME.radius.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  supportCallBtnText: {
    fontFamily: THEME.fonts.bold,
    color: THEME.colors.white,
    fontWeight: '700',
    fontSize: 13.5,
  },
  supportEmailBtn: {
    marginTop: 10,
    backgroundColor: THEME.colors.softBlue,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    paddingVertical: 12,
    borderRadius: THEME.radius.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  supportEmailBtnText: {
    fontFamily: THEME.fonts.bold,
    color: THEME.colors.electricBlue,
    fontWeight: '700',
    fontSize: 13.5,
  },
  supportRefBanner: {
    marginTop: 12,
    backgroundColor: THEME.colors.softBlue,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    borderRadius: THEME.radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  supportRefBannerText: {
    fontFamily: THEME.fonts.medium,
    color: THEME.colors.deepNavy,
    fontSize: 12.5,
  },
  ticketRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  ticketNumber: {
    fontFamily: THEME.fonts.mono,
    fontSize: 12,
    fontWeight: '700',
    color: THEME.colors.violet,
  },
  adminSettingsBadge: {
    backgroundColor: THEME.colors.softBlue,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  adminSettingsBadgeText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 10,
    fontWeight: '700',
    color: THEME.colors.electricBlue,
    letterSpacing: 0.4,
  },
  adminSettingsBtnRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 8,
  },
  adminSettingsPrimaryBtn: {
    flex: 1,
    minWidth: 140,
    backgroundColor: THEME.colors.electricBlue,
    borderRadius: 12,
    paddingVertical: 11,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  adminSettingsPrimaryBtnText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.white,
  },
  adminSettingsSecondaryBtn: {
    flex: 1,
    minWidth: 140,
    backgroundColor: THEME.colors.background,
    borderColor: THEME.colors.border,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 11,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  adminSettingsSecondaryBtnText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
    color: THEME.colors.deepNavy,
  },
  cancelEditLink: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13,
    fontWeight: '600',
    color: THEME.colors.secondaryText,
  },
  editProfileForm: {
    marginTop: 6,
  },
  editFieldLabel: {
    fontFamily: THEME.fonts.bold,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    color: THEME.colors.deepNavy,
    marginBottom: 6,
  },
  stateTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: THEME.colors.surface,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    borderRadius: THEME.radius.md,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  stateTriggerText: {
    flex: 1,
    fontFamily: THEME.fonts.medium,
    fontSize: 14,
    color: THEME.colors.deepNavy,
  },
  stateTriggerChevron: {
    fontSize: 14,
    color: THEME.colors.secondaryText,
    marginLeft: 8,
  },
  stateModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(16, 29, 53, 0.5)',
    justifyContent: 'flex-end',
  },
  stateModalSheet: {
    backgroundColor: THEME.colors.white,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 16,
    maxHeight: '78%',
  },
  stateModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  stateModalList: {
    marginTop: 10,
  },
  stateOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  stateOptionSelected: {
    backgroundColor: THEME.colors.softBlue,
  },
  stateOptionText: {
    fontFamily: THEME.fonts.medium,
    fontSize: 14,
    color: THEME.colors.deepNavy,
  },
  stateOptionTextSelected: {
    fontFamily: THEME.fonts.bold,
    fontWeight: '700',
    color: THEME.colors.electricBlue,
  },
  stateOptionCheck: {
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
    color: THEME.colors.electricBlue,
  },
  notifTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  notifTitleCol: {
    flex: 1,
    gap: 2,
  },
  notifCentreTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 16,
    fontWeight: '700',
  },
  markAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: THEME.colors.softBlue,
  },
  notifTabRow: {
    flexDirection: 'row',
    gap: 8,
    paddingTop: 6,
  },
  notifTabChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  notifTabText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 12,
    fontWeight: '600',
  },
  notifItemRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  notifCatIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  notifItemBody: {
    flex: 1,
    gap: 4,
  },
  notifItemHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  notifItemTitle: {
    flex: 1,
    fontFamily: THEME.fonts.bold,
    fontSize: 14,
  },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: THEME.colors.electricBlue,
  },
  notifFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 2,
  },
  notifCategoryTag: {
    fontFamily: THEME.fonts.bold,
    fontSize: 11,
    fontWeight: '700',
  },
  notifModalPillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  notifModalCatPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  notifModalCatText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 11,
    fontWeight: '700',
  },
  notifModalTitle: {
    fontFamily: THEME.fonts.bold,
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 4,
  },
  notifModalBodyBox: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    marginBottom: 16,
  },
  notifModalBodyText: {
    fontFamily: THEME.fonts.regular,
    fontSize: 14,
    lineHeight: 21,
  },
  notifModalActions: {
    flexDirection: 'row',
    gap: 10,
  },
  notifModalPrimaryBtn: {
    flex: 1,
    backgroundColor: THEME.colors.electricBlue,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  notifModalPrimaryText: {
    fontFamily: THEME.fonts.bold,
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  notifModalCloseBtn: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  notifModalCloseText: {
    fontFamily: THEME.fonts.semibold,
    fontSize: 13,
    fontWeight: '600',
  },
});
