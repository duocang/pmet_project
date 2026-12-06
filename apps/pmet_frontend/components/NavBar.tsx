'use client';

import { GitHubLink } from './GitHubLink';
import Logo from './Logo';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useTranslation } from '@/lib/i18n';
import { useAdminStore } from '@/lib/adminStore';
import { lastResult } from '@/lib/lastResult';
import { LangToggle } from './LangToggle';
import { ThemeToggle } from './ThemeToggle';
import type { TranslationKey } from '@/lib/translations';

type NavItem = { href: string; key: TranslationKey };

const NAV_ITEMS: NavItem[] = [
  { href: '/', key: 'nav.home' },
  { href: '/submit', key: 'nav.analysis' },
  { href: '/tasks', key: 'nav.results' },
  { href: '/data', key: 'nav.data' },
  { href: '/about', key: 'nav.about' },
];

const linkClass = (active: boolean) =>
  `transition-colors ${active ? 'font-medium text-primary-700' : 'text-slate-600 hover:text-slate-900'}`;

function isActive(pathname: string | null, href: string) {
  if (!pathname) return false;
  if (href === '/') return pathname === '/';
  return pathname === href || pathname.startsWith(`${href}/`);
}

function MenuIcon({ open }: { open: boolean }) {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {open ? (
        <>
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </>
      ) : (
        <>
          <line x1="3" y1="6" x2="21" y2="6" />
          <line x1="3" y1="12" x2="21" y2="12" />
          <line x1="3" y1="18" x2="21" y2="18" />
        </>
      )}
    </svg>
  );
}

const ADMIN_NAV_ITEM: NavItem = { href: '/admin', key: 'nav.admin' };

export function NavBar() {
  const { t } = useTranslation();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const isAdmin = useAdminStore((s) => s.isAdmin);
  const navItems = isAdmin ? [...NAV_ITEMS, ADMIN_NAV_ITEM] : NAV_ITEMS;

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open]);

  // From another page, "Results" goes back to the result last looked at, in its view.
  const [resultsHref, setResultsHref] = useState('/tasks');
  useEffect(() => setResultsHref(lastResult() ?? '/tasks'), [pathname]);

  const links = (className: string) =>
    navItems.map((item) => {
      const active = isActive(pathname, item.href);
      const href = item.href === '/tasks' && !active ? resultsHref : item.href;
      return (
        <Link
          key={item.href}
          href={href}
          className={`${className} ${linkClass(active)}`}
          aria-current={active ? 'page' : undefined}
        >
          {t(item.key)}
        </Link>
      );
    });

  return (
    <nav className="sticky top-0 z-50 bg-canvas">
      <div className="page-shell flex h-16 items-center gap-10">
        <Link href="/" className="shrink-0" aria-label="PMET">
          <Logo className="h-7 w-auto" />
        </Link>
        <div className="hidden items-center gap-7 text-sm lg:flex">{links('py-2')}</div>
        <div className="ml-auto flex items-center gap-1">
          <ThemeToggle />
          <LangToggle />
          <GitHubLink />
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-label={open ? t('nav.menu.close') : t('nav.menu.open')}
            aria-expanded={open}
            aria-controls="mobile-nav-drawer"
            className="inline-flex h-11 w-11 items-center justify-center text-slate-700 lg:hidden"
          >
            <MenuIcon open={open} />
          </button>
        </div>
      </div>

      {open && (
        <>
          <button
            type="button"
            aria-label={t('nav.menu.close')}
            onClick={() => setOpen(false)}
            className="fixed inset-0 top-16 z-40 cursor-default bg-black/40 lg:hidden"
          />
          <div
            id="mobile-nav-drawer"
            className="fixed left-0 right-0 top-16 z-50 border-b border-hairline bg-canvas lg:hidden"
          >
            <div className="page-shell flex flex-col pb-3">{links('flex min-h-[48px] items-center')}</div>
          </div>
        </>
      )}
    </nav>
  );
}
