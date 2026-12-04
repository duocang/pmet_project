'use client';

import Link from 'next/link';
import { useTranslation } from '@/lib/i18n';

export const GITHUB_URL = 'https://github.com/duocang/PMET_project';

export function SiteFooter() {
  const { t } = useTranslation();
  const link = 'transition-colors hover:text-slate-900';
  return (
    <footer className="page-shell mt-12 flex flex-wrap items-center justify-between gap-x-8 gap-y-3 py-6 text-xs text-slate-600">
      <p>
        <span className="mr-3 text-sm font-bold text-slate-900">© PMET</span>
        {t('footer.maintainer')}
      </p>
      <nav aria-label={t('footer.linksAria')} className="flex flex-wrap gap-x-6 gap-y-2">
        <Link href="/about" className={link}>{t('nav.about')}</Link>
        <Link href="/contributors" className={link}>{t('nav.contributors')}</Link>
        <Link href="/impressum" className={link}>Impressum</Link>
        <Link href="/datenschutz" className={link}>Datenschutz</Link>
        <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" className={link}>GitHub</a>
      </nav>
    </footer>
  );
}
