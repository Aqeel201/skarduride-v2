// One in-app voice call (WebRTC audio). Signalling goes through the SkarduRide server (offer / answer / ICE stored
// in Mongo and polled — Vercel serverless has no websockets). ICE: Google public STUN (+ a TURN relay if the server
// is ever given one). With STUN only, a few strict mobile networks cannot connect: the call then ends as "failed"
// and the screen offers the normal phone call.
import { api, ApiError } from '../api/client';
import { setCallAudio, startRingback, startRingtone, stopRingback, stopRingtone } from '../../modules/skarduride-utils';
import type { CallInfo, ChatRole, IceServer } from '../types';
import { CONNECT_TIMEOUT_MS, DISCONNECT_GRACE_MS, ENDED_SCREEN_MS, ICE_GATHER_MS, callPollMs, createIceBatcher, endReason, type CallEnd, type CallPhase } from './callLogic';
import { loadRtc } from './rtc';

export type CallPeer = { name: string; avatarUrl?: string; phone?: string };
export type CallState = {
  phase: CallPhase; end: CallEnd | null; callId: string | null; rideId: string; me: ChatRole;
  peer: CallPeer; ringing: boolean; connectedAt: number | null; muted: boolean; speaker: boolean;
};

let serverCache: { at: number; list: IceServer[] } | null = null;
async function iceServers(): Promise<IceServer[]> {
  if (serverCache && Date.now() - serverCache.at < 3600e3) return serverCache.list;
  try { const r = await api.iceServers(); serverCache = { at: Date.now(), list: r.iceServers }; return r.iceServers; }
  catch { return [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }]; }
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export class CallSession {
  state: CallState;
  private pc: any = null;
  private mic: any = null;
  private iceFrom = 0;
  private remoteSet = false;
  private pendingRemoteIce: any[] = [];
  private pendingLocalIce: any[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private dropTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  private batcher = createIceBatcher(list => (this.state.callId ? api.sendIce(this.state.callId, list) : Promise.resolve()));

  constructor(init: { rideId: string; me: ChatRole; peer: CallPeer; callId?: string; incoming?: boolean },
    private onChange: (s: CallState) => void, private onDone: () => void) {
    this.state = { phase: init.incoming ? 'incoming' : 'outgoing', end: null, callId: init.callId ?? null, rideId: init.rideId, me: init.me, peer: init.peer, ringing: false, connectedAt: null, muted: false, speaker: false };
  }
  private set(p: Partial<CallState>) { if (this.closed && p.phase !== 'ended') return; this.state = { ...this.state, ...p }; this.onChange(this.state); }

  // ---------- outgoing ----------
  async startOutgoing() {
    const rtc = loadRtc();
    if (!rtc) return this.finish('error');
    try { this.mic = await rtc.getMic(); } catch { return this.finish('micDenied'); }
    if (this.closed) return this.release();
    try {
      this.makePeer(await iceServers());
      this.mic.getTracks().forEach((t: any) => this.pc.addTrack(t, this.mic));
      const offer = await this.pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: false });
      await this.pc.setLocalDescription(offer);
      await this.gathered(ICE_GATHER_MS);
      if (this.closed) return this.release();
      const r = await api.startCall(this.state.rideId, { type: 'offer', sdp: this.pc.localDescription.sdp });
      if (this.closed) { api.endCall(r.call.id).catch(() => {}); return this.release(); }
      this.set({ callId: r.call.id, ringing: true });
      this.pendingLocalIce.forEach(c => this.batcher.add(c)); this.pendingLocalIce = [];
      startRingback();
      this.schedule();
    } catch (e: any) {
      // Both pressed "call" at the same moment: the other call wins, show it as incoming instead.
      const other: CallInfo | undefined = e instanceof ApiError ? e.data?.call : undefined;
      if (other && !other.mine && other.status === 'ringing') { this.release(); this.state = { ...this.state, callId: other.id, phase: 'incoming', end: null }; this.closed = false; this.onChange(this.state); startRingtone(); this.schedule(); return; }
      this.finish(e instanceof ApiError && e.status === 409 ? 'busy' : 'error');
    }
  }

  // ---------- incoming ----------
  ring() { startRingtone(); this.schedule(); }
  async accept() {
    if (this.state.phase !== 'incoming' || !this.state.callId) return;
    stopRingtone();
    this.set({ phase: 'connecting' });
    this.startConnectTimer();
    const rtc = loadRtc();
    if (!rtc) { api.endCall(this.state.callId, 'failed').catch(() => {}); return this.finish('error'); }
    try { this.mic = await rtc.getMic(); } catch { api.endCall(this.state.callId).catch(() => {}); return this.finish('micDenied'); }
    try {
      const r = await api.getCall(this.state.callId, 0, true);
      if (r.call.status !== 'ringing' || !r.call.offer) return this.finish(endReason(r.call.status, false) ?? 'missed');
      this.makePeer(r.iceServers ?? await iceServers());
      this.mic.getTracks().forEach((t: any) => this.pc.addTrack(t, this.mic));
      await this.pc.setRemoteDescription(new rtc.RTCSessionDescription(r.call.offer));
      this.remoteSet = true;
      await this.addRemoteIce(r.call.ice);
      this.iceFrom = r.call.iceTotal ?? r.call.ice.length;
      const answer = await this.pc.createAnswer();
      await this.pc.setLocalDescription(answer);
      await this.gathered(1500);
      if (this.closed) return;
      await api.answerCall(this.state.callId, { type: 'answer', sdp: this.pc.localDescription.sdp });
      this.pendingLocalIce.forEach(c => this.batcher.add(c)); this.pendingLocalIce = [];
      this.schedule();
    } catch (e: any) {
      if (this.closed) return;
      api.endCall(this.state.callId, 'failed').catch(() => {});
      this.finish(e instanceof ApiError && e.status === 409 ? 'missed' : 'failed');
    }
  }
  decline() {
    if (this.state.callId) api.endCall(this.state.callId).catch(() => {});
    this.finish('declined');
  }

  // ---------- during the call ----------
  hangup() {
    const { phase, callId } = this.state;
    if (callId) api.endCall(callId).catch(() => {});
    this.finish(phase === 'outgoing' ? 'cancelled' : 'ended');
  }
  toggleMute() {
    const muted = !this.state.muted;
    this.mic?.getAudioTracks?.().forEach((t: any) => { t.enabled = !muted; });
    this.set({ muted });
  }
  toggleSpeaker() {
    const speaker = !this.state.speaker;
    setCallAudio(true, speaker);
    this.set({ speaker });
  }

  // ---------- internals ----------
  private makePeer(servers: IceServer[]) {
    const rtc = loadRtc()!;
    const pc = new rtc.RTCPeerConnection({ iceServers: servers, iceCandidatePoolSize: 2 });
    this.pc = pc;
    pc.addEventListener('icecandidate', (e: any) => {
      if (!e.candidate) return;
      const c = typeof e.candidate.toJSON === 'function' ? e.candidate.toJSON() : { candidate: e.candidate.candidate, sdpMid: e.candidate.sdpMid, sdpMLineIndex: e.candidate.sdpMLineIndex };
      if (this.state.callId && this.pc.localDescription && this.sentLocal) this.batcher.add(c);
      else this.pendingLocalIce.push(c);
    });
    pc.addEventListener('track', (e: any) => { const s = e.streams && e.streams[0]; if (s) rtc.playRemote(s); });
    const onState = () => {
      const st = pc.connectionState || pc.iceConnectionState;
      if (st === 'connected' || st === 'completed') {
        if (this.dropTimer) { clearTimeout(this.dropTimer); this.dropTimer = null; }
        if (this.state.phase !== 'active') this.connected();
      } else if (st === 'failed') {
        this.fail();
      } else if (st === 'disconnected' && this.state.phase === 'active' && !this.dropTimer) {
        this.dropTimer = setTimeout(() => this.fail(), DISCONNECT_GRACE_MS); // a tunnel / lift may recover
      }
    };
    pc.addEventListener('connectionstatechange', onState);
    pc.addEventListener('iceconnectionstatechange', onState);
  }
  // Candidates found before the offer / answer is sent travel inside the SDP; later ones go to /ice.
  private get sentLocal() { return this.state.phase !== 'outgoing' || this.state.ringing; }
  private gathered(ms: number) {
    return new Promise<void>(resolve => {
      if (!this.pc || this.pc.iceGatheringState === 'complete') return resolve();
      const done = () => { clearTimeout(t); this.pc?.removeEventListener?.('icegatheringstatechange', check); resolve(); };
      const check = () => { if (this.pc?.iceGatheringState === 'complete') done(); };
      const t = setTimeout(done, ms);
      this.pc.addEventListener('icegatheringstatechange', check);
    }).then(() => { this.pendingLocalIce = []; }); // already inside the SDP
  }
  private async addRemoteIce(list: { candidate: string; sdpMid?: string; sdpMLineIndex?: number }[]) {
    const rtc = loadRtc(); if (!rtc || !this.pc) return;
    if (!this.remoteSet) { this.pendingRemoteIce.push(...list); return; }
    for (const c of list) { try { await this.pc.addIceCandidate(new rtc.RTCIceCandidate(c)); } catch { /* duplicate / stale candidate */ } }
  }
  private connected() {
    stopRingback(); stopRingtone();
    if (this.connectTimer) { clearTimeout(this.connectTimer); this.connectTimer = null; }
    setCallAudio(true, this.state.speaker);
    this.set({ phase: 'active', connectedAt: Date.now(), ringing: false });
    this.schedule();
  }
  private startConnectTimer() {
    if (this.connectTimer) clearTimeout(this.connectTimer);
    this.connectTimer = setTimeout(() => { if (this.state.phase === 'connecting') this.fail(); }, CONNECT_TIMEOUT_MS);
  }
  private fail() {
    if (this.closed) return;
    if (this.state.callId) api.endCall(this.state.callId, 'failed').catch(() => {});
    this.finish('failed');
  }
  private schedule() {
    if (this.timer) clearTimeout(this.timer);
    const ms = callPollMs(this.state.phase);
    if (ms == null || this.closed) return;
    this.timer = setTimeout(() => { this.poll().finally(() => this.schedule()); }, ms);
  }
  private async poll() {
    const id = this.state.callId; if (!id || this.closed) return;
    let r;
    try { r = await api.getCall(id, this.iceFrom); } catch { return; } // flaky network: try again next tick
    if (this.closed) return;
    const c = r.call;
    const fin = endReason(c.status, c.mine);
    if (fin) return this.finish(fin);
    if (c.ice.length) await this.addRemoteIce(c.ice);
    this.iceFrom = c.iceTotal ?? this.iceFrom + c.ice.length;
    if (c.mine && c.answer && !this.remoteSet && this.pc) {
      const rtc = loadRtc()!;
      stopRingback();
      this.set({ phase: 'connecting', ringing: false });
      this.startConnectTimer();
      try {
        await this.pc.setRemoteDescription(new rtc.RTCSessionDescription(c.answer));
        this.remoteSet = true;
        const q = this.pendingRemoteIce; this.pendingRemoteIce = [];
        await this.addRemoteIce(q);
      } catch { this.fail(); }
    }
  }
  private release() {
    if (this.timer) clearTimeout(this.timer);
    if (this.connectTimer) clearTimeout(this.connectTimer);
    if (this.dropTimer) clearTimeout(this.dropTimer);
    this.timer = this.connectTimer = this.dropTimer = null;
    this.batcher.stop();
    stopRingback(); stopRingtone();
    try { this.mic?.getTracks?.().forEach((t: any) => t.stop()); } catch { /* */ }
    try { this.pc?.close(); } catch { /* */ }
    loadRtc()?.stopRemote();
    this.mic = null; this.pc = null; this.remoteSet = false; this.pendingRemoteIce = []; this.pendingLocalIce = [];
  }
  finish(end: CallEnd) {
    if (this.closed) return;
    this.closed = true;
    const wasAudio = this.state.phase === 'active' || this.state.phase === 'connecting';
    this.release();
    if (wasAudio) setCallAudio(false, false);
    this.set({ phase: 'ended', end });
    sleep(ENDED_SCREEN_MS).then(() => this.onDone());
  }
}
