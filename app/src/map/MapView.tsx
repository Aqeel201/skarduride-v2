import { forwardRef, type ComponentType, type Ref, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { WebView as RNWebView, type WebViewMessageEvent } from 'react-native-webview';
import { colors } from '../theme';
import type { LatLng } from '../types';
import { useT } from '../i18n/LanguageContext';
import { MAP_HTML } from './mapHtml';

export type MapState = {
  pickup?: LatLng | null;
  drop?: LatLng | null;
  captain?: LatLng | null;
  captainIcon?: string;
  me?: LatLng | null;
  route?: [number, number][] | null;
  padding?: { top: number; bottom: number; left: number; right: number };
};
export type MapHandle = { recenter: () => void };

type Props = MapState & { onTap?: (p: LatLng) => void };

// react-native-webview's prop types collapse to `never` under RN 0.88 typings; runtime is fine.
const WebView = RNWebView as unknown as ComponentType<Record<string, unknown> & { ref?: Ref<RNWebView> }>;

const MapView = forwardRef<MapHandle, Props>(function MapView({ onTap, ...state }, ref) {
  const web = useRef<RNWebView>(null);
  const [ready, setReady] = useState(false);
  const { t } = useT();
  const [html] = useState(() => MAP_HTML.replace('__MAP_ERROR__', t('map.error')));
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
    } catch {}
  }, [onTap]);

  return (
    <View style={StyleSheet.absoluteFill}>
      <WebView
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

const styles = StyleSheet.create({
  web: { flex: 1, backgroundColor: '#e8ece9' },
  loading: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: '#e8ece9' },
});

export default MapView;
