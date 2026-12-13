import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider, useAuth } from './src/context/AuthContext';
import { LanguageProvider } from './src/i18n/LanguageContext';
import MainTabs from './src/navigation/MainTabs';
import AuthScreen from './src/screens/AuthScreen';
import UpdateBanner from './src/update/UpdateBanner';

SplashScreen.preventAutoHideAsync().catch(() => {});

function Root() {
  const { user, booting } = useAuth();
  useEffect(() => { if (!booting) SplashScreen.hideAsync().catch(() => {}); }, [booting]);
  if (booting) return null;
  return user ? <MainTabs /> : <AuthScreen />;
}

export default function App() {
  return (
    <SafeAreaProvider>
      <LanguageProvider>
        <AuthProvider>
          <StatusBar style="dark" />
          <Root />
          <UpdateBanner />
        </AuthProvider>
      </LanguageProvider>
    </SafeAreaProvider>
  );
}
