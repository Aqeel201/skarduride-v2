// 18 Dec 2026: "Video dekhein" card at the top of the How-to-use guide. Shows a bundled poster (works offline);
// tap plays the walkthrough inline in a WebView (react-native-webview is already in the 2.3.5 / 1.1.5 native build,
// so this is OTA-safe). If the video can't load (offline / server down) it shows a friendly message with Retry.
import { createElement, useState, type ComponentType } from 'react';
import { ActivityIndicator, Image, Linking, Platform, Pressable, Text, View } from 'react-native';
import { WebView as RNWebView } from 'react-native-webview';
import { useT } from '../i18n/LanguageContext';
import { makeStyles, radius, useTheme } from '../theme';
import { APP_VARIANT } from '../variant';
import { clock, videoFor, videoHtml, VIDEO_BASE } from './guideVideo';

// react-native-webview's prop types collapse to `never` under RN 0.88 typings; runtime is fine.
const WebView = RNWebView as unknown as ComponentType<Record<string, unknown>>;
const POSTERS = {
  customer: require('../../assets/help/video-rider.webp'),
  captain: require('../../assets/help/video-captain.webp'),
};
type State = 'idle' | 'loading' | 'playing' | 'error';

export function GuideVideoCard() {
  const styles = useStyles();
  const { colors } = useTheme();
  const { t } = useT();
  const video = videoFor(APP_VARIANT);
  const [state, setState] = useState<State>('idle');
  const [attempt, setAttempt] = useState(0);
  const open = () => { setAttempt(a => a + 1); setState('loading'); };
  return (
    <View style={styles.card} testID="help-video">
      <View style={styles.head}>
        <Text style={styles.title}>🎬  {t('hv.title')}</Text>
        <View style={styles.chip}><Text style={styles.chipText}>{clock(video.seconds)}</Text></View>
      </View>
      <Text style={styles.sub}>{t('hv.sub')}</Text>
      {state === 'idle' ? (
        <Pressable onPress={open} style={styles.poster} accessibilityRole="button" accessibilityLabel={t('hv.play')} testID="help-video-play">
          <Image source={POSTERS[APP_VARIANT]} style={styles.posterImg} resizeMode="cover" />
          <View style={styles.playWrap}><View style={styles.play}><Text style={styles.playIcon}>▶</Text></View></View>
          <View style={styles.playLabel}><Text style={styles.playLabelText}>{t('hv.play')}</Text></View>
        </Pressable>
      ) : state === 'error' ? (
        <View style={[styles.poster, styles.errorBox]} testID="help-video-error">
          <Text style={styles.errIcon}>📶</Text>
          <Text style={styles.errText}>{t('hv.error')}</Text>
          <Pressable onPress={open} style={styles.retry} accessibilityRole="button"><Text style={styles.retryText}>{t('hv.retry')}</Text></Pressable>
        </View>
      ) : (
        <View style={styles.poster} testID="help-video-player">
          {Platform.OS === 'web'
            ? createElement('video', { key: attempt, src: video.url, poster: video.poster, controls: true, autoPlay: true, playsInline: true,
                onPlaying: () => setState('playing'), onError: () => setState('error'),
                style: { width: '100%', height: '100%', objectFit: 'contain', backgroundColor: '#000' } })
            : (
              <WebView
                key={attempt}
                source={{ html: videoHtml(video), baseUrl: VIDEO_BASE }}
                style={{ flex: 1, backgroundColor: '#000' }}
                originWhitelist={['*']}
                javaScriptEnabled
                allowsInlineMediaPlayback
                allowsFullscreenVideo
                mediaPlaybackRequiresUserAction={false}
                onMessage={(e: { nativeEvent: { data: string } }) => {
                  const m = e.nativeEvent.data;
                  if (m === 'playing') setState('playing');
                  else if (m === 'error') setState('error');
                }}
                onError={() => setState('error')}
                onHttpError={() => setState('error')}
              />
            )}
          {state === 'loading' ? (
            <View style={styles.loading} pointerEvents="none"><ActivityIndicator color="#fff" size="large" /><Text style={styles.loadingText}>{t('hv.loading')}</Text></View>
          ) : null}
        </View>
      )}
      {state !== 'idle' ? (
        <View style={styles.actions}>
          <Pressable onPress={() => setState('idle')} accessibilityRole="button" testID="help-video-close"><Text style={[styles.link, { color: colors.muted }]}>✕  {t('hv.close')}</Text></Pressable>
          <Pressable onPress={() => Linking.openURL(video.url)} accessibilityRole="link"><Text style={styles.link}>↗  {t('hv.browser')}</Text></Pressable>
        </View>
      ) : null}
    </View>
  );
}

const useStyles = makeStyles((colors, shadow) => ({
  card: { marginTop: 14, padding: 14, borderRadius: radius.lg, backgroundColor: colors.card, borderWidth: 1.5, borderColor: colors.primary, ...shadow, shadowOpacity: shadow.shadowOpacity / 2, elevation: 1 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, fontSize: 17, fontWeight: '800', color: colors.text },
  chip: { backgroundColor: colors.segment, borderRadius: 99, paddingHorizontal: 10, paddingVertical: 3 },
  chipText: { fontSize: 12, fontWeight: '800', color: colors.text },
  sub: { fontSize: 14, color: colors.muted, marginTop: 4, lineHeight: 20 },
  poster: { alignSelf: 'center', width: '70%', aspectRatio: 9 / 16, marginTop: 12, borderRadius: radius.md, overflow: 'hidden', backgroundColor: '#000' },
  posterImg: { width: '100%', height: '100%' },
  playWrap: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  play: { width: 72, height: 72, borderRadius: 36, backgroundColor: 'rgba(0,0,0,0.62)', borderWidth: 2, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  playIcon: { color: '#fff', fontSize: 30, marginLeft: 5 },
  playLabel: { position: 'absolute', left: 10, right: 10, bottom: 10, backgroundColor: 'rgba(0,0,0,0.65)', borderRadius: 99, paddingVertical: 7, alignItems: 'center' },
  playLabelText: { color: '#fff', fontSize: 14, fontWeight: '800' },
  loading: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.35)' },
  loadingText: { color: '#fff', marginTop: 8, fontSize: 13, fontWeight: '700' },
  errorBox: { alignItems: 'center', justifyContent: 'center', padding: 18, backgroundColor: colors.segment },
  errIcon: { fontSize: 34 },
  errText: { color: colors.text, fontSize: 14, textAlign: 'center', marginTop: 10, lineHeight: 20 },
  retry: { marginTop: 14, backgroundColor: colors.primary, borderRadius: 99, paddingHorizontal: 22, paddingVertical: 10 },
  retryText: { color: colors.onPrimary, fontWeight: '800', fontSize: 14 },
  actions: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 10, paddingHorizontal: 4 },
  link: { fontSize: 14, fontWeight: '800', color: colors.primary },
}));
