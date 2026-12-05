'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { useTranslation } from '@/lib/i18n';
import { getLocalResult } from '@/lib/localResult';
import OpenResultFile from './OpenResultFile';
import ResultWorkspace from './ResultWorkspace';

/** /tasks/local: a result file opened from this computer, in the same views as a task. */
export default function LocalResultPage() {
  const { t } = useTranslation();
  useSearchParams(); // opening another file changes ?f=, which brings a new render
  const local = getLocalResult();

  if (!local) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <p className="text-slate-600">{t('results.local.gone')}</p>
        <Link href="/tasks" className="mt-4 inline-block text-primary-700 hover:underline">{t('task.back')}</Link>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <header>
        <Link href="/tasks" className="text-sm text-slate-600 hover:text-slate-900">{t('task.back')}</Link>
        <div className="mt-5 flex flex-wrap items-end justify-between gap-x-10 gap-y-4">
          <div className="min-w-0">
            <h1 className="flex flex-wrap items-center gap-x-4 gap-y-2 break-all text-2xl font-bold tracking-tight md:text-3xl">
              {local.name}
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">{t('results.local.badge')}</span>
            </h1>
            <p className="mt-2.5 text-sm text-slate-600">
              {local.rows.length.toLocaleString()} {t('viz.side.rows')} · {t('results.local.note')}
            </p>
          </div>
          <OpenResultFile className="btn-secondary" label={t('results.local.another')} />
        </div>
      </header>
      <Suspense>
        <ResultWorkspace rows={local.rows} name={local.name} />
      </Suspense>
    </div>
  );
}
