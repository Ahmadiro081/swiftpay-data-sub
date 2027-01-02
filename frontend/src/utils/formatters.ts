import type { Transaction } from '../types';
import {
  BUSINESS_IDENTITY,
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

export function generateReference(prefix = 'SWP'): string {
  refSeq = (refSeq + 1) % 9999;
  const stamp = Date.now().toString(36).toUpperCase().slice(-6);
  const rand = Math.random().toString(36).substring(2, 6).toUpperCase();
  const seq = String(refSeq).padStart(2, '0');
  return `${prefix}-${stamp}-${rand}${seq}`;
}

function escapeReceiptHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function downloadBrandedPdfReceipt(tx: Transaction): void {
  const norm = tx.status.trim().toLowerCase();
  const isSuccess = norm === 'successful' || norm === 'approved' || norm === 'success';
  const isProcessing = norm === 'processing';
  const isPending = norm === 'pending' || isProcessing;
  const isFailed = !isSuccess && !isPending;

  const statusLabel = isSuccess
    ? 'Successful'
    : isProcessing
      ? 'Processing'
      : isPending
        ? 'Pending'
        : norm === 'reversed'
          ? 'Reversed'
          : 'Failed';
  const statusBg = isSuccess
    ? '#DCFCE7'
    : isProcessing
      ? '#EAF0FF'
      : isPending
        ? '#FEF3C7'
        : '#FEE2E2';
  const statusColor = isSuccess
    ? '#15803D'
    : isProcessing
      ? '#0B3CFF'
      : isPending
        ? '#B45309'
        : '#DC2626';

  const serviceLine = [tx.network || tx.provider, tx.service].filter(Boolean).join(' ');
  const footerNote = isPending
    ? 'Confirmation in progress. Keep your reference.'
    : isFailed
      ? 'Transaction did not complete. Keep this reference for support.'
      : 'Keep this reference for support.';

  const rows: Array<[string, string]> = [['Recipient', tx.recipient]];
  if (tx.network || tx.provider) rows.push(['Network / Provider', tx.network || tx.provider || '—']);
  if (tx.planName) rows.push(['Plan / Package', tx.planName]);
  rows.push(['Reference', tx.reference]);
  rows.push(['Date & Time', formatDateTime(tx.createdAt)]);
  if (tx.fee > 0) {
    rows.push(['Fee', formatNaira(tx.fee)]);
    if (!isFailed) rows.push(['Total Paid', formatNaira(tx.totalCost)]);
  }
  if (tx.metadata?.token) rows.push(['Meter Token', tx.metadata.token]);
  if (tx.metadata?.pin) rows.push(['Exam PIN', tx.metadata.pin]);

  const rowsHtml = rows
    .map(
      ([label, val]) =>
        `<div class="row"><span class="label">${escapeReceiptHtml(label)}</span><span class="value">${escapeReceiptHtml(val)}</span></div>`
    )
    .join('');

  const wmRows = Array.from({ length: 6 })
    .map(
      () =>
        `<div class="wm-row"><span>SwiftPay DataSub</span><span>SwiftPay DataSub</span><span>SwiftPay DataSub</span></div>`
    )
    .join('');

  const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>SwiftPay Receipt — ${escapeReceiptHtml(tx.reference)}</title>
<style>
  @import url('https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700;800&display=swap');
  body { margin: 0; padding: 32px 16px; background: #F6F8FF; font-family: 'Outfit', system-ui, -apple-system, sans-serif; color: #071633; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .card { position: relative; overflow: hidden; max-width: 420px; margin: 0 auto; background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 24px; padding: 24px; }
  .watermark { position: absolute; inset: -48px; z-index: 0; display: flex; flex-direction: column; justify-content: space-around; transform: rotate(-24deg); pointer-events: none; }
  .wm-row { display: flex; justify-content: space-around; gap: 28px; white-space: nowrap; }
  .wm-row span { font-size: 28px; font-weight: 800; color: rgba(11, 60, 255, 0.05); }
  .content { position: relative; z-index: 1; }
  .top { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
  .brand { font-size: 14px; font-weight: 700; color: #071633; }
  .pill { padding: 4px 12px; border-radius: 999px; font-size: 12px; font-weight: 600; background: ${statusBg}; color: ${statusColor}; }
  .amount-block { text-align: center; margin: 24px 0 20px; }
  .amount-label { font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; color: #64748B; }
  .amount-value { font-size: 32px; font-weight: 800; color: #071633; font-variant-numeric: tabular-nums; margin-top: 4px; }
  .service-line { font-size: 14px; color: #64748B; margin-top: 4px; }
  .divider { position: relative; border-top: 1px dashed #CBD5E1; margin: 20px 0; }
  .rows { display: flex; flex-direction: column; gap: 12px; }
  .row { display: flex; justify-content: space-between; align-items: flex-start; gap: 14px; font-size: 13px; }
  .label { color: #64748B; }
  .value { font-weight: 600; color: #071633; text-align: right; font-variant-numeric: tabular-nums; word-break: break-all; }
  .footer { margin-top: 22px; padding-top: 14px; border-top: 1px solid #E2E8F0; text-align: center; font-size: 12px; color: #64748B; line-height: 1.6; }
  @media print { body { background: #FFFFFF; padding: 0; } .card { border: 1px solid #E2E8F0; } }
</style>
</head>
<body>
  <div class="card">
    <div class="watermark" aria-hidden="true">${wmRows}</div>
    <div class="content">
      <div class="top">
        <span class="brand">SwiftPay DataSub</span>
        <span class="pill">${escapeReceiptHtml(statusLabel)}</span>
      </div>
      <div class="amount-block">
        <div class="amount-label">${isFailed ? 'ORDER AMOUNT' : 'AMOUNT'}</div>
        <div class="amount-value">${escapeReceiptHtml(formatNaira(tx.totalCost))}</div>
        <div class="service-line">${escapeReceiptHtml(serviceLine)}</div>
      </div>
      <div class="divider"></div>
      <div class="rows">${rowsHtml}</div>
      <div class="footer">
        <div>${escapeReceiptHtml(footerNote)}</div>
        <div>${escapeReceiptHtml(BUSINESS_IDENTITY.supportEmail)} · ${escapeReceiptHtml(BUSINESS_IDENTITY.supportPhone)}</div>
      </div>
    </div>
  </div>
</body>
</html>`;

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
  const width = 840;
  const norm = tx.status.trim().toLowerCase();
  const isFailed = norm === 'failed' || norm === 'reversed';
  const isPending = norm === 'pending' || norm === 'processing';

  const rows: Array<[string, string]> = [
    ['Recipient', tx.recipient],
  ];
  if (tx.network || tx.provider) {
    rows.push(['Network / Provider', tx.network || tx.provider || '—']);
  }
  if (tx.planName) {
    rows.push(['Plan / Package', tx.planName]);
  }
  rows.push(['Reference', tx.reference]);
  rows.push(['Date & Time', formatDateTime(tx.createdAt)]);
  if (tx.fee > 0) {
    rows.push(['Fee', formatNaira(tx.fee)]);
    if (!isFailed) {
      rows.push(['Total Paid', formatNaira(tx.totalCost)]);
    }
  }
  if (tx.metadata?.token) {
    rows.push(['Meter Token', tx.metadata.token]);
  }
  if (tx.metadata?.pin) {
    rows.push(['Exam PIN', tx.metadata.pin]);
  }

  const height = 490 + rows.length * 60 + 110;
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

  // Light outer frame
  ctx.fillStyle = '#F6F8FF';
  ctx.fillRect(0, 0, width, height);

  // White receipt card (radius 24px scaled 2x -> 48px)
  const cardX = 36;
  const cardY = 36;
  const cardW = width - 72;
  const cardH = height - 72;
  ctx.fillStyle = '#FFFFFF';
  drawRoundRect(cardX, cardY, cardW, cardH, 48);
  ctx.fill();
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Diagonal repeated watermark inside receipt card only (-24deg, #0B3CFF at 5% opacity)
  ctx.save();
  drawRoundRect(cardX, cardY, cardW, cardH, 48);
  ctx.clip();
  ctx.translate(width / 2, height / 2);
  ctx.rotate((-24 * Math.PI) / 180);
  ctx.fillStyle = 'rgba(11, 60, 255, 0.05)';
  ctx.font = '800 52px Outfit, system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  for (let wy = -height; wy <= height; wy += 170) {
    for (let wx = -width; wx <= width; wx += 480) {
      ctx.fillText('SwiftPay DataSub', wx, wy);
    }
  }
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
    img.src = '/images/swiftpay-logo-icon.png';
  });

  // Top row: Logo + SwiftPay DataSub left, Status badge right
  const headerY = cardY + 48;
  const logoSize = logoImg ? 52 : 0;
  if (logoImg) {
    ctx.save();
    drawRoundRect(cardX + 44, headerY, logoSize, logoSize, 14);
    ctx.clip();
    ctx.drawImage(logoImg, cardX + 44, headerY, logoSize, logoSize);
    ctx.restore();
  }
  ctx.fillStyle = '#071633';
  ctx.font = '700 28px Outfit, system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('SwiftPay DataSub', cardX + 44 + (logoImg ? logoSize + 16 : 0), headerY + 35);

  const statusColors: Record<string, { bg: string; text: string; label: string }> = {
    successful: { bg: '#DCFCE7', text: '#15803D', label: 'Successful' },
    approved: { bg: '#DCFCE7', text: '#15803D', label: 'Successful' },
    pending: { bg: '#FEF3C7', text: '#B45309', label: 'Pending' },
    processing: { bg: '#EAF0FF', text: '#0B3CFF', label: 'Processing' },
    failed: { bg: '#FEE2E2', text: '#DC2626', label: 'Failed' },
    reversed: { bg: '#F1F5F9', text: '#475569', label: 'Reversed' },
  };
  const sc = statusColors[norm] ?? { bg: '#F1F5F9', text: '#334155', label: tx.status };
  ctx.font = '600 22px Outfit, system-ui, -apple-system, sans-serif';
  const pillW = Math.max(150, ctx.measureText(sc.label).width + 48);
  const pillH = 44;
  const pillX = cardX + cardW - 44 - pillW;
  ctx.fillStyle = sc.bg;
  drawRoundRect(pillX, headerY + 4, pillW, pillH, 22);
  ctx.fill();
  ctx.fillStyle = sc.text;
  ctx.textAlign = 'center';
  ctx.fillText(sc.label, pillX + pillW / 2, headerY + 33);

  // Center amount block
  ctx.textAlign = 'center';
  ctx.fillStyle = '#64748B';
  ctx.font = '600 22px Outfit, system-ui, -apple-system, sans-serif';
  ctx.fillText(isFailed ? 'ORDER AMOUNT' : 'AMOUNT', width / 2, cardY + 168);

  const amountText = formatNaira(tx.totalCost);
  ctx.fillStyle = '#071633';
  ctx.font = `800 ${amountText.length > 13 ? 48 : 64}px Outfit, system-ui, -apple-system, sans-serif`;
  ctx.fillText(amountText, width / 2, cardY + 236);

  const serviceLine = [tx.network || tx.provider, tx.service].filter(Boolean).join(' ');
  ctx.fillStyle = '#64748B';
  ctx.font = '500 26px Outfit, system-ui, -apple-system, sans-serif';
  ctx.fillText(serviceLine, width / 2, cardY + 278);

  // Dashed divider with side notch circles
  const dividerY = cardY + 324;
  ctx.save();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 2;
  ctx.setLineDash([10, 8]);
  ctx.beginPath();
  ctx.moveTo(cardX + 32, dividerY);
  ctx.lineTo(cardX + cardW - 32, dividerY);
  ctx.stroke();
  ctx.restore();

  // Left & right notch circles
  for (const nx of [cardX, cardX + cardW]) {
    ctx.beginPath();
    ctx.arc(nx, dividerY, 20, 0, Math.PI * 2);
    ctx.fillStyle = '#F6F8FF';
    ctx.fill();
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Detail rows
  let rowY = dividerY + 58;
  for (const [label, value] of rows) {
    ctx.textAlign = 'left';
    ctx.fillStyle = '#64748B';
    ctx.font = '500 24px Outfit, system-ui, -apple-system, sans-serif';
    ctx.fillText(label, cardX + 44, rowY);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#071633';
    ctx.font = '600 24px Outfit, system-ui, -apple-system, sans-serif';
    const clipped = value.length > 34 ? `${value.slice(0, 31)}...` : value;
    ctx.fillText(clipped, cardX + cardW - 44, rowY);
    rowY += 60;
  }

  // Footer note
  const footerLineY = cardY + cardH - 86;
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cardX + 44, footerLineY - 26);
  ctx.lineTo(cardX + cardW - 44, footerLineY - 26);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#64748B';
  ctx.font = '500 20px Outfit, system-ui, -apple-system, sans-serif';
  const noteText = isPending
    ? 'Confirmation in progress. Keep your reference.'
    : isFailed
      ? 'Transaction did not complete. Keep this reference for support.'
      : 'Keep this reference for support.';
  ctx.fillText(noteText, width / 2, footerLineY + 6);
  ctx.fillText('support@swiftpaydatasub.com.ng · 08146557980', width / 2, footerLineY + 38);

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
