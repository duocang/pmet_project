'use client';

import { useTranslation } from '@/lib/i18n';

export function LangToggle() {
  const { locale, setLocale, t } = useTranslation();
  return (
    <button
      type="button"
      onClick={() => setLocale(locale === 'en' ? 'zh' : 'en')}
      aria-label={t('lang.toggle.aria')}
      className="inline-flex min-h-[36px] items-center rounded border border-hairline bg-surface px-3 text-sm text-slate-600 transition-colors hover:text-slate-900"
    >
      {locale === 'en' ? '中文' : 'EN'}
    </button>
  );
}
