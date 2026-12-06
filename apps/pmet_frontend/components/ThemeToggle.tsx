'use client';

import { useTranslation } from '@/lib/i18n';
import { toggleTheme, useDark } from '@/lib/theme';

/** The quiet square buttons at the right of the navigation: theme, language, GitHub. */
export const NAV_BUTTON =
  'nav-button inline-flex h-9 min-w-[2.25rem] items-center justify-center rounded-md px-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900';

export function ThemeToggle() {
  const { t } = useTranslation();
  const dark = useDark();
  const label = t(dark ? 'theme.to_light' : 'theme.to_dark');
  return (
    <button type="button" onClick={toggleTheme} aria-label={label} title={label} className={NAV_BUTTON}>
      <svg viewBox="0 0 24 24" className="theme-icon h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
        {dark ? (
          // A sun: back to light.
          <>
            <circle cx="12" cy="12" r="4" />
            <path className="theme-rays" d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
          </>
        ) : (
          // A moon: to dark.
          <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />
        )}
      </svg>
    </button>
  );
}
