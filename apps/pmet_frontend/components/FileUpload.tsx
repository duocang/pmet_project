'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useDropzone, type FileError, type FileRejection } from 'react-dropzone';
import toast from 'react-hot-toast';
import { UPLOAD_LIMITS } from '@/lib/api';
import { markExample } from '@/lib/exampleFiles';
import { useTranslation } from '@/lib/i18n';
import { formatBytes } from '@/lib/runtime';
import FilePreview from './FilePreview';

export interface ExampleItem {
  /** Display label, already humanised + extension-stripped. */
  label: string;
  /** URL to fetch the file blob from. */
  url: string;
  /** Filename to give the fetched file when handed to runUpload. */
  filename: string;
}

interface FileUploadProps {
  label: string;
  accept?: string;
  /**
   * Caller does the actual upload. The optional onProgress callback is
   * forwarded all the way down to the upload's progress events so the box
   * fill reflects real bytes-on-wire instead of a fake animation.
   */
  onUpload: (file: File, onProgress?: (pct: number) => void) => Promise<void>;
  /** Caller deletes the previously-uploaded file (server + local state). */
  onClear?: () => Promise<void> | void;
  currentFile?: string;
  /** Size in bytes of the currently-uploaded file. When set, the
   *  uploaded-state panel renders "<filename> (123 MB)" so users get the
   *  same size hint here as on download buttons. */
  currentFileSize?: number;
  helpText?: string;
  required?: boolean;
  /** Optional URL to a demo file. If set, a small "Use example" link appears. */
  demoUrl?: string;
  /** Filename to give the fetched demo file. */
  demoFilename?: string;
  /** Multi-example chip row. When provided, replaces the single
   *  "Use example" button with a row of coloured chips — click any chip
   *  to load that file into the upload slot. Useful when a slot has
   *  several equally-valid example sources (e.g. multiple motif DBs). */
  examples?: ExampleItem[];
  /** Server-side fast-path for "Use example". When set, clicking the
   *  Use Example button calls this callback instead of fetching the
   *  demo file via demoUrl and re-uploading it. Used for the big FASTA
   *  / GFF3 demos so the browser doesn't ferry 100+ MB twice. The
   *  parent is expected to update its files / paths state inside the
   *  callback; FileUpload only shows a loading state until it resolves. */
  onUseExample?: () => Promise<void>;
  /** Optional inline format preview. Renders a "查看示例" trigger next to
   *  "使用示例"; clicking opens a side drawer showing `previewContent`.
   *  All three props must be set together; if any is missing, no preview
   *  trigger appears. */
  previewTitle?: string;
  previewContent?: string;
  previewNote?: string;
  /** Optional URL the preview drawer fetches on first open to fill itself
   *  with real-file content. previewContent stays as the synchronous
   *  fallback shown until the fetch resolves (and on error). */
  previewSourceUrl?: string;
  /** Optional per-slot size hint shown below the accepted-extensions line.
   *  Caller is responsible for the wording (e.g. "≤ 2 MB" or "≤ 1 GB raw /
   *  5 GB after gzip"). Purely cosmetic — the actual cap lives in the
   *  backend; this just communicates it to the user before they pick
   *  a 700 MB file and watch it 413 at the end. */
  sizeLimitText?: string;
  /** Each new value loads this slot's example, without a message of its own. */
  exampleSignal?: number;
  /** Show the remove button on a picked file (default yes). */
  removable?: boolean;
}

function UploadIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0 text-slate-500"
      aria-hidden="true"
    >
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="17 8 12 3 7 8" />
      <line x1="12" y1="3" x2="12" y2="15" />
    </svg>
  );
}

function FileCheckIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0 text-emerald-600"
      aria-hidden="true"
    >
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <polyline points="9 14 11 16 15 12" />
    </svg>
  );
}

export default function FileUpload({
  label,
  accept,
  onUpload,
  onClear,
  currentFile,
  currentFileSize,
  helpText,
  required = false,
  demoUrl,
  demoFilename,
  examples,
  onUseExample,
  previewTitle,
  previewContent,
  previewNote,
  previewSourceUrl,
  sizeLimitText,
  exampleSignal = 0,
  removable = true,
}: FileUploadProps) {
  const { t } = useTranslation();
  // Single source of truth for "an example fetch is in flight". The URL
  // value is used by the chip row to mark exactly which chip is mid-fetch
  // (so all the other chips can stay enabled-looking but disabled), and
  // by the toggle button to gate against double-clicks.
  const [loadingUrl, setLoadingUrl] = useState<string | null>(null);
  // Multi-example picker visibility. Stays false until the user clicks
  // "Use example" so the dropzone keeps the same height as its grid
  // siblings until they actually want to pick. Auto-resets when an
  // upload starts or completes (currentFile / uploading take over the
  // visual region).
  const [pickerOpen, setPickerOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [uploadingFilename, setUploadingFilename] = useState<string>('');
  const [removing, setRemoving] = useState(false);

  const acceptedExtensions = accept
    ? accept
        .split(',')
        .map((ext) => ext.trim().toLowerCase())
        .filter(Boolean)
    : [];

  // Every upload shows the bar filling, however small the file: it follows the real progress,
  // but never runs ahead of an eased curve of at least MIN_MS, and rests full for a moment.
  const MIN_MS = 1600;
  const withProgress = useCallback(
    /** True when it worked. The message replaces the usual one on success; '' says nothing. */
    async (name: string, work: (report: (pct: number) => void) => Promise<void>, success?: string): Promise<boolean> => {
      setUploading(true);
      setProgress(0);
      setUploadingFilename(name);
      let real = 0;
      const start = performance.now();
      const tick = () => {
        const done = Math.min(1, (performance.now() - start) / MIN_MS);
        // Ease in and out: the bar visibly starts, and settles at the end.
        const eased = done < 0.5 ? 4 * done ** 3 : 1 - (2 - 2 * done) ** 3 / 2;
        setProgress(Math.min(real, 100 * eased));
      };
      // A timer rather than animation frames: those stop in a hidden tab, and the bar would stay empty.
      const timer = setInterval(tick, 16);
      try {
        await work((pct) => {
          real = pct;
        });
        real = 100;
        await new Promise((r) => setTimeout(r, Math.max(0, MIN_MS - (performance.now() - start)) + 300));
        if (success !== '') toast.success(success ?? `${name} — ${t('fileupload.toast.uploaded')}`);
        return true;
      } catch (error) {
        const userFacing = error instanceof Error && (error as { userFacing?: boolean }).userFacing;
        toast.error(userFacing ? error.message : `${t('fileupload.toast.failed')}: ${name}`);
        console.error(error);
        return false;
      } finally {
        clearInterval(timer);
        setUploading(false);
        setProgress(0);
        setUploadingFilename('');
      }
    },
    [t]
  );

  const runUpload = useCallback(
    (file: File, success?: string) => withProgress(file.name, (report) => onUpload(file, report), success),
    [onUpload, withProgress]
  );

  const onDrop = useCallback(
    async (acceptedFiles: File[]) => {
      if (acceptedFiles.length === 0) return;
      await runUpload(acceptedFiles[0]);
    },
    [runUpload]
  );

  const validateFileType = useCallback(
    (file: File): FileError | null => {
      if (acceptedExtensions.length === 0) return null;
      const fileName = file.name.toLowerCase();
      const isAccepted = acceptedExtensions.some((ext) => fileName.endsWith(ext));
      if (isAccepted) return null;
      return {
        code: 'file-invalid-type',
        message: `File type must be ${acceptedExtensions.join(', ')}`,
      };
    },
    [acceptedExtensions]
  );

  const onDropRejected = useCallback(
    (fileRejections: FileRejection[]) => {
      const firstError = fileRejections[0]?.errors[0];
      toast.error(firstError?.message || t('fileupload.toast.unsupported'));
    },
    [t]
  );

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    onDropRejected,
    multiple: false,
    disabled: uploading || !!currentFile,
    validator: acceptedExtensions.length > 0 ? validateFileType : undefined,
  });

  // The download of the example is part of what the bar shows.
  const fetchAndUpload = useCallback(
    (url: string, filename: string, success?: string) =>
      withProgress(
        filename,
        async (report) => {
          const res = await fetch(url);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const blob = await res.blob();
          await onUpload(markExample(new File([blob], filename, { type: blob.type || 'application/octet-stream' })), report);
        },
        success,
      ),
    [onUpload, withProgress]
  );

  // Single fetch path used by both the single-demoUrl button and the
  // multi-example chip row. Caller passes whether to auto-collapse the
  // picker on success (chips do; the single button has no picker).
  const loadExample = useCallback(
    async (url: string, filename: string, closePickerOnSuccess: boolean, quiet = false) => {
      setLoadingUrl(url);
      try {
        // A failed upload has already said so.
        const ok = await fetchAndUpload(url, filename, quiet ? '' : `${t('fileupload.toast.example_loaded')} ${filename}`);
        if (ok && closePickerOnSuccess) setPickerOpen(false);
      } catch (e) {
        toast.error(t('fileupload.toast.example_failed'));
        console.error(e);
      } finally {
        setLoadingUrl(null);
      }
    },
    [fetchAndUpload, t]
  );

  const loadOwnExample = useCallback(async (quiet = false) => {
    // Server-side fast path: parent has wired up an endpoint that
    // copies the demo file in place, so we just await its callback
    // and let it update the surrounding state. Only the loading
    // spinner needs to fire.
    if (onUseExample) {
      const sentinelKey = '__use_example__';
      setLoadingUrl(sentinelKey);
      try {
        await withProgress(label, () => onUseExample(), quiet ? '' : t('fileupload.toast.example_loaded'));
      } finally {
        setLoadingUrl(null);
      }
      return;
    }
    if (!demoUrl) return;
    const filename = demoFilename || demoUrl.split('/').pop() || 'example';
    return loadExample(demoUrl, filename, false, quiet);
  }, [demoUrl, demoFilename, loadExample, onUseExample, withProgress, label, t]);

  const handleRemove = useCallback(
    async (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!onClear) return;
      setRemoving(true);
      try {
        await onClear();
        toast.success(t('fileupload.removed'));
      } catch (err) {
        toast.error(t('fileupload.remove_failed'));
        console.error(err);
      } finally {
        setRemoving(false);
      }
    },
    [onClear, t]
  );

  // "Use all examples" on the form: fill this slot unless it already has a file.
  const lastSignal = useRef(exampleSignal);
  useEffect(() => {
    if (exampleSignal === lastSignal.current) return;
    lastSignal.current = exampleSignal;
    if (currentFile || uploading) return;
    if (examples && examples.length > 0) loadExample(examples[0].url, examples[0].filename, true, true);
    else loadOwnExample(true);
  }, [exampleSignal, currentFile, uploading, examples, loadExample, loadOwnExample]);


  return (
    <div className="grid gap-x-6 gap-y-2 sm:grid-cols-[13rem_minmax(0,1fr)]">
      <div className="sm:pt-2">
        <label className="label mb-0.5">
          {label}
          {required && <span className="ml-1 text-red-500">*</span>}
        </label>
        {helpText && <p className="text-xs leading-relaxed text-slate-600">{helpText}</p>}
        {acceptedExtensions.length > 0 && <p className="mono text-[11px] leading-relaxed text-slate-500">{acceptedExtensions.join(' ')}</p>}
        {UPLOAD_LIMITS && sizeLimitText && <p className="text-[11px] leading-relaxed text-slate-500">{sizeLimitText}</p>}
        <div className="mt-1 flex flex-wrap gap-x-3 text-xs">
          {previewTitle && previewContent && (
            <FilePreview
              title={previewTitle}
              content={previewContent}
              sourceUrl={previewSourceUrl}
              note={previewNote}
              triggerLabel={t('fileupload.preview_example')}
              closeLabel={t('viz.modal.close')}
            />
          )}
          {examples && examples.length > 1 && !currentFile && !uploading && (
            <button type="button" onClick={() => setPickerOpen((v) => !v)} className="text-slate-600 underline-offset-4 hover:text-slate-900 hover:underline">
              {pickerOpen ? t('fileupload.hide_examples') : t('fileupload.other_examples')}
            </button>
          )}
        </div>
      </div>

      <div
        {...getRootProps()}
        className={`relative flex min-h-[56px] items-center gap-3 self-start overflow-hidden rounded-lg border px-4 py-3 text-sm transition-colors ${
          currentFile
            ? 'cursor-default border-hairline bg-surface'
            : uploading
              ? 'cursor-default border-dashed border-slate-300 bg-surface'
              : isDragActive
                ? 'cursor-copy border-dashed border-primary-700 bg-primary-50'
                : 'cursor-pointer border-dashed border-slate-300 bg-surface hover:border-primary-700'
        }`}
      >
        <input {...getInputProps({ accept })} />
        {uploading && <div className="file-upload-charge" style={{ width: `${progress}%` }} aria-hidden="true" />}

        <div className="relative flex min-w-0 flex-1 items-center gap-3">
          {uploading ? (
            <>
              <UploadIcon />
              <p className="min-w-0 truncate text-emerald-700">
                {t('fileupload.uploading')} <span className="mono">{uploadingFilename}</span>
              </p>
              <span className="mono ml-auto shrink-0 text-xs tabular-nums text-emerald-700">{Math.round(progress)}%</span>
            </>
          ) : currentFile ? (
            <>
              <FileCheckIcon />
              <p className="min-w-0 flex-1 truncate font-medium text-slate-900" title={currentFile}>
                {currentFile}
                {currentFileSize != null && <span className="ml-1.5 font-normal text-slate-500">{formatBytes(currentFileSize)}</span>}
              </p>
              {onClear && removable && (
                <button
                  type="button"
                  onClick={handleRemove}
                  disabled={removing}
                  className="shrink-0 text-xs font-medium text-slate-600 hover:text-red-700 disabled:opacity-50"
                >
                  {removing ? t('fileupload.loading') : t('fileupload.remove')}
                </button>
              )}
            </>
          ) : pickerOpen && examples && examples.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
              {examples.map((item) => (
                <button
                  key={item.url}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    loadExample(item.url, item.filename, true);
                  }}
                  disabled={loadingUrl !== null}
                  title={item.filename}
                  className="rounded-full border border-hairline px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-primary-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {loadingUrl === item.url ? `${item.label}…` : item.label}
                </button>
              ))}
            </div>
          ) : (
            <>
              <UploadIcon />
              <p className={isDragActive ? 'text-primary-700' : 'text-slate-600'}>
                {loadingUrl !== null ? t('fileupload.loading') : isDragActive ? t('fileupload.drop_active') : t('fileupload.drop_idle')}
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
