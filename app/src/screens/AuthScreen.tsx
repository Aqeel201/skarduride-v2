import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api/client';
import { googleAvailable, googleSignIn } from '../auth/google';
import { Button, Input } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { useT } from '../i18n/LanguageContext';
import { colors, radius } from '../theme';

type Step = 'phone' | 'otp' | 'google';

export default function AuthScreen() {
  const { signIn } = useAuth();
  const insets = useSafeAreaInsets();
  const { t } = useT();
  const [step, setStep] = useState<Step>('phone');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [isNew, setIsNew] = useState(false);
  const [demoCode, setDemoCode] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [gBusy, setGBusy] = useState(false);
  const [google, setGoogle] = useState<{ idToken: string; email: string } | null>(null);

  const withGoogle = async () => {
    setError('');
    setGBusy(true);
    try {
      const g = await googleSignIn();
      if ('cancelled' in g) return;
      if ('error' in g) return setError(t(g.error === 'unavailable' ? 'auth.googleUnavailable' : 'auth.googleFailed'));
      const r = await api.googleLogin(g.idToken);
      if (r.token && r.user) return await signIn(r.token, r.user);
      // New Google user: ask for mobile number (and confirm name) before creating the account.
      setGoogle({ idToken: g.idToken, email: r.email || g.email });
      setName(r.name || g.name || '');
      setPhone('');
      setStep('google');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setGBusy(false);
    }
  };

  const finishGoogle = async () => {
    if (!google) return;
    setError('');
    if (name.trim().length < 2) return setError(t('auth.enterName'));
    setBusy(true);
    try {
      const r = await api.googleLogin(google.idToken, { phone, name: name.trim() });
      if (r.token && r.user) await signIn(r.token, r.user);
      else setError(t('auth.googleFailed'));
    } catch (e: any) {
      // ID tokens expire after about an hour; start over if the server rejects it.
      if (e.status === 401) { setGoogle(null); setStep('phone'); }
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const sendCode = async () => {
    setError('');
    setBusy(true);
    try {
      const r = await api.requestOtp(phone);
      setPhone(r.phone);
      setIsNew(r.isNewUser);
      setDemoCode(r.demoCode);
      setCode('');
      setStep('otp');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    setError('');
    if (isNew && name.trim().length < 2) return setError(t('auth.enterName'));
    setBusy(true);
    try {
      const r = await api.verifyOtp(phone, code, isNew ? name.trim() : undefined);
      await signIn(r.token, r.user);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.dark }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled">
        <View style={[styles.hero, { paddingTop: insets.top + 36 }]}>
          <Text style={styles.mountains}>🏔️</Text>
          <Text style={styles.brand}>Skardu<Text style={{ color: colors.accent }}>Ride</Text></Text>
          <Text style={styles.tagline}>{t('auth.tagline')}</Text>
        </View>

        <View style={[styles.sheet, { paddingBottom: insets.bottom + 24 }]}>
          {step === 'phone' ? (
            <>
              <Text style={styles.h1}>{t('auth.title')}</Text>
              <Text style={styles.sub}>{t('auth.phoneSub')}</Text>
              <Input
                label={t('auth.phoneLabel')}
                placeholder="03XX XXXXXXX"
                keyboardType="phone-pad"
                value={phone}
                onChangeText={setPhone}
                maxLength={14}
                autoFocus
              />
              {error ? <Text style={styles.error}>{error}</Text> : null}
              <Button title={t('auth.continue')} onPress={sendCode} loading={busy} disabled={phone.replace(/\D/g, '').length < 10 || gBusy} />
              {googleAvailable ? (
                <>
                  <View style={styles.orRow}>
                    <View style={styles.orLine} /><Text style={styles.orText}>{t('auth.or')}</Text><View style={styles.orLine} />
                  </View>
                  <Pressable onPress={withGoogle} disabled={gBusy || busy} style={({ pressed }) => [styles.gBtn, (pressed || gBusy) && { opacity: 0.7 }]} accessibilityRole="button">
                    {gBusy ? <ActivityIndicator color={colors.text} /> : (
                      <>
                        <Text style={styles.gLogo}><Text style={{ color: '#4285F4' }}>G</Text></Text>
                        <Text style={styles.gText}>{t('auth.google')}</Text>
                      </>
                    )}
                  </Pressable>
                </>
              ) : null}
            </>
          ) : step === 'google' ? (
            <>
              <Pressable onPress={() => { setStep('phone'); setGoogle(null); setError(''); }} hitSlop={10}>
                <Text style={styles.back}>{t('auth.cancelGoogle')}</Text>
              </Pressable>
              <Text style={styles.h1}>{t('auth.googleFinish')}</Text>
              <Text style={styles.sub}>{t('auth.googleFinishSub', { email: google?.email ?? '' })}</Text>
              <Input label={t('auth.nameLabel')} placeholder="e.g. Ali Raza" value={name} onChangeText={setName} maxLength={60} />
              <Input label={t('auth.phoneLabel')} placeholder="03XX XXXXXXX" keyboardType="phone-pad" value={phone} onChangeText={setPhone} maxLength={14} />
              {error ? <Text style={styles.error}>{error}</Text> : null}
              <Button title={t('auth.createAccount')} onPress={finishGoogle} loading={busy} disabled={phone.replace(/\D/g, '').length < 10} />
            </>
          ) : (
            <>
              <Pressable onPress={() => { setStep('phone'); setError(''); }} hitSlop={10}>
                <Text style={styles.back}>{t('auth.changeNumber')}</Text>
              </Pressable>
              <Text style={styles.h1}>{isNew ? t('auth.newAccount') : t('auth.welcomeBack')}</Text>
              <Text style={styles.sub}>{t('auth.codeSent', { phone })}</Text>

              {demoCode ? (
                <View style={styles.demo}>
                  <Text style={styles.demoTitle}>{t('auth.demoTitle')}</Text>
                  <Text style={styles.demoText}>{t('auth.demoText')}<Text style={styles.demoCode}>{demoCode}</Text></Text>
                </View>
              ) : null}

              {isNew ? <Input label={t('auth.nameLabel')} placeholder="e.g. Ali Raza" value={name} onChangeText={setName} maxLength={60} /> : null}
              <Input
                label={t('auth.codeLabel')}
                placeholder="••••••"
                keyboardType="number-pad"
                value={code}
                onChangeText={t => setCode(t.replace(/\D/g, ''))}
                maxLength={6}
                style={styles.codeInput}
              />
              {error ? <Text style={styles.error}>{error}</Text> : null}
              <Button title={isNew ? t('auth.createAccount') : t('auth.login')} onPress={verify} loading={busy} disabled={code.length !== 6} />
              <Button title={t('auth.resend')} variant="ghost" onPress={sendCode} disabled={busy} style={{ marginTop: 6 }} />
            </>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', paddingBottom: 36, paddingHorizontal: 24 },
  mountains: { fontSize: 56 },
  brand: { fontSize: 40, fontWeight: '800', color: '#fff', marginTop: 8, letterSpacing: -0.5 },
  tagline: { color: '#A7C4BC', fontSize: 15, marginTop: 6, textAlign: 'center' },
  sheet: { flex: 1, backgroundColor: '#fff', borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, padding: 24 },
  h1: { fontSize: 24, fontWeight: '800', color: colors.text, marginBottom: 6 },
  sub: { fontSize: 15, color: colors.muted, marginBottom: 22, lineHeight: 21 },
  error: { color: colors.danger, marginBottom: 12, fontWeight: '600' },
  back: { color: colors.primary, fontWeight: '700', marginBottom: 16, fontSize: 15 },
  demo: { backgroundColor: '#FFF7E6', borderColor: '#F5C46B', borderWidth: 1, borderRadius: radius.md, padding: 12, marginBottom: 18 },
  demoTitle: { fontSize: 11, fontWeight: '800', color: '#9A6200', letterSpacing: 1 },
  demoText: { color: '#5C3D00', marginTop: 4, fontSize: 14 },
  demoCode: { fontWeight: '800', fontSize: 16, letterSpacing: 2 },
  orRow: { flexDirection: 'row', alignItems: 'center', marginVertical: 18, gap: 10 },
  orLine: { flex: 1, height: 1, backgroundColor: colors.border },
  orText: { color: colors.muted, fontWeight: '600' },
  gBtn: { height: 52, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.border, backgroundColor: '#fff', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  gLogo: { fontSize: 20, fontWeight: '900' },
  gText: { fontSize: 16, fontWeight: '700', color: colors.text },
  codeInput: { fontSize: 24, letterSpacing: 10, textAlign: 'center', fontWeight: '700' },
});
