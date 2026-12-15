// Round profile photo with a friendly initials fallback (no photo, photo still loading, or failed to load).
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { API_URL } from '../config';
import { avatarColor, initials, mediaUri } from '../media/mediaUtils';
import { useTheme } from '../theme';

type Props = {
  name?: string | null; uri?: string | null; size?: number; style?: StyleProp<ViewStyle>;
  onPress?: () => void; busy?: boolean; badge?: 'camera' | null; ring?: boolean; testID?: string;
};

export function Avatar({ name, uri, size = 48, style, onPress, busy, badge, ring, testID }: Props) {
  const { colors } = useTheme();
  const src = mediaUri(uri, API_URL);
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [src]);
  const showImg = !!src && !failed;
  const circle = { width: size, height: size, borderRadius: size / 2 };
  const body = (
    <View style={[{ width: size, height: size }, style]} testID={testID}>
      <View style={[circle, { backgroundColor: avatarColor(name), alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
        ring && { borderWidth: Math.max(2, size / 28), borderColor: colors.card }]}>
        <Text style={{ color: '#fff', fontWeight: '800', fontSize: size * (initials(name).length > 1 ? 0.36 : 0.42), letterSpacing: 0.5 }} allowFontScaling={false}>
          {initials(name)}
        </Text>
        {showImg ? (
          <Image source={{ uri: src }} onError={() => setFailed(true)} accessibilityIgnoresInvertColors
            style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} resizeMode="cover" />
        ) : null}
        {busy ? (
          <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' }}>
            <ActivityIndicator color="#fff" />
          </View>
        ) : null}
      </View>
      {badge === 'camera' ? (
        <View style={{ position: 'absolute', right: -2, bottom: -2, width: size * 0.34, height: size * 0.34, borderRadius: size * 0.17, backgroundColor: colors.primary, borderWidth: 3, borderColor: colors.bg, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontSize: size * 0.15, color: colors.onPrimary }} allowFontScaling={false}>📷</Text>
        </View>
      ) : null}
    </View>
  );
  if (!onPress) return body;
  return <Pressable onPress={onPress} accessibilityRole="button" hitSlop={6} style={({ pressed }) => pressed && { opacity: 0.85 }}>{body}</Pressable>;
}
