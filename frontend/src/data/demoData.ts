import type {
  ActiveSession,
  AuditLog,
  CommissionRecord,
  DataPlan,
  DepositRequest,
  PlatformSettings,
  ReferralRecord,
  ResellerCustomer,
  ServiceProviderConfig,
  StaffMember,
  SupportTicket,
  Transaction,
  UserProfile,
  WalletActivity,
  WithdrawalRequest,
} from '../types';

export const HERO_IMAGE_PATH = '/src/assets/images/hero_digital_connectivity_1795546040610.jpg';
export const HERO_LIFESTYLE_IMAGE_PATH = '/images/hero-hausa-woman.jpg';
export const LOGIN_LIFESTYLE_IMAGE_PATH = '/images/login-hausa-woman.jpg';
export const ABOUT_IMAGE_PATH = '/images/about-arewa-illustration.jpg';
export const RESELLER_IMAGE_PATH = '/images/reseller-hausa-partner.jpg';

export const NIGERIAN_STATES = [
  'Katsina',
  'Abuja (FCT)',
  'Kano',
  'Kaduna',
  'Lagos',
  'Rivers',
  'Oyo',
  'Enugu',
  'Sokoto',
  'Borno',
  'Bauchi',
  'Ogun',
  'Delta',
  'Anambra',
  'Plateau',
  'Kwara',
  'Niger',
  'Jigawa',
  'Zamfara',
  'Kebbi',
];

// All seeded demo records are intentionally empty — live data comes from the Laravel API.
export const INITIAL_USERS: UserProfile[] = [];

export const INITIAL_DATA_PLANS: DataPlan[] = [];

export const ELECTRICITY_DISCOS = [
  { id: 'kedco', name: 'KEDCO — Kano & Katsina Electricity', shortName: 'KEDCO', states: 'Katsina, Kano, Jigawa' },
  { id: 'aedc', name: 'AEDC — Abuja Electricity Distribution', shortName: 'AEDC', states: 'FCT, Niger, Kogi, Nasarawa' },
  { id: 'kaedco', name: 'KAEDCO — Kaduna Electric', shortName: 'KAEDCO', states: 'Kaduna, Sokoto, Kebbi, Zamfara' },
  { id: 'ikedc', name: 'IKEDC — Ikeja Electric', shortName: 'IKEDC', states: 'Lagos Mainland' },
  { id: 'ekedc', name: 'EKEDC — Eko Electricity Distribution', shortName: 'EKEDC', states: 'Lagos Island & Environs' },
  { id: 'ibedc', name: 'IBEDC — Ibadan Electricity', shortName: 'IBEDC', states: 'Oyo, Ogun, Osun, Kwara' },
];

export const CABLE_TV_PLANS = [
  { id: 'dstv-padi', provider: 'DStv', name: 'DStv Padi', price: 3600, channels: '40+ Channels' },
  { id: 'dstv-yanga', provider: 'DStv', name: 'DStv Yanga', price: 5100, channels: '85+ Channels' },
  { id: 'dstv-confam', provider: 'DStv', name: 'DStv Confam', price: 9300, channels: '105+ Channels' },
  { id: 'dstv-compact', provider: 'DStv', name: 'DStv Compact', price: 15700, channels: '130+ Channels' },
  { id: 'gotv-smallie', provider: 'GOtv', name: 'GOtv Smallie', price: 1575, channels: '35+ Channels' },
  { id: 'gotv-jinja', provider: 'GOtv', name: 'GOtv Jinja', price: 3300, channels: '50+ Channels' },
  { id: 'gotv-jolli', provider: 'GOtv', name: 'GOtv Jolli', price: 4850, channels: '70+ Channels' },
  { id: 'gotv-max', provider: 'GOtv', name: 'GOtv Max', price: 7200, channels: '80+ Channels' },
  { id: 'startimes-nova', provider: 'Startimes', name: 'Startimes Nova', price: 1900, channels: '45+ Channels' },
  { id: 'startimes-basic', provider: 'Startimes', name: 'Startimes Basic', price: 3700, channels: '75+ Channels' },
  { id: 'startimes-classic', provider: 'Startimes', name: 'Startimes Classic', price: 5500, channels: '100+ Channels' },
];

export const EDUCATION_PINS = [
  { id: 'waec-checker', provider: 'WAEC', name: 'WAEC Result Checker PIN', price: 3850, description: 'Instant WAEC scratch card PIN & serial number' },
  { id: 'neco-token', provider: 'NECO', name: 'NECO Result Token', price: 1250, description: 'Official NECO result verification token' },
  { id: 'nabteb-pin', provider: 'NABTEB', name: 'NABTEB Result Checker PIN', price: 1150, description: 'NABTEB result checking PIN & serial' },
  { id: 'jamb-utme', provider: 'JAMB', name: 'JAMB e-PIN (UTME)', price: 7700, description: 'JAMB registration e-PIN request' },
];

export const INITIAL_TRANSACTIONS: Transaction[] = [];

export const INITIAL_WALLET_ACTIVITIES: WalletActivity[] = [];

export const INITIAL_DEPOSITS: DepositRequest[] = [];

export const INITIAL_WITHDRAWALS: WithdrawalRequest[] = [];

export const INITIAL_RESELLER_CUSTOMERS: ResellerCustomer[] = [];

export const INITIAL_REFERRALS: ReferralRecord[] = [];

export const INITIAL_COMMISSIONS: CommissionRecord[] = [];

export const INITIAL_TICKETS: SupportTicket[] = [];

export const INITIAL_AUDIT_LOGS: AuditLog[] = [];

export const INITIAL_SERVICE_PROVIDERS: ServiceProviderConfig[] = [];

export const INITIAL_STAFF: StaffMember[] = [];

export const INITIAL_PLATFORM_SETTINGS: PlatformSettings = {
  platformName: 'SWIFTPAY DATA SUB',
  supportEmail: 'support@swiftpaydatasub.com.ng',
  supportPhone: '08146557980',
  officeAddress: 'Suite 14, IBB Way Commercial Complex, Katsina State, Nigeria',
  maintenanceMode: false,
  airtimeServiceFee: 0,
  electricityServiceFee: 100,
  cableTvServiceFee: 100,
  referralBonusNgn: 250,
  referralCommissionPercent: 1.5,
  minReferralPayoutNgn: 2000,
  demoModeEnabled: false,
};

export const INITIAL_SESSIONS: ActiveSession[] = [];

// Analytics fallback arrays intentionally empty — live charts render directly from Laravel API data.
export const ADMIN_MONTHLY_TRENDS: Array<{
  month: string;
  volume: number;
  revenue: number;
  transactions: number;
  customers: number;
}> = [];

export const NETWORK_DISTRIBUTION_DATA: Array<{
  name: string;
  share: number;
  volume: number;
  color: string;
}> = [];

export const SERVICE_PERFORMANCE_DATA: Array<{
  service: string;
  count: number;
  revenue: number;
}> = [];

export const RESELLER_DAILY_SALES: Array<{
  day: string;
  sales: number;
  profit: number;
  orders: number;
}> = [];

export const REFERRAL_MONTHLY_SERIES: Array<{
  month: string;
  referrals: number;
  commission: number;
}> = [];

export const CUSTOMER_WEEKLY_ACTIVITY: Array<{
  day: string;
  dataSpend: number;
  airtimeSpend: number;
}> = [];

export const DEMO_TESTIMONIALS: Array<{
  name: string;
  role: string;
  quote: string;
  metric: string;
}> = [];

export const PUBLIC_FAQS = [
  {
    question: 'How are wallet balances and VTU orders processed?',
    answer:
      'All authentication, wallet credits, debits, Paystack verifications, and VTU order fulfillments are processed securely through the SWIFTPAY DATA SUB Laravel API backed by an atomic MySQL ledger.',
  },
  {
    question: 'Which Nigerian mobile networks and utility services are supported?',
    answer:
      'SWIFTPAY DATA SUB supports MTN, Airtel, Glo, and 9mobile data plans (Daily, Weekly, Monthly, SME, Corporate, and Special), VTU airtime recharge, Nigerian electricity DisCos (including KEDCO, AEDC, IKEDC, and EKEDC), Cable TV (DStv, GOtv, Startimes), and Educational PINs (WAEC, NECO, NABTEB, JAMB).',
  },
  {
    question: 'How does the Reseller Program work?',
    answer:
      'Approved resellers operate from a dedicated Reseller Portal with wholesale pricing tiers (Standard, Agent, Premium Agent, and Enterprise), sub-customer directories, profit tracking, commission payouts, and REST API integration.',
  },
  {
    question: 'Where is SWIFTPAY DATA SUB based?',
    answer:
      'SWIFTPAY DATA SUB operates from Katsina State, Nigeria, and is built to serve individual customers, agents, and businesses nationwide across all 36 states and the FCT.',
  },
  {
    question: 'How is my wallet protected?',
    answer:
      'Wallet transactions are protected by server-side Sanctum token authentication, transaction PIN authorization, idempotency keys, and atomic database locking so every debit and credit is accurately audited.',
  },
];
