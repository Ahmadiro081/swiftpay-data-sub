import * as SecureStore from 'expo-secure-store';

export interface CachedDepositAccount {
  account_number: string;
  bank_name?: string;
  account_name?: string;
}

function keyForUser(userId: string): string {
  return `dds_deposit_acct_${userId.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
}

export async function getCachedDepositAccount(
  userId?: string | null
): Promise<CachedDepositAccount | null> {
  if (!userId) return null;
  try {
    const raw = await SecureStore.getItemAsync(keyForUser(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedDepositAccount> | null;
    if (!parsed || typeof parsed.account_number !== 'string' || !parsed.account_number.trim()) {
      return null;
    }
    return {
      account_number: parsed.account_number.trim(),
      bank_name: typeof parsed.bank_name === 'string' ? parsed.bank_name : undefined,
      account_name: typeof parsed.account_name === 'string' ? parsed.account_name : undefined,
    };
  } catch {
    return null;
  }
}

export async function setCachedDepositAccount(
  userId: string | null | undefined,
  account: { account_number?: string; bank_name?: string; account_name?: string } | null
): Promise<void> {
  if (!userId) return;
  try {
    if (account && typeof account.account_number === 'string' && account.account_number.trim()) {
      await SecureStore.setItemAsync(
        keyForUser(userId),
        JSON.stringify({
          account_number: account.account_number.trim(),
          bank_name: account.bank_name,
          account_name: account.account_name,
        })
      );
    } else {
      await SecureStore.deleteItemAsync(keyForUser(userId));
    }
  } catch {
    // SecureStore unavailable outside native runtime
  }
}
