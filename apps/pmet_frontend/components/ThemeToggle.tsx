'use client';

import { useTranslation } from '@/lib/i18n';
import { toggleTheme, useDark } from '@/lib/theme';

export function ThemeToggle() {
  const { t } = useTranslation();
  const dark = useDark();
  return (
    <button
      type="button"
      onClick={toggleTheme}
      className="inline-flex min-h-[36px] items-center rounded border border-hairline bg-surface px-3 text-sm text-slate-600 transition-colors hover:text-slate-900"
    >
      {t(dark ? 'theme.to_light' : 'theme.to_dark')}
    </button>
  );
}
