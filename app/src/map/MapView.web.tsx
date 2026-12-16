import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { makeStyles, useTheme } from '../theme';
import type { MapHandle, MapState } from './MapView';
import type { LatLng } from '../types';
import { useT } from '../i18n/LanguageContext';
import { mapHtml } from './mapHtml';

// Web build (used for previews/tests): same MapLibre page inside an iframe.
const MapView = forwardRef<MapHandle, MapState & { onTap?: (p: LatLng) => void; onFollow?: (on: boolean) => void }>(function MapView({ onTap, onFollow, ...state }, ref) {
  const { colors, isDark } = useTheme();
  const styles = useStyles();
  const frame = useRef<HTMLIFrameElement | null>(null);
  const [ready, setReady] = useState(false);
  const json = JSON.stringify(state);
  // A blob URL (not srcDoc) keeps the page's origin, which MapLibre's web workers need.
  const { t } = useT();
  const src = useMemo(() => URL.createObjectURL(new Blob([mapHtml(t('map.error'), isDark)], { type: 'text/html' })), [isDark]); // eslint-disable-line react-hooks/exhaustive-deps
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
        if (m.type === 'ready') setReady(true);
        else if (m.type === 'tap') tapRef.current?.({ lat: m.lat, lng: m.lng });
        else if (m.type === 'follow') followRef.current?.(!!m.on);
        else if (m.type === 'link' && /^https:\/\//.test(m.url)) window.open(m.url, '_blank', 'noopener');
      } catch {}
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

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
    </View>
  );
});

const useStyles = makeStyles((colors, shadow) => ({
  loading: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.mapBg },
}));

export default MapView;
