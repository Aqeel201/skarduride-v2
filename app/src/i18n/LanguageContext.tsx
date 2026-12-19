import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { en, ur, urErrors, type StringKey } from './strings';

export type Lang = 'en' | 'ur';
export const LANGUAGES: { code: Lang; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'ur', label: 'Urdu (Roman)' },
];
const LANG_KEY = 'skarduride.lang';
const TABLES: Record<Lang, Record<StringKey, string>> = { en, ur };

// Module-level copy so non-React code (API client) can translate too.
let current: Lang = 'en';
export const currentLang = () => current;

export function translate(key: StringKey, params?: Record<string, string | number>, lang: Lang = current) {
  let s = TABLES[lang][key] ?? en[key] ?? key;
  if (params) for (const k of Object.keys(params)) s = s.split(`{${k}}`).join(String(params[k]));
  return s;
}

/** Translates a server error message (sent in English) into the chosen language. */
export function translateError(message: string, lang: Lang = current) {
  if (lang !== 'ur') return message;
  if (urErrors[message]) return urErrors[message];
  const exp = message.match(/^Your CNIC expired on (\d{2}\.\d{2}\.\d{4})\. Please renew it at NADRA first, then apply again\.$/); // 19 Dec 2026
  if (exp) return `Aap ka CNIC ${exp[1]} ko expire ho chuka hai. Pehle NADRA se renew karwayein, phir dobara apply karein.`;
  const lock = message.match(/^Too many wrong ride codes\. Try again in (\d+) min\.$/); // OTA 2026-12-17
  if (lock) return `Bohat ghalat codes. ${lock[1]} min baad dobara koshish karein.`;
  const m = message.match(/^Cannot change status from (\w+) to (\w+)$/);
  return m ? `Status ${m[1]} se ${m[2]} nahi ho sakta` : message;
}

type LangState = {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (key: StringKey, params?: Record<string, string | number>) => string;
  tErr: (message: string) => string;
};

const LanguageContext = createContext<LangState | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>('en');

  useEffect(() => {
    AsyncStorage.getItem(LANG_KEY).then(v => { if (v === 'en' || v === 'ur') { current = v; setLangState(v); } }).catch(() => {});
  }, []);

  const setLang = useCallback((l: Lang) => {
    current = l;
    setLangState(l);
    AsyncStorage.setItem(LANG_KEY, l).catch(() => {});
  }, []);

  const value = useMemo<LangState>(() => ({
    lang,
    setLang,
    t: (key, params) => translate(key, params, lang),
    tErr: message => translateError(message, lang),
  }), [lang, setLang]);

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useT() {
  const ctx = useContext(LanguageContext);
  if (!ctx) throw new Error('useT must be used inside LanguageProvider');
  return ctx;
}
