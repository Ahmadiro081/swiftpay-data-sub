import { Share } from 'react-native';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import {
  BUSINESS_IDENTITY,
  formatNaira,
  formatShareableReceiptText,
  type ShareableReceiptInput,
} from '../../../shared/constants/vtu';
import { mobileNotify } from './notify';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildWatermarkedReceiptHtml(input: ShareableReceiptInput): string {
  const norm = input.status.trim().toLowerCase();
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

  const serviceLine = [input.networkOrProvider, input.service].filter(Boolean).join(' ');
  const footerNote = isPending
    ? 'Confirmation in progress. Keep your reference.'
    : isFailed
      ? 'Transaction did not complete. Keep this reference for support.'
      : 'Keep this reference for support.';

  const rows: Array<[string, string]> = [
    ['Recipient', input.recipient],
  ];
  if (input.networkOrProvider) rows.push(['Network / Provider', input.networkOrProvider]);
  if (input.productName) rows.push(['Plan / Package', input.productName]);
  rows.push(['Reference', input.reference]);
  rows.push(['Date & Time', input.createdAt || '—']);
  if (typeof input.feeNaira === 'number' && input.feeNaira > 0) {
    rows.push(['Fee', formatNaira(input.feeNaira)]);
    if (!isFailed) rows.push(['Total Paid', formatNaira(input.totalNaira)]);
  }
  if (input.token) rows.push(['Meter Token', input.token]);
  if (input.pin) rows.push(['PIN / Serial', input.pin]);

  const rowsHtml = rows
    .map(
      ([label, val]) =>
        `<div class="row"><span class="label">${escapeHtml(label)}</span><span class="value">${escapeHtml(val)}</span></div>`
    )
    .join('');

  const wmRows = Array.from({ length: 6 })
    .map(
      () =>
        `<div class="wm-row"><span>SwiftPay DataSub</span><span>SwiftPay DataSub</span><span>SwiftPay DataSub</span></div>`
    )
    .join('');

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; padding: 28px; background: #F6F8FF; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #071633; }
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
  .divider { border-top: 1px dashed #CBD5E1; margin: 20px 0; }
  .rows { display: flex; flex-direction: column; gap: 12px; }
  .row { display: flex; justify-content: space-between; align-items: flex-start; gap: 14px; font-size: 13px; }
  .label { color: #64748B; }
  .value { font-weight: 600; color: #071633; text-align: right; font-variant-numeric: tabular-nums; word-break: break-all; }
  .footer { margin-top: 22px; padding-top: 14px; border-top: 1px solid #E2E8F0; text-align: center; font-size: 12px; color: #64748B; line-height: 1.6; }
</style>
</head>
<body>
  <div class="card">
    <div class="watermark" aria-hidden="true">${wmRows}</div>
    <div class="content">
      <div class="top">
        <span class="brand">SwiftPay DataSub</span>
        <span class="pill">${escapeHtml(statusLabel)}</span>
      </div>
      <div class="amount-block">
        <div class="amount-label">${isFailed ? 'ORDER AMOUNT' : 'AMOUNT'}</div>
        <div class="amount-value">${escapeHtml(formatNaira(input.totalNaira))}</div>
        <div class="service-line">${escapeHtml(serviceLine)}</div>
      </div>
      <div class="divider"></div>
      <div class="rows">${rowsHtml}</div>
      <div class="footer">
        <div>${escapeHtml(footerNote)}</div>
        <div>${escapeHtml(BUSINESS_IDENTITY.supportEmail)} · ${escapeHtml(BUSINESS_IDENTITY.supportPhone)}</div>
      </div>
    </div>
  </div>
</body>
</html>`;
}

export async function shareBrandedReceiptPdf(input: ShareableReceiptInput): Promise<void> {
  try {
    const html = buildWatermarkedReceiptHtml(input);
    const { uri } = await Print.printToFileAsync({ html });
    const canShare = await Sharing.isAvailableAsync();
    if (!canShare) {
      await Share.share({ message: formatShareableReceiptText(input) });
      return;
    }
    await Sharing.shareAsync(uri, {
      mimeType: 'application/pdf',
      dialogTitle: `SwiftPay Receipt - ${input.reference}`,
      UTI: 'com.adobe.pdf',
    });
  } catch {
    try {
      await Share.share({ message: formatShareableReceiptText(input) });
    } catch {
      mobileNotify.error('Unable to share receipt right now.');
    }
  }
}
