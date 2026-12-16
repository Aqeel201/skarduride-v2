// Full-screen in-app voice call (incoming / calling / connecting / on call / ended), WhatsApp-like.
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Modal, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar } from '../components/Avatar';
import { useT } from '../i18n/LanguageContext';
import type { StringKey } from '../i18n/strings';
import { fmtDuration } from '../chat/chatLogic';
import { statusKey } from './callLogic';
import type { CallState } from './callEngine';

type Props = { state: CallState; onAccept: () => void; onDecline: () => void; onHangup: () => void; onMute: () => void; onSpeaker: () => void; onPhone: () => void };

const BG = '#07211B', BG2 = '#0E3B30', GREEN = '#22C55E', RED = '#EF4444';

export default function CallScreen({ state, onAccept, onDecline, onHangup, onMute, onSpeaker, onPhone }: Props) {
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (state.phase !== 'active') return; const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i); }, [state.phase]);

  // Rings around the photo: pulse while ringing, gentle "voice" wave while talking.
  const pulse = useRef(new Animated.Value(0)).current;
  const ringingNow = state.phase === 'incoming' || state.phase === 'outgoing' || state.phase === 'connecting';
  useEffect(() => {
    if (state.phase === 'ended') return;
    pulse.setValue(0);
    const a = Animated.loop(Animated.timing(pulse, { toValue: 1, duration: ringingNow ? 1600 : 2600, easing: Easing.out(Easing.quad), useNativeDriver: true }));
    a.start();
    return () => a.stop();
  }, [state.phase, ringingNow, pulse]);

  const status = state.phase === 'active' && state.connectedAt ? fmtDuration((now - state.connectedAt) / 1000) : t(statusKey(state.phase, state.end, state.ringing) as StringKey);
  const ring = (delay: number) => ({
    opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.45 - delay * 0.15, 0] }),
    transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.7 + delay * 0.35] }) }],
  });
  const failed = state.phase === 'ended' && (state.end === 'failed' || state.end === 'error' || state.end === 'busy');

  return (
    <Modal visible animationType="fade" onRequestClose={state.phase === 'incoming' ? onDecline : () => {}} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: BG, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 28 }} testID="call-screen">
        <View style={{ position: 'absolute', top: -120, left: -80, width: 420, height: 420, borderRadius: 210, backgroundColor: BG2, opacity: 0.8 }} />
        <View style={{ position: 'absolute', bottom: -160, right: -120, width: 380, height: 380, borderRadius: 190, backgroundColor: '#0B2E26' }} />
        <Text style={{ color: '#9FE3C9', textAlign: 'center', fontWeight: '700', fontSize: 13, letterSpacing: 0.4 }}>{t('call.encrypted')}</Text>

        <View style={{ alignItems: 'center', marginTop: 56 }}>
          <View style={{ width: 150, height: 150, alignItems: 'center', justifyContent: 'center' }}>
            {state.phase !== 'ended' ? (
              <>
                <Animated.View style={[{ position: 'absolute', width: 132, height: 132, borderRadius: 66, backgroundColor: GREEN }, ring(0)]} />
                <Animated.View style={[{ position: 'absolute', width: 132, height: 132, borderRadius: 66, borderWidth: 2, borderColor: '#86EFAC' }, ring(1)]} />
              </>
            ) : null}
            <View style={{ width: 136, height: 136, borderRadius: 68, borderWidth: 4, borderColor: 'rgba(255,255,255,0.9)', overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}>
              <Avatar name={state.peer.name} uri={state.peer.avatarUrl} size={128} />
            </View>
          </View>
          <Text style={{ color: '#fff', fontSize: 28, fontWeight: '800', marginTop: 26, textAlign: 'center', paddingHorizontal: 24 }} numberOfLines={1}>{state.peer.name}</Text>
          <Text testID="call-status" style={{ color: state.phase === 'ended' ? (failed ? '#FCA5A5' : '#D1FAE5') : '#A7F3D0', fontSize: state.phase === 'active' ? 22 : 17, fontWeight: state.phase === 'active' ? '800' : '600', marginTop: 8, fontVariant: ['tabular-nums'], textAlign: 'center', paddingHorizontal: 30 }}>{status}</Text>
          {state.phase === 'active' && state.muted ? <Text style={{ color: '#FCD34D', marginTop: 6, fontWeight: '700' }}>🔇 {t('call.mute')}</Text> : null}
        </View>

        <View style={{ flex: 1 }} />

        {state.phase === 'incoming' ? (
          <View style={{ flexDirection: 'row', justifyContent: 'space-around', paddingHorizontal: 30 }}>
            <RoundBtn label={t('call.decline')} color={RED} icon="✕" onPress={onDecline} big testID="call-decline" />
            <RoundBtn label={t('call.accept')} color={GREEN} icon="📞" onPress={onAccept} big testID="call-accept" />
          </View>
        ) : state.phase === 'ended' ? (
          failed && state.peer.phone ? (
            <View style={{ alignItems: 'center' }}>
              <Pressable onPress={onPhone} style={{ backgroundColor: '#fff', borderRadius: 999, paddingHorizontal: 22, paddingVertical: 14 }} testID="call-try-phone">
                <Text style={{ color: BG, fontWeight: '800', fontSize: 16 }}>📱 {t('call.tryPhone')}</Text>
              </Pressable>
            </View>
          ) : null
        ) : (
          <View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-around', paddingHorizontal: 24, marginBottom: 30 }}>
              <RoundBtn label={state.muted ? t('call.unmute') : t('call.mute')} icon={state.muted ? '🔇' : '🎙️'} onPress={onMute} active={state.muted} disabled={state.phase !== 'active' && state.phase !== 'connecting'} testID="call-mute" />
              <RoundBtn label={t('call.speaker')} icon="🔊" onPress={onSpeaker} active={state.speaker} testID="call-speaker" />
              <RoundBtn label={t('call.phone')} icon="📱" onPress={onPhone} disabled={!state.peer.phone} testID="call-phone-fallback" />
            </View>
            <View style={{ alignItems: 'center' }}>
              <RoundBtn label={t('call.end')} color={RED} icon="📞" rotate onPress={onHangup} big testID="call-end" />
            </View>
          </View>
        )}
      </View>
    </Modal>
  );
}

function RoundBtn({ label, icon, color, onPress, big, active, disabled, rotate, testID }: { label: string; icon: string; color?: string; onPress: () => void; big?: boolean; active?: boolean; disabled?: boolean; rotate?: boolean; testID?: string }) {
  const size = big ? 74 : 62;
  return (
    <View style={{ alignItems: 'center', width: 92, opacity: disabled ? 0.4 : 1 }}>
      <Pressable onPress={disabled ? undefined : onPress} testID={testID} accessibilityRole="button" accessibilityLabel={label}
        style={({ pressed }) => ({ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center',
          backgroundColor: color ?? (active ? '#FFFFFF' : 'rgba(255,255,255,0.14)'), transform: [{ scale: pressed ? 0.94 : 1 }] })}>
        <Text style={{ fontSize: big ? 30 : 24, color: active && !color ? BG : '#fff', transform: rotate ? [{ rotate: '135deg' }] : undefined }}>{icon}</Text>
      </Pressable>
      <Text style={{ color: '#E6FFF5', marginTop: 8, fontSize: 13, fontWeight: '600' }} numberOfLines={1}>{label}</Text>
    </View>
  );
}
