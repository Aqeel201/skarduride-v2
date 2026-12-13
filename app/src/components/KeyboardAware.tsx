// Keyboard handling that works on Android edge-to-edge (Android 15+, where adjustResize no longer
// shrinks the window) as well as on older Android versions and iOS.
//
// KeyboardAwareScrollView measures how much of itself the keyboard covers and adds exactly that much
// space at the bottom, so everything stays reachable by scrolling, then scrolls the focused input
// into view. If the OS already resized the window, the overlap is 0 and nothing extra is added.
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from 'react';
import {
  DeviceEventEmitter, Dimensions, Keyboard, Platform, ScrollView, TextInput, View,
  type HostInstance, type KeyboardEvent, type NativeScrollEvent, type ScrollViewInstance, type NativeSyntheticEvent, type ScrollViewProps, type StyleProp, type ViewStyle,
} from 'react-native';

const FOCUS_EVENT = 'skarduride.inputFocused';
const GAP = 24; // space kept between the focused input and the keyboard

/** Called by inputs when they get focus, so an open KeyboardAwareScrollView can bring them into view. */
export function notifyInputFocused() {
  DeviceEventEmitter.emit(FOCUS_EVENT);
}

const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

function keyboardTop(e: KeyboardEvent) {
  const { screenY, height } = e.endCoordinates;
  return screenY > 0 ? screenY : Dimensions.get('screen').height - height;
}

/** Current keyboard height in px (0 when hidden). */
export function useKeyboardHeight() {
  const [h, setH] = useState(0);
  useEffect(() => {
    const s = Keyboard.addListener(showEvent, e => setH(e.endCoordinates.height));
    const hd = Keyboard.addListener(hideEvent, () => setH(0));
    return () => { s.remove(); hd.remove(); };
  }, []);
  return h;
}

type Props = ScrollViewProps & {
  children: ReactNode;
  /** Style for the spacer added under the content while the keyboard is open (e.g. a background colour). */
  spacerStyle?: StyleProp<ViewStyle>;
};

export const KeyboardAwareScrollView = forwardRef<ScrollViewInstance, Props>(function KeyboardAwareScrollView(
  { children, spacerStyle, style, onScroll, ...rest }, ref,
) {
  const wrap = useRef<HostInstance>(null);
  const scroll = useRef<ScrollViewInstance>(null);
  const scrollY = useRef(0);
  const kbTop = useRef<number | null>(null);
  const [inset, setInset] = useState(0);
  useImperativeHandle(ref, () => scroll.current as ScrollViewInstance);

  const revealFocused = useCallback(() => {
    const top = kbTop.current;
    const input: any = TextInput.State.currentlyFocusedInput?.();
    if (top == null || !input || typeof input.measureInWindow !== 'function') return;
    input.measureInWindow((_x: number, y: number, _w: number, h: number) => {
      const bottom = y + h + GAP;
      const visibleTop = 80; // keep clear of the status bar area
      if (bottom > top) scroll.current?.scrollTo({ y: Math.max(0, scrollY.current + bottom - top), animated: true });
      else if (y < visibleTop) scroll.current?.scrollTo({ y: Math.max(0, scrollY.current - (visibleTop - y)), animated: true });
    });
  }, []);

  useEffect(() => {
    const onShow = (e: KeyboardEvent) => {
      const top = keyboardTop(e);
      kbTop.current = top;
      const measure = () => wrap.current?.measureInWindow((_x, y, _w, h) => {
        // Android reports window coordinates without the status bar offset when not edge-to-edge;
        // either way, overlap is what the keyboard hides of this view.
        setInset(Math.max(0, Math.round(y + h - top)));
        setTimeout(revealFocused, 60);
      });
      // Let a window resize (adjustResize) settle before measuring.
      setTimeout(measure, Platform.OS === 'android' ? 50 : 0);
    };
    const onHide = () => { kbTop.current = null; setInset(0); };
    const s = Keyboard.addListener(showEvent, onShow);
    const h = Keyboard.addListener(hideEvent, onHide);
    const f = DeviceEventEmitter.addListener(FOCUS_EVENT, () => setTimeout(revealFocused, 80));
    return () => { s.remove(); h.remove(); f.remove(); };
  }, [revealFocused]);

  const handleScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrollY.current = e.nativeEvent.contentOffset.y;
    onScroll?.(e);
  };

  return (
    <View ref={wrap} style={[{ flex: 1 }, style]} collapsable={false}>
      <ScrollView
        ref={scroll}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="none"
        scrollEventThrottle={16}
        {...rest}
        style={{ flex: 1 }}
        onScroll={handleScroll}
      >
        {children}
        {inset > 0 ? <View style={[{ height: inset }, spacerStyle]} /> : null}
      </ScrollView>
    </View>
  );
});
