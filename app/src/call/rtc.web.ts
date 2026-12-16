// WebRTC in the browser build (web previews / tests): the browser's own RTCPeerConnection + getUserMedia.
export type Rtc = {
  RTCPeerConnection: any; RTCIceCandidate: any; RTCSessionDescription: any;
  getMic(): Promise<any>; playRemote(stream: any): void; stopRemote(): void;
};
let audioEl: any = null;
let cached: Rtc | null | undefined;
export function loadRtc(): Rtc | null {
  if (cached !== undefined) return cached;
  const g: any = typeof window !== 'undefined' ? window : null;
  if (!g || !g.RTCPeerConnection || !g.navigator?.mediaDevices?.getUserMedia) { cached = null; return null; }
  cached = {
    RTCPeerConnection: g.RTCPeerConnection, RTCIceCandidate: g.RTCIceCandidate, RTCSessionDescription: g.RTCSessionDescription,
    async getMic() {
      try { return await g.navigator.mediaDevices.getUserMedia({ audio: true, video: false }); }
      catch { throw new Error('mic-denied'); }
    },
    playRemote(stream: any) {
      if (!audioEl) { audioEl = g.document.createElement('audio'); audioEl.autoplay = true; audioEl.setAttribute('data-testid', 'remote-audio'); g.document.body.appendChild(audioEl); }
      audioEl.srcObject = stream;
      audioEl.play?.().catch?.(() => {});
    },
    stopRemote() { if (audioEl) { audioEl.srcObject = null; } },
  };
  return cached;
}
export const rtcAvailable = () => !!loadRtc();
