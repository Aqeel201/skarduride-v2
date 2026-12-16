// "Pay online (transfer)" helpers: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountFields, formatIban, formatMobile, normTid, usableAccounts } from '../src/components/manualPayLogic.ts';
import { en, ur } from '../src/i18n/strings.ts';

test('IBAN and mobile numbers are grouped for reading', () => {
  assert.equal(formatIban('PK02MUCB1643541211004401'), 'PK02 MUCB 1643 5412 1100 4401');
  assert.equal(formatIban(''), '');
  assert.equal(formatMobile('03169166529'), '0316 9166529');
  assert.equal(formatMobile('12345'), '12345');
});

test('TID: same rule as the server', () => {
  assert.equal(normTid(' ft 2412 1600 abc '), 'FT24121600ABC');
  assert.equal(normTid('12345'), '');
  assert.equal(normTid('ABC$123456'), '');
  assert.equal(normTid('FT-2412-16'), 'FT-2412-16');
});

test('accounts: stable order, empty ones dropped', () => {
  const list = usableAccounts([
    { channel: 'jazzcash', title: 'A', number: '' },
    { channel: 'easypaisa', title: 'Aqeel', number: '03169166529' },
    { channel: 'bank', title: 'Aqeel Ahmed', bankName: 'MCB', iban: 'PK02MUCB1643541211004401' },
  ]);
  assert.deepEqual(list.map(a => a.channel), ['bank', 'easypaisa']);
  assert.deepEqual(usableAccounts(undefined), []);
});

test('fields: bank shows bank / title / IBAN (+ Raast), wallet shows title / number; copy only on numbers', () => {
  const b = accountFields({ channel: 'bank', title: 'Aqeel Ahmed', bankName: 'MCB', iban: 'PK02MUCB1643541211004401', raast: '03169166529' });
  assert.deepEqual(b.map(f => f.key), ['bank', 'accTitle', 'iban', 'raast']);
  assert.equal(b[2].value, 'PK02MUCB1643541211004401'); assert.equal(b[2].display, 'PK02 MUCB 1643 5412 1100 4401'); assert.equal(b[2].copy, true);
  assert.equal(b[3].display, '0316 9166529');
  const w = accountFields({ channel: 'easypaisa', title: 'Aqeel', number: '03169166529' });
  assert.deepEqual(w.map(f => [f.key, f.copy]), [['accTitle', false], ['number', true]]);
});

test('strings: every manual-pay key exists in English and Roman Urdu', () => {
  const keys = Object.keys(en).filter(k => k.startsWith('mp.') || k.startsWith('pay.manual'));
  assert.ok(keys.length >= 25);
  for (const k of keys) assert.ok((ur as Record<string, string>)[k], 'missing ur ' + k);
});
