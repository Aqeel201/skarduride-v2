// Chat attachments: photo (camera / gallery, compressed to a light JPEG), document (PDF / Word / Excel / text / image,
// up to 5 MB, sent in chunks if needed) and current location. Uploads use the Phase 2 media storage (ride-scoped).
import * as DocumentPicker from 'expo-document-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import { base64Bytes } from '../media/mediaUtils';
import { CHAT_PHOTO_MAX_BYTES, DOC_MAX_BYTES, docTypeFor } from './chatLogic';

export class AttachError extends Error { constructor(public code: 'camera-denied' | 'gallery-denied' | 'location-denied' | 'too-large' | 'bad-type' | 'failed') { super(code); } }
export type PickedChatPhoto = { uri: string; base64: string; bytes: number; width: number; height: number };
export type PickedDoc = { uri: string; base64: string; bytes: number; name: string; contentType: string };

// Long side 1280 px, JPEG ~0.7: a 12 MP photo becomes ~150-350 KB, sharp enough to read a gate number.
const STEPS = [{ side: 1280, q: 0.7 }, { side: 1280, q: 0.55 }, { side: 1024, q: 0.5 }, { side: 800, q: 0.45 }];

export async function pickChatPhoto(from: 'camera' | 'gallery'): Promise<PickedChatPhoto | null> {
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], allowsEditing: false, quality: 1, exif: false };
  let res: ImagePicker.ImagePickerResult;
  if (from === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) throw new AttachError('camera-denied');
    res = await ImagePicker.launchCameraAsync({ ...opts, cameraType: ImagePicker.CameraType.back });
  } else {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted && perm.accessPrivileges !== 'limited') throw new AttachError('gallery-denied');
    res = await ImagePicker.launchImageLibraryAsync(opts);
  }
  const a = res.canceled ? null : res.assets?.[0];
  if (!a) return null;
  const w = a.width || 0, h = a.height || 0;
  try {
    for (const s of STEPS) {
      const resize = !w || !h ? { width: s.side } : w >= h ? (w > s.side ? { width: s.side } : null) : (h > s.side ? { height: s.side } : null);
      const out = await ImageManipulator.manipulateAsync(a.uri, resize ? [{ resize }] : [], { compress: s.q, format: ImageManipulator.SaveFormat.JPEG, base64: true });
      if (out.base64) {
        const bytes = base64Bytes(out.base64);
        if (bytes <= CHAT_PHOTO_MAX_BYTES) return { uri: out.uri, base64: out.base64, bytes, width: out.width, height: out.height };
      }
    }
  } catch { throw new AttachError('failed'); }
  throw new AttachError('too-large');
}

async function readBase64(uri: string): Promise<string> {
  const blob = await (await fetch(uri)).blob();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onerror = () => reject(new AttachError('failed'));
    r.onload = () => resolve(String(r.result || '').replace(/^data:[^,]*,/, ''));
    r.readAsDataURL(blob);
  });
}

export async function pickDocument(): Promise<PickedDoc | null> {
  const res = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/plain', 'image/*'], copyToCacheDirectory: true, multiple: false });
  const a = res.canceled ? null : res.assets?.[0];
  if (!a) return null;
  if (a.size != null && a.size > DOC_MAX_BYTES) throw new AttachError('too-large');
  const contentType = docTypeFor(a.name || 'file', a.mimeType);
  if (!contentType) throw new AttachError('bad-type');
  const base64 = await readBase64(a.uri);
  const bytes = base64Bytes(base64);
  if (bytes > DOC_MAX_BYTES) throw new AttachError('too-large');
  return { uri: a.uri, base64, bytes, name: (a.name || 'document').slice(0, 80), contentType };
}

export async function currentPosition(): Promise<{ lat: number; lng: number }> {
  const perm = await Location.requestForegroundPermissionsAsync();
  if (!perm.granted) throw new AttachError('location-denied');
  const last = await Location.getLastKnownPositionAsync({ maxAge: 30000, requiredAccuracy: 60 }).catch(() => null);
  const p = last ?? await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
  return { lat: p.coords.latitude, lng: p.coords.longitude };
}
