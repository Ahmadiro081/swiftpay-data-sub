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

const DANMUSA_RECEIPT_LOGO_DATA_URI =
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
        <img class="logo" src="${DANMUSA_RECEIPT_LOGO_DATA_URI}" alt="SWIFTPAY DATA SUB" />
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
