import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, ApiError, setAuthToken } from '../api/client';
import { stopBackgroundLocation } from '../bgLocation/backgroundLocation';
import type { User } from '../types';

const TOKEN_KEY = 'skarduride.token';

type AuthState = {
  user: User | null;
  booting: boolean;
  signIn: (token: string, user: User) => Promise<void>;
  signOut: () => Promise<void>;
  setUser: (u: User) => void;
  refresh: () => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [booting, setBooting] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const token = await AsyncStorage.getItem(TOKEN_KEY);
        if (token) {
          setAuthToken(token);
          const { user } = await api.me();
          setUser(user);
        }
      } catch (e) {
        // Only forget the session if the server rejected it; keep it on network errors.
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
          await AsyncStorage.removeItem(TOKEN_KEY);
          setAuthToken(null);
        }
      } finally {
        setBooting(false);
      }
    })();
  }, []);

  const signIn = useCallback(async (token: string, u: User) => {
    await AsyncStorage.setItem(TOKEN_KEY, token);
    setAuthToken(token);
    setUser(u);
  }, []);

  const signOut = useCallback(async () => {
    await stopBackgroundLocation(); // Captain 1.1.7: no more location after sign-out
    await AsyncStorage.removeItem(TOKEN_KEY);
    setAuthToken(null);
    setUser(null);
  }, []);

  const refresh = useCallback(async () => {
    const { user } = await api.me();
    setUser(user);
  }, []);

  const value = useMemo(() => ({ user, booting, signIn, signOut, setUser, refresh }), [user, booting, signIn, signOut, refresh]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
