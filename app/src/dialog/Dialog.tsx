// Themed confirm / message dialog (OTA UI polish, Dec 2026). Replaces the plain grey native Alert in both apps.
// JS only: RN Modal + Animated. Call showAlert(title, message, buttons) exactly like Alert.alert.
// Falls back to the native Alert if the host is not mounted (should not happen).
import { useEffect, useRef, useState } from 'react';
import { Alert, Animated, BackHandler, Modal, Pressable, Text, View } from 'react-native';
import { makeStyles, radius, useTheme } from '../theme';
import { useT } from '../i18n/LanguageContext';
import { buildDialog, dismissAction, DialogQueue, type DialogButton, type DialogOptions, type DialogSpec } from './dialogLogic';

const queue = new DialogQueue();
let listener: ((d: DialogSpec | null) => void) | null = null;
let okLabel = 'OK';
let idle: (() => void)[] = [];
const flushIdle = () => { const run = idle; idle = []; run.forEach(f => { try { f(); } catch { /* ignore */ } }); };

/** Run `fn` once no themed dialog is showing (now, or after the last open one closes). Used to open the captain's
 *  rate-the-rider sheet only after the "Trip complete, collect cash" message is read, so two modals never overlap. */
export function afterDialogs(fn: () => void) {
  if (!listener || !queue.current) { fn(); return; }
  idle.push(fn);
}

export function showAlert(title: string, message?: string, buttons?: DialogButton[], opts?: DialogOptions) {
  if (!listener) { Alert.alert(title, message, buttons as any); return; }
  const first = queue.push(buildDialog(title, message, buttons, opts, okLabel));
  listener(first);
}

export function DialogHost() {
  const styles = useStyles();
  const { colors } = useTheme();
  const { t } = useT();
  okLabel = t('dlg.ok');
  const [spec, setSpec] = useState<DialogSpec | null>(queue.current);
  const anim = useRef(new Animated.Value(0)).current;
  useEffect(() => { listener = setSpec; return () => { listener = null; }; }, []);
  useEffect(() => {
    if (!spec) return;
    anim.setValue(0);
    Animated.spring(anim, { toValue: 1, useNativeDriver: true, bounciness: 6, speed: 16 }).start();
  }, [spec?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const close = (run?: () => void) => {
    const next = queue.shift();
    setSpec(next);
    // Run after the dialog is gone, so a follow-up dialog (e.g. the second delete confirm) opens cleanly.
    if (run) setTimeout(run, 60);
    if (!next) setTimeout(() => { if (!queue.current) flushIdle(); }, 180);
  };
  const dismiss = () => { if (spec?.cancelable) close(dismissAction(spec)); };
  useEffect(() => {
    if (!spec) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { dismiss(); return true; });
    return () => sub.remove();
  }, [spec?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!spec) return null;
  const accent = spec.tone === 'danger' ? colors.danger : spec.tone === 'success' ? colors.success : colors.primary;
  const soft = spec.tone === 'danger' ? colors.dangerSoft : spec.tone === 'success' ? colors.successSoft : colors.primarySoft;
  const stacked = spec.buttons.length > 2 || spec.buttons.some(b => (b.text ?? '').length > 16);
  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={dismiss}>
      <Pressable style={styles.backdrop} onPress={dismiss} testID="dialog-backdrop">
        <Animated.View style={[styles.card, { opacity: anim, transform: [{ scale: anim.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] }) }] }]}>
          {/* Inner pressable swallows taps so only the backdrop dismisses */}
          <Pressable onPress={() => {}} style={{ alignItems: 'center' }} testID="dialog">
            <View style={[styles.iconWrap, { backgroundColor: soft }]}><Text style={styles.icon}>{spec.icon}</Text></View>
            <Text style={styles.title}>{spec.title}</Text>
            {spec.message ? <Text style={styles.message}>{spec.message}</Text> : null}
            <View style={[styles.buttons, stacked ? styles.stack : styles.row]}>
              {(stacked ? spec.buttons : [...spec.buttons].reverse()).map((b, i) => {
                const kind = b.style === 'destructive' ? 'danger' : b.style === 'cancel' ? 'cancel' : spec.buttons.length === 1 || i === (stacked ? 0 : spec.buttons.length - 1) ? 'primary' : 'secondary';
                return (
                  <Pressable key={i} onPress={() => close(b.onPress)} testID={`dialog-btn-${i}`}
                    style={({ pressed }) => [styles.btn, !stacked && { flex: 1 },
                      kind === 'danger' && { backgroundColor: colors.danger },
                      kind === 'primary' && { backgroundColor: accent === colors.danger ? colors.primary : accent },
                      (kind === 'cancel' || kind === 'secondary') && styles.btnSecondary,
                      pressed && { opacity: 0.85 }]}
                    accessibilityRole="button">
                    <Text style={[styles.btnText, kind === 'danger' && { color: '#fff' }, kind === 'primary' && { color: colors.onPrimary }, (kind === 'cancel' || kind === 'secondary') && { color: colors.text }]}
                      numberOfLines={2}>{b.text ?? okLabel}</Text>
                  </Pressable>
                );
              })}
            </View>
          </Pressable>
        </Animated.View>
      </Pressable>
    </Modal>
  );
}

const useStyles = makeStyles((colors, shadow) => ({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 380, backgroundColor: colors.card, borderRadius: radius.xl, paddingHorizontal: 22, paddingTop: 24, paddingBottom: 18, borderWidth: 1, borderColor: colors.border, ...shadow, elevation: 16 },
  iconWrap: { width: 60, height: 60, borderRadius: 30, alignItems: 'center', justifyContent: 'center', marginBottom: 14 },
  icon: { fontSize: 28 },
  title: { fontSize: 19, fontWeight: '800', color: colors.text, textAlign: 'center' },
  message: { fontSize: 14.5, color: colors.muted, textAlign: 'center', marginTop: 8, lineHeight: 21 },
  buttons: { alignSelf: 'stretch', marginTop: 20, gap: 10 },
  row: { flexDirection: 'row' },
  stack: { flexDirection: 'column' },
  btn: { minHeight: 48, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, paddingVertical: 10 },
  btnSecondary: { backgroundColor: colors.segment },
  btnText: { fontSize: 15.5, fontWeight: '800', textAlign: 'center' },
}));
