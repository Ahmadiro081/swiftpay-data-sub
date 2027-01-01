import type { KoboAmount, NetworkId, ResellerLevel } from '../types/contracts';

export const BUSINESS_IDENTITY = {
  name: 'SWIFTPAY DATA SUB',
  shortCode: 'DDS',
  supportEmail: 'support@swiftpaydatasub.com.ng',
  supportPhone: '08111335568 / +234 812 778 8790',
  whatsappNumber: '08111335568',
  whatsappUrl: 'https://wa.me/2348111335568',
  headquarters: 'Katsina State, Nigeria',
} as const;

export const SUPPORTED_NETWORKS: readonly NetworkId[] = ['MTN', 'Airtel', 'Glo', '9mobile'];

export const AIRTIME_QUICK_AMOUNTS = [100, 200, 500, 1000, 2000, 5000] as const;

export interface LaravelAirtimeNetwork {
  network: NetworkId;
  feeKobo: number;
  minAmountKobo: number;
  maxAmountKobo: number;
}

export interface LaravelVtuPurchaseReceipt {
  network: string;
  recipient: string;
  productName: string;
  amountKobo: number;
  feeKobo: number;
  totalChargedKobo: number;
  status: string;
  reference: string;
  refunded: boolean;
  reversalReference: string | null;
  createdAt: string | null;
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isSupportedNetworkValue(value: unknown): value is NetworkId {
  return typeof value === 'string' && SUPPORTED_NETWORKS.some((network) => network === value);
}

function readNonNegativeKoboValue(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export const NIGERIAN_STATES = [
  'Abia',
  'Adamawa',
  'Akwa Ibom',
  'Anambra',
  'Bauchi',
  'Bayelsa',
  'Benue',
  'Borno',
  'Cross River',
  'Delta',
  'Ebonyi',
  'Edo',
  'Ekiti',
  'Enugu',
  'Federal Capital Territory (FCT)',
  'Gombe',
  'Imo',
  'Jigawa',
  'Kaduna',
  'Kano',
  'Katsina',
  'Kebbi',
  'Kogi',
  'Kwara',
  'Lagos',
  'Nasarawa',
  'Niger',
  'Ogun',
  'Ondo',
  'Osun',
  'Oyo',
  'Plateau',
  'Rivers',
  'Sokoto',
  'Taraba',
  'Yobe',
  'Zamfara',
] as const;

export type NigerianState = (typeof NIGERIAN_STATES)[number];

export const RESELLER_TIERS: readonly ResellerLevel[] = [
  'Standard',
  'Agent',
  'Premium Agent',
  'Enterprise',
];

const MTN_PREFIXES = [
  '0703', '0706', '0803', '0806', '0810', '0813', '0814', '0816', '0903', '0906', '0913', '0916', '0704',
];
const AIRTEL_PREFIXES = [
  '0701', '0708', '0802', '0808', '0812', '0901', '0902', '0904', '0907', '0912', '0911',
];
const GLO_PREFIXES = ['0705', '0805', '0807', '0811', '0815', '0905', '0915'];
const NINE_MOBILE_PREFIXES = ['0809', '0817', '0818', '0908', '0909'];

export function normalizeNigerianPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.startsWith('234') && digits.length === 13) {
    return `0${digits.slice(3)}`;
  }
  return digits;
}

export function detectNigerianNetwork(phone: string): NetworkId | null {
  const normalized = normalizeNigerianPhone(phone);
  if (normalized.length < 4) return null;
  const prefix = normalized.slice(0, 4);
  if (MTN_PREFIXES.includes(prefix)) return 'MTN';
  if (AIRTEL_PREFIXES.includes(prefix)) return 'Airtel';
  if (GLO_PREFIXES.includes(prefix)) return 'Glo';
  if (NINE_MOBILE_PREFIXES.includes(prefix)) return '9mobile';
  return null;
}

export function isValidNigerianPhone(phone: string): boolean {
  const normalized = normalizeNigerianPhone(phone);
  return /^0[789][01]\d{8}$/.test(normalized);
}

// ---------------------------------------------------------------------------
// Integer Kobo Monetary Utilities (1 NGN = 100 Kobo)
// ---------------------------------------------------------------------------

export function nairaToKobo(nairaAmount: number): KoboAmount {
  if (!Number.isFinite(nairaAmount)) return 0;
  return Math.round(nairaAmount * 100);
}

export function koboToNaira(koboAmount: KoboAmount): number {
  if (!Number.isFinite(koboAmount)) return 0;
  return Math.trunc(koboAmount) / 100;
}

export function formatNaira(nairaAmount: number): string {
  const safe = Number.isFinite(nairaAmount) ? nairaAmount : 0;
  return new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
    .format(safe)
    .replace('NGN', '₦')
    .replace(/\s+/g, '');
}

export function formatKobo(koboAmount: KoboAmount): string {
  return formatNaira(koboToNaira(koboAmount));
}

export function formatCompactNaira(nairaAmount: number): string {
  const safe = Number.isFinite(nairaAmount) ? nairaAmount : 0;
  const abs = Math.abs(safe);
  const sign = safe < 0 ? '-' : '';
  if (abs >= 1_000_000) {
    const val = (abs / 1_000_000).toFixed(1).replace(/\.0$/, '');
    return `${sign}₦${val}M`;
  }
  if (abs >= 1_000) {
    const val = (abs / 1_000).toFixed(1).replace(/\.0$/, '');
    return `${sign}₦${val}K`;
  }
  return `${sign}₦${Math.round(abs).toLocaleString('en-NG')}`;
}

export function createIdempotencyKey(scope = 'dds'): string {
  const ts = Date.now().toString(36);
  const rnd = Math.random().toString(36).slice(2, 10);
  return `${scope}_${ts}_${rnd}`;
}

export function parseLaravelAirtimeCatalog(value: unknown): {
  networks: LaravelAirtimeNetwork[];
  sandboxPurchasesAvailable: boolean;
  error?: string;
} {
  if (!isRecordValue(value) || !Array.isArray(value.airtime_networks)) {
    return {
      networks: [],
      sandboxPurchasesAvailable: false,
      error: 'The Laravel API returned an invalid airtime network catalog.',
    };
  }

  const networks = new Map<NetworkId, LaravelAirtimeNetwork>();
  const ambiguousNetworks = new Set<NetworkId>();
  let invalidEntryCount = 0;

  for (const rawEntry of value.airtime_networks) {
    if (!isRecordValue(rawEntry)) {
      invalidEntryCount += 1;
      continue;
    }

    const feeKobo = readNonNegativeKoboValue(rawEntry.fee_kobo);
    const minAmountKobo = readNonNegativeKoboValue(rawEntry.min_amount_kobo);
    const maxAmountKobo = readNonNegativeKoboValue(rawEntry.max_amount_kobo);
    if (
      rawEntry.service !== 'airtime' ||
      rawEntry.active !== true ||
      !isSupportedNetworkValue(rawEntry.network) ||
      feeKobo === null ||
      minAmountKobo === null ||
      minAmountKobo <= 0 ||
      maxAmountKobo === null ||
      maxAmountKobo < minAmountKobo
    ) {
      invalidEntryCount += 1;
      continue;
    }

    const entry: LaravelAirtimeNetwork = {
      network: rawEntry.network,
      feeKobo,
      minAmountKobo,
      maxAmountKobo,
    };

    const existing = networks.get(entry.network);
    if (
      existing &&
      (existing.feeKobo !== entry.feeKobo ||
        existing.minAmountKobo !== entry.minAmountKobo ||
        existing.maxAmountKobo !== entry.maxAmountKobo)
    ) {
      ambiguousNetworks.add(entry.network);
      continue;
    }

    if (!existing) networks.set(entry.network, entry);
  }

  for (const network of ambiguousNetworks) networks.delete(network);
  const resolvedNetworks = Array.from(networks.values());
  const error =
    ambiguousNetworks.size > 0
      ? 'Some networks have inconsistent pricing details and were not enabled.'
      : invalidEntryCount > 0
        ? 'Some network entries had incomplete details and were not shown.'
        : undefined;

  return {
    networks: resolvedNetworks,
    sandboxPurchasesAvailable: value.sandbox_purchases_available === true,
    ...(error ? { error } : {}),
  };
}

export function parseLaravelVtuPurchaseReceipt(
  value: unknown,
  fallbackRefunded = false,
  fallbackReversalReference: string | null = null
): LaravelVtuPurchaseReceipt | null {
  if (!isRecordValue(value)) return null;
  const order = isRecordValue(value.order) ? value.order : value;
  const amountKobo = readNonNegativeKoboValue(order.amount_kobo);
  const feeKobo = readNonNegativeKoboValue(order.fee_kobo);
  const totalChargedKobo = readNonNegativeKoboValue(order.total_charged_kobo);

  if (
    typeof order.reference !== 'string' ||
    order.reference.trim() === '' ||
    typeof order.network !== 'string' ||
    typeof order.recipient !== 'string' ||
    typeof order.status !== 'string' ||
    amountKobo === null ||
    feeKobo === null ||
    totalChargedKobo === null
  ) {
    return null;
  }

  return {
    network: order.network,
    recipient: order.recipient,
    productName: typeof order.product_name === 'string' ? order.product_name : 'VTU order',
    amountKobo,
    feeKobo,
    totalChargedKobo,
    status: order.status,
    reference: order.reference,
    refunded: order.refunded === true || value.refunded === true || fallbackRefunded,
    reversalReference:
      (typeof order.reversal_reference === 'string' && order.reversal_reference) ||
      (typeof value.reversal_reference === 'string' && value.reversal_reference) ||
      fallbackReversalReference,
    createdAt: typeof order.created_at === 'string' ? order.created_at : null,
  };
}

export type BeneficiaryServiceType = 'airtime' | 'data' | 'electricity' | 'cable';

export interface SavedBeneficiaryItem {
  id: string;
  service: BeneficiaryServiceType;
  network?: string | null;
  recipient: string;
  nickname: string;
  last_used_at?: string | null;
}

export interface ShareableReceiptInput {
  reference: string;
  service: string;
  productName: string;
  networkOrProvider?: string | null;
  recipient: string;
  amountNaira: number;
  feeNaira?: number;
  totalNaira: number;
  status: string;
  createdAt?: string | null;
  token?: string | null;
  pin?: string | null;
  isDemo?: boolean;
}

export function formatShareableReceiptText(input: ShareableReceiptInput): string {
  const lines = [
    `*${BUSINESS_IDENTITY.name}*`,
    'Transaction Receipt',
    '------------------------',
    `Status: *${input.status}*`,
    `Service: ${input.service}`,
    `Package: ${input.productName}`,
  ];

  if (input.networkOrProvider) {
    lines.push(`Provider: ${input.networkOrProvider}`);
  }

  lines.push(`Recipient: ${input.recipient}`);
  lines.push(`Amount: ${formatNaira(input.amountNaira)}`);
  if (typeof input.feeNaira === 'number' && input.feeNaira > 0) {
    lines.push(`Fee: ${formatNaira(input.feeNaira)}`);
  }
  lines.push(`Total: *${formatNaira(input.totalNaira)}*`);
  lines.push(`Reference: ${input.reference}`);

  if (input.token) {
    lines.push(`Meter Token: *${input.token}*`);
  }
  if (input.pin) {
    lines.push(`Exam PIN: *${input.pin}*`);
  }
  if (input.createdAt) {
    const parsed = new Date(input.createdAt);
    lines.push(
      `Date: ${Number.isNaN(parsed.getTime()) ? input.createdAt : parsed.toLocaleString('en-NG')}`
    );
  }
  if (input.isDemo) {
    lines.push('_Note: Demo Simulation Receipt_');
  }

  lines.push(`Support: ${BUSINESS_IDENTITY.supportEmail}`);
  return lines.join('\n');
}

const SWIFTPAY_RECEIPT_LOGO_DATA_URI =
  'data:image/png;base64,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';

function escapeReceiptHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildBrandedReceiptHtml(input: ShareableReceiptInput): string {
  const safeRef = escapeReceiptHtml(input.reference);
  const safeService = escapeReceiptHtml(input.service);
  const safePackage = escapeReceiptHtml(input.productName);
  const safeProvider = input.networkOrProvider ? escapeReceiptHtml(input.networkOrProvider) : '';
  const safeRecipient = escapeReceiptHtml(input.recipient);
  const safeStatus = escapeReceiptHtml(input.status);
  const normalizedStatus = input.status.trim().toLowerCase();

  const statusColor =
    normalizedStatus === 'successful' || normalizedStatus === 'approved' || normalizedStatus === 'success'
      ? '#16A34A'
      : normalizedStatus === 'pending' || normalizedStatus === 'processing'
      ? '#D97706'
      : '#DC2626';
  const statusBg =
    normalizedStatus === 'successful' || normalizedStatus === 'approved' || normalizedStatus === 'success'
      ? '#DCFCE7'
      : normalizedStatus === 'pending' || normalizedStatus === 'processing'
      ? '#FEF3C7'
      : '#FEE2E2';

  const formattedDate = input.createdAt
    ? (() => {
        const parsed = new Date(input.createdAt);
        return Number.isNaN(parsed.getTime())
          ? escapeReceiptHtml(input.createdAt)
          : escapeReceiptHtml(
              parsed.toLocaleString('en-NG', {
                day: '2-digit',
                month: 'short',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              })
            );
      })()
    : '—';

  const hasFee = typeof input.feeNaira === 'number' && input.feeNaira > 0;
  const feeRows = hasFee
    ? `<tr><td class="k">Amount</td><td class="v mono">${escapeReceiptHtml(formatNaira(input.amountNaira))}</td></tr>
       <tr><td class="k">Fee</td><td class="v mono">${escapeReceiptHtml(formatNaira(input.feeNaira as number))}</td></tr>`
    : '';

  const serviceSummary = safeProvider && !safePackage.toLowerCase().includes(safeProvider.toLowerCase())
    ? `${safeProvider} · ${safePackage}`
    : safePackage || safeService;

  const tokenBlock = input.token
    ? `<div class="highlight-box"><div class="hb-label">Meter Token</div><div class="hb-val">${escapeReceiptHtml(input.token)}</div></div>`
    : '';

  const pinBlock = input.pin
    ? `<div class="highlight-box"><div class="hb-label">Exam PIN</div><div class="hb-val">${escapeReceiptHtml(input.pin)}</div></div>`
    : '';

  const demoBanner = input.isDemo
    ? `<div class="demo-banner">DEMO RECEIPT · No real funds were debited.</div>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>SWIFTPAY DATA SUB Receipt - ${safeRef}</title>
<style>
  @page { size: A4; margin: 12mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 24px;
    background: #F1F5F9;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
    color: #101D35;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .sheet {
    max-width: 480px;
    margin: 0 auto;
    background: #FFFFFF;
    border: 1px solid #E5EAF2;
    border-radius: 18px;
    overflow: hidden;
    box-shadow: 0 10px 28px rgba(16, 29, 53, 0.08);
  }
  .header {
    background: linear-gradient(135deg, #101D35 0%, #1D4ED8 65%, #2474E8 100%);
    color: #FFFFFF;
    padding: 18px 20px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .logo {
    width: 36px;
    height: 36px;
    border-radius: 10px;
    background: #FFFFFF;
    object-fit: cover;
  }
  .brand-name {
    font-size: 15px;
    font-weight: 800;
    letter-spacing: 0.4px;
    margin: 0;
  }
  .status-pill {
    display: inline-block;
    padding: 4px 12px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 800;
    text-transform: uppercase;
    background: ${statusBg};
    color: ${statusColor};
  }
  .body {
    padding: 20px;
  }
  .hero {
    background: #F8FAFC;
    border: 1px solid #E5EAF2;
    border-radius: 14px;
    padding: 16px;
    text-align: center;
    margin-bottom: 16px;
  }
  .hero-label {
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.8px;
    color: #64748B;
    margin: 0;
  }
  .hero-amount {
    font-size: 28px;
    font-weight: 800;
    color: #101D35;
    margin: 4px 0;
    font-variant-numeric: tabular-nums;
  }
  .hero-service {
    font-size: 13px;
    font-weight: 600;
    color: #2474E8;
    margin: 0;
  }
  .demo-banner {
    background: #FFFBEB;
    border: 1px solid #FDE68A;
    color: #92400E;
    border-radius: 10px;
    padding: 8px 12px;
    font-size: 12px;
    font-weight: 600;
    text-align: center;
    margin-bottom: 14px;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
  }
  td {
    padding: 10px 2px;
    border-bottom: 1px solid #EEF2F7;
    vertical-align: top;
  }
  tr:last-child td {
    border-bottom: none;
  }
  .k {
    color: #64748B;
    font-weight: 600;
    width: 36%;
  }
  .v {
    color: #101D35;
    font-weight: 700;
    text-align: right;
    word-break: break-word;
  }
  .mono {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  }
  .highlight-box {
    margin-top: 14px;
    background: #EAF2FF;
    border: 1px solid #BFDBFE;
    border-radius: 12px;
    padding: 12px 14px;
    text-align: center;
  }
  .hb-label {
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    color: #1D4ED8;
  }
  .hb-val {
    margin-top: 4px;
    font-size: 18px;
    font-weight: 800;
    letter-spacing: 1px;
    color: #101D35;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  }
  .footer {
    border-top: 1px solid #E5EAF2;
    background: #F8FAFC;
    padding: 12px 20px;
    text-align: center;
    font-size: 11px;
    color: #64748B;
  }
  @media print {
    body { background: #FFFFFF; padding: 0; }
    .sheet { box-shadow: none; border-radius: 0; border: 1px solid #CBD5E1; }
  }
</style>
</head>
<body>
  <div class="sheet">
    <div class="header">
      <div class="brand">
        <img class="logo" src="${SWIFTPAY_RECEIPT_LOGO_DATA_URI}" alt="SWIFTPAY DATA SUB" />
        <p class="brand-name">${escapeReceiptHtml(BUSINESS_IDENTITY.name)}</p>
      </div>
      <span class="status-pill">${safeStatus}</span>
    </div>
    <div class="body">
      ${demoBanner}
      <div class="hero">
        <p class="hero-label">Amount Paid</p>
        <p class="hero-amount">${escapeReceiptHtml(formatNaira(input.totalNaira))}</p>
        <p class="hero-service">${serviceSummary}</p>
      </div>
      <table>
        <tr><td class="k">Reference</td><td class="v mono">${safeRef}</td></tr>
        <tr><td class="k">Service</td><td class="v">${safeService}</td></tr>
        <tr><td class="k">Recipient</td><td class="v mono">${safeRecipient}</td></tr>
        ${feeRows}
        <tr><td class="k">Date</td><td class="v">${formattedDate}</td></tr>
      </table>
      ${tokenBlock}
      ${pinBlock}
    </div>
    <div class="footer">
      Support: ${escapeReceiptHtml(BUSINESS_IDENTITY.supportEmail)} · WhatsApp: ${escapeReceiptHtml(BUSINESS_IDENTITY.whatsappNumber)}
    </div>
  </div>
</body>
</html>`;
}
