// 19 Dec 2026 CNIC half-auto verification (Captain app): date input, auto-fill from the CNIC photo, date checks,
// texts in both languages, and the feature header older servers / apps rely on. node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyScan, dateProblem, formatDateInput, isExpiredDmy, parseDmy, todayPk } from '../src/kyc/cnicForm.ts';
import { en, ur, urErrors } from '../src/i18n/strings.ts';

const NOW = Date.parse('2026-12-19T04:00:00Z'); // 09:00 PKT
const empty = { fullName: '', cnic: '', expiry: '', dob: '', lifetime: false };

test('date input formats DD.MM.YYYY while typing', () => {
  assert.equal(formatDateInput('1'), '1');
  assert.equal(formatDateInput('1506'), '15.06');
  assert.equal(formatDateInput('15062030'), '15.06.2030');
  assert.equal(formatDateInput('15.06.20301'), '15.06.2030');
  assert.equal(formatDateInput('ab15-06/2030'), '15.06.2030');
});

test('parseDmy accepts real dates only', () => {
  assert.equal(parseDmy('15.06.2030'), '2030-06-15');
  assert.equal(parseDmy('31.02.2030'), '');
  assert.equal(parseDmy('15.13.2030'), '');
  assert.equal(parseDmy('2030-06-15'), '');
});

test('expiry: valid through the printed day, Pakistan time', () => {
  assert.equal(todayPk(NOW), '2026-12-19');
  assert.equal(isExpiredDmy('19.12.2026', NOW), false);
  assert.equal(isExpiredDmy('18.12.2026', NOW), true);
  assert.equal(isExpiredDmy('18.12.2026', Date.parse('2026-12-18T19:30:00Z')), true); // 00:30 PKT on the 19th
});

test('scan fills empty fields and marks them', () => {
  const r = applyScan({ ...empty, fullName: '' }, { name: 'Karim Baig', cnic: '71501-2345678-1', expiry: '15.06.2030', dob: '12.03.1999' }, {});
  assert.deepEqual(r.values, { fullName: 'Karim Baig', cnic: '71501-2345678-1', expiry: '15.06.2030', dob: '12.03.1999', lifetime: false });
  assert.deepEqual(r.filled.sort(), ['cnic', 'dob', 'expiry', 'fullName']);
});

test('scan never overwrites what the driver typed', () => {
  const r = applyScan({ ...empty, fullName: 'Karim Baig', cnic: '71501-2345678-2' }, { name: 'Karlm Balg', cnic: '71501-2345678-1', expiry: '15.06.2030' }, { fullName: true, cnic: true });
  assert.equal(r.values.fullName, 'Karim Baig'); assert.equal(r.values.cnic, '71501-2345678-2'); assert.equal(r.values.expiry, '15.06.2030');
  assert.deepEqual(r.filled, ['expiry']);
});

test('scan replaces the account name (not typed) with the CNIC name; ignores junk', () => {
  const r = applyScan({ ...empty, fullName: 'Karim' }, { name: 'Karim Baig', cnic: '7150', expiry: '31.02.2030', dob: '' }, {});
  assert.equal(r.values.fullName, 'Karim Baig'); assert.equal(r.values.cnic, ''); assert.equal(r.values.expiry, '');
  assert.deepEqual(r.filled, ['fullName']);
});

test('lifetime CNIC from the photo clears the expiry field', () => {
  const r = applyScan({ ...empty, expiry: '15.06.2030' }, { lifetime: true }, {});
  assert.equal(r.values.lifetime, true); assert.equal(r.values.expiry, '');
  const back = applyScan(r.values, { expiry: '01.01.2031' }, {});
  assert.equal(back.values.expiry, '01.01.2031'); assert.equal(back.values.lifetime, false);
});

test('date problems before submit', () => {
  assert.equal(dateProblem({ expiry: '', dob: '', lifetime: false }, NOW), 'kyc.expiryInvalid');
  assert.equal(dateProblem({ expiry: '15.06.2025', dob: '', lifetime: false }, NOW), 'kyc.expired');
  assert.equal(dateProblem({ expiry: '', dob: '', lifetime: true }, NOW), '');
  assert.equal(dateProblem({ expiry: '15.06.2030', dob: '12.3.99', lifetime: false }, NOW), 'kyc.dobInvalid');
  assert.equal(dateProblem({ expiry: '15.06.2030', dob: '20.12.2008', lifetime: false }, NOW), 'kyc.under18');
  assert.equal(dateProblem({ expiry: '15.06.2030', dob: '19.12.2008', lifetime: false }, NOW), '');
});

test('new texts exist in English and Roman Urdu; server errors translated', () => {
  for (const k of ['kyc.scanTip', 'kyc.scanBtn', 'kyc.reading', 'kyc.readOk', 'kyc.readFail', 'kyc.expiry', 'kyc.expiryHint', 'kyc.lifetime', 'kyc.dob', 'kyc.expiryInvalid', 'kyc.expired', 'kyc.dobInvalid', 'kyc.under18', 'kyc.fromCnic'] as const) {
    assert.ok(en[k] && ur[k] && en[k] !== '', k);
  }
  assert.ok(urErrors['Enter the CNIC expiry date (DD.MM.YYYY)']);
  assert.ok(urErrors['Captains must be at least 18 years old.']);
});

test('app tells the server it can auto-read the CNIC (feature header) and sends the dates', () => {
  const client = readFileSync(new URL('../src/api/client.ts', import.meta.url), 'utf8');
  assert.match(client, /'X-SR-Features': '[^']*\bcnicauto\b/);
  assert.match(client, /'\/kyc\/scan'/);
  const screen = readFileSync(new URL('../src/screens/DriverKycScreen.tsx', import.meta.url), 'utf8');
  assert.match(screen, /api\.scanKyc\(kind\)/);
  assert.match(screen, /expiry: expiry\.trim\(\)/);
});
