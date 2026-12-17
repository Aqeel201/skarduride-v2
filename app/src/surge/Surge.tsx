// 18 Dec 2026 demand pricing UI: rider "High demand / Quiet time" banner, captain busy-areas card + request chip.
import { useCallback, useState } from 'react';
import { Pressable, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { api } from '../api/client';
import { useT } from '../i18n/LanguageContext';
import { useLive } from '../live/useLive';
import { makeStyles, radius } from '../theme';
import type { Demand, DemandZone, SurgeInfo } from '../types';
import { km, pkr } from '../utils/format';
import { multLabel, surgeBadge, topZones } from './logic';

/** Rider: shown above the vehicle options when fares are up (amber) or there is a quiet-time discount (green). */
export function SurgeBanner({ surge, style }: { surge?: SurgeInfo | null; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles();
  const { t } = useT();
  const b = surgeBadge(surge);
  if (!b) return null;
  const quiet = b.tone === 'quiet';
  return (
    <View style={[styles.banner, quiet ? styles.bannerQuiet : b.tone === 'high' ? styles.bannerHigh : styles.bannerBusy, style]} testID={`surge-${b.tone}`} accessibilityRole="text">
      <Text style={[styles.bannerTitle, quiet ? styles.quietText : styles.hotText]}>{t(b.key, { mult: b.mult, pct: b.pct })}</Text>
      <Text style={styles.bannerSub}>{t(quiet ? 'sg.quietSub' : 'sg.highSub')}</Text>
    </View>
  );
}

/** Busy areas for the Captain app, refreshed every ~30 s while the Drive tab is on screen. Never throws. */
export function useDemand(at: { lat: number; lng: number } | null | undefined, enabled = true) {
  const [data, setData] = useState<Demand | null>(null);
  const lat = at ? Math.round(at.lat * 200) / 200 : null, lng = at ? Math.round(at.lng * 200) / 200 : null; // ~500 m: don't refetch on every GPS jitter
  const load = useCallback(() => api.captainDemand(lat != null && lng != null ? { lat, lng } : null).then(setData).catch(() => {}), [lat, lng]);
  useLive(load, { kind: 'list', keys: ['earnings'], enabled });
  return data;
}

/** Captain: "Busy areas" card (Yango / Uber style) - where riders are waiting and captains are few. */
export function BusyAreas({ demand, onZone, style }: { demand: Demand | null; onZone?: (z: DemandZone) => void; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles();
  const { t } = useT();
  if (!demand || !demand.enabled) return null;
  const zones = topZones(demand.zones, 3);
  const here = demand.here && demand.here.multiplier > 1 ? demand.here : null;
  return (
    <View style={[styles.card, style]} testID="busy-areas">
      <Text style={styles.cardTitle}>🔥 {t('sg.capBusy')}</Text>
      {here ? <Text style={styles.here} testID="busy-here">{t('sg.capHere', { mult: multLabel(here.multiplier) })}</Text> : null}
      {zones.length ? <Text style={styles.cardSub}>{t('sg.capBusySub')}</Text> : <Text style={styles.cardSub}>{t('sg.capNone')}</Text>}
      {zones.map((z, i) => (
        <Pressable key={`${z.lat},${z.lng}`} onPress={onZone ? () => onZone(z) : undefined} style={[styles.zone, i > 0 && styles.zoneSep]} testID={`busy-zone-${i}`}>
          <View style={[styles.mult, z.multiplier >= 1.3 ? styles.multHigh : styles.multBusy]}><Text style={styles.multText}>{multLabel(z.multiplier)}</Text></View>
          <View style={{ flex: 1 }}>
            <Text style={styles.zoneName} numberOfLines={1}>{z.name}</Text>
            <Text style={styles.zoneMeta}>{t('sg.capZone', { n: z.requests, c: z.captains })}{z.awayKm != null ? ' · ' + t('sg.capAway', { km: km(z.awayKm) }) : ''}</Text>
          </View>
        </Pressable>
      ))}
    </View>
  );
}

/** Captain request card: "⚡ 1.25x surge · +Rs 80 for you". */
export function SurgeChip({ multiplier, extra }: { multiplier: number; extra: number }) {
  const styles = useStyles();
  const { t } = useT();
  if (!(multiplier > 1)) return null;
  return <View style={styles.chip} testID="req-surge"><Text style={styles.chipText}>{t('sg.capReq', { mult: multLabel(multiplier), extra: pkr(extra) })}</Text></View>;
}

const useStyles = makeStyles((c, shadow) => ({
  banner: { borderRadius: radius.md, paddingVertical: 8, paddingHorizontal: 12, marginBottom: 10, borderWidth: 1 },
  bannerHigh: { backgroundColor: c.warningSoft, borderColor: '#F76B15' },
  bannerBusy: { backgroundColor: c.warningSoft, borderColor: c.warningBorder },
  bannerQuiet: { backgroundColor: c.successSoft, borderColor: c.success },
  bannerTitle: { fontWeight: '800', fontSize: 14 },
  hotText: { color: c.warning },
  quietText: { color: c.success },
  bannerSub: { color: c.muted, fontSize: 12, marginTop: 2 },
  card: { backgroundColor: c.card, borderRadius: radius.lg, padding: 14, ...shadow },
  cardTitle: { fontWeight: '800', fontSize: 16, color: c.text },
  cardSub: { color: c.muted, fontSize: 12, marginTop: 2, marginBottom: 6 },
  here: { color: c.warning, fontWeight: '700', marginTop: 4 },
  zone: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  zoneSep: { borderTopWidth: 1, borderTopColor: c.border },
  mult: { minWidth: 52, paddingVertical: 6, paddingHorizontal: 8, borderRadius: radius.md, alignItems: 'center' },
  multHigh: { backgroundColor: '#F76B15' },
  multBusy: { backgroundColor: '#F5A524' },
  multText: { color: '#fff', fontWeight: '800' },
  zoneName: { color: c.text, fontWeight: '700' },
  zoneMeta: { color: c.muted, fontSize: 12 },
  chip: { alignSelf: 'flex-start', backgroundColor: c.warningSoft, borderColor: c.warningBorder, borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, marginTop: 6 },
  chipText: { color: c.warning, fontWeight: '700', fontSize: 12 },
}));
