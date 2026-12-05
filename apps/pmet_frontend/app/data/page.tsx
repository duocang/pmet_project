'use client';

import { useEffect, useState } from 'react';
import { apiUrl, indexingApi, GenomeCatalogEntry, MotifDbCatalogEntry } from '@/lib/api';
import { useTranslation } from '@/lib/i18n';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function FileLink({ name, href }: { name: string | null; href: string | null }) {
  if (!name) return <>—</>;
  if (!href) return <>{name}</>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="text-primary-700 hover:underline">
      {name}
    </a>
  );
}

export default function DataPage() {
  const { t } = useTranslation();
  const [species, setSpecies] = useState<GenomeCatalogEntry[]>([]);
  const [databases, setDatabases] = useState<MotifDbCatalogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const shown = species.filter((s) =>
    [s.humanized, s.genome_name, s.annotation_name].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  );

  useEffect(() => {
    Promise.all([indexingApi.genomes(), indexingApi.motifDatabases()])
      .then(([g, m]) => {
        setSpecies(g.species);
        setDatabases(m.databases);
      })
      .catch(() => setError(t('data.err.failed')))
      .finally(() => setLoading(false));
  }, [t]);

  // Re-scroll to the URL hash once content has settled. The browser's
  // initial anchor jump happens before species/databases finish loading,
  // so it lands at the wrong y-offset. Re-issue the scroll after the
  // first paint that includes the data.
  useEffect(() => {
    if (loading) return;
    const hash = window.location.hash.slice(1);
    if (!hash) return;
    requestAnimationFrame(() => {
      document.getElementById(hash)?.scrollIntoView({ block: 'start' });
    });
  }, [loading]);

  return (
    <div className="space-y-12">
      <header className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <h1 className="page-title">{t('data.title')}</h1>
          <p className="mt-2 text-slate-600">{t('data.download.intro')}</p>
        </div>
        <a href="https://zenodo.org/record/8435321" target="_blank" rel="noopener noreferrer" className="btn-primary">
          {t('data.download.button')}
        </a>
      </header>

      {loading && <p className="text-slate-600">{t('data.loading')}</p>}
      {!loading && error && <p className="text-red-600">{error}</p>}

      {!loading && !error && (
        <>
          <section id="species" className="scroll-mt-24">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold">{t('data.species.heading')}</h2>
                <p className="mt-1 text-sm text-slate-600">{t('data.species.intro').replace('{count}', String(species.length))}</p>
              </div>
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('data.species.search')}
                aria-label={t('data.species.search')}
                className="input-field sm:w-72"
              />
            </div>
            <div className="overflow-x-auto rounded-lg border border-hairline bg-surface">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t('data.col.species')}</th>
                    <th>{t('data.col.genome')}</th>
                    <th>{t('data.col.annotation')}</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((entry) => (
                    <tr key={entry.name}>
                      <td className="min-w-[10rem] max-w-sm sm:min-w-[220px]">
                        {entry.description ? (
                          <details>
                            <summary className="cursor-pointer font-medium italic text-slate-900">{entry.humanized}</summary>
                            <p className="mt-2 text-xs leading-relaxed text-slate-600">{entry.description}</p>
                          </details>
                        ) : (
                          <span className="font-medium italic text-slate-900">{entry.humanized}</span>
                        )}
                      </td>
                      <td className="mono min-w-[11rem] break-all text-xs"><FileLink name={entry.genome_name} href={entry.genome_link} /></td>
                      <td className="mono min-w-[11rem] break-all text-xs"><FileLink name={entry.annotation_name} href={entry.annotation_link} /></td>
                    </tr>
                  ))}
                  {shown.length === 0 && (
                    <tr><td colSpan={3} className="text-center text-slate-600">{t('data.species.no_match')}</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section id="motif-databases" className="scroll-mt-24">
            <h2 className="text-xl font-bold">{t('data.motif.heading')}</h2>
            <p className="mb-4 mt-1 text-sm text-slate-600">{t('data.motif.intro').replace('{count}', String(databases.length))}</p>
            <div className="overflow-x-auto rounded-lg border border-hairline bg-surface">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t('data.col.database')}</th>
                    <th>{t('data.col.file')}</th>
                    <th>{t('data.col.size')}</th>
                    <th>{t('data.col.source')}</th>
                  </tr>
                </thead>
                <tbody>
                  {databases.map((db) => (
                    <tr key={db.name}>
                      <td className="font-medium text-slate-900">{db.humanized}</td>
                      <td className="mono min-w-[11rem] break-all text-xs">
                        {db.local_file ? (
                          <a href={apiUrl.motifDatabaseFile(db.name)} download={db.local_file.filename} className="text-primary-700 hover:underline">
                            {db.local_file.filename}
                          </a>
                        ) : t('data.motif.no_file')}
                      </td>
                      <td className="mono whitespace-nowrap text-xs">{db.local_file ? formatBytes(db.local_file.size_bytes) : '—'}</td>
                      <td className="break-all text-xs"><FileLink name={db.source_link ?? t('data.motif.no_link')} href={db.source_link} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
