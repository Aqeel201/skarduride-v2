// Pick a photo (camera or gallery), crop it, and compress it to a small JPEG ready for upload.
// Profile photo: square, 512 px, under ~150 KB. Vehicle photo: 4:3, 960 px, under ~250 KB.
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { base64Bytes, centerCrop, compressionSteps, PHOTO_SPECS, type PhotoKind } from './mediaUtils';

export type PickedPhoto = { uri: string; base64: string; bytes: number };
export class PhotoError extends Error { constructor(public code: 'camera-denied' | 'gallery-denied' | 'too-large' | 'failed') { super(code); } }

/** Opens the camera or gallery with the system crop box; returns null if the user cancels. */
export async function pickPhoto(kind: PhotoKind, from: 'camera' | 'gallery'): Promise<PickedPhoto | null> {
  const spec = PHOTO_SPECS[kind];
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], allowsEditing: true, aspect: spec.aspect, quality: 1, exif: false };
  let res: ImagePicker.ImagePickerResult;
  if (from === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) throw new PhotoError('camera-denied');
    res = await ImagePicker.launchCameraAsync({ ...opts, cameraType: kind === 'avatar' ? ImagePicker.CameraType.front : ImagePicker.CameraType.back });
  } else {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted && perm.accessPrivileges !== 'limited') throw new PhotoError('gallery-denied');
    res = await ImagePicker.launchImageLibraryAsync(opts);
  }
  if (res.canceled || !res.assets?.[0]) return null;
  return compressPhoto(kind, res.assets[0]);
}

/** Crops to the kind's aspect (if the picker didn't), resizes, and lowers JPEG quality until it fits the budget. */
export async function compressPhoto(kind: PhotoKind, asset: { uri: string; width?: number; height?: number }): Promise<PickedPhoto> {
  const spec = PHOTO_SPECS[kind];
  const w = asset.width ?? 0, h = asset.height ?? 0;
  const ratioOff = w && h ? Math.abs(w / h - spec.aspect[0] / spec.aspect[1]) > 0.02 : false;
  const crop = ratioOff ? centerCrop(w, h, spec.aspect) : null;
  try {
    for (const step of compressionSteps(kind)) {
      const actions: ImageManipulator.Action[] = [];
      if (crop) actions.push({ crop });
      const cw = crop ? crop.width : w;
      if (!cw || cw > step.side) actions.push({ resize: { width: step.side } });
      const out = await ImageManipulator.manipulateAsync(asset.uri, actions, { compress: step.quality, format: ImageManipulator.SaveFormat.JPEG, base64: true });
      if (out.base64) {
        const bytes = base64Bytes(out.base64);
        if (bytes <= spec.maxBytes) return { uri: out.uri, base64: out.base64, bytes };
      }
    }
  } catch {
    throw new PhotoError('failed');
  }
  throw new PhotoError('too-large');
}
