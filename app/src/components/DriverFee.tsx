// Driver monthly fee: a banner for the Captain screen and a card for Profile.
// Informational only: the fee is marked paid by an admin and never blocks going online.
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { api } from '../api/client';
import { useT } from '../i18n/LanguageContext';
import type { StringKey } from '../i18n/strings';
import { colors, radius } from '../theme';
import type { DriverFee, FeeLite } from '../types';
import { pkr } from '../utils/format';
import { Button, Card, Row } from './ui';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Date in Pakistan time, e.g. "13 Jan 2027" (no Intl time zone support needed). */
export function pkDate(iso?: string | null) {
  if (!iso) return '';
  const d = new Date(new Date(iso).getTime() + 5 * 3600e3);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
const STATUS: Record<FeeLite['status'], { key: StringKey; color: string; bg: string }> = {
  paid: { key: 'fee.statusPaid', color: '#18794E', bg: '#E9F9EE' },
  due: { key: 'fee.statusDue', color: '#9A6200', bg: '#FFF4DD' },
  overdue: { key: 'fee.statusOverdue', color: colors.danger, bg: colors.dangerSoft },
};

/** Banner on the Captain screen when the fee is due or overdue. */
export function FeeBanner({ fee, amount }: { fee?: FeeLite; amount?: number }) {
  const { t } = useT();
  if (!fee || fee.status === 'paid') return null;
  const s = STATUS[fee.status];
  const title = fee.status === 'overdue' ? t('fee.bannerOverdue', { n: fee.daysOverdue }) : t('fee.bannerDue', { amount: amount != null ? pkr(amount) : '' }).replace(' ()', '');
  return (
    <View style={[styles.banner, { backgroundColor: s.bg, borderColor: s.color }]}>
      <Text style={[styles.bannerTitle, { color: s.color }]}>💳  {title}</Text>
      <Text style={styles.bannerSub}>{t('fee.bannerSub')}</Text>
    </View>
  );
}

/** Loads the driver's fee details (amount, payment instructions). Re-runs when the user's fee status changes. */
export function useDriverFee(key: string) {
  const [data, setData] = useState<DriverFee | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await api.driverFee()); setError(false); } catch { setError(true); } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load, key]);
  return { data, error, loading, load };
}

/** Profile card: status, how to pay, recent payments. */
export function DriverFeeCard({ statusKey }: { statusKey: string }) {
  const { t } = useT();
  const { data, error, loading, load } = useDriverFee(statusKey);
  const f = data?.fee;
  const s = f ? STATUS[f.status] : null;
  return (
    <Card style={{ marginTop: 14 }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Text style={styles.section}>{t('fee.title')}</Text>
        {s ? <Text style={[styles.pill, { color: s.color, backgroundColor: s.bg }]}>{t(s.key)}</Text> : null}
      </Row>
      {error && !data ? <Text style={[styles.row, { color: colors.danger }]}>{t('fee.loadError')}</Text> : null}
      {data && f ? (
        <>
          <Text style={styles.amount}>{t('fee.amount', { amount: pkr(data.monthlyFeePkr) })}</Text>
          <Text style={styles.row}>
            {f.status === 'paid' ? `${t('fee.paidUntil', { date: pkDate(f.paidUntil) })} · ${t('fee.daysLeft', { n: f.daysLeft })}`
              : f.paidUntil ? t('fee.expired', { date: pkDate(f.paidUntil) }) : t('fee.neverPaid')}
          </Text>

          <View style={styles.payBox}>
            <Text style={styles.sub}>{t('fee.howToPay')}</Text>
            {data.payTo.accountName ? <Text style={styles.row}>{t('fee.accountName')}: <Text style={styles.strong} selectable>{data.payTo.accountName}</Text></Text> : null}
            {data.payTo.accountNumber ? <Text style={styles.row}>{t('fee.accountNumber')}: <Text style={styles.strong} selectable>{data.payTo.accountNumber}</Text></Text> : null}
            {data.payTo.instructions ? <Text style={[styles.row, { marginTop: 8 }]} selectable>{data.payTo.instructions}</Text> : null}
          </View>

          <Text style={[styles.sub, { marginTop: 14 }]}>{t('fee.history')}</Text>
          {data.payments.length === 0 ? <Text style={styles.muted}>{t('fee.noPayments')}</Text> : data.payments.slice(0, 6).map(p => (
            <Row key={p.id} style={styles.payRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.payMain}>{pkDate(p.periodStart)} → {pkDate(p.periodEnd)}</Text>
                <Text style={styles.muted}>{t(`fee.method.${p.method}` as StringKey)}{p.reference ? ` · ${p.reference}` : ''}</Text>
              </View>
              <Text style={styles.payAmt}>{pkr(p.amount)}</Text>
            </Row>
          ))}
        </>
      ) : null}
      <Button title={t('fee.refresh')} variant="outline" style={{ marginTop: 12, height: 46 }} loading={loading} onPress={load} />
    </Card>
  );
}

const styles = StyleSheet.create({
  banner: { borderWidth: 1.5, borderRadius: radius.md, padding: 12, marginBottom: 14 },
  bannerTitle: { fontSize: 15, fontWeight: '800' },
  bannerSub: { fontSize: 13, color: colors.text, marginTop: 4, lineHeight: 18 },
  section: { fontSize: 13, fontWeight: '800', color: colors.muted, letterSpacing: 0.6, textTransform: 'uppercase', marginBottom: 8 },
  pill: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 99, fontWeight: '800', fontSize: 12, overflow: 'hidden', marginBottom: 8 },
  amount: { fontSize: 20, fontWeight: '800', color: colors.text },
  row: { fontSize: 15, color: colors.text, marginTop: 4, lineHeight: 21 },
  strong: { fontWeight: '800' },
  sub: { fontSize: 12, fontWeight: '800', color: colors.muted, textTransform: 'uppercase', letterSpacing: 0.5 },
  payBox: { marginTop: 12, padding: 12, borderRadius: radius.md, backgroundColor: colors.primarySoft },
  payRow: { justifyContent: 'space-between', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border },
  payMain: { fontSize: 14, fontWeight: '700', color: colors.text },
  payAmt: { fontSize: 15, fontWeight: '800', color: colors.text },
  muted: { fontSize: 13, color: colors.muted, marginTop: 2 },
});
