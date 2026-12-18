// 18 Dec 2026: walkthrough videos for the How-to-use guide (one per app, Roman Urdu captions + Urdu voice).
// Pure data + HTML builder (tested in test/helpVideo.test.ts). The MP4s are static files on the backend
// (backend/public/help/*.mp4, served by Vercel with video/mp4 + range requests), so they are not in the APK/OTA bundle.
// Played inside react-native-webview (already in the native build), so this ships OTA with no new native module.
import type { AppVariant } from '../variant';

export const VIDEO_BASE = 'https://skarduride-v2.vercel.app';
export type GuideVideo = { url: string; poster: string; seconds: number };
export const GUIDE_VIDEOS: Record<AppVariant, GuideVideo> = {
  customer: { url: `${VIDEO_BASE}/help/rider-guide.mp4`, poster: `${VIDEO_BASE}/help/rider-guide.jpg`, seconds: 75 },
  captain: { url: `${VIDEO_BASE}/help/captain-guide.mp4`, poster: `${VIDEO_BASE}/help/captain-guide.jpg`, seconds: 88 },
};
export const videoFor = (v: AppVariant): GuideVideo => GUIDE_VIDEOS[v];
/** "1:15" */
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
/** A full-bleed HTML5 player. Posts 'playing' / 'ended' / 'error' to React Native (ReactNativeWebView.postMessage). */
export function videoHtml(v: GuideVideo): string {
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<style>html,body{margin:0;height:100%;background:#000;overflow:hidden}video{width:100%;height:100%;object-fit:contain;background:#000}</style></head>
<body><video id="v" src="${esc(v.url)}" poster="${esc(v.poster)}" controls autoplay playsinline preload="auto" controlsList="nodownload"></video>
<script>(function(){var v=document.getElementById('v');function post(m){try{window.ReactNativeWebView&&window.ReactNativeWebView.postMessage(m)}catch(e){}}
v.addEventListener('playing',function(){post('playing')});v.addEventListener('ended',function(){post('ended')});
v.addEventListener('error',function(){post('error')});var p=v.play();if(p&&p.catch)p.catch(function(){});})();</script></body></html>`;
}
