// 22 Dec 2026 "Saved places (Home / Work) + recent destinations" UI.
// Rider: one-tap Home / Work / recent chips on Home, and a saved + recent section at the top of the place search
// (long-press any result = "Save as Home / Work"). Captain: "My home" card on the Drive tab and a "Toward home" tag on
// requests heading there. Older servers (no /places) -> nothing is shown.
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { api } from '../api/client';
import { showAlert } from '../dialog/Dialog';
import { useT } from '../i18n/LanguageContext';
import { makeStyles, radius } from '../theme';
import type { Place, RideRequest } from '../types';
import { chips, EMPTY, find, ICON, normalize, RECENT_ICON, saveBody, savedMatch, shortName, toPlace, type PlacesData } from './logic';

// One shared copy for every screen (Home chips, the place search, the captain card).
let data: PlacesData = EMPTY;
let loadedAt = 0;
const subs = new Set<(d: PlacesData) => void>();
const publish = (d: PlacesData) => { data = d; loadedAt = Date.now(); subs.forEach(f => f(d)); };
export async function reloadPlaces(force = false) {
  if (!force && Date.now() - loadedAt < 15000) return data;
  try { publish(normalize(await api.places())); } catch { /* offline / old server: keep what we had */ }
  return data;
}
export function usePlaces() {
  const [d, setD] = useState<PlacesData>(data);
  useEffect(() => { subs.add(setD); reloadPlaces(); return () => { subs.delete(setD); }; }, []);
  const save = useCallback(async (kind: 'home' | 'work', p: Place) => { publish(normalize(await api.savePlace(kind, saveBody(p)))); }, []);
  const remove = useCallback(async (id: string) => { publish(normalize(await api.removePlace(id))); }, []);
  const clearRecent = useCallback(async () => { publish(normalize(await api.clearRecentPlaces())); }, []);
  return { data: d, save, remove, clearRecent, reload: () => reloadPlaces(true) };
}

/** Rider Home: 🏠 Home · 💼 Work · 🕘 recent chips, before the popular places. Nothing while the feature is off. */
export function PlaceChips({ onPick, style }: { onPick: (p: Place) => void; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles();
  const { t } = useT();
  const { data: d } = usePlaces();
  const list = chips(d, { home: t('pl.home'), work: t('pl.work') });
  if (!list.length) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={style} testID="place-chips">
      {list.map(c => (
        <Pressable key={c.key} style={[styles.chip, c.kind !== 'recent' && styles.chipSaved]} onPress={() => onPick(c.place)} testID={`chip-${c.kind}`}>
          <Text style={styles.chipText} numberOfLines={1}>{c.icon} {c.label}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

/** Ask "Save as Home / Work?" for a place (long-press in the search). */
export function useSaveAs() {
  const { t } = useT();
  const { data: d, save } = usePlaces();
  return (p: Place) => {
    if (!d.enabled) return;
    const run = (kind: 'home' | 'work') => save(kind, p).then(() => showAlert(t('pl.savedTitle'), t('pl.savedMsg', { place: shortName(p.name, 40), kind: kind === 'home' ? t('pl.home') : t('pl.work') }))).catch((e: any) => showAlert(t('pl.title'), e.message));
    showAlert(t('pl.saveAsTitle'), shortName(p.name, 60), [
      { text: `${ICON.home} ${t('pl.home')}`, onPress: () => run('home') },
      { text: `${ICON.work} ${t('pl.work')}`, onPress: () => run('work') },
      { text: t('common.cancel'), style: 'cancel' },
    ]);
  };
}

/**
 * Top of the place search (empty search box): Home / Work rows ("Set Home" when missing), other saved places, recent
 * trips with "Clear". `onSet(kind)` starts "choose a place for Home / Work" in the picker.
 */
export function PickerSaved({ onPick, onSet }: { onPick: (p: Place) => void; onSet: (kind: 'home' | 'work') => void }) {
  const styles = useStyles();
  const { t } = useT();
  const { data: d, remove, clearRecent } = usePlaces();
  if (!d.enabled) return null;
  const manage = (kind: 'home' | 'work', id: string) => showAlert(kind === 'home' ? t('pl.home') : t('pl.work'), undefined, [
    { text: t('pl.change'), onPress: () => onSet(kind) },
    { text: t('pl.remove'), style: 'destructive', onPress: () => { remove(id).catch((e: any) => showAlert(t('pl.title'), e.message)); } },
    { text: t('common.cancel'), style: 'cancel' },
  ]);
  const row = (kind: 'home' | 'work') => {
    const p = find(d, kind);
    const label = kind === 'home' ? t('pl.home') : t('pl.work');
    return (
      <Pressable key={kind} style={styles.row} onPress={() => (p ? onPick(toPlace(p)) : onSet(kind))} onLongPress={() => p && manage(kind, p.id)} testID={`saved-${kind}`}>
        <View style={styles.icon}><Text style={{ fontSize: 18 }}>{ICON[kind]}</Text></View>
        <View style={{ flex: 1 }}>
          <Text style={styles.name}>{label}</Text>
          <Text style={styles.area} numberOfLines={1}>{p ? p.name : t(kind === 'home' ? 'pl.setHome' : 'pl.setWork')}</Text>
        </View>
        {p ? <Pressable hitSlop={10} onPress={() => manage(kind, p.id)} testID={`edit-${kind}`}><Text style={styles.edit}>✎</Text></Pressable> : <Text style={styles.add}>＋</Text>}
      </Pressable>
    );
  };
  const others = d.saved.filter(p => p.kind === 'other');
  return (
    <View testID="picker-saved">
      <Text style={styles.section}>{t('pl.saved')}</Text>
      {row('home')}
      {row('work')}
      {others.map(p => (
        <Pressable key={p.id} style={styles.row} onPress={() => onPick(toPlace(p))} testID={`saved-${p.id}`}>
          <View style={styles.icon}><Text style={{ fontSize: 18 }}>{ICON.other}</Text></View>
          <View style={{ flex: 1 }}><Text style={styles.name}>{p.label}</Text><Text style={styles.area} numberOfLines={1}>{p.name}</Text></View>
        </Pressable>
      ))}
      {d.recent.length ? (
        <View style={styles.recentHead}>
          <Text style={[styles.section, { flex: 1 }]}>{t('pl.recent')}</Text>
          <Pressable hitSlop={10} onPress={() => clearRecent().catch(() => {})} testID="recent-clear"><Text style={styles.clear}>{t('pl.clear')}</Text></Pressable>
        </View>
      ) : null}
      {d.recent.map(r => (
        <Pressable key={`${r.lat},${r.lng}`} style={styles.row} onPress={() => onPick(toPlace(r))} testID="recent-row">
          <View style={styles.icon}><Text style={{ fontSize: 18 }}>{RECENT_ICON}</Text></View>
          <View style={{ flex: 1 }}><Text style={styles.name} numberOfLines={1}>{shortName(r.name, 40)}</Text>{r.count > 1 ? <Text style={styles.area}>{t('pl.trips', { n: r.count })}</Text> : null}</View>
        </Pressable>
      ))}
    </View>
  );
}
/** Already saved? (hides the long-press hint for that row). */
export const isSaved = (p: Place) => !!savedMatch(data, p);

/** Captain, on a request: "🏠 Toward your home". */
export function TowardHomeChip({ r }: { r: Pick<RideRequest, 'towardHome'> }) {
  const styles = useStyles();
  const { t } = useT();
  if (!r.towardHome) return null;
  return <Text style={styles.toward} testID="req-toward-home">🏠 {t('pl.towardHome')}</Text>;
}

/** Captain, Drive tab: "My home" with Set / Change. Tapping opens the place search in "choose Home" mode. */
export function CaptainHomeCard({ onSet, style }: { onSet: () => void; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles();
  const { t } = useT();
  const { data: d } = usePlaces();
  if (!d.enabled) return null;
  const h = find(d, 'home');
  return (
    <Pressable style={[styles.card, style]} onPress={onSet} testID="captain-home">
      <Text style={{ fontSize: 20 }}>🏠</Text>
      <View style={{ flex: 1 }}>
        <Text style={styles.name}>{t('pl.capHome')}</Text>
        <Text style={styles.area} numberOfLines={2}>{h ? h.name : t('pl.capHomeSub')}</Text>
      </View>
      <Text style={styles.cardBtn}>{h ? t('pl.change') : t('pl.set')}</Text>
    </Pressable>
  );
}

const useStyles = makeStyles((c) => ({
  chip: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 99, backgroundColor: c.bg, marginRight: 8, maxWidth: 200 },
  chipSaved: { backgroundColor: c.primarySoft },
  chipText: { fontWeight: '700', color: c.text },
  section: { fontSize: 12, fontWeight: '800', color: c.muted, letterSpacing: 0.8, textTransform: 'uppercase', marginVertical: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderRadius: radius.sm },
  icon: { width: 40, height: 40, borderRadius: 20, backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 16, fontWeight: '600', color: c.text },
  area: { fontSize: 13, color: c.muted, marginTop: 2 },
  edit: { fontSize: 18, color: c.muted, paddingHorizontal: 6 },
  add: { fontSize: 20, color: c.primary, fontWeight: '800', paddingHorizontal: 6 },
  recentHead: { flexDirection: 'row', alignItems: 'center', marginTop: 6 },
  clear: { color: c.primary, fontWeight: '700', fontSize: 13 },
  toward: { color: c.primary, fontWeight: '800', fontSize: 12, marginTop: 6 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: c.card, borderRadius: radius.md, padding: 12, borderWidth: 1, borderColor: c.border },
  cardBtn: { color: c.primary, fontWeight: '800', fontSize: 13 },
}));
