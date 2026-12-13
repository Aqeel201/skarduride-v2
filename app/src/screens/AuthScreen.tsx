import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api/client';
import { Button, Input } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { colors, radius } from '../theme';

type Step = 'phone' | 'otp';

export default function AuthScreen() {
  const { signIn } = useAuth();
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<Step>('phone');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [isNew, setIsNew] = useState(false);
  const [demoCode, setDemoCode] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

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
    if (isNew && name.trim().length < 2) return setError('Apna naam likhein');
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
          <Text style={styles.tagline}>Skardu ki apni ride app · Bike, Mini aur Car</Text>
        </View>

        <View style={[styles.sheet, { paddingBottom: insets.bottom + 24 }]}>
          {step === 'phone' ? (
            <>
              <Text style={styles.h1}>Login / Sign up</Text>
              <Text style={styles.sub}>Apna mobile number likhein. Hum aap ko 6-digit code bhejenge.</Text>
              <Input
                label="Mobile number"
                placeholder="03XX XXXXXXX"
                keyboardType="phone-pad"
                value={phone}
                onChangeText={setPhone}
                maxLength={14}
                autoFocus
              />
              {error ? <Text style={styles.error}>{error}</Text> : null}
              <Button title="Continue" onPress={sendCode} loading={busy} disabled={phone.replace(/\D/g, '').length < 10} />
            </>
          ) : (
            <>
              <Pressable onPress={() => { setStep('phone'); setError(''); }} hitSlop={10}>
                <Text style={styles.back}>‹  Number change karein</Text>
              </Pressable>
              <Text style={styles.h1}>{isNew ? 'Naya account' : 'Wapas khush aamdeed!'}</Text>
              <Text style={styles.sub}>Code bheja gaya: {phone}</Text>

              {demoCode ? (
                <View style={styles.demo}>
                  <Text style={styles.demoTitle}>DEMO MODE</Text>
                  <Text style={styles.demoText}>SMS service abhi active nahi. Ye code use karein: <Text style={styles.demoCode}>{demoCode}</Text></Text>
                </View>
              ) : null}

              {isNew ? <Input label="Aap ka naam" placeholder="e.g. Ali Raza" value={name} onChangeText={setName} maxLength={60} /> : null}
              <Input
                label="6-digit code"
                placeholder="••••••"
                keyboardType="number-pad"
                value={code}
                onChangeText={t => setCode(t.replace(/\D/g, ''))}
                maxLength={6}
                style={styles.codeInput}
              />
              {error ? <Text style={styles.error}>{error}</Text> : null}
              <Button title={isNew ? 'Account banayein' : 'Login'} onPress={verify} loading={busy} disabled={code.length !== 6} />
              <Button title="Code dobara bhejein" variant="ghost" onPress={sendCode} disabled={busy} style={{ marginTop: 6 }} />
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
  codeInput: { fontSize: 24, letterSpacing: 10, textAlign: 'center', fontWeight: '700' },
});
