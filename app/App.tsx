import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider, useAuth } from './src/context/AuthContext';
import { LanguageProvider } from './src/i18n/LanguageContext';
import { PushProvider } from './src/notifications/usePush';
import { CommsProvider } from './src/chat/Comms';
import MainTabs from './src/navigation/MainTabs';
import AuthScreen from './src/screens/AuthScreen';
import { ThemeProvider, useTheme } from './src/theme';
import UpdateBanner from './src/update/UpdateBanner';
import { DialogHost } from './src/dialog/Dialog';
import AnimatedSplash from './src/splash/AnimatedSplash';
import { shouldPlaySplash } from './src/splash/splashLogic';

SplashScreen.preventAutoHideAsync().catch(() => {});

function Root() {
  const { user, booting } = useAuth();
  const { colors, isDark } = useTheme();
  // Animated splash (23 Dec 2026): cold start only; a warm start / remount goes straight to the app.
  const [splash, setSplash] = useState(() => shouldPlaySplash());
  useEffect(() => { if (!booting && !splash) SplashScreen.hideAsync().catch(() => {}); }, [booting, splash]);
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {/* Status bar icons: light on dark backgrounds (dark theme, login hero), dark otherwise. */}
      <StatusBar style={isDark || !user ? 'light' : 'dark'} />
      {booting ? null : user ? <MainTabs /> : <AuthScreen />}
      {splash ? (
        <AnimatedSplash ready={!booting} finalBg={colors.bg} finalText={colors.text}
          onShown={() => SplashScreen.hideAsync().catch(() => {})} onDone={() => setSplash(false)} />
      ) : null}
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <LanguageProvider>
          <AuthProvider>
            <PushProvider>
              <CommsProvider>
                <Root />
                <UpdateBanner />
                <DialogHost />
              </CommsProvider>
            </PushProvider>
          </AuthProvider>
        </LanguageProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
