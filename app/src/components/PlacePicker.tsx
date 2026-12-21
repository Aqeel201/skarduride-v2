import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useT } from '../i18n/LanguageContext';
import { makeStyles, radius, useTheme } from '../theme';
import type { Place } from '../types';
import { searchLocal, searchOnline } from '../utils/geo';
import { useKeyboardHeight } from './KeyboardAware';
import { PickerSaved, usePlaces, useSaveAs } from '../places/Places';
import { showAlert } from '../dialog/Dialog';

type Props = {
  visible: boolean;
  title: string;
  onClose: () => void;
  onPick: (p: Place) => void;
  onPickOnMap?: () => void;
  onUseMyLocation?: () => void;
  /** 22 Dec 2026: show saved Home / Work + recent trips on top (rider). */
  saved?: boolean;
  /** 22 Dec 2026: the picker only chooses a place to save as Home / Work (captain "My home"). */
  saveAs?: 'home' | 'work';
};

export default function PlacePicker({ visible, title, onClose, onPick, onPickOnMap, onUseMyLocation, saved, saveAs }: Props) {
  const { colors } = useTheme();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { t } = useT();
  const [q, setQ] = useState('');
  const [online, setOnline] = useState<Place[]>([]);
  const [loading, setLoading] = useState(false);
  const local = useMemo(() => searchLocal(q), [q]);
  const places = usePlaces();
  const saveAsPrompt = useSaveAs();
  // "Set Home" / "Set Work": the next place chosen is saved instead of used for the trip.
  const [setting, setSetting] = useState<'home' | 'work' | null>(null);
  const mode = saveAs ?? setting;
  const choose = async (p: Place) => {
    if (!mode) return onPick(p);
    try { await places.save(mode, p); } catch (e: any) { return showAlert(t('pl.title'), e.message); }
    if (saveAs) return onPick(p);
    setSetting(null); setQ('');
  };
  const kb = useKeyboardHeight(); // the Modal window is edge-to-edge too, so keep results scrollable above the keyboard

  useEffect(() => { if (!visible) { setQ(''); setOnline([]); setSetting(null); } }, [visible]);

  useEffect(() => {
    if (q.trim().length < 3 || local.length >= 5) { setOnline([]); return; }
    setLoading(true);
    const t = setTimeout(async () => {
      setOnline(await searchOnline(q));
      setLoading(false);
    }, 600); // debounce, and respects Nominatim's fair-use limits
    return () => { clearTimeout(t); setLoading(false); };
  }, [q, local.length]);

  const data = [...local, ...online];

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={[styles.wrap, { paddingTop: insets.top + 8 }]}>
        <View style={styles.header}>
          <Pressable onPress={onClose} hitSlop={12}><Text style={styles.close}>✕</Text></Pressable>
          <Text style={styles.title}>{mode ? t(mode === 'home' ? 'pl.chooseHome' : 'pl.chooseWork') : title}</Text>
        </View>
        <TextInput
          style={styles.search}
          placeholder={t('pp.search')}
          placeholderTextColor={colors.subtle}
          value={q}
          onChangeText={setQ}
          autoFocus
        />
        <View style={styles.quick}>
          {onUseMyLocation && !setting ? (
            <Pressable style={styles.quickBtn} onPress={onUseMyLocation}>
              <Text style={styles.quickText}>{t('pp.myLocation')}</Text>
            </Pressable>
          ) : undefined}
          {onPickOnMap && !mode ? (
            <Pressable style={styles.quickBtn} onPress={onPickOnMap}>
              <Text style={styles.quickText}>{t('pp.onMap')}</Text>
            </Pressable>
          ) : undefined}
        </View>
        <FlatList
          data={data}
          keyboardShouldPersistTaps="handled"
          keyExtractor={(p, i) => `${p.name}-${p.lat}-${i}`}
          contentContainerStyle={{ paddingBottom: (kb > 0 ? kb : insets.bottom) + 24 }}
          ListHeaderComponent={<View>{saved && !mode && !q ? <PickerSaved onPick={onPick} onSet={k => setSetting(k)} /> : null}<Text style={styles.section}>{q ? t('pp.results') : t('pp.popular')}</Text></View>}
          ListFooterComponent={loading ? <ActivityIndicator style={{ marginTop: 16 }} color={colors.primary} /> : undefined}
          ListEmptyComponent={!loading ? <Text style={styles.none}>{t('pp.none')}</Text> : undefined}
          renderItem={({ item }) => (
            <Pressable style={({ pressed }) => [styles.item, pressed && { backgroundColor: colors.bg }]} onPress={() => choose(item)} onLongPress={saved && !mode ? () => saveAsPrompt(item) : undefined}>
              <View style={styles.icon}><Text style={{ fontSize: 18 }}>{(item as any).icon ?? '📍'}</Text></View>
              <View style={{ flex: 1 }}>
                <Text style={styles.name} numberOfLines={1}>{item.name}</Text>
                {item.area ? <Text style={styles.area} numberOfLines={1}>{item.area}</Text> : undefined}
              </View>
            </Pressable>
          )}
        />
      </View>
    </Modal>
  );
}

const useStyles = makeStyles((colors, shadow) => ({
  wrap: { flex: 1, backgroundColor: colors.card, paddingHorizontal: 16 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 16, marginBottom: 12 },
  close: { fontSize: 22, color: colors.text },
  title: { fontSize: 20, fontWeight: '800', color: colors.text },
  search: { height: 52, borderRadius: radius.md, backgroundColor: colors.bg, paddingHorizontal: 16, fontSize: 16, color: colors.text },
  quick: { flexDirection: 'row', gap: 10, marginVertical: 12 },
  quickBtn: { flex: 1, height: 44, borderRadius: radius.sm, borderWidth: 1.5, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  quickText: { fontWeight: '700', color: colors.text },
  section: { fontSize: 12, fontWeight: '800', color: colors.muted, letterSpacing: 0.8, textTransform: 'uppercase', marginVertical: 8 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderRadius: radius.sm },
  icon: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 16, fontWeight: '600', color: colors.text },
  area: { fontSize: 13, color: colors.muted, marginTop: 2 },
  none: { textAlign: 'center', color: colors.muted, marginTop: 24 },
}));
