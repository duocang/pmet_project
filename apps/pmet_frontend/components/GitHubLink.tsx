'use client';

import { useTranslation } from '@/lib/i18n';
import { GITHUB_URL } from './SiteFooter';
import { NAV_BUTTON } from './ThemeToggle';

/**
 * A cat in a circle, our own drawing for the link to the code on GitHub.
 * On hover it shakes its head, twitches its ears, blinks and waves its tail (see .gh-* in globals.css).
 */
export function GitHubLink() {
  const { t } = useTranslation();
  return (
    <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" aria-label={t('nav.github')} title={t('nav.github')} className={`gh ${NAV_BUTTON}`}>
      <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden="true">
        <circle cx="12" cy="12" r="11.5" fill="currentColor" />
        {/* The body, going down out of the circle, and the tail. */}
        <path d="M9.9 14.6h4.2c.7.5 1 1.3 1 2.3V23h-6.2v-6.1c0-1 .3-1.8 1-2.3Z" fill="rgb(var(--slate-50))" />
        <path className="gh-tail" d="M9.6 18.8c-1.8.6-3.2-.1-4-1.6" fill="none" stroke="rgb(var(--slate-50))" strokeWidth="1.6" strokeLinecap="round" />
        {/* The head turns on the neck. */}
        <g className="gh-head">
          <g fill="rgb(var(--slate-50))">
            <path className="gh-ear gh-ear-l" d="M7.3 9.4L7 4.7L10.4 6.9Z" />
            <path className="gh-ear gh-ear-r" d="M16.7 9.4L17 4.7L13.6 6.9Z" />
            <path d="M12 6.3c3 0 5.5 1.9 5.5 4.7c0 2.7-2.5 4.4-5.5 4.4s-5.5-1.7-5.5-4.4c0-2.8 2.5-4.7 5.5-4.7Z" />
          </g>
          <g className="gh-eyes" fill="currentColor">
            <ellipse cx="9.9" cy="11.1" rx="0.85" ry="1.15" />
            <ellipse cx="14.1" cy="11.1" rx="0.85" ry="1.15" />
          </g>
        </g>
      </svg>
    </a>
  );
}
