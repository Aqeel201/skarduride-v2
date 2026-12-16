// Shared UI kit. Every piece reads the current theme, so Light / Dark switch instantly.
import { useEffect, useRef, type ReactNode } from 'react';
import { ActivityIndicator, Animated, Pressable, Text, TextInput, View, type StyleProp, type TextInputProps, type ViewStyle } from 'react-native';
import { makeStyles, radius, useTheme } from '../theme';
import { notifyInputFocused } from './KeyboardAware';

type BtnProps = {
  title: string; onPress?: () => void; loading?: boolean; disabled?: boolean;
  variant?: 'primary' | 'outline' | 'danger' | 'ghost' | 'accent'; style?: StyleProp<ViewStyle>; icon?: string; testID?: string;
};
export function Button({ title, onPress, loading, disabled, variant = 'primary', style, icon, testID }: BtnProps) {
  const { colors } = useTheme();
  const styles = useStyles();
  const off = disabled || loading;
  const v = {
    primary: { box: { backgroundColor: colors.primary }, text: colors.onPrimary },
    accent: { box: { backgroundColor: colors.accent }, text: '#1B1300' },
    outline: { box: { backgroundColor: colors.card, borderWidth: 1.5, borderColor: colors.border }, text: colors.text },
    danger: { box: { backgroundColor: colors.dangerSoft }, text: colors.danger },
    ghost: { box: { backgroundColor: 'transparent' }, text: colors.primary },
  }[variant];
  return (
    <Pressable
      onPress={off ? undefined : onPress}
      style={({ pressed }) => [styles.btn, v.box, off && styles.off, pressed && !off && styles.pressed, style]}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      testID={testID}
    >
      {loading ? <ActivityIndicator color={v.text} /> : <Text style={[styles.btnText, { color: v.text }]}>{icon ? `${icon}  ` : ''}{title}</Text>}
    </Pressable>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles();
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Input({ label, error, ...p }: TextInputProps & { label?: string; error?: string }) {
  const { colors } = useTheme();
  const styles = useStyles();
  return (
    <View style={{ marginBottom: 14 }}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <TextInput
        placeholderTextColor={colors.subtle}
        selectionColor={colors.primary}
        {...p}
        onFocus={e => { notifyInputFocused(); p.onFocus?.(e); }}
        style={[styles.input, error ? { borderColor: colors.danger } : null, p.style]}
      />
      {error ? <Text style={styles.fieldError}>{error}</Text> : null}
    </View>
  );
}

export function Chip({ text, color, bg }: { text: string; color?: string; bg?: string }) {
  const { colors } = useTheme();
  const styles = useStyles();
  return <View style={[styles.chip, { backgroundColor: bg ?? colors.primarySoft }]}><Text style={[styles.chipText, { color: color ?? colors.primary }]}>{text}</Text></View>;
}

export function Stars({ value, onChange, size = 30 }: { value: number; onChange?: (n: number) => void; size?: number }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: 6 }} accessibilityRole={onChange ? 'adjustable' : undefined} accessibilityValue={{ min: 1, max: 5, now: value }}>
      {[1, 2, 3, 4, 5].map(n => (
        <Pressable key={n} onPress={onChange ? () => onChange(n) : undefined} hitSlop={6} accessibilityLabel={`${n} star`}>
          <Text style={{ fontSize: size, color: n <= value ? colors.accent : colors.starOff }}>★</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function Empty({ icon, title, sub, action }: { icon: string; title: string; sub?: string; action?: { title: string; onPress: () => void } }) {
  const styles = useStyles();
  return (
    <View style={styles.empty}>
      <View style={styles.emptyIcon}><Text style={{ fontSize: 38 }}>{icon}</Text></View>
      <Text style={styles.emptyTitle}>{title}</Text>
      {sub ? <Text style={styles.emptySub}>{sub}</Text> : null}
      {action ? <Button title={action.title} variant="outline" onPress={action.onPress} style={{ marginTop: 16, height: 44, alignSelf: 'center' }} /> : null}
    </View>
  );
}

export function Row({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center' }, style]}>{children}</View>;
}

/** Small uppercase heading above a group of content. */
export function SectionTitle({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles();
  return <View style={style}><Text style={styles.section}>{children}</Text></View>;
}

/** Pill-style switch between a few options (theme, language, tabs). */
export function Segmented<T extends string>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  const styles = useStyles();
  return (
    <View style={styles.seg} accessibilityRole="radiogroup">
      {options.map(o => {
        const active = o.value === value;
        return (
          <Pressable key={o.value} onPress={() => onChange(o.value)} style={[styles.segItem, active && styles.segActive]} accessibilityRole="radio" accessibilityState={{ selected: active }}>
            <Text style={[styles.segText, active && styles.segTextActive]} numberOfLines={1}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Pulsing grey block shown while content loads. */
export function Skeleton({ height = 16, width = '100%', style }: { height?: number; width?: number | `${number}%`; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  const o = useRef(new Animated.Value(0.5)).current;
  useEffect(() => {
    const a = Animated.loop(Animated.sequence([
      Animated.timing(o, { toValue: 1, duration: 650, useNativeDriver: true }),
      Animated.timing(o, { toValue: 0.5, duration: 650, useNativeDriver: true }),
    ]));
    a.start();
    return () => a.stop();
  }, [o]);
  return <Animated.View style={[{ height, width, borderRadius: 8, backgroundColor: colors.segment, opacity: o }, style]} />;
}

/** A card-shaped loading placeholder, e.g. for lists. */
export function SkeletonCard() {
  return (
    <Card style={{ marginBottom: 12, gap: 10 }}>
      <Skeleton width="40%" height={12} />
      <Skeleton width="85%" />
      <Skeleton width="70%" />
    </Card>
  );
}

/** Error message with a retry button. */
export function ErrorState({ message, onRetry, retryLabel }: { message: string; onRetry?: () => void; retryLabel?: string }) {
  return <Empty icon="⚠️" title={message} action={onRetry ? { title: retryLabel ?? 'Retry', onPress: onRetry } : undefined} />;
}

const useStyles = makeStyles((colors, shadow) => ({
  btn: { height: 54, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18 },
  btnText: { fontSize: 16, fontWeight: '700' },
  off: { opacity: 0.45 },
  pressed: { opacity: 0.85, transform: [{ scale: 0.99 }] },
  card: { backgroundColor: colors.card, borderRadius: radius.lg, padding: 16, borderWidth: 1, borderColor: colors.border, ...shadow },
  label: { fontSize: 13, fontWeight: '600', color: colors.muted, marginBottom: 6 },
  input: { height: 52, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.border, paddingHorizontal: 14, fontSize: 16, color: colors.text, backgroundColor: colors.input },
  fieldError: { color: colors.danger, fontSize: 12, fontWeight: '600', marginTop: 4 },
  chip: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 99, alignSelf: 'flex-start' },
  chipText: { fontSize: 12, fontWeight: '700' },
  empty: { alignItems: 'center', paddingVertical: 40, paddingHorizontal: 24 },
  emptyIcon: { width: 76, height: 76, borderRadius: 38, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { fontSize: 17, fontWeight: '700', color: colors.text, marginTop: 14, textAlign: 'center' },
  emptySub: { fontSize: 14, color: colors.muted, marginTop: 6, textAlign: 'center', lineHeight: 20 },
  section: { fontSize: 12, fontWeight: '800', color: colors.muted, letterSpacing: 0.8, textTransform: 'uppercase', marginBottom: 10 },
  seg: { flexDirection: 'row', backgroundColor: colors.segment, borderRadius: radius.md, padding: 4 },
  segItem: { flex: 1, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm, paddingHorizontal: 6 },
  segActive: { backgroundColor: colors.segmentActive, ...shadow, shadowOpacity: shadow.shadowOpacity / 2, elevation: 1 },
  segText: { fontWeight: '700', color: colors.muted, fontSize: 14 },
  segTextActive: { color: colors.primary },
}));

/** Map "recenter / my location" button (v2.3 P3): a drawn crosshair, so it looks the same on every phone font. */
export function LocateIcon({ color, size = 20, active }: { color: string; size?: number; active?: boolean }) {
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ position: 'absolute', width: 2, height: size, backgroundColor: color, borderRadius: 1 }} />
      <View style={{ position: 'absolute', height: 2, width: size, backgroundColor: color, borderRadius: 1 }} />
      <View style={{ width: size * 0.7, height: size * 0.7, borderRadius: size, borderWidth: 2, borderColor: color, backgroundColor: 'transparent', alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: size * 0.26, height: size * 0.26, borderRadius: size, backgroundColor: active ? color : 'transparent' }} />
      </View>
    </View>
  );
}
