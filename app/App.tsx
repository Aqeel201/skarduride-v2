import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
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

SplashScreen.preventAutoHideAsync().catch(() => {});

function Root() {
  const { user, booting } = useAuth();
  const { colors, isDark } = useTheme();
  useEffect(() => { if (!booting) SplashScreen.hideAsync().catch(() => {}); }, [booting]);
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {/* Status bar icons: light on dark backgrounds (dark theme, login hero), dark otherwise. */}
      <StatusBar style={isDark || !user ? 'light' : 'dark'} />
      {booting ? null : user ? <MainTabs /> : <AuthScreen />}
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
