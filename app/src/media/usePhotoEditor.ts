// "Take photo / Choose from gallery / Remove photo" for the profile photo and the captain's vehicle photo.
// Shows the new photo at once (local file) while it uploads; on failure goes back to the old one.
import { useCallback, useState } from 'react';
import { Linking, Platform } from 'react-native';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useT } from '../i18n/LanguageContext';
import { liveBus } from '../live/policy';
import type { PhotoKind } from './mediaUtils';
import { pickPhoto, PhotoError } from './photo';
import { showAlert } from '../dialog/Dialog';

export function usePhotoEditor(kind: PhotoKind) {
  const { user, setUser } = useAuth();
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const current = kind === 'avatar' ? user?.avatarUrl : user?.vehiclePhotoUrl;

  const run = useCallback(async (from: 'camera' | 'gallery') => {
    try {
      const photo = await pickPhoto(kind, from);
      if (!photo) return;
      setPreview(photo.uri); setBusy(true);
      const r = kind === 'avatar' ? await api.setAvatar(photo.base64) : await api.setVehiclePhoto(photo.base64);
      setUser(r.user);
      liveBus.invalidate('me');
    } catch (e: any) {
      if (e instanceof PhotoError && (e.code === 'camera-denied' || e.code === 'gallery-denied')) {
        showAlert(t('ph.title'), t(e.code === 'camera-denied' ? 'ph.cameraDenied' : 'ph.galleryDenied'), [
          { text: t('common.cancel'), style: 'cancel' }, { text: t('pr.notifOpenSettings'), onPress: () => Linking.openSettings() },
        ]);
      } else showAlert(t('ph.title'), e instanceof PhotoError || !e?.message ? t('ph.failed') : e.message);
    } finally { setBusy(false); setPreview(null); }
  }, [kind, setUser, t]);

  const remove = useCallback(() => {
    showAlert(t(kind === 'avatar' ? 'ph.removeConfirm' : 'ph.removeVehicle'), undefined, [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('ph.remove'), style: 'destructive', onPress: async () => {
        setBusy(true);
        try { setUser((kind === 'avatar' ? await api.removeAvatar() : await api.removeVehiclePhoto()).user); }
        catch (e: any) { showAlert(t('ph.title'), e.message); }
        finally { setBusy(false); }
      } },
    ]);
  }, [kind, setUser, t]);

  /** Opens the choice sheet. On the web (preview build) Alert has no buttons, so it goes straight to the file picker. */
  const open = useCallback(() => {
    if (busy) return;
    if (Platform.OS === 'web') { run('gallery'); return; }
    const buttons: { text: string; style?: 'cancel' | 'destructive'; onPress?: () => void }[] = [
      { text: `📷  ${t('ph.take')}`, onPress: () => run('camera') },
      { text: `🖼️  ${t('ph.choose')}`, onPress: () => run('gallery') },
    ];
    if (current) buttons.push({ text: t('ph.remove'), style: 'destructive', onPress: remove });
    buttons.push({ text: t('common.cancel'), style: 'cancel' });
    showAlert(t(kind === 'avatar' ? 'ph.title' : 'pr.vehiclePhoto'), undefined, buttons, { cancelable: true, icon: kind === 'avatar' ? '📸' : '🚗', tone: 'info' });
  }, [busy, current, kind, remove, run, t]);

  return { open, remove, busy, uri: preview ?? current ?? null, hasPhoto: !!current };
}
