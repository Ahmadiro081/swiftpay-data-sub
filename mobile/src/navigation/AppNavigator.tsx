import React, { useEffect } from 'react';
import { Platform, Pressable, StatusBar, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  DarkTheme,
  DefaultTheme,
  NavigationContainer,
  createNavigationContainerRef,
  type NavigatorScreenParams,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import type { NetworkId } from '../../../shared/types';
import {
  canAccessAdminPortal,
  canAccessResellerPortal,
  canAccessSuperAdminPortal,
  getDefaultTabForRole,
  useMobileAuth,
} from '../contexts/AuthContext';
import { CompactThemeToggle, useAppTheme } from '../contexts/ThemeContext';
import { THEME } from '../theme/tokens';
import { BrandMark, DanmusaWelcomeLoader } from '../components/FintechUI';
import { UpdatePromptModal } from '../components/UpdatePromptModal';
import {
  ForgotPasswordScreen,
  LoginScreen,
  RegisterScreen,
  VerifyEmailScreen,
} from '../screens/AuthScreens';
import { DashboardScreen } from '../screens/DashboardScreen';
import { CreatePinScreen } from '../screens/CreatePinScreen';
import { WalletScreen } from '../screens/WalletScreen';
import { BuyAirtimeScreen, BuyDataScreen } from '../screens/VtuPurchaseScreens';
import {
  BuyCableTvScreen,
  BuyEducationPinScreen,
  BuyElectricityScreen,
} from '../screens/BillPaymentScreens';
import { TransactionsScreen } from '../screens/TransactionsScreen';
import {
  AboutAppScreen,
  AccountDetailsScreen,
  NotificationsScreen,
  PreferencesScreen,
  ProfileScreen,
  ReferralsScreen,
  SecuritySettingsScreen,
  SupportScreen,
} from '../screens/AccountScreens';
import { subscribeToNotificationTap } from '../services/pushNotifications';

const navigationRef = createNavigationContainerRef<MainStackParamList>();

export type AuthStackParamList = {
  Login: undefined;
  Register: undefined;
  ForgotPassword: undefined;
};

export type AppTabParamList = {
  Dashboard: undefined;
  Reseller: undefined;
  Admin: undefined;
  AdminConsole: undefined;
  Wallet: undefined;
  Transactions: undefined;
  Profile: undefined;
};

export type MainStackParamList = {
  VerifyEmail: undefined;
  CreatePin: { mode?: 'setup' | 'change' } | undefined;
  MainTabs: NavigatorScreenParams<AppTabParamList> | undefined;
  BuyData: { prefillNetwork?: NetworkId; prefillPhone?: string; prefillPlanId?: string } | undefined;
  BuyAirtime:
    | { prefillNetwork?: NetworkId; prefillPhone?: string; prefillAmountNaira?: number }
    | undefined;
  BuyElectricity: undefined;
  BuyCableTv: undefined;
  BuyEducationPin: undefined;
  ResellerPortal: undefined;
  AdminPortal: undefined;
  AdminCustomers: undefined;
  AdminResellers: undefined;
  AdminTransactions: undefined;
  AdminWalletManagement: undefined;
  AdminDeposits: undefined;
  AdminWithdrawals: undefined;
  AdminDataPlans: undefined;
  AdminServiceProviders: undefined;
  AdminPricingMargins: undefined;
  AdminReferrals: undefined;
  AdminSupportTickets: undefined;
  AdminReports: undefined;
  AdminAuditLogs: undefined;
  AdminNotificationCentre: undefined;
  AdminStaffManagement: undefined;
  AdminPlatformSettings: undefined;
  AdminSecurityMonitoring: undefined;
  AccountDetails: undefined;
  SecuritySettings: undefined;
  Preferences: undefined;
  AboutApp: undefined;
  Notifications: undefined;
  Referrals: undefined;
  Support:
    | {
        prefillRef?: string;
        prefillSubject?: string;
        prefillDescription?: string;
        prefillCategory?:
          | 'Failed Transaction'
          | 'Delayed Delivery'
          | 'Wallet Funding'
          | 'Account & Verification'
          | 'Reseller & API'
          | 'General Enquiry';
      }
    | undefined;
};

const AuthStack = createNativeStackNavigator<AuthStackParamList>();
const MainStack = createNativeStackNavigator<MainStackParamList>();
const Tab = createBottomTabNavigator<AppTabParamList>();

const NAVIGATION_THEME = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    primary: THEME.colors.electricBlue,
    background: THEME.colors.background,
    card: THEME.colors.white,
    text: THEME.colors.deepNavy,
    border: THEME.colors.border,
    notification: THEME.colors.violet,
  },
};

function TabIconIndicator({
  variant,
  focused,
}: {
  variant: 'home' | 'reseller' | 'admin' | 'console' | 'wallet' | 'history' | 'account';
  focused: boolean;
}) {
  const color = focused ? THEME.colors.electricBlue : THEME.colors.secondaryText;
  return (
    <View style={styles.tabIconBox}>
      {variant === 'home' && (
        <View style={[styles.glyphSquare, { borderColor: color }]}>
          <View style={[styles.glyphInnerDot, { backgroundColor: color }]} />
        </View>
      )}
      {variant === 'reseller' && (
        <View style={[styles.glyphDiamond, { borderColor: color }]} />
      )}
      {variant === 'admin' && (
        <View style={[styles.glyphShield, { borderColor: color }]}>
          <View style={[styles.glyphInnerDot, { backgroundColor: color }]} />
        </View>
      )}
      {variant === 'console' && (
        <View style={styles.glyphGrid}>
          <View style={[styles.glyphGridCell, { borderColor: color }]} />
          <View style={[styles.glyphGridCell, { borderColor: color }]} />
          <View style={[styles.glyphGridCell, { borderColor: color }]} />
          <View style={[styles.glyphGridCell, { borderColor: color }]} />
        </View>
      )}
      {variant === 'wallet' && (
        <View style={[styles.glyphWallet, { borderColor: color }]}>
          <View style={[styles.glyphWalletClasp, { backgroundColor: color }]} />
        </View>
      )}
      {variant === 'history' && (
        <View style={styles.glyphLines}>
          <View style={[styles.glyphLineLong, { backgroundColor: color }]} />
          <View style={[styles.glyphLineShort, { backgroundColor: color }]} />
        </View>
      )}
      {variant === 'account' && (
        <View style={styles.glyphUser}>
          <View style={[styles.glyphUserHead, { borderColor: color }]} />
          <View style={[styles.glyphUserBody, { borderColor: color }]} />
        </View>
      )}
      {focused ? <View style={styles.tabActiveDot} /> : null}
    </View>
  );
}

function CustomerTabs() {
  const { user } = useMobileAuth();
  const { isDark, colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const bottomInset = Math.max(insets.bottom, 8);
  const isReseller = canAccessResellerPortal(user);
  const isAdmin = canAccessAdminPortal(user);
  const isSuperAdmin = canAccessSuperAdminPortal(user);
  const initialTab = getDefaultTabForRole(user?.role);

  return (
    <Tab.Navigator
      key={`tabs-${user?.id ?? 'anon'}-${user?.role ?? 'customer'}`}
      initialRouteName={initialTab}
      screenOptions={{
        headerStatusBarHeight:
          Platform.OS === 'android' ? Math.max(insets.top, 0) : insets.top,
        headerStyle: {
          backgroundColor: colors.headerBg,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.border,
          elevation: 2,
          shadowColor: '#101D35',
          shadowOpacity: 0.06,
          shadowRadius: 6,
          shadowOffset: { width: 0, height: 2 },
        },
        headerShadowVisible: true,
        headerTintColor: colors.textPrimary,
        headerTitleAlign: 'left',
        headerTitleContainerStyle: {
          paddingLeft: 4,
        },
        headerRightContainerStyle: {
          paddingRight: 16,
        },
        headerTitleStyle: {
          fontFamily: THEME.fonts.bold,
          fontWeight: '700',
          fontSize: 17,
          color: colors.textPrimary,
        },
        headerRight: () => (
          <View style={styles.headerRightWrap}>
            <CompactThemeToggle />
          </View>
        ),
        tabBarStyle: {
          backgroundColor: colors.tabBg,
          borderTopColor: colors.border,
          borderTopWidth: 1,
          height: 58 + bottomInset,
          paddingTop: 6,
          paddingBottom: bottomInset,
        },
        tabBarItemStyle: {
          overflow: 'hidden',
        },
        tabBarButton: (props) => (
          <Pressable
            {...(props as React.ComponentProps<typeof Pressable>)}
            android_ripple={{ color: 'transparent' }}
          />
        ),
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textSecondary,
        tabBarLabelStyle: {
          fontFamily: THEME.fonts.medium,
          fontSize: 11,
          fontWeight: '500',
        },
      }}
    >
      {!isAdmin ? (
        <Tab.Screen
          name="Dashboard"
          component={DashboardScreen}
          options={{
            title: 'Home',
            headerTitle: () => (
              <View style={styles.headerBrandRow}>
                <BrandMark size={26} />
                <Text style={[styles.headerBrandTitle, { color: colors.textPrimary }]} numberOfLines={1}>
                  SWIFTPAY <Text style={[styles.headerBrandAccent, isDark && { color: '#60A5FA' }]}>DATA SUB</Text>
                </Text>
              </View>
            ),
            tabBarIcon: ({ focused }) => <TabIconIndicator variant="home" focused={focused} />,
          }}
        />
      ) : null}
      {isAdmin ? (
        <>
          <Tab.Screen
            name="Admin"
            getComponent={() => require('../screens/AdminDashboardScreen').AdminDashboardScreen}
            options={{
              title: 'Admin',
              headerTitle: () => (
                <View style={styles.headerBrandRow}>
                  <BrandMark size={28} />
                  <Text style={[styles.headerBrandTitle, { color: colors.textPrimary }]}>
                    SWIFTPAY <Text style={[styles.headerBrandAccent, isDark && { color: '#60A5FA' }]}>{isSuperAdmin ? 'SUPER ADMIN' : 'ADMIN'}</Text>
                  </Text>
                </View>
              ),
              tabBarIcon: ({ focused }) => <TabIconIndicator variant="admin" focused={focused} />,
            }}
          />
          <Tab.Screen
            name="AdminConsole"
            getComponent={() => require('../screens/admin/AdminGovernanceScreens').AdminConsoleDirectoryScreen}
            options={{
              title: 'Console',
              headerTitle: isSuperAdmin ? 'Super Admin Console' : 'Admin Console',
              tabBarIcon: ({ focused }) => <TabIconIndicator variant="console" focused={focused} />,
            }}
          />
        </>
      ) : null}
      {isReseller ? (
        <Tab.Screen
          name="Reseller"
          getComponent={() => require('../screens/ResellerPortalScreen').ResellerPortalScreen}
          options={{
            title: 'Reseller',
            tabBarIcon: ({ focused }) => <TabIconIndicator variant="reseller" focused={focused} />,
          }}
        />
      ) : null}
      <Tab.Screen
        name="Wallet"
        component={WalletScreen}
        options={{
          title: 'Wallet',
          tabBarIcon: ({ focused }) => <TabIconIndicator variant="wallet" focused={focused} />,
        }}
      />
      <Tab.Screen
        name="Transactions"
        component={TransactionsScreen}
        options={{
          title: 'History',
          tabBarIcon: ({ focused }) => <TabIconIndicator variant="history" focused={focused} />,
        }}
      />
      <Tab.Screen
        name="Profile"
        component={ProfileScreen}
        options={{
          title: 'Profile',
          tabBarIcon: ({ focused }) => <TabIconIndicator variant="account" focused={focused} />,
        }}
      />
    </Tab.Navigator>
  );
}

export function AppNavigator() {
  const { user, isDemoMode, authSource, restoringSession, touchActivity } = useMobileAuth();
  const needsEmailVerification = false;
  const { isDark, colors } = useAppTheme();

  if (restoringSession) {
    return (
      <>
        <StatusBar
          barStyle={isDark ? 'light-content' : 'dark-content'}
          backgroundColor={colors.headerBg}
        />
        <DanmusaWelcomeLoader message="Restoring your session..." />
      </>
    );
  }

  const navTheme = isDark
    ? {
        ...DarkTheme,
        colors: {
          ...DarkTheme.colors,
          primary: colors.primary,
          background: colors.background,
          card: colors.surface,
          text: colors.textPrimary,
          border: colors.border,
          notification: THEME.colors.violet,
        },
      }
    : NAVIGATION_THEME;

  useEffect(() => {
    if (!user) return;
    return subscribeToNotificationTap(() => {
      if (navigationRef.isReady()) {
        navigationRef.navigate('Notifications');
      }
    });
  }, [user]);

  return (
    <View
      style={{ flex: 1 }}
      onStartShouldSetResponderCapture={() => {
        touchActivity();
        return false;
      }}
    >
      <StatusBar
        translucent={false}
        barStyle={!user || isDark ? 'light-content' : 'dark-content'}
        backgroundColor={!user ? THEME.colors.electricBlue : colors.headerBg}
      />
      <UpdatePromptModal />
      <NavigationContainer ref={navigationRef} theme={navTheme} onStateChange={touchActivity}>
        {user ? (
          <MainStack.Navigator
            key={`main-${user.id}-${user.role}-${needsEmailVerification ? 'verify' : 'tabs'}`}
            initialRouteName={
              needsEmailVerification
                ? 'VerifyEmail'
                : !isDemoMode && authSource === 'laravel' && user.transactionPinSet === false
                  ? 'CreatePin'
                  : 'MainTabs'
            }
            screenOptions={{
              headerStyle: { backgroundColor: colors.headerBg },
              headerShadowVisible: false,
              headerTintColor: colors.textPrimary,
              headerTitleStyle: {
                fontFamily: THEME.fonts.bold,
                fontWeight: '700',
                fontSize: 17,
                color: colors.textPrimary,
              },
            }}
          >
          <MainStack.Screen name="VerifyEmail" component={VerifyEmailScreen} options={{ headerShown: false }} />
          <MainStack.Screen name="CreatePin" component={CreatePinScreen} options={{ headerShown: false }} />
          <MainStack.Screen name="MainTabs" component={CustomerTabs} options={{ headerShown: false }} />
          <MainStack.Screen name="BuyData" component={BuyDataScreen} options={{ title: 'Buy Data' }} />
          <MainStack.Screen name="BuyAirtime" component={BuyAirtimeScreen} options={{ title: 'Buy Airtime' }} />
          <MainStack.Screen name="BuyElectricity" component={BuyElectricityScreen} options={{ title: 'Electricity Bill' }} />
          <MainStack.Screen name="BuyCableTv" component={BuyCableTvScreen} options={{ title: 'Cable TV' }} />
          <MainStack.Screen name="BuyEducationPin" component={BuyEducationPinScreen} options={{ title: 'Education PIN' }} />
          {canAccessResellerPortal(user) ? (
            <MainStack.Screen
              name="ResellerPortal"
              getComponent={() => require('../screens/ResellerPortalScreen').ResellerPortalScreen}
              options={{ title: 'Reseller Portal' }}
            />
          ) : null}
          {canAccessAdminPortal(user) ? (
            <>
              <MainStack.Screen
                name="AdminPortal"
                getComponent={() => require('../screens/AdminDashboardScreen').AdminDashboardScreen}
                options={{
                  title: canAccessSuperAdminPortal(user)
                    ? 'Super Admin Dashboard'
                    : 'Admin Dashboard',
                }}
              />
              <MainStack.Screen name="AdminCustomers" getComponent={() => require('../screens/admin/AdminDirectoryScreens').AdminCustomersScreen} options={{ title: 'Customers' }} />
              <MainStack.Screen name="AdminResellers" getComponent={() => require('../screens/admin/AdminDirectoryScreens').AdminResellersScreen} options={{ title: 'Resellers' }} />
              <MainStack.Screen name="AdminTransactions" getComponent={() => require('../screens/admin/AdminTransactionsScreen').AdminTransactionsScreen} options={{ title: 'Transactions' }} />
              <MainStack.Screen name="AdminWalletManagement" getComponent={() => require('../screens/admin/AdminCoreScreens').AdminWalletManagementScreen} options={{ title: 'Wallet Management' }} />
              <MainStack.Screen name="AdminDeposits" getComponent={() => require('../screens/admin/AdminCoreScreens').AdminDepositsScreen} options={{ title: 'Deposits' }} />
              <MainStack.Screen name="AdminWithdrawals" getComponent={() => require('../screens/admin/AdminCoreScreens').AdminWithdrawalsScreen} options={{ title: 'Withdrawals' }} />
              <MainStack.Screen name="AdminDataPlans" getComponent={() => require('../screens/admin/AdminCatalogScreens').AdminDataPlansScreen} options={{ title: 'Data Plans' }} />
              <MainStack.Screen name="AdminServiceProviders" getComponent={() => require('../screens/admin/AdminCatalogScreens').AdminServiceProvidersScreen} options={{ title: 'Service Providers' }} />
              <MainStack.Screen name="AdminPricingMargins" getComponent={() => require('../screens/admin/AdminCatalogScreens').AdminPricingMarginsScreen} options={{ title: 'Pricing & Profit Margins' }} />
              <MainStack.Screen name="AdminReferrals" getComponent={() => require('../screens/admin/AdminGovernanceScreens').AdminReferralsScreen} options={{ title: 'Referral Management' }} />
              <MainStack.Screen name="AdminSupportTickets" getComponent={() => require('../screens/admin/AdminGovernanceScreens').AdminSupportTicketsScreen} options={{ title: 'Support Tickets' }} />
              <MainStack.Screen name="AdminReports" getComponent={() => require('../screens/admin/AdminGovernanceScreens').AdminReportsScreen} options={{ title: 'Reports' }} />
              <MainStack.Screen name="AdminAuditLogs" getComponent={() => require('../screens/admin/AdminGovernanceScreens').AdminAuditLogsScreen} options={{ title: 'Audit Logs' }} />
              <MainStack.Screen name="AdminNotificationCentre" getComponent={() => require('../screens/admin/AdminGovernanceScreens').AdminNotificationCentreScreen} options={{ title: 'Notification Centre' }} />
            </>
          ) : null}
          {canAccessSuperAdminPortal(user) ? (
            <>
              <MainStack.Screen name="AdminStaffManagement" getComponent={() => require('../screens/admin/AdminGovernanceScreens').AdminStaffManagementScreen} options={{ title: 'User & Role Management' }} />
              <MainStack.Screen name="AdminPlatformSettings" getComponent={() => require('../screens/admin/AdminGovernanceScreens').AdminPlatformSettingsScreen} options={{ title: 'Platform Settings' }} />
              <MainStack.Screen name="AdminSecurityMonitoring" getComponent={() => require('../screens/admin/AdminSecurityMonitoringScreen').AdminSecurityMonitoringScreen} options={{ title: 'Security & Performance' }} />
            </>
          ) : null}
          <MainStack.Screen name="AccountDetails" component={AccountDetailsScreen} options={{ title: 'Account Details' }} />
          <MainStack.Screen name="SecuritySettings" component={SecuritySettingsScreen} options={{ title: 'Security' }} />
          <MainStack.Screen name="Preferences" component={PreferencesScreen} options={{ title: 'Preferences' }} />
          <MainStack.Screen name="AboutApp" component={AboutAppScreen} options={{ title: 'About SwiftPay' }} />
          <MainStack.Screen name="Notifications" component={NotificationsScreen} options={{ title: 'Notifications' }} />
          <MainStack.Screen name="Referrals" component={ReferralsScreen} options={{ title: 'Referrals & Rewards' }} />
          <MainStack.Screen name="Support" component={SupportScreen} options={{ title: 'Support Desk' }} />
        </MainStack.Navigator>
      ) : (
        <AuthStack.Navigator screenOptions={{ headerShown: false }}>
          <AuthStack.Screen name="Login" component={LoginScreen} />
          <AuthStack.Screen name="Register" component={RegisterScreen} />
          <AuthStack.Screen name="ForgotPassword" component={ForgotPasswordScreen} />
        </AuthStack.Navigator>
      )}
      </NavigationContainer>
    </View>
  );
}

const styles = StyleSheet.create({
  headerRightWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerBrandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 2,
  },
  headerBrandTitle: {
    fontFamily: THEME.fonts.extrabold,
    fontSize: 14.5,
    fontWeight: '800',
    color: THEME.colors.deepNavy,
    letterSpacing: -0.2,
    includeFontPadding: false,
  },
  headerBrandAccent: {
    color: THEME.colors.electricBlue,
  },
  tabIconBox: {
    width: 34,
    height: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabActiveDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#00C2FF',
    marginTop: 2,
  },
  glyphSquare: {
    width: 14,
    height: 14,
    borderRadius: 4,
    borderWidth: 1.7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  glyphInnerDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  glyphDiamond: {
    width: 11,
    height: 11,
    borderWidth: 1.7,
    borderRadius: 2,
    transform: [{ rotate: '45deg' }],
  },
  glyphShield: {
    width: 14,
    height: 15,
    borderWidth: 1.7,
    borderTopLeftRadius: 3,
    borderTopRightRadius: 3,
    borderBottomLeftRadius: 7,
    borderBottomRightRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  glyphGrid: {
    width: 14,
    height: 14,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  glyphGridCell: {
    width: 5.5,
    height: 5.5,
    borderWidth: 1.5,
    borderRadius: 1.5,
  },
  restoringContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  restoringSpinner: {
    marginTop: 4,
  },
  restoringText: {
    fontFamily: THEME.fonts.medium,
    fontSize: 14,
  },
  glyphWallet: {
    width: 16,
    height: 12,
    borderRadius: 3,
    borderWidth: 1.7,
    justifyContent: 'center',
    alignItems: 'flex-end',
    paddingRight: 2,
  },
  glyphWalletClasp: {
    width: 4,
    height: 4,
    borderRadius: 2,
  },
  glyphLines: {
    gap: 3.5,
    alignItems: 'flex-start',
  },
  glyphLineLong: {
    width: 14,
    height: 2,
    borderRadius: 1,
  },
  glyphLineShort: {
    width: 9,
    height: 2,
    borderRadius: 1,
  },
  glyphUser: {
    alignItems: 'center',
    gap: 1.5,
  },
  glyphUserHead: {
    width: 6.5,
    height: 6.5,
    borderRadius: 3.25,
    borderWidth: 1.6,
  },
  glyphUserBody: {
    width: 12,
    height: 5.5,
    borderTopLeftRadius: 6,
    borderTopRightRadius: 6,
    borderWidth: 1.6,
    borderBottomWidth: 0,
  },
});
