// WebRTC on Android / iOS: react-native-webrtc (native module, added in v2.3 P4 with its Expo config plugin).
// Loaded lazily inside try/catch: a build without the native module (Expo Go, an older APK) simply reports
// "not available" and the app falls back to a normal phone call.
import { PermissionsAndroid, Platform } from 'react-native';

export type Rtc = {
  RTCPeerConnection: any; RTCIceCandidate: any; RTCSessionDescription: any;
  /** Microphone stream (asks for permission). Throws 'mic-denied'. */
  getMic(): Promise<any>;
  /** Remote audio plays by itself on native; the web build attaches it to an <audio> element. */
  playRemote(stream: any): void;
  stopRemote(): void;
};

let cached: Rtc | null | undefined;
export function loadRtc(): Rtc | null {
  if (cached !== undefined) return cached;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const w = require('react-native-webrtc');
    if (!w || !w.RTCPeerConnection || !w.mediaDevices) throw new Error('webrtc missing');
    cached = {
      RTCPeerConnection: w.RTCPeerConnection, RTCIceCandidate: w.RTCIceCandidate, RTCSessionDescription: w.RTCSessionDescription,
      async getMic() {
        if (Platform.OS === 'android') {
          const r = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
          if (r !== PermissionsAndroid.RESULTS.GRANTED) throw new Error('mic-denied');
        }
        try { return await w.mediaDevices.getUserMedia({ audio: true, video: false }); }
        catch { throw new Error('mic-denied'); }
      },
      playRemote() { /* native WebRTC plays remote audio tracks automatically */ },
      stopRemote() {},
    };
  } catch {
    cached = null;
  }
  return cached;
}
export const rtcAvailable = () => !!loadRtc();
