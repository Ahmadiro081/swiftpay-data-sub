/**
 * SWIFTPAY DATA SUB — Canonical Shared API & Domain Data Contracts
 *
 * MONETARY RULE:
 * All monetary amounts in backend API requests, responses, and database ledgers
 * are represented as integer KOBO (1 NGN = 100 kobo) to eliminate floating-point
 * rounding discrepancies across PHP Laravel, MySQL/MariaDB, React Web, and React Native.
 */

export type KoboAmount = number;

export type UserRole = 'customer' | 'reseller' | 'admin' | 'super_admin';

export function isAdminRole(role: UserRole | null | undefined): role is 'admin' | 'super_admin' {
  return role === 'admin' || role === 'super_admin';
}

export function isSuperAdminRole(role: UserRole | null | undefined): role is 'super_admin' {
  return role === 'super_admin';
}

export type ResellerLevel = 'Standard' | 'Agent' | 'Premium Agent' | 'Enterprise';

export type NetworkId = 'MTN' | 'Airtel' | 'Glo' | '9mobile';

export type DataPlanCategory =
  | 'Daily'
  | 'Weekly'
  | 'Monthly'
  | 'SME'
  | 'Corporate'
  | 'Special';

export type ServiceType =
  | 'Data'
  | 'Airtime'
  | 'Electricity'
  | 'Cable TV'
  | 'Education PIN'
  | 'Wallet Funding'
  | 'Commission Payout';

export type TransactionStatus = 'Successful' | 'Pending' | 'Failed' | 'Reversed';

export type TicketStatus = 'Open' | 'In Progress' | 'Resolved' | 'Closed';

export type TicketCategory =
  | 'Failed Transaction'
  | 'Delayed Delivery'
  | 'Wallet Funding'
  | 'Account & Verification'
  | 'Reseller & API'
  | 'General Enquiry';

export type AccountStatus = 'Active' | 'Suspended' | 'Pending Verification';

// ---------------------------------------------------------------------------
// Production Laravel REST API Contracts (Integer Kobo Monetary Units)
// ---------------------------------------------------------------------------

export interface User {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  gender?: 'male' | 'female' | null;
  role: UserRole;
  status: AccountStatus;
  emailVerified: boolean;
  kycVerified: boolean;
  state: string;
  referralCode: string;
  referredBy?: string;
  twoFactorEnabled: boolean;
  transactionPinSet: boolean;
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string;
}

export interface Customer extends User {
  role: 'customer';
  walletId: string;
  walletBalanceKobo: KoboAmount;
  totalDepositsKobo: KoboAmount;
  totalSpendingKobo: KoboAmount;
}

export interface Reseller extends User {
  role: 'reseller';
  walletId: string;
  walletBalanceKobo: KoboAmount;
  totalDepositsKobo: KoboAmount;
  totalSpendingKobo: KoboAmount;
  resellerLevel: ResellerLevel;
  businessName: string;
  apiAccessEnabled: boolean;
  webhookUrl?: string;
}

export interface Wallet {
  id: string;
  userId: string;
  currency: 'NGN';
  availableBalanceKobo: KoboAmount;
  ledgerBalanceKobo: KoboAmount;
  lockedBalanceKobo: KoboAmount;
  status: 'active' | 'frozen';
  updatedAt: string;
}

export type WalletLedgerDirection = 'credit' | 'debit';

export type WalletLedgerSource =
  | 'deposit_paystack'
  | 'deposit_bank_transfer'
  | 'vtu_data_purchase'
  | 'vtu_airtime_purchase'
  | 'vtu_bill_purchase'
  | 'commission_payout'
  | 'withdrawal'
  | 'order_reversal'
  | 'admin_adjustment';

export interface WalletTransaction {
  id: string;
  walletId: string;
  userId: string;
  reference: string;
  idempotencyKey: string;
  direction: WalletLedgerDirection;
  source: WalletLedgerSource;
  amountKobo: KoboAmount;
  balanceBeforeKobo: KoboAmount;
  balanceAfterKobo: KoboAmount;
  status: TransactionStatus;
  description: string;
  relatedOrderId?: string;
  createdAt: string;
}

export interface Deposit {
  id: string;
  reference: string;
  idempotencyKey: string;
  userId: string;
  walletId: string;
  amountKobo: KoboAmount;
  feeKobo: KoboAmount;
  netAmountKobo: KoboAmount;
  channel: 'paystack' | 'bank_transfer';
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  gatewayReference?: string;
  note?: string;
  createdAt: string;
  verifiedAt?: string;
}

export interface Withdrawal {
  id: string;
  reference: string;
  idempotencyKey: string;
  userId: string;
  walletId: string;
  amountKobo: KoboAmount;
  feeKobo: KoboAmount;
  bankCode: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
  status: 'pending' | 'approved' | 'rejected' | 'paid';
  reviewedBy?: string;
  reviewReason?: string;
  createdAt: string;
  processedAt?: string;
}

export interface VTUProduct {
  id: string;
  code: string;
  service: 'data' | 'airtime' | 'electricity' | 'cable_tv' | 'education_pin';
  network?: NetworkId;
  providerCode: string;
  name: string;
  category?: DataPlanCategory;
  allowanceLabel?: string;
  sizeGb?: number;
  validityLabel?: string;
  validityDays?: number;
  customerPriceKobo: KoboAmount;
  resellerPricesKobo: Record<ResellerLevel, KoboAmount>;
  feeKobo: KoboAmount;
  active: boolean;
}

export interface AirtimeOrder {
  id: string;
  reference: string;
  idempotencyKey: string;
  userId: string;
  network: NetworkId;
  recipientPhone: string;
  rechargeType: 'VTU' | 'Share & Sell' | 'Awuf4U Bonus';
  faceValueKobo: KoboAmount;
  discountKobo: KoboAmount;
  feeKobo: KoboAmount;
  totalChargedKobo: KoboAmount;
  status: TransactionStatus;
  providerReference?: string;
  createdAt: string;
  completedAt?: string;
}

export interface DataOrder {
  id: string;
  reference: string;
  idempotencyKey: string;
  userId: string;
  productId: string;
  productCode: string;
  productName: string;
  network: NetworkId;
  recipientPhone: string;
  amountKobo: KoboAmount;
  feeKobo: KoboAmount;
  totalChargedKobo: KoboAmount;
  resellerMarginKobo?: KoboAmount;
  status: TransactionStatus;
  providerReference?: string;
  createdAt: string;
  completedAt?: string;
}

export interface Payment {
  id: string;
  reference: string;
  userId: string;
  depositId?: string;
  gateway: 'paystack';
  authorizationUrl?: string;
  accessCode?: string;
  amountKobo: KoboAmount;
  currency: 'NGN';
  channel?: 'card' | 'bank' | 'ussd' | 'bank_transfer' | 'qr';
  status: 'initialized' | 'pending' | 'success' | 'failed' | 'abandoned';
  paidAt?: string;
  createdAt: string;
}

export interface ApiErrorDetail {
  field?: string;
  message: string;
}

export interface ApiResponse<T> {
  success: boolean;
  message: string;
  data: T | null;
  errors?: Record<string, string[]> | ApiErrorDetail[];
  meta?: {
    requestId?: string;
    timestamp?: string;
    currentPage?: number;
    lastPage?: number;
    perPage?: number;
    total?: number;
  };
}

export interface AuthenticationResponse {
  tokenType: 'Bearer' | 'Cookie';
  accessToken?: string;
  expiresAt?: string;
  user: User;
  wallet: Wallet;
  resellerProfile?: {
    resellerLevel: ResellerLevel;
    businessName: string;
    apiAccessEnabled: boolean;
  };
}

export interface NotificationItem {
  id: string;
  title: string;
  body: string;
  category: 'wallet' | 'order' | 'security' | 'system';
  read: boolean;
  createdAt: string;
  reference?: string;
}

// ---------------------------------------------------------------------------
// Existing Web Demo App State Types (Preserved for Seamless Compatibility)
// ---------------------------------------------------------------------------

export interface UserProfile {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  gender?: 'male' | 'female' | null;
  role: UserRole;
  status: AccountStatus;
  emailVerified: boolean;
  kycVerified: boolean;
  walletBalance: number;
  totalDeposits: number;
  totalSpending: number;
  referralCode: string;
  referredBy?: string;
  resellerLevel?: ResellerLevel;
  businessName?: string;
  state: string;
  createdAt: string;
  lastLoginAt: string;
  notificationPrefs: {
    emailReceipts: boolean;
    smsAlerts: boolean;
    promoUpdates: boolean;
    securityAlerts: boolean;
  };
  twoFactorEnabled: boolean;
  transactionPinSet: boolean;
}

export interface DataPlan {
  id: string;
  network: NetworkId;
  name: string;
  allowanceLabel: string;
  sizeGb: number;
  validityLabel: string;
  validityDays: number;
  category: DataPlanCategory;
  customerPrice: number;
  resellerPrices: Record<ResellerLevel, number>;
  description: string;
  popular?: boolean;
  active: boolean;
}

export interface Transaction {
  id: string;
  reference: string;
  userId: string;
  userName: string;
  userRole: UserRole;
  service: ServiceType;
  network?: NetworkId;
  provider?: string;
  recipient: string;
  planName: string;
  amount: number;
  fee: number;
  totalCost: number;
  profit?: number;
  status: TransactionStatus;
  createdAt: string;
  isDemo: boolean;
  metadata?: {
    rechargeType?: string;
    meterType?: string;
    token?: string;
    pin?: string;
    serialNumber?: string;
    paymentMethod?: string;
    adminNote?: string;
  };
}

export interface WalletActivity {
  id: string;
  reference: string;
  userId: string;
  type: 'Credit' | 'Debit';
  method:
    | 'Bank Transfer (Demo)'
    | 'Paystack (Demo)'
    | 'Service Purchase'
    | 'Commission'
    | 'Admin Adjustment'
    | 'Reversal';
  amount: number;
  balanceAfter: number;
  status: TransactionStatus;
  description: string;
  createdAt: string;
  isDemo: boolean;
}

export interface DepositRequest {
  id: string;
  reference: string;
  userId: string;
  userName: string;
  amount: number;
  method: 'Bank Transfer' | 'Paystack';
  status: 'Pending' | 'Approved' | 'Rejected';
  createdAt: string;
  note?: string;
}

export interface WithdrawalRequest {
  id: string;
  reference: string;
  userId: string;
  userName: string;
  amount: number;
  bankName: string;
  accountNumber: string;
  accountName: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  createdAt: string;
}

export interface ResellerCustomer {
  id: string;
  resellerId: string;
  fullName: string;
  phone: string;
  email?: string;
  preferredNetwork: NetworkId;
  totalOrders: number;
  totalSpent: number;
  lastOrderAt: string;
  createdAt: string;
}

export interface ReferralRecord {
  id: string;
  referrerId: string;
  referredName: string;
  referredEmail: string;
  accountType: 'Customer' | 'Reseller';
  status: 'Active' | 'Pending';
  totalTransactions: number;
  commissionEarned: number;
  joinedAt: string;
}

export interface CommissionRecord {
  id: string;
  userId: string;
  source: string;
  referredUser: string;
  amount: number;
  status: 'Paid' | 'Pending';
  createdAt: string;
}

export interface TicketMessage {
  id: string;
  senderName: string;
  senderRole: UserRole;
  message: string;
  createdAt: string;
  attachmentName?: string;
}

export interface SupportTicket {
  id: string;
  ticketNumber: string;
  userId: string;
  userName: string;
  userEmail: string;
  category: TicketCategory;
  transactionRef?: string;
  subject: string;
  status: TicketStatus;
  priority: 'Normal' | 'High' | 'Urgent';
  createdAt: string;
  updatedAt: string;
  messages: TicketMessage[];
}

export interface AuditLog {
  id: string;
  actorName: string;
  actorRole: string;
  action: string;
  target: string;
  reason: string;
  amount?: number;
  createdAt: string;
  environment: 'Demo Simulation';
}

export interface ServiceProviderConfig {
  id: string;
  name: string;
  category: 'Data & Airtime' | 'Electricity' | 'Cable TV' | 'Education PINs';
  networkOrScope: string;
  status: 'Available' | 'Degraded' | 'Maintenance';
  routingPriority: number;
  feeNgn: number;
}

export interface StaffMember {
  id: string;
  fullName: string;
  email: string;
  role: 'Super Admin' | 'Operations Lead' | 'Finance Auditor' | 'Support Specialist';
  location: string;
  status: 'Active' | 'Invited';
  lastActiveAt: string;
}

export interface PlatformSettings {
  platformName: string;
  supportEmail: string;
  supportPhone: string;
  officeAddress: string;
  maintenanceMode: boolean;
  airtimeServiceFee: number;
  electricityServiceFee: number;
  cableTvServiceFee: number;
  referralBonusNgn: number;
  referralCommissionPercent: number;
  minReferralPayoutNgn: number;
  demoModeEnabled: boolean;
}

export interface ActiveSession {
  id: string;
  device: string;
  location: string;
  ipMasked: string;
  lastActive: string;
  current: boolean;
}

export interface AdminOverviewData {
  users: {
    total: number;
    customers: number;
    resellers: number;
    staff: number;
    active: number;
    pending_verification: number;
    suspended: number;
  };
  transactions: {
    total: number;
    successful: number;
    pending: number;
    failed: number;
    reversed: number;
    total_volume_kobo: KoboAmount;
    credit_volume_kobo: KoboAmount;
    debit_volume_kobo: KoboAmount;
  };
  deposits: {
    total: number;
    pending: number;
    approved: number;
    rejected: number;
    expired: number;
    reconciliation_required: number;
    pending_volume_kobo: KoboAmount;
    approved_volume_kobo: KoboAmount;
  };
  withdrawals: {
    total: number;
    pending: number;
    approved: number;
    rejected: number;
    pending_volume_kobo: KoboAmount;
    approved_volume_kobo: KoboAmount;
  };
  audit_logs: {
    total: number;
  };
  support_tickets?: {
    total: number;
    open: number;
    in_progress: number;
    resolved: number;
    closed: number;
  };
  unsupported_metrics?: Record<string, string>;
  generated_at: string;
}
