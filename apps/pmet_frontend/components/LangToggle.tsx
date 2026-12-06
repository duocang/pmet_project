'use client';

import { useTranslation } from '@/lib/i18n';
import { NAV_BUTTON } from './ThemeToggle';

/** Names the other language, in that language. */
export function LangToggle() {
  const { locale, setLocale, t } = useTranslation();
  return (
    <button
      type="button"
      onClick={() => setLocale(locale === 'en' ? 'zh' : 'en')}
      aria-label={t('lang.toggle.aria')}
      title={t('lang.toggle.aria')}
      lang={locale === 'en' ? 'zh-Hant' : 'en'}
      className={NAV_BUTTON}
    >
      {locale === 'en' ? '漢字' : 'EN'}
    </button>
  );
}
