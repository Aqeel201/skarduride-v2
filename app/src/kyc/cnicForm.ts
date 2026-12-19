// 19 Dec 2026 CNIC half-auto verification (Captain app): date input helpers and merging what the server read from
// the CNIC photo into the form. Pure functions, unit-tested in test/cnicAuto.test.ts.

/** Formats typed digits as DD.MM.YYYY while typing ("15062030" -> "15.06.2030"). */
export function formatDateInput(v: string): string {
  const d = v.replace(/\D/g, '').slice(0, 8);
  if (d.length <= 2) return d;
  if (d.length <= 4) return `${d.slice(0, 2)}.${d.slice(2)}`;
  return `${d.slice(0, 2)}.${d.slice(2, 4)}.${d.slice(4)}`;
}

/** 'DD.MM.YYYY' -> 'YYYY-MM-DD', or '' when not a real date. */
export function parseDmy(s: string): string {
  const m = String(s || '').trim().match(/^(\d{1,2})[.\-\/ ](\d{1,2})[.\-\/ ](\d{4})$/);
  if (!m) return '';
  const d = +m[1], mo = +m[2], y = +m[3];
  if (y < 1900 || y > 2100 || mo < 1 || mo > 12 || d < 1) return '';
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1) return '';
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Today in Pakistan (UTC+5) as 'YYYY-MM-DD'. */
export const todayPk = (now = Date.now()) => new Date(now + 5 * 3600 * 1000).toISOString().slice(0, 10);

/** True when a DD.MM.YYYY expiry date is before today in Pakistan (valid through the printed day). */
export const isExpiredDmy = (s: string, now = Date.now()) => { const iso = parseDmy(s); return !!iso && iso < todayPk(now); };

export type CnicFields = { cnic?: string; name?: string; fatherName?: string; dob?: string; issue?: string; expiry?: string; lifetime?: boolean };
export type CnicFormValues = { fullName: string; cnic: string; expiry: string; dob: string; lifetime: boolean };
export type Touched = Partial<Record<keyof CnicFormValues, boolean>>;

/**
 * Puts what was read from the CNIC photo into the form, never over something the driver typed themselves.
 * Returns the new values and which fields were filled (to show "filled from your CNIC").
 */
export function applyScan(cur: CnicFormValues, f: CnicFields, touched: Touched): { values: CnicFormValues; filled: (keyof CnicFormValues)[] } {
  const values = { ...cur };
  const filled: (keyof CnicFormValues)[] = [];
  const put = <K extends keyof CnicFormValues>(k: K, v: CnicFormValues[K] | undefined | '') => {
    if (v === undefined || v === '' || touched[k]) return;
    if (values[k] === v) return;
    values[k] = v as CnicFormValues[K];
    filled.push(k);
  };
  if (f.name && f.name.trim().length >= 3) put('fullName', f.name.trim());
  if (f.cnic && f.cnic.replace(/\D/g, '').length === 13) put('cnic', f.cnic);
  if (f.lifetime) { put('lifetime', true); if (!touched.expiry && values.expiry) values.expiry = ''; }
  else if (f.expiry && parseDmy(f.expiry)) { put('expiry', f.expiry); if (!touched.lifetime) values.lifetime = false; }
  if (f.dob && parseDmy(f.dob)) put('dob', f.dob);
  return { values, filled };
}

/** Form check before submit: returns a string key for the problem, or '' when the dates are fine. */
export function dateProblem(v: { expiry: string; dob: string; lifetime: boolean }, now = Date.now()): '' | 'kyc.expiryInvalid' | 'kyc.expired' | 'kyc.dobInvalid' | 'kyc.under18' {
  if (!v.lifetime) {
    if (!parseDmy(v.expiry)) return 'kyc.expiryInvalid';
    if (isExpiredDmy(v.expiry, now)) return 'kyc.expired';
  }
  if (v.dob) {
    const iso = parseDmy(v.dob);
    if (!iso) return 'kyc.dobInvalid';
    const t = todayPk(now);
    let age = +t.slice(0, 4) - +iso.slice(0, 4);
    if (t.slice(5) < iso.slice(5)) age--;
    if (age < 18) return 'kyc.under18';
  }
  return '';
}
