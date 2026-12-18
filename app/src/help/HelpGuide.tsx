// 18 Dec 2026: "How to use this app" guide, opened from Profile > Help & safety. Step cards with real screenshots of
// this app (rider steps in SkarduRide, captain steps in SkarduRide Captain), English or Roman Urdu like the rest of the app.
// JS + bundled images only, so later text/picture fixes can go OTA.
import { useState } from 'react';
import { Image, Linking, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LANGUAGES, useT } from '../i18n/LanguageContext';
import { makeStyles, radius, useTheme } from '../theme';
import { Button, Segmented } from '../components/ui';
import { APP_NAME, APP_VARIANT } from '../variant';
import { SUPPORT_EMAIL, supportMailto } from '../config';
import { guideFor, pick, type GuideStep } from './guide';
import { GUIDE_IMAGES, SHOT_RATIO } from './guideImages';
import { GuideVideoCard } from './GuideVideoCard';

export function HelpGuide({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { t, lang, setLang } = useT();
  const steps = guideFor(APP_VARIANT);
  const [zoom, setZoom] = useState<GuideStep | null>(null);
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={() => (zoom ? setZoom(null) : onClose())} statusBarTranslucent>
      <View style={[styles.root, { paddingTop: insets.top }]} testID="help-guide">
        <View style={styles.header}>
          <Pressable onPress={onClose} style={styles.back} accessibilityRole="button" accessibilityLabel={t('hg.close')} testID="help-close">
            <Text style={styles.backText}>‹</Text>
          </Pressable>
          <Text style={styles.headTitle} numberOfLines={1}>{t('hg.title')}</Text>
        </View>
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 32 }}>
          <Text style={styles.h1}>{t('hg.heading', { app: APP_NAME })}</Text>
          <Text style={styles.intro}>{t('hg.intro', { n: steps.length })}</Text>
          <GuideVideoCard />
          <View style={{ marginTop: 12 }}>
            <Segmented options={LANGUAGES.map(l => ({ value: l.code, label: l.label }))} value={lang} onChange={setLang} />
          </View>
          {steps.map((s, i) => (
            <View key={s.id} style={styles.card} testID={`help-step-${s.id}`}>
              <View style={styles.stepHead}>
                <View style={styles.num}><Text style={styles.numText}>{i + 1}</Text></View>
                <Text style={styles.stepTitle}>{s.icon}  {pick(s.title, lang)}</Text>
              </View>
              <Pressable onPress={() => setZoom(s)} accessibilityRole="imagebutton" accessibilityLabel={t('hg.zoom')} style={styles.shotWrap}>
                <Image source={GUIDE_IMAGES[s.image]} style={styles.shot} resizeMode="cover" />
                <View style={styles.zoomBadge}><Text style={styles.zoomText}>🔍 {t('hg.zoom')}</Text></View>
              </Pressable>
              <Text style={styles.body}>{pick(s.body, lang)}</Text>
              {s.tip ? <Text style={styles.tip}>💡 {pick(s.tip, lang)}</Text> : null}
            </View>
          ))}
          <View style={[styles.card, { alignItems: 'stretch' }]}>
            <Text style={styles.stepTitle}>💬  {t('hg.more')}</Text>
            <Text style={styles.body}>{t('hg.moreSub')}</Text>
            <Button title={t('pr.support')} variant="outline" style={{ marginTop: 12, height: 44 }}
              onPress={() => Linking.openURL(supportMailto(APP_NAME + ' help'))} />
            <Text selectable style={[styles.body, { marginTop: 8, textAlign: 'center' }]}>✉️ {SUPPORT_EMAIL}</Text>
          </View>
          <Button title={t('hg.done')} onPress={onClose} style={{ marginTop: 18 }} testID="help-done" />
        </ScrollView>
      </View>
      {zoom ? (
        <Modal visible transparent animationType="fade" onRequestClose={() => setZoom(null)} statusBarTranslucent>
          <Pressable style={styles.zoomRoot} onPress={() => setZoom(null)} accessibilityRole="button" accessibilityLabel={t('hg.close')} testID="help-zoom">
            <Image source={GUIDE_IMAGES[zoom.image]} style={styles.zoomImg} resizeMode="contain" />
            <Text style={styles.zoomCaption}>{zoom.icon}  {pick(zoom.title, lang)} · {t('hg.tapClose')}</Text>
          </Pressable>
        </Modal>
      ) : null}
    </Modal>
  );
}

const useStyles = makeStyles((colors, shadow) => ({
  root: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.card },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  backText: { fontSize: 30, color: colors.text, fontWeight: '700', marginTop: -4 },
  headTitle: { flex: 1, fontSize: 17, fontWeight: '800', color: colors.text },
  h1: { fontSize: 22, fontWeight: '800', color: colors.text },
  intro: { fontSize: 14, color: colors.muted, marginTop: 6, lineHeight: 20 },
  card: { marginTop: 16, padding: 14, borderRadius: radius.lg, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, ...shadow, shadowOpacity: shadow.shadowOpacity / 2, elevation: 1 },
  stepHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  num: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  numText: { color: colors.onPrimary, fontWeight: '800', fontSize: 14 },
  stepTitle: { flex: 1, fontSize: 16, fontWeight: '800', color: colors.text },
  shotWrap: { alignSelf: 'center', width: '62%', aspectRatio: SHOT_RATIO, marginTop: 12, borderRadius: radius.md, overflow: 'hidden', borderWidth: 1, borderColor: colors.border, backgroundColor: colors.segment },
  shot: { width: '100%', height: '100%' },
  zoomBadge: { position: 'absolute', right: 8, bottom: 8, backgroundColor: 'rgba(0,0,0,0.6)', borderRadius: 99, paddingHorizontal: 10, paddingVertical: 4 },
  zoomText: { color: '#fff', fontSize: 11, fontWeight: '700' },
  body: { fontSize: 15, color: colors.text, marginTop: 12, lineHeight: 22 },
  tip: { fontSize: 13, color: colors.muted, marginTop: 8, lineHeight: 19 },
  zoomRoot: { flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', alignItems: 'center', justifyContent: 'center', padding: 16 },
  zoomImg: { width: '100%', height: '86%' },
  zoomCaption: { color: '#fff', marginTop: 12, fontSize: 14, fontWeight: '700', textAlign: 'center' },
}));
