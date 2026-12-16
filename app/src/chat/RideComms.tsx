// "Message" (unread badge) + "Call" buttons for a ride (v2.3 P4), used on the live ride card in both apps,
// the rider's rating panel and History rows. Falls back to a plain phone call when the server / peer has no chat.
import { Linking, Pressable, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useT } from '../i18n/LanguageContext';
import { makeStyles, radius, useTheme } from '../theme';
import type { Ride } from '../types';
import { badgeText, unreadFor } from './chatLogic';
import { MY_ROLE, canCallInApp, ridePeer, useComms } from './Comms';

/** Big buttons for a live ride (and the rating panel right after it). */
export function RideCommsButtons({ ride, style }: { ride: Ride; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const { t } = useT();
  const comms = useComms();
  const peer = ridePeer(ride);
  const chat = ride.chat;
  const hasChat = !!chat && (chat.status === 'open' || chat.status === 'readonly' || chat.count > 0);
  const open = chat?.status === 'open';
  const unread = unreadFor(chat, MY_ROLE);
  const canPhone = open || !chat ? !!peer.phone : false; // after the chat window, calls stop too (privacy)
  const call = () => {
    if (!peer.phone && !canCallInApp(ride)) return;
    comms.call({ rideId: ride.id, peer, inApp: canCallInApp(ride) });
  };
  if (!hasChat) {
    // Old server or a ride without chat: the phone call it always had.
    if (!peer.phone) return null;
    return (
      <Pressable style={[styles.btn, styles.single, style]} onPress={() => Linking.openURL(`tel:${peer.phone}`).catch(() => {})} testID="ride-call">
        <Text style={styles.icon}>📞</Text><Text style={styles.label}>{t('chat.call')}</Text>
      </Pressable>
    );
  }
  return (
    <View style={[styles.row, style]}>
      <Pressable style={({ pressed }) => [styles.btn, styles.primary, pressed && { opacity: 0.85 }]} onPress={() => comms.openChat(ride.id, peer)}
        accessibilityLabel={unread ? t('chat.unreadA11y', { n: unread }) : t('chat.message')} testID="ride-message">
        <Text style={styles.icon}>💬</Text>
        <Text style={[styles.label, { color: colors.onPrimary }]}>{open ? t('chat.message') : t('chat.open')}</Text>
        {unread ? <View style={styles.badge} testID="ride-unread"><Text style={styles.badgeText}>{badgeText(unread)}</Text></View> : null}
      </Pressable>
      {canPhone || (open && canCallInApp(ride)) ? (
        <Pressable style={({ pressed }) => [styles.btn, styles.outline, pressed && { opacity: 0.85 }]} onPress={call} testID="ride-call">
          <Text style={styles.icon}>📞</Text><Text style={styles.label}>{t('chat.call')}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Small chip on a History row: opens the chat (read-only once it closed). Hidden when the ride had no chat. */
export function RideChatChip({ ride }: { ride: Ride }) {
  const styles = useStyles();
  const { t } = useT();
  const comms = useComms();
  const chat = ride.chat;
  if (!chat || (!chat.count && chat.status !== 'open')) return null;
  const unread = unreadFor(chat, MY_ROLE);
  return (
    <Pressable style={({ pressed }) => [styles.chip, pressed && { opacity: 0.7 }]} onPress={() => comms.openChat(ride.id, ridePeer(ride))} testID="history-chat">
      <Text style={styles.chipText}>💬 {chat.status === 'open' ? t('chat.message') : `${t('chat.title')} · ${t('chat.readOnly')}`}{chat.count ? ` (${chat.count})` : ''}</Text>
      {unread ? <View style={[styles.badge, { position: 'relative', top: 0, right: 0, marginLeft: 6 }]}><Text style={styles.badgeText}>{badgeText(unread)}</Text></View> : null}
    </Pressable>
  );
}

const useStyles = makeStyles(colors => ({
  row: { flexDirection: 'row', gap: 10 },
  btn: { flex: 1, height: 46, borderRadius: radius.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  single: { backgroundColor: colors.card, borderWidth: 1.5, borderColor: colors.border, flex: 0 },
  primary: { backgroundColor: colors.primary },
  outline: { backgroundColor: colors.card, borderWidth: 1.5, borderColor: colors.border },
  icon: { fontSize: 17 },
  label: { fontSize: 15, fontWeight: '800', color: colors.text },
  badge: { position: 'absolute', top: -6, right: -4, minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 5, backgroundColor: colors.danger, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.card },
  badgeText: { color: '#fff', fontSize: 11.5, fontWeight: '900' },
  chip: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', marginTop: 10, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: colors.primarySoft },
  chipText: { color: colors.primary, fontWeight: '700', fontSize: 13 },
}));
