import { forwardRef, type ComponentType, type Ref, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, StyleSheet, View } from 'react-native';
import { WebView as RNWebView, type WebViewMessageEvent } from 'react-native-webview';
import { makeStyles, useTheme } from '../theme';
import type { LatLng, VehicleType } from '../types';
import { useT } from '../i18n/LanguageContext';
import { mapHtml } from './mapHtml';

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
  etaLabel?: string | null;     // bubble above the pickup / drop pin ("4 min<small>1.2 km</small>")
  etaTarget?: 'pickup' | 'drop' | null;
  nav?: boolean;                // captain navigation: camera follows the car, tilted, heading-up
  attribTop?: number;           // keep the OpenStreetMap credit visible below the top cards
  padding?: { top: number; bottom: number; left: number; right: number };
};
export type MapHandle = { recenter: () => void };

type Props = MapState & { onTap?: (p: LatLng) => void; onFollow?: (on: boolean) => void };

// react-native-webview's prop types collapse to `never` under RN 0.88 typings; runtime is fine.
const WebView = RNWebView as unknown as ComponentType<Record<string, unknown> & { ref?: Ref<RNWebView> }>;

const MapView = forwardRef<MapHandle, Props>(function MapView({ onTap, onFollow, ...state }, ref) {
  const { colors, isDark } = useTheme();
  const styles = useStyles();
  const web = useRef<RNWebView>(null);
  const [ready, setReady] = useState(false);
  const { t } = useT();
  // The map page is rebuilt (and the WebView remounted) when the theme flips between light and dark.
  const html = useMemo(() => mapHtml(t('map.error'), isDark), [isDark]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setReady(false); }, [isDark]);
  const json = JSON.stringify(state);

  useEffect(() => {
    if (ready) web.current?.injectJavaScript(`window.setMapState(${json}); true;`);
  }, [json, ready]);

  useImperativeHandle(ref, () => ({ recenter: () => web.current?.injectJavaScript('window.recenter(); true;') }), []);

  const onMessage = useCallback((e: WebViewMessageEvent) => {
    try {
      const m = JSON.parse(e.nativeEvent.data);
      if (m.type === 'ready') setReady(true);
      else if (m.type === 'tap') onTap?.({ lat: m.lat, lng: m.lng });
      else if (m.type === 'follow') onFollow?.(!!m.on);
      else if (m.type === 'link' && /^https:\/\//.test(m.url)) Linking.openURL(m.url).catch(() => {}); // map credits
    } catch {}
  }, [onTap, onFollow]);

  return (
    <View style={StyleSheet.absoluteFill}>
      <WebView
        key={isDark ? 'dark' : 'light'}
        ref={web}
        source={{ html, baseUrl: 'https://skarduride.app/' }}
        originWhitelist={['*']}
        onMessage={onMessage}
        javaScriptEnabled
        domStorageEnabled
        setSupportMultipleWindows={false}
        overScrollMode="never"
        style={styles.web}
      />
      {!ready && (
        <View style={styles.loading} pointerEvents="none">
          <ActivityIndicator color={colors.primary} size="large" />
        </View>
      )}
    </View>
  );
});

const useStyles = makeStyles((colors, shadow) => ({
  web: { flex: 1, backgroundColor: colors.mapBg },
  loading: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.mapBg },
}));

export default MapView;
