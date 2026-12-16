// Draggable bottom sheet (OTA UI polish, Dec 2026), like inDrive / Careem / Uber.
// Pure JS: RN Animated + PanResponder only (no native modules), so it ships over the air.
//
//   ┌ above ┐   floating row (recenter button, nav card) that moves with the sheet
//   ╭───────╮
//   │ ▬     │   handle: tap to open / close
//   │header │   always visible, drag it up / down
//   │ body  │   slides open (scrolls when tall)
//   │footer │   always visible (main action)
//   ╰───────╯
// The sheet reports its resting height (not every animation frame), so the map can keep pins above it.
import { useCallback, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Animated, PanResponder, Pressable, ScrollView, Text, useWindowDimensions, View, type RefreshControlProps, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { makeStyles, radius, useTheme } from '../theme';
import { sheetSnap } from './sheetLogic';

type Props = {
  header: ReactNode;
  children?: ReactNode;          // the part that slides open
  footer?: ReactNode;
  above?: ReactNode;
  expanded: boolean;
  onExpandedChange: (open: boolean) => void;
  /** Card height at rest (collapsed or open), for map padding. */
  onRestHeight?: (h: number) => void;
  /** Max share of the screen the open sheet may take. */
  maxRatio?: number;
  refreshControl?: ReactElement<RefreshControlProps>;
  hint?: { open: string; close: string };
  testID?: string;
  style?: StyleProp<ViewStyle>;
};

const PAD_TOP = 6, HANDLE_H = 22, PAD_BOTTOM = 12;

export function SlideSheet({ header, children, footer, above, expanded, onExpandedChange, onRestHeight, maxRatio = 0.66, refreshControl, hint, testID, style }: Props) {
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { height: winH } = useWindowDimensions();
  const [headerH, setHeaderH] = useState(0);
  const [footerH, setFooterH] = useState(0);
  const [contentH, setContentH] = useState(0);
  const hasBody = !!children;
  const maxBody = Math.max(0, Math.round(winH * maxRatio) - insets.top - headerH - footerH - PAD_TOP - HANDLE_H - PAD_BOTTOM);
  const target = hasBody ? Math.min(contentH, maxBody) : 0;

  const anim = useRef(new Animated.Value(expanded ? target : 0)).current;
  const cur = useRef(0);
  useEffect(() => { const id = anim.addListener(({ value }) => { cur.current = value; }); return () => anim.removeListener(id); }, [anim]);
  const dragging = useRef(false);
  const targetRef = useRef(target);
  targetRef.current = target;
  const openRef = useRef(expanded);
  openRef.current = expanded;
  const changeRef = useRef(onExpandedChange);
  changeRef.current = onExpandedChange;

  // Settle to the open / closed height whenever the state or the content height changes.
  useEffect(() => {
    if (dragging.current) return;
    Animated.spring(anim, { toValue: expanded ? target : 0, useNativeDriver: false, bounciness: 0, speed: 18 }).start();
  }, [expanded, target, anim]);

  // Resting height for the map (handle + header + open body + footer + padding).
  const restH = Math.round(PAD_TOP + (hasBody ? HANDLE_H : 0) + headerH + (expanded ? target : 0) + footerH + PAD_BOTTOM);
  useEffect(() => { if (headerH > 0) onRestHeight?.(restH); }, [restH, headerH]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = useRef(0);
  const isDrag = (g: { dx: number; dy: number }) => targetRef.current > 0 && Math.abs(g.dy) > 8 && Math.abs(g.dy) > Math.abs(g.dx) * 1.2;
  const pan = useRef(PanResponder.create({
    // Taps go to the buttons inside the header; a clear vertical drag moves the sheet.
    onMoveShouldSetPanResponderCapture: (_e, g) => isDrag(g),
    onMoveShouldSetPanResponder: (_e, g) => isDrag(g),
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => { dragging.current = true; anim.stopAnimation(); start.current = cur.current; },
    onPanResponderMove: (_e, g) => { anim.setValue(Math.max(0, Math.min(targetRef.current, start.current - g.dy))); },
    onPanResponderRelease: (_e, g) => {
      dragging.current = false;
      const open = sheetSnap(cur.current, targetRef.current, g.vy);
      Animated.spring(anim, { toValue: open ? targetRef.current : 0, velocity: -g.vy, useNativeDriver: false, bounciness: 0, speed: 18 }).start();
      if (open !== openRef.current) changeRef.current(open);
    },
    onPanResponderTerminate: () => {
      dragging.current = false;
      Animated.spring(anim, { toValue: openRef.current ? targetRef.current : 0, useNativeDriver: false, bounciness: 0 }).start();
    },
  })).current;

  const toggle = useCallback(() => { if (targetRef.current > 0) changeRef.current(!openRef.current); }, []);
  const bodyOpacity = anim.interpolate({ inputRange: [0, Math.max(1, Math.min(80, target))], outputRange: [0, 1], extrapolate: 'clamp' });

  return (
    <View style={[styles.wrap, style]} pointerEvents="box-none" testID={testID}>
      {above ? <View pointerEvents="box-none">{above}</View> : null}
      <View style={styles.card}>
        <View {...pan.panHandlers}>
          {hasBody ? (
            <Pressable onPress={toggle} style={styles.handleArea} hitSlop={{ top: 8, bottom: 4, left: 40, right: 40 }}
              accessibilityRole="button" accessibilityState={{ expanded }} accessibilityLabel={hint ? (expanded ? hint.close : hint.open) : undefined} testID={testID ? `${testID}-handle` : undefined}>
              <View style={[styles.handle, expanded && { backgroundColor: colors.subtle }]} />
            </Pressable>
          ) : <View style={{ height: 8 }} />}
          <Pressable onPress={toggle} disabled={!hasBody} onLayout={e => setHeaderH(Math.round(e.nativeEvent.layout.height))} style={styles.header}>
            {header}
            {hasBody && hint && target > 0 ? <Text style={styles.hint}>{expanded ? `⌄  ${hint.close}` : `⌃  ${hint.open}`}</Text> : null}
          </Pressable>
        </View>
        {hasBody ? (
          <Animated.View style={{ height: anim, opacity: bodyOpacity, overflow: 'hidden' }}>
            <ScrollView style={{ height: Math.max(target, 1) }} contentContainerStyle={styles.body} onContentSizeChange={(_w, h) => setContentH(Math.ceil(h))}
              showsVerticalScrollIndicator nestedScrollEnabled keyboardShouldPersistTaps="handled" refreshControl={refreshControl} testID={testID ? `${testID}-body` : undefined}>
              {children}
            </ScrollView>
          </Animated.View>
        ) : null}
        {footer ? <View style={styles.footer} onLayout={e => setFooterH(Math.round(e.nativeEvent.layout.height))}>{footer}</View> : null}
      </View>
    </View>
  );
}

const useStyles = makeStyles((colors, shadow) => ({
  wrap: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  card: { backgroundColor: colors.card, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingTop: PAD_TOP, paddingBottom: PAD_BOTTOM, ...shadow, shadowOffset: { width: 0, height: -4 }, elevation: 12 },
  handleArea: { height: HANDLE_H, alignItems: 'center', justifyContent: 'center' },
  handle: { width: 44, height: 5, borderRadius: 3, backgroundColor: colors.border },
  header: { paddingHorizontal: 20, userSelect: 'none' } as any,
  hint: { alignSelf: 'center', fontSize: 11, fontWeight: '700', color: colors.subtle, marginTop: 6, marginBottom: 2, letterSpacing: 0.3 },
  body: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 8 },
  footer: { paddingHorizontal: 20, paddingTop: 8 },
}));
