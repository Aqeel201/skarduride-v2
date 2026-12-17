// Captain rates the rider after Complete trip (Dec 2026). Themed slide-up sheet in a transparent Modal, same look as
// the themed dialog (src/dialog/Dialog.tsx): 1-5 stars, quick tags that fit the stars, optional note, Submit / Skip.
// JS only (RN Modal + Animated + KeyboardAvoidingView), no native modules. Pure rules in ./rateLogic.ts.
import { useEffect, useRef, useState } from 'react';
import { Animated, BackHandler, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar } from '../components/Avatar';
import { Button, Stars } from '../components/ui';
import { useT } from '../i18n/LanguageContext';
import { makeStyles, radius, useTheme } from '../theme';
import { buildRating, tagLabel, tagsFor, toggleTag, type RiderTag } from './rateLogic';

export type RateTarget = { id: string; passenger: { name: string; avatarUrl?: string } | null; fare?: number };
type Props = {
  target: RateTarget | null;
  /** Send the rating; resolve when saved, throw to keep the sheet open with the error. */
  onSubmit: (id: string, body: ReturnType<typeof buildRating>) => Promise<void>;
  /** Skip / back / backdrop: the screen records the skip and closes. */
  onSkip: (id: string) => void;
};

const NATIVE = Platform.OS !== 'web';

export function RateRiderSheet({ target, onSubmit, onSkip }: Props) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const [stars, setStars] = useState(0);
  const [tags, setTags] = useState<RiderTag[]>([]);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const slide = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!target) return;
    setStars(0); setTags([]); setComment(''); setBusy(false); setError('');
    slide.setValue(0);
    Animated.spring(slide, { toValue: 1, useNativeDriver: NATIVE, bounciness: 4, speed: 14 }).start();
  }, [target?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const skip = () => { if (target && !busy) onSkip(target.id); };
  useEffect(() => {
    if (!target) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { skip(); return true; });
    return () => sub.remove();
  }, [target?.id, busy]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!target) return null;
  const name = target.passenger?.name ?? '';
  const offered = tagsFor(stars);
  const submit = async () => {
    if (!stars || busy) return;
    setBusy(true); setError('');
    try { await onSubmit(target.id, buildRating(stars, tags, comment)); }
    catch (e: any) { setError(e?.message ?? String(e)); setBusy(false); }
  };

  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={skip}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={styles.backdrop} onPress={skip} testID="rate-rider-backdrop">
          <Animated.View style={[styles.sheet, { paddingBottom: 16 + insets.bottom, opacity: slide, transform: [{ translateY: slide.interpolate({ inputRange: [0, 1], outputRange: [320, 0] }) }] }]}>
            <Pressable onPress={() => {}} testID="rate-rider-sheet">
              <View style={styles.grabber} />
              <ScrollView keyboardShouldPersistTaps="handled" bounces={false} contentContainerStyle={{ alignItems: 'center' }}>
                <Avatar name={name || '?'} uri={target.passenger?.avatarUrl} size={64} />
                <Text style={styles.title} numberOfLines={2}>{t('rr.title', { name })}</Text>
                <Text style={styles.sub}>{t('rr.sub')}</Text>
                <View style={{ marginTop: 14 }}><Stars value={stars} onChange={n => { setStars(n); setError(''); }} size={40} /></View>
                {offered.length ? (
                  <View style={styles.tags}>
                    {offered.map(k => {
                      const on = tags.includes(k);
                      return (
                        <Pressable key={k} onPress={() => setTags(x => toggleTag(x, k))} testID={`rr-tag-${k}`} accessibilityRole="button" accessibilityState={{ selected: on }}
                          style={[styles.tag, on && { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}>
                          <Text style={[styles.tagText, on && { color: colors.primary }]}>{on ? '✓ ' : ''}{t(tagLabel(k))}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}
                {stars ? (
                  <TextInput value={comment} onChangeText={setComment} placeholder={t('rr.comment')} placeholderTextColor={colors.subtle} selectionColor={colors.primary}
                    maxLength={200} multiline style={styles.input} testID="rr-comment" />
                ) : null}
                {error ? <Text style={styles.error}>{error}</Text> : null}
                <Button title={t('rr.submit')} onPress={submit} disabled={!stars} loading={busy} style={{ alignSelf: 'stretch', marginTop: 16 }} testID="rr-submit" />
                <Button title={t('common.skip')} variant="ghost" onPress={skip} disabled={busy} style={{ alignSelf: 'stretch', height: 44 }} testID="rr-skip" />
              </ScrollView>
            </Pressable>
          </Animated.View>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const useStyles = makeStyles((colors, shadow) => ({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.card, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingHorizontal: 20, paddingTop: 10, maxHeight: '88%', borderWidth: 1, borderColor: colors.border, ...shadow, elevation: 16 },
  grabber: { alignSelf: 'center', width: 44, height: 5, borderRadius: 3, backgroundColor: colors.border, marginBottom: 14 },
  title: { fontSize: 19, fontWeight: '800', color: colors.text, textAlign: 'center', marginTop: 10 },
  sub: { fontSize: 13.5, color: colors.muted, textAlign: 'center', marginTop: 4 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: 16 },
  tag: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.segment },
  tagText: { fontSize: 13.5, fontWeight: '700', color: colors.text },
  input: { alignSelf: 'stretch', marginTop: 14, minHeight: 48, maxHeight: 110, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, color: colors.text, backgroundColor: colors.bg, textAlignVertical: 'top' },
  error: { color: colors.danger, marginTop: 10, textAlign: 'center' },
}));
