'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useTranslation } from '@/lib/i18n';
import { setLocalResult } from '@/lib/localResult';
import { parsePmetFile } from '@/lib/pmetFile';

/** A button that opens a motif_output.txt from this computer at /tasks/local. */
export default function OpenResultFile({ className, label }: { className: string; label: string }) {
  const { t } = useTranslation();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  const open = async (file: File) => {
    setError(null);
    if (!/\.(txt|tsv)$/i.test(file.name)) return setError(t('viz.err.bad_type'));
    const rows = parsePmetFile(await file.text());
    if (rows.length === 0) return setError(t('viz.err.no_rows'));
    setLocalResult(file.name, rows);
    // A new key, so an open /tasks/local reads the new file.
    router.push(`/tasks/local?f=${Date.now()}`);
  };

  return (
    <span className="inline-flex flex-col items-center gap-2">
      <label className={`${className} cursor-pointer focus-within:ring-2 focus-within:ring-primary-700`}>
        {label}
        <input
          type="file"
          accept=".txt,.tsv"
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) open(file);
          }}
        />
      </label>
      {error && <span role="alert" className="text-xs text-red-700">{error}</span>}
    </span>
  );
}
