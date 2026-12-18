// Profile > App updates: "Download & install" downloads the APK inside the app (progress bar),
// then opens Android's installer. No external browser; "Open in browser" is only a fallback after a failure.
import { Linking, Pressable, Text, View } from 'react-native';
import { Button, Row } from '../components/ui';
import { useT } from '../i18n/LanguageContext';
import { makeStyles, radius, useTheme } from '../theme';
import type { AppVersion } from '../types';
import { APP_NAME } from '../variant';
import { useApkInstaller } from './apkInstaller';
import { mb, percentOf } from './installerLogic';

export function ApkUpdatePanel({ info }: { info: AppVersion }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { t } = useT();
  const { state, start, cancel, retry, install, allowAndInstall } = useApkInstaller();
  const target = { versionCode: info.versionCode, latestVersion: info.latestVersion, apkUrl: info.apkUrl };
  const browser = () => Linking.openURL(info.apkUrl);

  if (state.phase === 'downloading') {
    const pct = percentOf(state.progress);
    const known = state.total > 0;
    return (
      <View style={{ marginTop: 12 }} testID="upd-progress">
        <Row style={{ justifyContent: 'space-between' }}>
          <Text style={styles.label}>{known ? t('upd.downloading', { p: pct }) : t('upd.downloadingNoPct')}</Text>
          <Text style={styles.size}>{known ? t('upd.ofMb', { a: mb(state.received), b: mb(state.total) }) : `${mb(state.received)} MB`}</Text>
        </Row>
        <View style={styles.track} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: pct }}>
          <View style={[styles.fill, { width: known ? `${Math.max(2, pct)}%` : '12%', backgroundColor: colors.primary }]} />
        </View>
        <Button title={t('upd.cancel')} variant="outline" style={{ marginTop: 12, height: 44 }} onPress={cancel} testID="upd-cancel" />
      </View>
    );
  }

  if (state.phase === 'needsPermission') {
    return (
      <View style={{ marginTop: 12 }}>
        <Text style={styles.warn}>🛡️  {t('upd.permNeeded', { app: APP_NAME })}</Text>
        <Button title={t('upd.allowInstall')} style={{ marginTop: 12 }} onPress={allowAndInstall} testID="upd-allow" />
        <Button title={t('upd.cancel')} variant="ghost" style={{ marginTop: 4, height: 40 }} onPress={cancel} />
      </View>
    );
  }

  if (state.phase === 'installing') {
    return (
      <View style={{ marginTop: 12 }}>
        <Text style={styles.ok}>✓ {t('upd.downloaded')}</Text>
        <Text style={styles.hint}>{t('upd.installerHint')}</Text>
        <Button title={t('upd.installNow')} style={{ marginTop: 12 }} onPress={install} testID="upd-install" />
      </View>
    );
  }

  if (state.phase === 'error') {
    return (
      <View style={{ marginTop: 12 }}>
        <Text style={styles.err}>{t(state.kind === 'install' ? 'upd.installFailed' : 'upd.failed')}</Text>
        <Button title={t('upd.retry')} style={{ marginTop: 12 }} onPress={retry} testID="upd-retry" />
        <Pressable onPress={browser} hitSlop={8} style={{ alignSelf: 'center', marginTop: 10 }} testID="upd-browser">
          <Text style={styles.link}>{t('upd.browser')}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View>
      <Button title={t('pr.download')} style={{ marginTop: 12 }} onPress={() => start(target)} testID="upd-download" />
      <Text style={styles.hint}>{t('pr.installHint')}</Text>
    </View>
  );
}

const useStyles = makeStyles(colors => ({
  label: { fontSize: 14, fontWeight: '800', color: colors.text },
  size: { fontSize: 12, fontWeight: '700', color: colors.muted },
  track: { height: 10, borderRadius: 999, backgroundColor: colors.border, overflow: 'hidden', marginTop: 8 },
  fill: { height: '100%', borderRadius: 999 },
  hint: { fontSize: 12, color: colors.muted, marginTop: 8, lineHeight: 17 },
  ok: { fontSize: 14, fontWeight: '800', color: colors.primary },
  warn: { fontSize: 13, color: colors.text, lineHeight: 19, fontWeight: '600' },
  err: { fontSize: 13, color: colors.danger, fontWeight: '700', lineHeight: 19 },
  link: { fontSize: 13, color: colors.muted, textDecorationLine: 'underline', fontWeight: '600' },
}));
