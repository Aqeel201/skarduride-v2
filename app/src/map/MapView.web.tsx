import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { makeStyles, useTheme } from '../theme';
import type { MapHandle, MapState } from './MapView';
import type { LatLng } from '../types';
import { useT } from '../i18n/LanguageContext';
import { mapHtml } from './mapHtml';
import { MAP_HEALTH, mapMsgAction, reloadDelayMs } from './mapHealth';
import { useMapType } from './mapType';
import { MAP_TYPE_GAP, MapTypeButton } from './MapTypeButton';

// Web build (used for previews/tests): same MapLibre page inside an iframe.
const MapView = forwardRef<MapHandle, Omit<MapState, 'satellite'> & { onTap?: (p: LatLng) => void; onFollow?: (on: boolean) => void; mapTypeTop?: number }>(function MapView({ onTap, onFollow, mapTypeTop, ...state }, ref) {
  const { colors, isDark } = useTheme();
  const styles = useStyles();
  const frame = useRef<HTMLIFrameElement | null>(null);
  const [ready, setReady] = useState(false);
  const [mapType, setMapType] = useMapType();
  const json = JSON.stringify({ ...state, satellite: mapType === 'satellite' });
  // A blob URL (not srcDoc) keeps the page's origin, which MapLibre's web workers need.
  const { t } = useT();
  // `gen` bumps reload the page when it reports it cannot draw (same self-healing rules as the phone, see mapHealth.ts).
  const [gen, setGen] = useState(0);
  const attempts = useRef(0);
  const src = useMemo(() => URL.createObjectURL(new Blob([mapHtml(t('map.error'), isDark)], { type: 'text/html' })), [isDark, gen]); // eslint-disable-line react-hooks/exhaustive-deps
  const jsonRef = useRef('{}');
  useEffect(() => { setReady(false); return () => URL.revokeObjectURL(src); }, [src]);
  const tapRef = useRef(onTap);
  tapRef.current = onTap;
  const followRef = useRef(onFollow);
  followRef.current = onFollow;

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      try {
        const m = JSON.parse(e.data);
        const act = mapMsgAction(m);
        if (act === 'booted') setReady(false);
        else if (act === 'ready') {
          setReady(true);
          const w = frame.current?.contentWindow as (Window & { setMapState?: (s: unknown) => void }) | null | undefined;
          w?.setMapState?.(JSON.parse(jsonRef.current));
        } else if (act === 'reload') {
          setReady(false);
          if (attempts.current < MAP_HEALTH.maxAutoReloads) setTimeout(() => setGen(g => g + 1), reloadDelayMs(attempts.current++));
        } else if (m.type === 'tap') tapRef.current?.({ lat: m.lat, lng: m.lng });
        else if (m.type === 'follow') followRef.current?.(!!m.on);
        else if (m.type === 'link' && /^https:\/\//.test(m.url)) window.open(m.url, '_blank', 'noopener');
      } catch {}
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  jsonRef.current = json;
  useEffect(() => {
    if (ready) return;
    const id = setTimeout(() => { if (attempts.current < MAP_HEALTH.maxAutoReloads) { attempts.current++; setGen(g => g + 1); } }, MAP_HEALTH.bootTimeoutMs);
    return () => clearTimeout(id);
  }, [ready, gen]);

  useEffect(() => {
    const w = frame.current?.contentWindow as (Window & { setMapState?: (s: unknown) => void }) | null | undefined;
    if (ready && w?.setMapState) w.setMapState(JSON.parse(json));
  }, [json, ready]);

  useImperativeHandle(ref, () => ({
    recenter: () => (frame.current?.contentWindow as (Window & { recenter?: () => void }) | null)?.recenter?.(),
  }), []);

  return (
    <View style={StyleSheet.absoluteFill}>
      <iframe ref={frame} src={src} style={{ border: 0, width: '100%', height: '100%' }} title="map" />
      {!ready && (
        <View style={styles.loading} pointerEvents="none">
          <ActivityIndicator color={colors.primary} size="large" />
        </View>
      )}
      <MapTypeButton type={mapType} onChange={setMapType} top={mapTypeTop ?? (state.attribTop ?? 0) + MAP_TYPE_GAP} />
    </View>
  );
});

const useStyles = makeStyles((colors, shadow) => ({
  loading: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.mapBg },
}));

export default MapView;
