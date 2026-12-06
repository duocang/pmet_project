'use client';

import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { english, Dictionary, Locale, TranslationKey } from './translations';

interface I18nContextValue {
  locale: Locale;
  setLocale: (l: Locale) => void;
  t: (key: TranslationKey) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

const STORAGE_KEY = 'pmet_locale';

/** The language this visitor asked for before, or their browser's. */
function wanted(): Locale {
  if (typeof window === 'undefined') return 'en';
  const stored = window.localStorage.getItem(STORAGE_KEY);
  if (stored === 'en' || stored === 'zh') return stored;
  return (window.navigator.language || '').toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

// The Chinese words are fetched once, and as soon as this file runs when they will be wanted,
// so they are mostly here by the time the page has started.
let chinese: Promise<Dictionary> | null = null;
const loadChinese = () => (chinese ??= import('./translations.zh').then((m) => m.default));
if (wanted() === 'zh') loadChinese();

export function I18nProvider({ children }: { children: ReactNode }) {
  // The page is first drawn in English (as on the server), then in the visitor's language.
  const [locale, setLocaleState] = useState<Locale>('en');
  const [words, setWords] = useState<Dictionary>(english);

  const show = (l: Locale) => {
    if (l === 'en') {
      setWords(english);
      setLocaleState('en');
      return;
    }
    loadChinese().then((zh) => {
      setWords(zh);
      setLocaleState('zh');
    });
  };

  useEffect(() => {
    if (wanted() === 'zh') show('zh');
  }, []);

  const setLocale = (l: Locale) => {
    window.localStorage.setItem(STORAGE_KEY, l);
    show(l);
  };

  const t = (key: TranslationKey) => words[key] ?? english[key] ?? key;

  return <I18nContext.Provider value={{ locale, setLocale, t }}>{children}</I18nContext.Provider>;
}

export function useTranslation() {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useTranslation must be used within I18nProvider');
  return ctx;
}
