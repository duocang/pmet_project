'use client';

import Logo from '@/components/Logo';
import Link from 'next/link';
import { GITHUB_URL } from '@/components/SiteFooter';
import { ElementsFigure, ModesFigure, QuestionFigure, StagesFigure } from '@/components/about/Figures';
import { useTranslation } from '@/lib/i18n';
import type { TranslationKey } from '@/lib/translations';

const FIGURE = 'rounded-lg border border-hairline bg-canvas p-3 sm:p-4';
const LINK = 'text-primary-700 hover:underline';

// How PMET works: text, bullets and figure of each part.
const PARTS = [
  { id: 'what', bullets: 4, Figure: QuestionFigure },
  { id: 'workflow', bullets: 2, Figure: StagesFigure },
  { id: 'modes', bullets: 4, Figure: ModesFigure },
];

export default function AboutPage() {
  const { t } = useTranslation();
  return (
    <div className="space-y-14">
      <header className="flex flex-wrap items-start justify-between gap-8">
        <div className="max-w-3xl">
          <h1 className="page-title">{t('about.title')}</h1>
          <p className="mt-4 leading-relaxed text-slate-600">{t('about.what.intro')}</p>
        </div>
        <Logo className="h-20 w-auto" />
      </header>

      {PARTS.map(({ id, bullets, Figure }) => (
        <section key={id} className="grid gap-8 border-t border-hairline pt-8 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <h2 className="text-xl font-bold">{t(`home.learn.${id}.title` as TranslationKey)}</h2>
            <p className="mt-3 text-sm leading-relaxed text-slate-600">{t(`home.learn.${id}.intro` as TranslationKey)}</p>
            <ul className="mt-4 list-disc space-y-2 pl-5 text-sm leading-relaxed text-slate-600 marker:text-primary-700">
              {Array.from({ length: bullets }, (_, i) => (
                <li key={i}>{t(`home.learn.${id}.bullet${i + 1}` as TranslationKey)}</li>
              ))}
            </ul>
          </div>
          <figure className="lg:col-span-8">
            <div className={FIGURE}>
              <Figure />
            </div>
            <figcaption className="mt-3 text-xs text-slate-600">{t(`home.learn.${id}.caption` as TranslationKey)}</figcaption>
          </figure>
        </section>
      ))}

      <section className="border-t border-hairline pt-8">
        <h2 className="text-xl font-bold">{t('about.modes.heading')}</h2>
        <div className="mt-5 grid gap-5 md:grid-cols-3">
          {['pre', 'full', 'intervals'].map((id, i) => (
            <div key={id} className="card">
              <p className="mono mb-2 text-xs text-primary-700">0{i + 1}</p>
              <h3 className="font-semibold">{t(`about.modes.${id}.title` as TranslationKey)}</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">{t(`about.modes.${id}.desc` as TranslationKey)}</p>
            </div>
          ))}
        </div>
        <div className="mt-8 grid gap-8 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <h3 className="font-semibold">{t('about.modes.elements.title')}</h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">{t('about.modes.elements.desc')}</p>
          </div>
          <figure className="lg:col-span-8">
            <div className={FIGURE}>
              <ElementsFigure />
            </div>
            <figcaption className="mt-3 text-xs text-slate-600">{t('about.modes.elements.figure_caption')}</figcaption>
          </figure>
        </div>
      </section>

      <section className="grid gap-5 border-t border-hairline pt-8 md:grid-cols-2">
        <div className="card">
          <h2 className="text-lg font-bold">{t('about.cite.heading')}</h2>
          <p className="mt-2 text-sm text-slate-600">{t('about.cite.intro')}</p>
          <blockquote className="mono mt-4 rounded bg-slate-100 p-4 text-xs leading-relaxed">{t('about.cite.quote')}</blockquote>
        </div>
        <div className="card">
          <h2 className="text-lg font-bold">{t('about.resources.heading')}</h2>
          <ul className="mt-3 space-y-2 text-sm">
            <li><a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" className={LINK}>{t('about.resources.github')}</a></li>
            <li><Link href="/contributors" className={LINK}>{t('nav.contributors')} →</Link></li>
          </ul>
        </div>
      </section>
    </div>
  );
}
