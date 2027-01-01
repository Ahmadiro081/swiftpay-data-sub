import { Share } from 'react-native';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import {
  buildBrandedReceiptHtml,
  formatShareableReceiptText,
  type ShareableReceiptInput,
} from '../../../shared/constants/vtu';
import { mobileNotify } from './notify';

export async function shareBrandedReceiptPdf(input: ShareableReceiptInput): Promise<void> {
  try {
    const html = buildBrandedReceiptHtml(input);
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
