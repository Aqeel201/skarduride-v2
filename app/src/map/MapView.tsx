import { forwardRef, type ComponentType, type Ref, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView as RNWebView, type WebViewMessageEvent } from 'react-native-webview';
import { makeStyles, useTheme } from '../theme';
import type { LatLng, VehicleType } from '../types';
import { useT } from '../i18n/LanguageContext';
import { mapHtml } from './mapHtml';
import { MAP_HEALTH, mapMsgAction, pingTimedOut, reloadDelayMs } from './mapHealth';
import { useMapType } from './mapType';
import { MAP_TYPE_GAP, MapTypeButton } from './MapTypeButton';

export type NearbyCar = { lat: number; lng: number; heading: number; type: VehicleType };
export type MapState = {
  pickup?: LatLng | null;
  drop?: LatLng | null;
  /** The captain's car (rider app) or the captain's own car (Captain app). Glides + turns between updates. */
  captain?: LatLng | null;
  captainHeading?: number | null;
  vehicleType?: VehicleType;
  me?: LatLng | null;
  meAccuracy?: number | null;   // metres, drawn as a light blue circle when > 15 m
  route?: [number, number][] | null;
  trackRoute?: boolean;         // shrink the route line under the moving car
  nearby?: NearbyCar[] | null;  // anonymous online captains on the rider's home map
  heat?: { lat: number; lng: number; color: string; label: string }[] | null; // 18 Dec 2026: captain busy areas
  etaLabel?: string | null;     // bubble above the pickup / drop pin ("4 min<small>1.2 km</small>")
  etaTarget?: 'pickup' | 'drop' | null;
  nav?: boolean;                // captain navigation: camera follows the car, tilted, heading-up
  attribTop?: number;           // keep the OpenStreetMap credit visible below the top cards
  padding?: { top: number; bottom: number; left: number; right: number };
  /** Satellite imagery instead of the drawn map (set by the Map / Satellite button, not by the screens). */
  satellite?: boolean;
};
export type MapHandle = { recenter: () => void };

type Props = Omit<MapState, 'satellite'> & {
  onTap?: (p: LatLng) => void;
  onFollow?: (on: boolean) => void;
  /** Where the Map / Satellite button sits (from the top of the map). Default: just under the map credits line. */
  mapTypeTop?: number;
};

// react-native-webview's prop types collapse to `never` under RN 0.88 typings; runtime is fine.
const WebView = RNWebView as unknown as ComponentType<Record<string, unknown> & { ref?: Ref<RNWebView> }>;

const MapView = forwardRef<MapHandle, Props>(function MapView({ onTap, onFollow, mapTypeTop, ...state }, ref) {
  const { colors, isDark } = useTheme();
  const styles = useStyles();
  const web = useRef<RNWebView>(null);
  const [ready, setReady] = useState(false);
  const { t } = useT();
  // The map page is rebuilt (and the WebView remounted) when the theme flips between light and dark.
  const html = useMemo(() => mapHtml(t('map.error'), isDark), [isDark]); // eslint-disable-line react-hooks/exhaustive-deps
  const [mapType, setMapType] = useMapType();
  const json = JSON.stringify({ ...state, satellite: mapType === 'satellite' });
  const jsonRef = useRef(json);
  jsonRef.current = json;

  // ---- self-healing (see mapHealth.ts): reload the WebView when its map died, with back-off ----
  const [gen, setGen] = useState(0);          // bumping it remounts the WebView
  const [failed, setFailed] = useState(false);
  const attempts = useRef(0);
  const pingAt = useRef<number | null>(null);
  const lastPing = useRef(0);
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reload = useCallback((why: string) => {
    if (reloadTimer.current) return;          // one reload at a time
    setReady(false);
    pingAt.current = null;
    if (attempts.current >= MAP_HEALTH.maxAutoReloads) { setFailed(true); return; }
    const wait = reloadDelayMs(attempts.current++);
    if (__DEV__) console.warn(`[map] reloading WebView (${why}) in ${wait} ms`);
    reloadTimer.current = setTimeout(() => { reloadTimer.current = null; setGen(g => g + 1); }, wait);
  }, []);
  const retry = useCallback(() => { attempts.current = 0; setFailed(false); setReady(false); setGen(g => g + 1); }, []);
  useEffect(() => { setReady(false); }, [isDark]);
  // Gave up (e.g. no internet): try again by itself when the captain comes back to the app.
  useEffect(() => {
    if (!failed) return;
    const sub = AppState.addEventListener('change', s => { if (s === 'active') retry(); });
    return () => sub.remove();
  }, [failed, retry]);
  useEffect(() => () => { if (reloadTimer.current) clearTimeout(reloadTimer.current); }, []);

  // Never got ready (CDN / style stalled, WebGL never started): reload.
  useEffect(() => {
    if (ready || failed) return;
    const id = setTimeout(() => reload('boot timeout'), MAP_HEALTH.bootTimeoutMs);
    return () => clearTimeout(id);
  }, [ready, failed, gen, isDark, reload]);

  // Health check while ready: every 15 s and right after the app returns to the foreground (where Android most often
  // drops the WebView's GPU context or its renderer). A dead page does not answer; a page without WebGL says ok=false.
  useEffect(() => {
    if (!ready) return;
    const ping = () => {
      if (AppState.currentState !== 'active' || pingAt.current != null) return;
      pingAt.current = lastPing.current = Date.now();
      web.current?.injectJavaScript('window.__health && window.__health(); true;');
    };
    const check = setInterval(() => {
      if (pingTimedOut(pingAt.current, Date.now())) reload('no health reply');
      else if (Date.now() - lastPing.current >= MAP_HEALTH.pingEveryMs) ping();
    }, Math.min(MAP_HEALTH.pingEveryMs, MAP_HEALTH.pingTimeoutMs));
    let resume: ReturnType<typeof setTimeout> | null = null;
    const sub = AppState.addEventListener('change', s => {
      if (resume) clearTimeout(resume);
      pingAt.current = null;                  // a check sent just before going to the background does not count
      if (s === 'active') resume = setTimeout(ping, MAP_HEALTH.resumePingMs);
    });
    lastPing.current = Date.now();             // first check one interval after the map became ready
    return () => { clearInterval(check); if (resume) clearTimeout(resume); sub.remove(); };
  }, [ready, gen, reload]);

  useEffect(() => {
    if (ready) web.current?.injectJavaScript(`window.setMapState(${json}); true;`);
  }, [json, ready]);

  useImperativeHandle(ref, () => ({ recenter: () => web.current?.injectJavaScript('window.recenter(); true;') }), []);

  const onMessage = useCallback((e: WebViewMessageEvent) => {
    try {
      const m = JSON.parse(e.nativeEvent.data);
      switch (mapMsgAction(m)) {
        case 'booted': setReady(false); return; // page (re)started: wait for its "ready", then send the state again
        case 'ready':
          setReady(true);
          // Send the current pins / route at once: if `ready` was already true (page reloaded by itself) the effect
          // above would not run again and the new page would stay empty.
          web.current?.injectJavaScript(`window.setMapState(${jsonRef.current}); true;`);
          return;
        case 'healthy': pingAt.current = null; attempts.current = 0; return;
        case 'reload': reload(m.reason || 'unhealthy'); return;
      }
      if (m.type === 'tap') onTap?.({ lat: m.lat, lng: m.lng });
      else if (m.type === 'follow') onFollow?.(!!m.on);
      else if (m.type === 'link' && /^https:\/\//.test(m.url)) Linking.openURL(m.url).catch(() => {}); // map credits
    } catch {}
  }, [onTap, onFollow, reload]);

  return (
    <View style={StyleSheet.absoluteFill}>
      {!failed && (
        <WebView
          key={`${isDark ? 'dark' : 'light'}-${gen}`}
          ref={web}
          source={{ html, baseUrl: 'https://skarduride.app/' }}
          originWhitelist={['*']}
          onMessage={onMessage}
          onRenderProcessGone={() => reload('renderer gone')}            // Android killed the WebView's renderer
          onContentProcessDidTerminate={() => reload('content terminated')} // iOS equivalent
          javaScriptEnabled
          domStorageEnabled
          setSupportMultipleWindows={false}
          overScrollMode="never"
          style={styles.web}
        />
      )}
      {!ready && !failed && (
        <View style={styles.loading} pointerEvents="none">
          <ActivityIndicator color={colors.primary} size="large" />
        </View>
      )}
      {!failed && <MapTypeButton type={mapType} onChange={setMapType} top={mapTypeTop ?? (state.attribTop ?? 0) + MAP_TYPE_GAP} />}
      {failed && (
        <Pressable style={styles.loading} onPress={retry} testID="map-retry">
          <Text style={styles.errText}>{t('map.error')}</Text>
          <Text style={styles.retry}>{t('map.retry')}</Text>
        </Pressable>
      )}
    </View>
  );
});

const useStyles = makeStyles((colors, shadow) => ({
  web: { flex: 1, backgroundColor: colors.mapBg },
  loading: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.mapBg },
  errText: { color: colors.muted, textAlign: 'center', paddingHorizontal: 32, fontSize: 14 },
  retry: { color: colors.primary, fontWeight: '800', fontSize: 15, marginTop: 12, paddingVertical: 8, paddingHorizontal: 18 },
}));

export default MapView;
