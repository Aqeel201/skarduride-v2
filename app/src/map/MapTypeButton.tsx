import { Pressable, StyleSheet, Text, View } from 'react-native';
import { makeStyles } from '../theme';
import { useT } from '../i18n/LanguageContext';
import type { MapType } from './mapType';

// Small Map / Satellite switch that floats on the map (top-left, just under the screen's top cards), like the layers
// button in Google Maps. Shows what a tap switches TO: a satellite tile on the map, a map tile on satellite.
/** Gap under the map credits line: room for the credits wrapping to 3 lines on a narrow phone in satellite view. */
export const MAP_TYPE_GAP = 58;

export function MapTypeButton({ type, onChange, top }: { type: MapType; onChange: (t: MapType) => void; top: number }) {
  const styles = useStyles();
  const { t } = useT();
  const next: MapType = type === 'map' ? 'satellite' : 'map';
  return (
    <Pressable
      style={[styles.btn, { top }]}
      onPress={() => onChange(next)}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={next === 'satellite' ? t('map.showSatellite') : t('map.showMap')}
      testID="map-type"
    >
      {next === 'satellite' ? <SatThumb /> : <MapThumb />}
      <Text style={styles.label} numberOfLines={1}>{next === 'satellite' ? t('map.satellite') : t('map.map')}</Text>
    </Pressable>
  );
}

// Tiny thumbnails drawn with Views (no image download, no SVG module).
function SatThumb() {
  return (
    <View style={[thumb.box, { backgroundColor: '#4F6B4A' }]}>
      <View style={[thumb.abs, { left: -6, top: 14, width: 30, height: 22, borderRadius: 11, backgroundColor: '#7C8C63' }]} />
      <View style={[thumb.abs, { left: 10, top: -8, width: 22, height: 20, borderRadius: 10, backgroundColor: '#3E5A3D' }]} />
      <View style={[thumb.abs, { left: 15, top: 2, width: 4, height: 30, backgroundColor: '#5B8DB8', transform: [{ rotate: '35deg' }] }]} />
      <View style={[thumb.abs, { left: -2, top: 11, width: 34, height: 2, backgroundColor: 'rgba(252,211,77,0.9)', transform: [{ rotate: '-18deg' }] }]} />
    </View>
  );
}
function MapThumb() {
  return (
    <View style={[thumb.box, { backgroundColor: '#F5F5F3' }]}>
      <View style={[thumb.abs, { left: 16, top: 16, width: 18, height: 18, borderRadius: 4, backgroundColor: '#C3ECB2' }]} />
      <View style={[thumb.abs, { left: -4, top: 4, width: 14, height: 12, borderRadius: 6, backgroundColor: '#AADAFF' }]} />
      <View style={[thumb.abs, { left: -2, top: 12, width: 34, height: 4, backgroundColor: '#FFD966', borderColor: '#E8A33D', borderWidth: 0.5, transform: [{ rotate: '-18deg' }] }]} />
      <View style={[thumb.abs, { left: 12, top: -2, width: 3, height: 32, backgroundColor: '#FFFFFF', borderColor: '#D5D8DC', borderWidth: 0.5 }]} />
    </View>
  );
}
const thumb = StyleSheet.create({
  box: { width: 30, height: 26, borderRadius: 7, overflow: 'hidden' },
  abs: { position: 'absolute' },
});

const useStyles = makeStyles((colors, shadow) => ({
  btn: { position: 'absolute', left: 14, width: 54, paddingTop: 5, paddingBottom: 4, borderRadius: 12, backgroundColor: colors.card, alignItems: 'center', ...shadow },
  label: { marginTop: 3, fontSize: 10, fontWeight: '700', color: colors.text },
}));
