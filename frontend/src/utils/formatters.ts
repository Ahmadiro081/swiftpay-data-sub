import type { Transaction } from '../types';
import {
  buildBrandedReceiptHtml,
  createIdempotencyKey,
  detectNigerianNetwork,
  formatCompactNaira,
  formatKobo,
  formatNaira,
  isValidNigerianPhone,
  koboToNaira,
  nairaToKobo,
  normalizeNigerianPhone,
} from '../../../shared/constants/vtu';

export {
  createIdempotencyKey,
  detectNigerianNetwork,
  formatCompactNaira,
  formatKobo,
  formatNaira,
  isValidNigerianPhone,
  koboToNaira,
  nairaToKobo,
  normalizeNigerianPhone,
};

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('en-NG', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('en-NG', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

let refSeq = 0;

export function generateReference(prefix = 'DDS'): string {
  refSeq = (refSeq + 1) % 9999;
  const stamp = Date.now().toString(36).toUpperCase().slice(-6);
  const rand = Math.random().toString(36).substring(2, 6).toUpperCase();
  const seq = String(refSeq).padStart(2, '0');
  return `${prefix}-${stamp}-${rand}${seq}`;
}

export function downloadBrandedPdfReceipt(tx: Transaction): void {
  const html = buildBrandedReceiptHtml({
    reference: tx.reference,
    service: tx.service,
    productName: tx.planName,
    networkOrProvider: tx.network || tx.provider,
    recipient: tx.recipient,
    amountNaira: tx.amount,
    feeNaira: tx.fee,
    totalNaira: tx.totalCost,
    status: tx.status,
    createdAt: tx.createdAt,
    token: tx.metadata?.token,
    pin: tx.metadata?.pin,
    isDemo: tx.isDemo,
  });

  const printWin = window.open('', '_blank', 'width=820,height=920');
  if (printWin) {
    printWin.document.open();
    printWin.document.write(html);
    printWin.document.close();
    printWin.focus();
    setTimeout(() => {
      printWin.print();
    }, 250);
    return;
  }

  // Fallback if popups are blocked: download branded HTML receipt.
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `SWIFTPAY-DATA-SUB-Receipt-${tx.reference}.html`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function downloadDemoReceipt(tx: Transaction): void {
  downloadBrandedPdfReceipt(tx);
}

/**
 * Opens the browser/Android Chrome Contact Picker API when supported and returns
 * a normalized Nigerian phone number, or null if cancelled/unsupported.
 */
export async function pickPhoneFromDeviceContacts(): Promise<{
  supported: boolean;
  phone: string | null;
}> {
  const nav = navigator as Navigator & {
    contacts?: {
      select?: (
        properties: Array<'name' | 'tel'>,
        options?: { multiple?: boolean }
      ) => Promise<Array<{ tel?: string[] }>>;
    };
  };
  if (!nav.contacts || typeof nav.contacts.select !== 'function') {
    return { supported: false, phone: null };
  }
  const picked = await nav.contacts.select(['name', 'tel'], { multiple: false });
  const rawTel = picked?.[0]?.tel?.[0];
  if (!rawTel) {
    return { supported: true, phone: null };
  }
  return { supported: true, phone: normalizeNigerianPhone(rawTel) };
}

/**
 * Generates an OPay/Moniepoint-style PNG receipt image and shares it natively
 * (when supported) or downloads it as a PNG file.
 */
export async function shareBrandedReceiptImage(tx: Transaction): Promise<'shared' | 'downloaded'> {
  const width = 900;
  const rows: Array<[string, string]> = [
    ['Reference', tx.reference],
    ['Date & Time', formatDateTime(tx.createdAt)],
    ['Package', tx.planName],
  ];
  if (tx.network || tx.provider) {
    rows.push(['Network / Provider', tx.network || tx.provider || '—']);
  }
  rows.push(['Recipient', tx.recipient]);
  rows.push(['Account Holder', tx.userName]);
  rows.push(['Amount', formatNaira(tx.amount)]);
  rows.push(['Service Fee', formatNaira(tx.fee)]);
  if (tx.metadata?.token) {
    rows.push(['Meter Token', tx.metadata.token]);
  }
  if (tx.metadata?.pin) {
    rows.push(['Exam PIN', tx.metadata.pin]);
  }

  const height = 560 + rows.length * 64 + 90;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas unavailable');
  }

  const drawRoundRect = (x: number, y: number, w: number, h: number, r: number) => {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  };

  ctx.fillStyle = '#F1F5F9';
  ctx.fillRect(0, 0, width, height);

  const cardX = 40;
  const cardY = 40;
  const cardW = width - 80;
  const cardH = height - 80;
  ctx.fillStyle = '#FFFFFF';
  drawRoundRect(cardX, cardY, cardW, cardH, 28);
  ctx.fill();
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.save();
  drawRoundRect(cardX, cardY, cardW, 132, 28);
  ctx.clip();
  ctx.fillStyle = '#101D35';
  ctx.fillRect(cardX, cardY, cardW, 132);
  ctx.restore();

  const logoImg = await new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), 2000);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = '/images/danmusa-logo-login.png';
  });

  ctx.font = 'bold 30px system-ui, -apple-system, sans-serif';
  const brandTitle = 'SWIFTPAY DATA SUB';
  const titleWidth = ctx.measureText(brandTitle).width;
  const logoSize = logoImg ? 48 : 0;
  const logoGap = logoImg ? 14 : 0;
  const totalBrandW = logoSize + logoGap + titleWidth;
  const brandStartX = width / 2 - totalBrandW / 2;

  if (logoImg) {
    ctx.save();
    drawRoundRect(brandStartX, cardY + 24, logoSize, logoSize, 12);
    ctx.clip();
    ctx.drawImage(logoImg, brandStartX, cardY + 24, logoSize, logoSize);
    ctx.restore();
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'left';
  ctx.fillText(brandTitle, brandStartX + logoSize + logoGap, cardY + 58);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#93C5FD';
  ctx.font = '600 18px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    tx.isDemo === false ? 'Official Transaction Receipt' : 'Demo Simulation Receipt',
    width / 2,
    cardY + 98
  );

  const statusColors: Record<string, { bg: string; text: string }> = {
    Successful: { bg: '#DCFCE7', text: '#15803D' },
    Pending: { bg: '#FFEDD5', text: '#C2410C' },
    Failed: { bg: '#FEE2E2', text: '#B91C1C' },
    Reversed: { bg: '#EDE9FE', text: '#6D28D9' },
  };
  const sc = statusColors[tx.status] ?? { bg: '#E2E8F0', text: '#334155' };
  const pillW = 190;
  const pillH = 40;
  ctx.fillStyle = sc.bg;
  drawRoundRect(width / 2 - pillW / 2, cardY + 162, pillW, pillH, 20);
  ctx.fill();
  ctx.fillStyle = sc.text;
  ctx.font = 'bold 18px system-ui, -apple-system, sans-serif';
  ctx.fillText(tx.status.toUpperCase(), width / 2, cardY + 188);

  ctx.fillStyle = '#101D35';
  ctx.font = '800 54px system-ui, -apple-system, sans-serif';
  ctx.fillText(formatNaira(tx.totalCost), width / 2, cardY + 262);

  ctx.fillStyle = '#2474E8';
  ctx.font = 'bold 20px system-ui, -apple-system, sans-serif';
  ctx.fillText(tx.service, width / 2, cardY + 298);

  ctx.save();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 2;
  ctx.setLineDash([10, 8]);
  ctx.beginPath();
  ctx.moveTo(cardX + 36, cardY + 334);
  ctx.lineTo(cardX + cardW - 36, cardY + 334);
  ctx.stroke();
  ctx.restore();

  let rowY = cardY + 390;
  for (const [label, value] of rows) {
    ctx.textAlign = 'left';
    ctx.fillStyle = '#64748B';
    ctx.font = '500 20px system-ui, -apple-system, sans-serif';
    ctx.fillText(label, cardX + 42, rowY);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#101D35';
    ctx.font = 'bold 20px system-ui, -apple-system, sans-serif';
    const clipped = value.length > 34 ? `${value.slice(0, 31)}...` : value;
    ctx.fillText(clipped, cardX + cardW - 42, rowY);

    ctx.strokeStyle = '#F1F5F9';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cardX + 42, rowY + 22);
    ctx.lineTo(cardX + cardW - 42, rowY + 22);
    ctx.stroke();
    rowY += 64;
  }

  ctx.textAlign = 'center';
  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 16px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    'SWIFTPAY DATA SUB · VTU, Airtime & Bills · Katsina State, Nigeria',
    width / 2,
    cardY + cardH - 34
  );

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((result) => resolve(result), 'image/png')
  );
  if (!blob) {
    throw new Error('Could not generate receipt image');
  }

  const filename = `SwiftPay-Receipt-${tx.reference}.png`;
  const file = new File([blob], filename, { type: 'image/png' });

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [file] })
  ) {
    await navigator.share({
      files: [file],
      title: `SwiftPay Receipt (${tx.reference})`,
    });
    return 'shared';
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  return 'downloaded';
}

export function sanitizeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  const formulaSafe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${formulaSafe.replace(/"/g, '""')}"`;
}

export function exportTransactionsCsv(transactions: Transaction[], filename = 'swiftpay-data-sub-transactions.csv'): void {
  const headers = ['Reference', 'Date', 'User', 'Service', 'Network/Provider', 'Package', 'Recipient', 'Amount (NGN)', 'Fee (NGN)', 'Total (NGN)', 'Status', 'Mode'];
  const rows = transactions.map((t) => [
    t.reference,
    formatDateTime(t.createdAt),
    t.userName,
    t.service,
    t.network || t.provider || '-',
    t.planName,
    t.recipient,
    t.amount.toFixed(2),
    t.fee.toFixed(2),
    t.totalCost.toFixed(2),
    t.status,
    t.isDemo ? 'Demo' : 'Live',
  ]);
  const csv = [headers, ...rows]
    .map((row) => row.map((cell) => sanitizeCsvCell(cell)).join(','))
    .join('\n');

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
