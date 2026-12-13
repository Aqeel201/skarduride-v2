import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps, type ViewStyle, type StyleProp } from 'react-native';
import { colors, radius, shadow } from '../theme';
import { notifyInputFocused } from './KeyboardAware';

type BtnProps = {
  title: string; onPress?: () => void; loading?: boolean; disabled?: boolean;
  variant?: 'primary' | 'outline' | 'danger' | 'ghost'; style?: StyleProp<ViewStyle>; icon?: string;
};
export function Button({ title, onPress, loading, disabled, variant = 'primary', style, icon }: BtnProps) {
  const off = disabled || loading;
  const v = btn[variant];
  return (
    <Pressable
      onPress={off ? undefined : onPress}
      style={({ pressed }) => [styles.btn, v.box, off && styles.off, pressed && !off && styles.pressed, style]}
      accessibilityRole="button"
    >
      {loading ? <ActivityIndicator color={v.text.color} /> : <Text style={[styles.btnText, v.text]}>{icon ? `${icon}  ` : ''}{title}</Text>}
    </Pressable>
  );
}
const btn = {
  primary: { box: { backgroundColor: colors.primary }, text: { color: '#fff' } },
  outline: { box: { backgroundColor: '#fff', borderWidth: 1.5, borderColor: colors.border }, text: { color: colors.text } },
  danger: { box: { backgroundColor: colors.dangerSoft }, text: { color: colors.danger } },
  ghost: { box: { backgroundColor: 'transparent' }, text: { color: colors.primary } },
};

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Input({ label, ...p }: TextInputProps & { label?: string }) {
  return (
    <View style={{ marginBottom: 14 }}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <TextInput placeholderTextColor="#9BA1A6" {...p} onFocus={e => { notifyInputFocused(); p.onFocus?.(e); }} style={[styles.input, p.style]} />
    </View>
  );
}

export function Chip({ text, color = colors.primary, bg = colors.primarySoft }: { text: string; color?: string; bg?: string }) {
  return <View style={[styles.chip, { backgroundColor: bg }]}><Text style={[styles.chipText, { color }]}>{text}</Text></View>;
}

export function Stars({ value, onChange, size = 30 }: { value: number; onChange?: (n: number) => void; size?: number }) {
  return (
    <View style={{ flexDirection: 'row', gap: 6 }}>
      {[1, 2, 3, 4, 5].map(n => (
        <Pressable key={n} onPress={onChange ? () => onChange(n) : undefined} hitSlop={6}>
          <Text style={{ fontSize: size, color: n <= value ? colors.accent : '#D7DBDF' }}>★</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function Empty({ icon, title, sub }: { icon: string; title: string; sub?: string }) {
  return (
    <View style={styles.empty}>
      <Text style={{ fontSize: 44 }}>{icon}</Text>
      <Text style={styles.emptyTitle}>{title}</Text>
      {sub ? <Text style={styles.emptySub}>{sub}</Text> : null}
    </View>
  );
}

export function Row({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center' }, style]}>{children}</View>;
}

const styles = StyleSheet.create({
  btn: { height: 54, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18 },
  btnText: { fontSize: 16, fontWeight: '700' },
  off: { opacity: 0.5 },
  pressed: { opacity: 0.85, transform: [{ scale: 0.99 }] },
  card: { backgroundColor: colors.card, borderRadius: radius.lg, padding: 16, ...shadow },
  label: { fontSize: 13, fontWeight: '600', color: colors.muted, marginBottom: 6 },
  input: { height: 52, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.border, paddingHorizontal: 14, fontSize: 16, color: colors.text, backgroundColor: '#fff' },
  chip: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 99, alignSelf: 'flex-start' },
  chipText: { fontSize: 12, fontWeight: '700' },
  empty: { alignItems: 'center', paddingVertical: 48, paddingHorizontal: 24 },
  emptyTitle: { fontSize: 17, fontWeight: '700', color: colors.text, marginTop: 12 },
  emptySub: { fontSize: 14, color: colors.muted, marginTop: 6, textAlign: 'center' },
});
