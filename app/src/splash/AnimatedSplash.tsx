// Animated launch splash (23 Dec 2026). Plays once per cold start, over the app while it boots.
// brand colour -> logo pops in -> zoom into a light Skardu map, a car drives the route -> white screen with
// logo + "Skardu Ride" wordmark -> fades into the app. One Animated.Value drives everything (native driver, 60 fps).
// Reduced motion: static logo screen only. Map © OpenStreetMap contributors (attribution shown on the map).
import { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Image, Platform, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { IS_CAPTAIN_APP } from '../variant';
import {
  FADE_OUT_MS, MAX_SPLASH_MS, POP_INPUT, POP_SCALE, STATIC_HOLD_MS, T_DRIVE_END, T_POP_END, T_REVEAL_END, T_ZOOM_END, TOTAL_MS,
  carKeyframes, coverRect, routeOnScreen,
} from './splashLogic';

const NATIVE = Platform.OS !== 'web';
const BRAND = IS_CAPTAIN_APP ? '#0B1F1A' : '#0E7C66'; // = native splash backgroundColor (app.config.js splashBg)
const ACCENT = '#F5A524';
const LOGO_WHITE = IS_CAPTAIN_APP ? require('../../assets/captain/splash-icon.png') : require('../../assets/splash-icon.png');
const LOGO_ICON = IS_CAPTAIN_APP ? require('../../assets/captain/icon.png') : require('../../assets/icon.png');
const MAP = require('../../assets/splash/map-skardu.jpg');
const CAR = require('../../assets/splash/car.png');
const CAR_W = 34, CAR_H = 19;

type Props = {
  /** App finished booting (auth restored). The splash waits on its last frame until then. */
  ready: boolean;
  /** Called after the splash faded out; unmount it then. */
  onDone: () => void;
  /** First frame is on screen: hide the native splash now (same colour, so no flash). */
  onShown?: () => void;
  /** Last frame colours: the app's own background + text (white in light theme), so the hand-off is seamless. */
  finalBg?: string;
  finalText?: string;
};

export default function AnimatedSplash({ ready, onDone, onShown, finalBg = '#FFFFFF', finalText = '#0B1F1A' }: Props) {
  const { width: W, height: H } = useWindowDimensions();
  const t = useRef(new Animated.Value(0)).current;
  const fade = useRef(new Animated.Value(1)).current;
  const [mode, setMode] = useState<'pending' | 'anim' | 'static'>('pending');
  const [played, setPlayed] = useState(false);
  const doneRef = useRef(false);

  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then(r => { if (alive) setMode(r ? 'static' : 'anim'); })
      .catch(() => { if (alive) setMode('anim'); });
    const cap = setTimeout(() => finish(), MAX_SPLASH_MS); // never trap the user
    return () => { alive = false; clearTimeout(cap); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (mode === 'anim') {
      const a = Animated.timing(t, { toValue: TOTAL_MS, duration: TOTAL_MS, easing: Easing.linear, useNativeDriver: NATIVE });
      a.start(() => setPlayed(true));
      return () => a.stop();
    }
    if (mode === 'static') {
      t.setValue(TOTAL_MS);
      const h = setTimeout(() => setPlayed(true), STATIC_HOLD_MS);
      return () => clearTimeout(h);
    }
  }, [mode, t]);

  useEffect(() => { if (played && ready) finish(); }, [played, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  function finish() {
    if (doneRef.current) return; doneRef.current = true;
    Animated.timing(fade, { toValue: 0, duration: FADE_OUT_MS, easing: Easing.out(Easing.quad), useNativeDriver: NATIVE }).start(() => onDone());
  }

  const car = useMemo(() => carKeyframes(routeOnScreen(W, H)), [W, H]);
  // Map placed explicitly as "cover" (same maths as the route), so car and route line always line up (web + native).
  const mapRect = useMemo(() => coverRect(W, H), [W, H]);

  // ---- interpolations (all on t, in ms) ----
  const clampI = (input: number[], output: number[], easing?: (v: number) => number) =>
    t.interpolate({ inputRange: input, outputRange: output, extrapolate: 'clamp', easing });
  const popScale = clampI(POP_INPUT, POP_SCALE);
  const popZoom = clampI([T_POP_END, T_ZOOM_END], [1, 7], Easing.in(Easing.cubic));
  const popOpacity = clampI([T_POP_END, T_POP_END + 120, T_ZOOM_END], [1, 1, 0]);
  const brandOpacity = clampI([T_POP_END + 80, T_ZOOM_END], [1, 0]);
  const mapScale = clampI([T_POP_END, T_ZOOM_END, T_DRIVE_END], [1.9, 1.08, 1], Easing.out(Easing.cubic));
  const carX = t.interpolate({ inputRange: car.input, outputRange: car.x.map(x => x - CAR_W / 2), extrapolate: 'clamp' });
  const carY = t.interpolate({ inputRange: car.input, outputRange: car.y.map(y => y - CAR_H / 2), extrapolate: 'clamp' });
  const carRot = t.interpolate({ inputRange: car.rotInput, outputRange: car.rot.map(d => d + 'deg'), extrapolate: 'clamp' });
  const carOpacity = clampI([T_ZOOM_END - 120, T_ZOOM_END], [0, 1]);
  const whiteOpacity = clampI([T_DRIVE_END - 80, T_DRIVE_END + 220], [0, 1]);
  const logoIn = clampI([T_DRIVE_END + 60, T_DRIVE_END + 300], [0, 1], Easing.out(Easing.back(1.6)));
  const logoScale = logoIn.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] });
  const wordIn = clampI([T_DRIVE_END + 200, T_REVEAL_END], [0, 1], Easing.out(Easing.cubic));
  const wordX = wordIn.interpolate({ inputRange: [0, 1], outputRange: [28, 0] });
  const subIn = clampI([T_DRIVE_END + 320, T_REVEAL_END + 80], [0, 1], Easing.out(Easing.cubic));

  return (
    <Animated.View
      pointerEvents="auto"
      style={[StyleSheet.absoluteFill, { opacity: fade, backgroundColor: mode === 'pending' ? BRAND : 'transparent', zIndex: 1000, elevation: 1000 }]}
      onLayout={() => onShown && onShown()}
      accessible
      accessibilityLabel={IS_CAPTAIN_APP ? 'Skardu Ride Captain' : 'Skardu Ride'}
      testID="animated-splash"
    >
      {mode === 'pending' ? null : (
        <>
          {/* 2. map + car */}
          <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ scale: mapScale }] }]}>
            <Image source={MAP} style={{ position: 'absolute', left: mapRect.x, top: mapRect.y, width: mapRect.w, height: mapRect.h }} resizeMode="stretch" fadeDuration={0} />
            <Animated.Image source={CAR} fadeDuration={0}
              style={{ position: 'absolute', left: 0, top: 0, width: CAR_W, height: CAR_H, opacity: carOpacity,
                transform: [{ translateX: carX }, { translateY: carY }, { rotate: carRot }] }} />
            <Text style={styles.osm}>© OpenStreetMap contributors</Text>
          </Animated.View>

          {/* 1. brand colour + logo pop */}
          <Animated.View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: BRAND, opacity: brandOpacity }]} />
          <Animated.View style={[StyleSheet.absoluteFill, styles.center, { opacity: popOpacity }]} pointerEvents="none">
            <Animated.Image source={LOGO_WHITE} fadeDuration={0} style={{ width: 280, height: 280, transform: [{ scale: popScale }, { scale: popZoom }] }} />
          </Animated.View>

          {/* 3. white screen + logo + wordmark */}
          <Animated.View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: finalBg, opacity: whiteOpacity }]}>
            <View style={styles.row}>
              <Animated.Image source={LOGO_ICON} fadeDuration={0} style={[styles.icon, { opacity: logoIn, transform: [{ scale: logoScale }] }]} />
              <Animated.View style={{ opacity: wordIn, transform: [{ translateX: wordX }] }}>
                <Text style={[styles.word, { color: finalText }]}>Skardu <Text style={{ color: IS_CAPTAIN_APP ? ACCENT : '#0E7C66' }}>Ride</Text></Text>
                {IS_CAPTAIN_APP ? (
                  <Animated.View style={[styles.capPill, { opacity: subIn }]}><Text style={styles.capText}>CAPTAIN</Text></Animated.View>
                ) : null}
              </Animated.View>
            </View>
          </Animated.View>
        </>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  icon: { width: 64, height: 64, borderRadius: 16, marginRight: 14 },
  word: { fontSize: 34, fontWeight: '800', letterSpacing: -0.5 },
  capPill: { alignSelf: 'flex-start', marginTop: 4, backgroundColor: ACCENT, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  capText: { color: '#0B1F1A', fontSize: 12, fontWeight: '800', letterSpacing: 1.5 },
  osm: { position: 'absolute', right: 6, bottom: 6, fontSize: 9, color: '#555', backgroundColor: 'rgba(255,255,255,0.7)', paddingHorizontal: 4, borderRadius: 3 },
});
