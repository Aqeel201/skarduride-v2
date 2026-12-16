// "Pay online (transfer)" helpers (2026-12-16): pure, unit-tested in test/manualpay.test.ts.
// The receiving accounts come from the server (admin settings), never from the app.
import type { ManualAccount, TransferChannel } from '../types';

export const CHANNELS: TransferChannel[] = ['bank', 'easypaisa', 'jazzcash'];
export const CHANNEL_COLOR: Record<TransferChannel, string> = { bank: '#0E7C86', easypaisa: '#1FA34A', jazzcash: '#E2231A' };
export const APP_NAME: Record<TransferChannel, string> = { bank: 'Bank', easypaisa: 'Easypaisa', jazzcash: 'JazzCash' };

/** PK02MUCB1643541211004401 -> "PK02 MUCB 1643 5412 1100 4401" (copy uses the raw value). */
export const formatIban = (iban?: string) => String(iban || '').replace(/\s+/g, '').replace(/(.{4})(?=.)/g, '$1 ');
/** 03169166529 -> "0316 9166529"; anything else unchanged. */
export const formatMobile = (n?: string) => String(n || '').replace(/^(03\d{2})(\d{7})$/, '$1 $2');
/** Same rule as the server: 6-30 letters / digits / dashes, spaces removed, upper case. Returns '' if invalid. */
export function normTid(v: string): string {
  const t = String(v || '').replace(/\s+/g, '').toUpperCase();
  return /^[A-Z0-9][A-Z0-9-]{4,28}[A-Z0-9]$/.test(t) ? t : '';
}
/** Accounts in a stable order (bank, Easypaisa, JazzCash), skipping any without a number / IBAN / Raast ID. */
export function usableAccounts(list?: ManualAccount[]): ManualAccount[] {
  return CHANNELS.map(c => (list || []).find(a => a.channel === c))
    .filter((a): a is ManualAccount => !!a && (a.channel === 'bank' ? !!(a.iban || a.raast) : !!a.number));
}
export type AccountField = { key: 'bank' | 'accTitle' | 'iban' | 'raast' | 'number'; value: string; display: string; copy: boolean };
/** Rows to show for one account, in order; only the ones with a value. */
export function accountFields(a: ManualAccount): AccountField[] {
  const rows: AccountField[] = [];
  if (a.channel === 'bank' && a.bankName) rows.push({ key: 'bank', value: a.bankName, display: a.bankName, copy: false });
  if (a.title) rows.push({ key: 'accTitle', value: a.title, display: a.title, copy: false });
  if (a.channel === 'bank') {
    if (a.iban) rows.push({ key: 'iban', value: a.iban, display: formatIban(a.iban), copy: true });
    if (a.raast) rows.push({ key: 'raast', value: a.raast, display: /^PK/.test(a.raast) ? formatIban(a.raast) : formatMobile(a.raast), copy: true });
  } else if (a.number) rows.push({ key: 'number', value: a.number, display: formatMobile(a.number), copy: true });
  return rows;
}
