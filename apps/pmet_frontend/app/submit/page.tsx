'use client';

import { useState, useEffect, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';
import FileUpload from '@/components/FileUpload';
import GeneClusterFilter from '@/components/GeneClusterFilter';
import ParameterPanel from '@/components/ParameterPanel';
import { isExample, markExample } from '@/lib/exampleFiles';
import { EXAMPLE_FASTA, EXAMPLE_GFF3, EXAMPLE_MEME, EXAMPLE_GENE_LIST, EXAMPLE_PEAK_LIST } from '@/lib/fileExamples';
import type { ModeParams } from '@/lib/store';
import { AnalysisMode, EstimateResponse } from '@/lib/types';
import { apiUrl, UPLOAD_LIMITS, errorDetail, taskApi, fileApi, indexingApi, IndexingEntry, IndexingSpeciesDetail, IndexingMotifDbDetail, MotifDbCatalogEntry } from '@/lib/api';
import { useSettingsStore, useTaskStore } from '@/lib/store';
import { useAdminStore } from '@/lib/adminStore';
import { useTranslation } from '@/lib/i18n';
import type { TranslationKey } from '@/lib/translations';
import { formatRuntimeRange } from '@/lib/runtime';

// The built-in index the example gene list was made for.
const EXAMPLE_SPECIES = 'Arabidopsis_thaliana';
const EXAMPLE_MOTIF_DB = 'Franco-Zorrilla_et_al_2014';

function SubmitPageContent() {
  const { t, locale } = useTranslation();
  const router = useRouter();
  const searchParams = useSearchParams();
  const MODES: AnalysisMode[] = ['promoters_pre', 'promoters', 'intervals'];
  const asked = searchParams.get('mode') as AnalysisMode | null;
  const urlMode = asked && MODES.includes(asked) ? asked : null;

  // Form state lives in the settings store (in-memory) so it survives
  // SPA navigation — leaving /submit and coming back used to clear
  // species / motif-DB / file picks because the page-level useState
  // unmounted with the route. Only `mode` reaches localStorage; the
  // rest stays in-memory.
  const { mode: storedMode, setMode, email, setEmail, filesByMode, pathsByMode, speciesByMode, paramsByMode, updateFilesForMode, updatePathsForMode, setSpeciesForMode, updateParamsForMode } =
    useSettingsStore();
  // The address decides from the first render, so the stored mode never flashes first.
  const mode = urlMode ?? storedMode;
  const { setLoading, addTask } = useTaskStore();

  // params live in the store so the user's per-mode tweaks (IC,
  // promoter_length, etc.) survive nav the same way species and
  // file picks do. Initial defaults live in lib/store.ts.
  const params = paramsByMode[mode];
  const setParams = (next: typeof params | ((prev: typeof params) => typeof params)) => {
    if (typeof next === 'function') {
      updateParamsForMode(mode, next(params));
    } else {
      updateParamsForMode(mode, next);
    }
  };

  type FileFieldType = 'genes' | 'fasta' | 'gff3' | 'meme';

  const files = filesByMode[mode];
  const uploadedPaths = pathsByMode[mode];
  const selectedSpecies = speciesByMode[mode];

  const updateFiles = (patch: Partial<typeof files>) => updateFilesForMode(mode, patch);
  const updatePaths = (patch: Partial<typeof uploadedPaths>) => updatePathsForMode(mode, patch);
  const setSelectedSpecies = (v: string) => setSpeciesForMode(mode, v);

  const [submitting, setSubmitting] = useState(false);
  const [indexingEntries, setIndexingEntries] = useState<IndexingEntry[]>([]);
  // Motif DB catalog (data/motifs/*.meme) — used for the multi-example
  // chip row on the meme upload slot in promoters mode. Empty until the
  // /api/indexing/motif-databases response lands.
  const [motifCatalog, setMotifCatalog] = useState<MotifDbCatalogEntry[]>([]);

  // Cluster-filter selection. `null` means no filter step needed —
  // either the gene list has no cluster column, or every detected
  // cluster is still active. A non-null array lists the cluster names
  // that should remain in the submission, and the submit handler
  // builds + uploads a filtered file at that point.
  const [activeClusters, setActiveClusters] = useState<string[] | null>(null);

  // Runtime estimate. Recomputed (debounced ~400 ms) whenever the inputs
  // that affect duration change — mode, uploaded file paths, premade
  // index pick. Backend reads the file paths to count motifs / genes /
  // fasta size; we only ship paths so the form stays cheap.
  const [estimate, setEstimate] = useState<EstimateResponse | null>(null);
  const [estimateLoading, setEstimateLoading] = useState(false);

  // Server-issued session_id + session_token pair. Replaces the
  // earlier client-side `pmet_<random>` generator. Required for
  // DELETE /upload (otherwise anyone who guesses or observes a
  // session_id can wipe its uploads) and used by /use-example so the
  // submit flow has one consistent server-issued session boundary. The
  // token stays in memory only — never localStorage — so closing the tab
  // invalidates it on the next visit.
  const [uploadSession, setUploadSession] = useState<{ id: string; token: string } | null>(null);
  const uploadSessionId = uploadSession?.id ?? '';
  const uploadSessionToken = uploadSession?.token ?? '';

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    // A busy server (429) or a dropped connection should not leave the page without a session.
    const ask = (attempt: number) =>
      fileApi
        .issueSession()
        .then((res) => {
          if (alive) setUploadSession({ id: res.session_id, token: res.session_token });
        })
        .catch((err) => {
          console.error('Failed to issue upload session', err);
          if (alive && attempt < 6) timer = setTimeout(() => ask(attempt + 1), 500 * 2 ** attempt);
        });
    ask(0);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, []);

  // Detail panel state — only used in promoters_pre. Species and motif-DB
  // details are fetched independently so the species block can render as
  // soon as a species is picked, without waiting for the motif database.
  const [detailOpen, setDetailOpen] = useState(false);
  const [speciesCache, setSpeciesCache] = useState<Record<string, IndexingSpeciesDetail>>({});
  const [motifDbCache, setMotifDbCache] = useState<Record<string, IndexingMotifDbDetail>>({});
  const [speciesLoading, setSpeciesLoading] = useState(false);
  const [motifDbLoading, setMotifDbLoading] = useState(false);

  const humanize = (s: string) => s.replace(/_/g, ' ');
  const speciesList = Array.from(new Set(indexingEntries.map((e) => e.species)));
  const motifDbOptions = indexingEntries.filter((e) => e.species === selectedSpecies);

  useEffect(() => {
    if (urlMode) setMode(urlMode);
  }, [urlMode, setMode]);

  // Populate the pre-computed database dropdown from whatever is actually
  // installed under data/precomputed_indexes/ on the server.
  useEffect(() => {
    if (mode !== 'promoters_pre') return;
    indexingApi
      .list()
      .then((res) => setIndexingEntries(res.entries))
      .catch((err) => console.error('Failed to load indexing list', err));
  }, [mode]);

  // Pull the motif-DB catalog once at mount. ~600-byte JSON, fine to
  // fetch even if the user never enters promoters mode; saves the
  // mode-toggle dance and the early-return guard.
  useEffect(() => {
    indexingApi
      .motifDatabases()
      .then((res) => setMotifCatalog(res.databases))
      .catch((err) => console.error('Failed to load motif-DB catalog', err));
  }, []);

  // Recompute the runtime estimate (debounced 400 ms) whenever any input
  // that affects duration changes — uploaded paths, premade index pick,
  // mode. Guarded: only fire when there's at least *something* to
  // estimate against, to avoid showing "5 – 10 seconds" before the user
  // has supplied any inputs.
  useEffect(() => {
    const hasInputs =
      (mode === 'promoters_pre' && (files.premade_index || uploadedPaths.genes)) ||
      (mode === 'intervals' && (uploadedPaths.fasta || uploadedPaths.meme)) ||
      (mode === 'promoters' && (uploadedPaths.fasta || uploadedPaths.meme));
    if (!hasInputs) {
      setEstimate(null);
      return;
    }

    setEstimateLoading(true);
    // Cancel an in-flight request when inputs change so a slow earlier
    // response can't overwrite a fresher one.
    const controller = new AbortController();
    const handle = setTimeout(() => {
      taskApi
        .estimate(
          {
            mode,
            genes_file: uploadedPaths.genes || undefined,
            fasta_file: uploadedPaths.fasta || undefined,
            meme_file: uploadedPaths.meme || undefined,
            premade_index: files.premade_index || undefined,
          },
          controller.signal
        )
        .then((r) => setEstimate(r))
        .catch((err) => {
          if (err?.name === 'AbortError') {
            // Superseded by a newer request; ignore silently.
            return;
          }
          console.error('estimate failed', err);
          setEstimate(null);
        })
        .finally(() => {
          if (!controller.signal.aborted) setEstimateLoading(false);
        });
    }, 400);

    return () => {
      clearTimeout(handle);
      controller.abort();
      setEstimateLoading(false);
    };
  }, [mode, uploadedPaths.genes, uploadedPaths.fasta, uploadedPaths.meme, files.premade_index]);

  // Lazy-fetch species and motif-db detail independently when the user
  // opens the panel. Each has its own cache so species info appears the
  // moment a species is picked, without waiting for the motif database.
  const selectedEntry = indexingEntries.find((e) => e.value === files.premade_index);
  const motifDbKey = selectedEntry ? `${selectedEntry.species}/${selectedEntry.motif_db}` : '';
  const currentSpecies = selectedSpecies ? speciesCache[selectedSpecies] : undefined;
  const currentMotifDb = motifDbKey ? motifDbCache[motifDbKey] : undefined;

  useEffect(() => {
    if (!detailOpen || !selectedSpecies || currentSpecies) return;
    setSpeciesLoading(true);
    indexingApi
      .speciesDetail(selectedSpecies)
      .then((d) => setSpeciesCache((prev) => ({ ...prev, [selectedSpecies]: d.species })))
      .catch((err) => console.error('Failed to load species detail', err))
      .finally(() => setSpeciesLoading(false));
  }, [detailOpen, selectedSpecies, currentSpecies]);

  useEffect(() => {
    if (!detailOpen || !selectedEntry || currentMotifDb) return;
    setMotifDbLoading(true);
    indexingApi
      .motifDbDetail(selectedEntry.species, selectedEntry.motif_db)
      .then((d) => setMotifDbCache((prev) => ({ ...prev, [motifDbKey]: d.motif_db })))
      .catch((err) => console.error('Failed to load motif_db detail', err))
      .finally(() => setMotifDbLoading(false));
  }, [detailOpen, motifDbKey, selectedEntry, currentMotifDb]);

  const handleFileUpload = async (file: File, fileType: FileFieldType, onProgress?: (pct: number) => void) => {
    if (!uploadSession) {
      const err = new Error(t('submit.toast.session_pending')) as Error & { userFacing?: boolean };
      err.userFacing = true;
      throw err;
    }
    try {
      const result = await fileApi.upload(file, fileType, uploadSessionId, uploadSessionToken, onProgress);
      updatePaths({ [fileType]: result.path });
      updateFiles({ [fileType]: file });
    } catch (error) {
      throw error;
    }
  };

  const isSessionUploadPath = (path: string) => {
    if (!uploadSessionId) return false;
    const parts = path.split('/').filter(Boolean);
    return (
      (parts.length >= 4 && parts[0] === 'results' && parts[1] === uploadSessionId && parts[2] === 'upload') ||
      (parts.length >= 5 && parts[0] === 'results' && parts[1] === 'app' && parts[2] === uploadSessionId && parts[3] === 'upload')
    );
  };

  const handleUseExample = async (fileType: FileFieldType) => {
    // Server-side fast path: backend returns the immutable data/ file
    // path directly, avoiding the 100+ MB browser ferry the legacy
    // fetch-then-reupload flow used to do for FASTA / GFF3. We do not
    // create upload/ symlinks or copies; the worker reads the app data
    // asset straight from the read-only data mount.
    // We construct a stub File for the UI (correct .name + .size) and
    // mark uploadedPaths so handleSubmit later sees the file is already
    // on the server and skips the upload branch.
    if (!uploadSession) {
      throw new Error('Upload session not ready yet — please retry in a moment.');
    }
    const result = await fileApi.useExample(uploadSessionId, mode, fileType, uploadSessionToken);
    const stub = markExample(new File([], result.filename));
    Object.defineProperty(stub, 'size', { value: result.size, configurable: true });
    updatePaths({ [fileType]: result.path });
    updateFiles({ [fileType]: stub });
  };

  const handleFileClear = async (fileType: FileFieldType) => {
    const path = uploadedPaths[fileType];
    if (path) {
      // Only delete files physically under this submit session's upload/
      // directory. "Use example" now points directly at immutable data/
      // assets, so clearing that UI state must not call DELETE /upload.
      try {
        if (isSessionUploadPath(path)) {
          await fileApi.deleteUpload(path, uploadSessionToken || undefined);
        }
      } finally {
        updatePaths({ [fileType]: '' });
        updateFiles({ [fileType]: null });
      }
    } else {
      updateFiles({ [fileType]: null });
    }
  };

  const handleParamChange = (newParams: Record<string, any>) => {
    setParams((prev) => ({ ...prev, ...newParams }));
  };

  const validateForm = (): boolean => {
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      toast.error(t('submit.toast.invalid_email'));
      return false;
    }

    if (!uploadedPaths.genes && !files.genes) {
      toast.error(t('submit.toast.upload_genes'));
      return false;
    }

    if (mode === 'promoters') {
      if (!uploadedPaths.fasta && !files.fasta) {
        toast.error(t('submit.toast.upload_genome'));
        return false;
      }
      if (!uploadedPaths.gff3 && !files.gff3) {
        toast.error(t('submit.toast.upload_annotation'));
        return false;
      }
      if (!uploadedPaths.meme && !files.meme) {
        toast.error(t('submit.toast.upload_motif'));
        return false;
      }
    }

    if (mode === 'intervals') {
      if (!uploadedPaths.fasta && !files.fasta) {
        toast.error(t('submit.toast.upload_genome'));
        return false;
      }
      if (!uploadedPaths.meme && !files.meme) {
        toast.error(t('submit.toast.upload_motif'));
        return false;
      }
    }

    if (mode === 'promoters_pre' && !files.premade_index) {
      toast.error(t('submit.toast.pick_db'));
      return false;
    }

    // Empty-file guard. The upload endpoint accepts zero-byte files
    // because the validation it does is purely on extension, but every
    // downstream tool (FIMO, pmetindex, pair_parallel, R heatmap) is
    // either going to crash on or silently produce garbage from an
    // empty input. Catch here so the user gets a clear toast instead
    // of a half-failed task in their inbox.
    const slotLabelKeys = {
      genes: 'task.file.genes',
      fasta: 'task.file.fasta',
      gff3: 'task.file.gff3',
      meme: 'task.file.meme',
    } as const;
    const emptySlot = (Object.keys(slotLabelKeys) as Array<keyof typeof slotLabelKeys>).find((s) => files[s] && files[s]!.size === 0);
    if (emptySlot) {
      toast.error(t('submit.toast.empty_file').replace('{slot}', t(slotLabelKeys[emptySlot])));
      return false;
    }

    // Cluster filter: zero active clusters means the filtered file
    // would contain no data rows — semantically equivalent to an
    // empty gene list. Block before we waste an upload + a task slot.
    if (activeClusters !== null && activeClusters.length === 0) {
      toast.error(t('submit.toast.no_cluster_active'));
      return false;
    }

    return true;
  };

  const handleSubmit = async () => {
    if (!validateForm()) return;
    // The form can technically be submitted before /issue-session
    // resolves (rare on a fast LAN, plausible on a slow link). Block
    // submission rather than silently fall back to a temp dir, which
    // would orphan the uploads from any session-bound delete/cleanup.
    if (!uploadSession) {
      toast.error(t('submit.toast.session_pending'));
      return;
    }

    setSubmitting(true);
    setLoading(true);

    try {
      // Upload files first
      let genesPath = uploadedPaths.genes;
      if (files.genes && !genesPath) {
        const result = await fileApi.upload(files.genes, 'genes', uploadSessionId, uploadSessionToken);
        genesPath = result.path;
      }

      // Cluster filter: when the user has deactivated some clusters,
      // build a filtered copy of the gene list client-side and upload
      // it under a sibling filename (`<base>.filtered.txt`). The
      // original stays in the upload dir for reproducibility / preview;
      // the task's genes_file points at the filtered copy.
      // `activeClusters === null` means "no filter needed" — either
      // single-column gene list or every cluster still active.
      if (files.genes && activeClusters !== null) {
        const text = await files.genes.text();
        const keep = new Set(activeClusters);
        const filteredText = text
          .split('\n')
          .filter((rawLine) => {
            const line = rawLine.replace(/\r$/, '');
            if (!line) return true; // preserve blank lines verbatim
            const parts = line.split(/\s+/).filter(Boolean);
            // Single-column rows wouldn't normally show up here (the
            // filter component reports null in that case), but if they
            // do, pass through — better than silently dropping data.
            if (parts.length < 2) return true;
            return keep.has(parts[0]);
          })
          .join('\n');
        const origName = files.genes.name;
        const dot = origName.lastIndexOf('.');
        const filteredName = dot > 0 ? `${origName.slice(0, dot)}.filtered${origName.slice(dot)}` : `${origName}.filtered`;
        const filteredFile = new File([filteredText], filteredName, {
          type: files.genes.type || 'text/plain',
        });
        const filteredUpload = await fileApi.upload(filteredFile, 'genes', uploadSessionId, uploadSessionToken);
        genesPath = filteredUpload.path;
      }

      let fastaPath = uploadedPaths.fasta;
      let gff3Path = uploadedPaths.gff3;
      let memePath = uploadedPaths.meme;

      if (mode !== 'promoters_pre') {
        if (files.fasta && !fastaPath) {
          const result = await fileApi.upload(files.fasta, 'fasta', uploadSessionId, uploadSessionToken);
          fastaPath = result.path;
        }
        if (files.gff3 && !gff3Path && mode === 'promoters') {
          const result = await fileApi.upload(files.gff3, 'gff3', uploadSessionId, uploadSessionToken);
          gff3Path = result.path;
        }
        if (files.meme && !memePath) {
          const result = await fileApi.upload(files.meme, 'meme', uploadSessionId, uploadSessionToken);
          memePath = result.path;
        }
      }

      // In promoters_pre, fixedParams represents what the index was built
      // with — override any stale values carried over from other modes so
      // the backend gets the real build-time settings.
      const selectedFixed = indexingEntries.find((e) => e.value === files.premade_index)?.fixed_params;
      const effectiveParams = mode === 'promoters_pre' && selectedFixed
        ? { ...params, ...(Object.fromEntries(
            Object.entries(selectedFixed).filter(([, value]) => value != null),
          ) as Partial<ModeParams>) }
        : params;

      // Create task. Reuse the upload session id so the run inherits the
      // same results/app/<id>/ root that already holds upload/.
      const taskData = {
        email,
        mode,
        task_id: uploadSessionId,
        session_token: uploadSessionToken,
        ...effectiveParams,
        genes_file: genesPath,
        fasta_file: fastaPath || undefined,
        gff3_file: gff3Path || undefined,
        meme_file: memePath || undefined,
        premade_index: files.premade_index || undefined,
      };

      const task = await taskApi.create(taskData);
      addTask(task);

      // Wipe form state for the next submission. Without this the
      // zustand store keeps the just-submitted files / species /
      // params in memory, so navigating back to /submit shows a
      // pre-populated form that no longer matches what the user
      // expects to be a fresh start.
      useSettingsStore.getState().resetSubmitForm();

      toast.success(t('submit.toast.success'));
      router.push(`/tasks/${task.task_id}`);
    } catch (error: any) {
      toast.error(errorDetail(error) ?? t('submit.toast.failed'));
      console.error(error);
    } finally {
      setSubmitting(false);
      setLoading(false);
    }
  };

  const modeLabels: Record<AnalysisMode, string> = {
    promoters_pre: t('submit.mode.promoters_pre'),
    promoters: t('submit.mode.promoters'),
    intervals: t('submit.mode.intervals'),
  };

  const submissionsPaused = useAdminStore((s) => s.submissionsPaused);

  // What this mode needs; the summary names the ones still missing.
  const required: [string, string | undefined][] = [
    ...(mode === 'promoters_pre'
      ? ([
          [t('submit.db.species'), humanize(selectedSpecies)],
          [t('submit.db.motif'), selectedEntry && humanize(selectedEntry.motif_db)],
        ] as [string, string | undefined][])
      : ([
          [t(mode === 'intervals' ? 'submit.upload.label.intervals_fa' : 'submit.upload.label.genome'), files.fasta?.name],
          ...(mode === 'promoters' ? [[t('submit.upload.label.annotation'), files.gff3?.name]] : []),
          [t('submit.upload.label.motif'), files.meme?.name],
        ] as [string, string | undefined][])),
    [t(mode === 'intervals' ? 'submit.upload.label.peaks' : 'submit.upload.label.gene_list'), files.genes?.name],
    [t('submit.email.label').replace(/\s*\*$/, ''), email.trim()],
  ];
  const missing = required.filter(([, value]) => !value).map(([label]) => label);
  const [exampleSignal, setExampleSignal] = useState(0);

  // One button for the whole form. It fills every empty input with the example (on the built-in
  // species tab that includes the species and motif database), and once nothing is left to fill
  // it turns into "remove example", which takes out the example inputs and keeps the user's own.
  const slots: FileFieldType[] =
    mode === 'promoters' ? ['fasta', 'gff3', 'meme', 'genes'] : mode === 'intervals' ? ['fasta', 'meme', 'genes'] : ['genes'];
  const exampleIndex = indexingEntries.find((e) => e.species === EXAMPLE_SPECIES && e.motif_db === EXAMPLE_MOTIF_DB);
  const indexIsExample = mode === 'promoters_pre' && !!exampleIndex && files.premade_index === exampleIndex.value;
  const somethingEmpty = slots.some((f) => !files[f]) || (mode === 'promoters_pre' && !files.premade_index);
  const usesExample = slots.some((f) => isExample(files[f])) || indexIsExample;
  const useExamples = () => {
    if (mode === 'promoters_pre' && !files.premade_index && exampleIndex) {
      setSelectedSpecies(EXAMPLE_SPECIES);
      updateFiles({ premade_index: exampleIndex.value });
    }
    setExampleSignal((n) => n + 1);
  };
  const removeExamples = async () => {
    if (indexIsExample) {
      setSelectedSpecies('');
      updateFiles({ premade_index: '' });
    }
    await Promise.all(slots.filter((f) => isExample(files[f])).map((f) => handleFileClear(f)));
  };

  return (
    <div>
      <header className="mb-8">
        <h1 className="page-title">{t('submit.title')}</h1>
        <p className="mt-2 max-w-3xl text-slate-600">{t(`submit.mode.${mode}.subtitle` as TranslationKey)}</p>
        <details className="group mt-2 max-w-3xl">
          <summary className="cursor-pointer select-none text-xs font-medium text-slate-600 hover:text-slate-900">
            <span className="group-open:hidden">{t('submit.mode.show_details')}</span>
            <span className="hidden group-open:inline">{t('submit.mode.hide_details')}</span>
          </summary>
          <p className="mt-2 text-sm leading-relaxed">{t(`submit.mode.${mode}.details` as TranslationKey)}</p>
        </details>
      </header>

      {submissionsPaused && (
        <div className="mb-6 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <div className="font-medium">{t('submit.paused.title')}</div>
          <div className="mt-1 text-amber-800">{t('submit.paused.body')}</div>
        </div>
      )}

      <div className="grid items-start gap-8 lg:grid-cols-12">
        <div className="space-y-5 lg:col-span-8">
          <div className="grid grid-cols-3 gap-1 rounded-lg border border-hairline bg-surface p-1.5">
            {MODES.map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                onClick={() => {
                  setMode(m);
                  router.replace(`/submit?mode=${m}`, { scroll: false });
                }}
                className={`rounded px-2 py-2 text-sm font-medium leading-snug transition-colors ${
                  mode === m ? 'bg-primary-700 text-on-primary' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {modeLabels[m]}
              </button>
            ))}
          </div>

          <div className="card relative space-y-7">
            {somethingEmpty ? (
              <button type="button" onClick={useExamples} className="btn-secondary absolute right-5 top-5 px-3 py-1.5 text-xs md:right-6 md:top-6">
                {t('submit.files.use_all')}
              </button>
            ) : (
              usesExample && (
                <button
                  type="button"
                  onClick={removeExamples}
                  // Quieter than "use all examples", and red only on hover: it takes things out, but nothing of the user's.
                  className="absolute right-5 top-5 inline-flex items-center gap-1.5 rounded-md border border-dashed border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:border-red-300 hover:bg-red-50 hover:text-red-700 md:right-6 md:top-6"
                >
                  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" className="stroke-current" strokeWidth="1.6" strokeLinecap="round">
                    <path d="M1.5 1.5l7 7M8.5 1.5l-7 7" />
                  </svg>
                  {t('submit.files.remove_all')}
                </button>
              )
            )}
      {/* Pre-computed Selection */}
      {mode === 'promoters_pre' && (
        <div>
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <label htmlFor="species" className="label">{t('submit.db.species')}</label>
              <select
                id="species"
                className="select-field"
                value={selectedSpecies}
                onChange={(e) => {
                  setSelectedSpecies(e.target.value);
                  updateFiles({ premade_index: '' });
                }}
              >
                <option value="">{t('submit.db.species.placeholder')}</option>
                {speciesList.map((sp) => (
                  <option key={sp} value={sp}>
                    {humanize(sp)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="motif-db" className="label">{t('submit.db.motif')}</label>
              <select id="motif-db" className="select-field" value={files.premade_index} onChange={(e) => updateFiles({ premade_index: e.target.value })} disabled={!selectedSpecies}>
                <option value="">{selectedSpecies ? t('submit.db.motif.placeholder') : t('submit.db.motif.placeholder_pick_species')}</option>
                {motifDbOptions.map((entry) => (
                  <option key={entry.value} value={entry.value}>
                    {humanize(entry.motif_db)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {indexingEntries.length === 0 && (
            <p className="mt-2 text-sm text-slate-500">
              {t('submit.db.empty.before')}
              <code className="mx-1 px-1 bg-slate-100 rounded">make fetch-data</code>
              {t('submit.db.empty.after')} <code className="px-1 bg-slate-100 rounded">data/precomputed_indexes/</code>.
            </p>
          )}

          {/* Expandable detail panel — appears after a species is picked. */}
          {selectedSpecies && (
            <>
              <div className={`overflow-hidden transition-[max-height] duration-300 ease-out ${detailOpen ? 'max-h-[1200px]' : 'max-h-0'}`}>
                <div className="mt-4 pt-4 border-t border-slate-200 grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Species block */}
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-4">
                    <h4 className="text-xs font-semibold tracking-wide text-slate-500 uppercase mb-2">{t('submit.db.detail.species')}</h4>
                    <div className="text-primary-700 font-medium mb-3">{currentSpecies?.humanized ?? humanize(selectedSpecies)}</div>
                    {currentSpecies?.description && <p className="text-sm text-slate-600 mb-3 leading-relaxed">{currentSpecies.description}</p>}
                    {currentSpecies?.genome_name && (
                      <div className="text-sm mb-1">
                        <span className="text-slate-500">{t('submit.db.detail.genome')} </span>
                        {currentSpecies.genome_link ? (
                          <a href={currentSpecies.genome_link} target="_blank" rel="noopener noreferrer" className="text-primary-700 hover:underline break-all">
                            {currentSpecies.genome_name}
                          </a>
                        ) : (
                          <span className="text-slate-700">{currentSpecies.genome_name}</span>
                        )}
                      </div>
                    )}
                    {currentSpecies?.annotation_name && (
                      <div className="text-sm mb-3">
                        <span className="text-slate-500">{t('submit.db.detail.annotation')} </span>
                        {currentSpecies.annotation_link ? (
                          <a href={currentSpecies.annotation_link} target="_blank" rel="noopener noreferrer" className="text-primary-700 hover:underline break-all">
                            {currentSpecies.annotation_name}
                          </a>
                        ) : (
                          <span className="text-slate-700">{currentSpecies.annotation_name}</span>
                        )}
                      </div>
                    )}
                    {currentSpecies && (
                      <div className="text-sm">
                        <div className="text-slate-500 mb-1">{t('submit.db.detail.genes')}</div>
                        <ul className="list-disc list-inside text-slate-700 mb-1 ml-1">
                          {currentSpecies.gene_sample.map((g) => (
                            <li key={g}>{g}</li>
                          ))}
                          {currentSpecies.gene_count > currentSpecies.gene_sample.length && <li className="list-none text-slate-500">…</li>}
                        </ul>
                        <div className="text-emerald-700 font-medium">
                          {t('submit.db.detail.total')} {currentSpecies.gene_count.toLocaleString()}
                        </div>
                      </div>
                    )}
                    {!currentSpecies && speciesLoading && <div className="text-sm text-slate-500">{t('submit.db.detail.loading')}</div>}
                  </div>

                  {/* Motif DB block */}
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-4">
                    <h4 className="text-xs font-semibold tracking-wide text-slate-500 uppercase mb-2">{t('submit.db.detail.motif')}</h4>
                    {!files.premade_index ? (
                      <p className="text-sm text-slate-500 italic">{t('submit.db.detail.pick_motif')}</p>
                    ) : (
                      <>
                        <div className="mb-3">
                          {currentMotifDb?.source_link ? (
                            <a href={currentMotifDb.source_link} target="_blank" rel="noopener noreferrer" className="text-primary-700 font-medium hover:underline">
                              {currentMotifDb.humanized}
                            </a>
                          ) : (
                            <span className="text-primary-700 font-medium">{currentMotifDb?.humanized ?? humanize(selectedEntry?.motif_db ?? '')}</span>
                          )}
                        </div>
                        {currentMotifDb && (
                          <div className="text-sm">
                            <div className="text-slate-500 mb-1">{t('submit.db.detail.motifs')}</div>
                            <ul className="list-disc list-inside text-slate-700 mb-1 ml-1">
                              {currentMotifDb.motif_sample.map((m) => (
                                <li key={m}>{m}</li>
                              ))}
                              {currentMotifDb.motif_count > currentMotifDb.motif_sample.length && <li className="list-none text-slate-500">…</li>}
                            </ul>
                            <div className="text-emerald-700 font-medium">
                              {t('submit.db.detail.total')} {currentMotifDb.motif_count.toLocaleString()}
                            </div>
                          </div>
                        )}
                        {!currentMotifDb && motifDbLoading && <div className="text-sm text-slate-500">{t('submit.db.detail.loading')}</div>}
                      </>
                    )}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setDetailOpen((v) => !v)}
                aria-expanded={detailOpen}
                className="mt-3 w-full flex items-center justify-center gap-2 py-2 border-t border-slate-200 text-sm text-primary-700 hover:text-primary-800 hover:bg-slate-50 transition-colors"
              >
                <span>{detailOpen ? t('submit.db.detail.hide') : t('submit.db.detail.show')}</span>
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className={`transition-transform duration-200 ${detailOpen ? 'rotate-180' : ''}`}
                >
                  <polyline points="6 9 12 15 18 9" />
                </svg>
              </button>
            </>
          )}
        </div>
      )}

      {/* File Uploads */}
      <div>
        <div className="mb-5 flex items-center justify-between gap-4 border-b border-hairline pb-3">
          <h2 className="text-sm font-semibold text-slate-900">{t('submit.files.heading')}</h2>
        </div>
        <div className="space-y-5">
          {(mode === 'promoters' || mode === 'intervals') && (
            <FileUpload
              label={mode === 'intervals' ? t('submit.upload.label.intervals_fa') : t('submit.upload.label.genome')}
              accept=".fasta,.fa,.fasta.gz,.fa.gz"
              onUpload={(file, p) => handleFileUpload(file, 'fasta', p)}
              onClear={() => handleFileClear('fasta')}
              // An example goes with "remove examples" at the top.
              removable={!isExample(files.fasta)}
              currentFile={files.fasta?.name}
              currentFileSize={files.fasta?.size}
              required
              onUseExample={() => handleUseExample('fasta')}
              previewTitle={t('submit.preview.fasta_title')}
              previewNote={t('submit.preview.fasta_note')}
              previewContent={EXAMPLE_FASTA}
              previewSourceUrl={apiUrl.demoPreview(mode, 'fasta')}
              sizeLimitText={t('submit.upload.limit.genome')}
              exampleSignal={exampleSignal}
            />
          )}

          {mode === 'promoters' && (
            <FileUpload
              label={t('submit.upload.label.annotation')}
              accept=".gff3,.gff,.gtf,.gff3.gz,.gff.gz,.gtf.gz"
              onUpload={(file, p) => handleFileUpload(file, 'gff3', p)}
              onClear={() => handleFileClear('gff3')}
              // An example goes with "remove examples" at the top.
              removable={!isExample(files.gff3)}
              currentFile={files.gff3?.name}
              currentFileSize={files.gff3?.size}
              required
              onUseExample={() => handleUseExample('gff3')}
              previewTitle={t('submit.preview.gff3_title')}
              previewNote={t('submit.preview.gff3_note')}
              previewContent={EXAMPLE_GFF3}
              previewSourceUrl={apiUrl.demoPreview('promoters', 'gff3')}
              sizeLimitText={t('submit.upload.limit.genome')}
              exampleSignal={exampleSignal}
            />
          )}

          {(mode === 'promoters' || mode === 'intervals') &&
            (() => {
              // Source-of-truth for which motif sources this slot offers.
              // Promoters mode shows the multi-DB chip row (catalog files);
              // intervals mode keeps the single demo motif. Both share the
              // same preview endpoint shape.
              const memeSource =
                mode === 'promoters'
                  ? {
                      examples: motifCatalog
                        .filter((db) => db.local_file)
                        .map((db) => ({
                          label: db.humanized,
                          url: apiUrl.motifDatabaseFile(db.name),
                          filename: db.local_file!.filename,
                        })),
                    }
                  : {
                      onUseExample: () => handleUseExample('meme'),
                    };
              return (
                <FileUpload
                  label={t('submit.upload.label.motif')}
                  accept=".meme"
                  onUpload={(file, p) => handleFileUpload(file, 'meme', p)}
                  onClear={() => handleFileClear('meme')}
                  // An example goes with "remove examples" at the top.
                  removable={!isExample(files.meme)}
                  currentFile={files.meme?.name}
                  currentFileSize={files.meme?.size}
                  required
                  {...memeSource}
                  previewTitle={t('submit.preview.meme_title')}
                  previewNote={t('submit.preview.meme_note')}
                  previewContent={EXAMPLE_MEME}
                  previewSourceUrl={apiUrl.demoPreview(mode, 'meme')}
                  sizeLimitText={t('submit.upload.limit.small')}
              exampleSignal={exampleSignal}
                />
              );
            })()}

          <div>
            <FileUpload
              label={mode === 'intervals' ? t('submit.upload.label.peaks') : t('submit.upload.label.gene_list')}
              accept=".txt,.tsv"
              onUpload={(file, p) => handleFileUpload(file, 'genes', p)}
              onClear={() => handleFileClear('genes')}
              // An example goes with "remove examples" at the top.
              removable={!isExample(files.genes)}
              currentFile={files.genes?.name}
              currentFileSize={files.genes?.size}
              helpText={t(mode === 'intervals' ? 'submit.upload.help.peaks' : 'submit.upload.help.gene_list')}
              required
              demoUrl={apiUrl.demoFile(mode, 'genes')}
              demoFilename={mode === 'intervals' ? 'peaks.txt' : 'immune_response.txt'}
              previewTitle={t(mode === 'intervals' ? 'submit.preview.peaks_title' : 'submit.preview.gene_list_title')}
              previewNote={t(mode === 'intervals' ? 'submit.preview.peaks_note' : 'submit.preview.gene_list_note')}
              previewContent={mode === 'intervals' ? EXAMPLE_PEAK_LIST : EXAMPLE_GENE_LIST}
              previewSourceUrl={apiUrl.demoPreview(mode, 'genes')}
              sizeLimitText={t('submit.upload.limit.small')}
              exampleSignal={exampleSignal}
            />
            {/* Cluster filter renders only when the uploaded gene list
                has a 2-column <cluster>\t<gene> shape. The component
                itself decides; pass it the File object and listen for
                the resolved active-set. Intervals mode also flows
                through here — peaks files use the same shape so the
                filter applies uniformly. */}
            <GeneClusterFilter file={files.genes ?? null} onSelectionChange={setActiveClusters} />
          </div>
        </div>
        {mode !== 'promoters_pre' && (
        <div className="mt-4 text-xs text-slate-500">
          {UPLOAD_LIMITS && mode === 'promoters' && <p>{t('submit.upload.size_hint')}</p>}
          <details className="mt-1 group">
            <summary className="cursor-pointer select-none text-xs font-medium text-slate-500 hover:text-slate-700">
              <span className="group-open:hidden">{t('submit.upload.cli_show')}</span>
              <span className="hidden group-open:inline">{t('submit.upload.cli_hide')}</span>
            </summary>
            <div className="mt-2 rounded-md border border-slate-200 bg-slate-50 p-3 leading-relaxed text-slate-700 space-y-2">
              <p>{t('submit.upload.cli_intro')}</p>
              {mode === 'promoters' && (
              <div>
                <p className="font-medium">{t('submit.upload.cli_promoter_label')}</p>
                <pre className="mt-1 overflow-x-auto rounded bg-[#0d1117] p-3 text-xs leading-snug text-[#e6edf3]">
                  <code>{`./pmet promoter \\
    -s my_genome.fa \\
    -a my_annot.gff3 \\
    -m my_motifs.meme \\
    -g my_clusters.txt \\
    -o results/cli/myrun`}</code>
                </pre>
              </div>
              )}
              {mode === 'intervals' && (
              <div>
                <p className="font-medium">{t('submit.upload.cli_intervals_label')}</p>
                <pre className="mt-1 overflow-x-auto rounded bg-[#0d1117] p-3 text-xs leading-snug text-[#e6edf3]">
                  <code>{`./pmet intervals \\
    -s my_intervals.fa \\
    -m my_motifs.meme \\
    -g my_peaks.txt \\
    -o results/cli/myrun`}</code>
                </pre>
              </div>
              )}
            </div>
          </details>
        </div>
        )}
      </div>

      <div>
        <label htmlFor="email" className="label">{t('submit.email.label')}</label>
        <input id="email" type="email" className="input-field" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t('submit.email.placeholder')} />
        <p className="mt-1.5 text-xs text-slate-600">{t('submit.email.help')}</p>
      </div>

      <details>
        <summary className="cursor-pointer text-sm font-medium text-slate-900 hover:text-primary-700">{t('params.heading')}</summary>
        {mode === 'promoters_pre' && <p className="mt-2 text-xs text-slate-600">{t('params.fixed')}</p>}
        <div className="mt-4">
          <ParameterPanel mode={mode} params={params} onChange={handleParamChange} fixedParams={selectedEntry?.fixed_params} />
        </div>
      </details>
          </div>
        </div>

        <aside className="card lg:sticky lg:top-20 lg:col-span-4">
          <h2 className="text-lg font-bold">{t('submit.summary')}</h2>
          <dl className="mt-5 space-y-3.5 text-sm">
            <div className="flex justify-between gap-6">
              <dt className="shrink-0 text-slate-600">{t('submit.mode.heading')}</dt>
              <dd className="text-right font-medium text-slate-900">{modeLabels[mode]}</dd>
            </div>
            {(estimate || estimateLoading) && (
              <div className="flex justify-between gap-6 border-t border-hairline pt-3.5">
                <dt className="shrink-0 text-slate-600">{t('submit.estimate.label')}</dt>
                <dd className="text-right">
                  {estimate ? (
                    <>
                      <span className="font-medium text-slate-900">{formatRuntimeRange(estimate.lower_seconds, estimate.upper_seconds, t)}</span>
                      <span className="mt-0.5 block text-xs text-slate-600">{t('submit.estimate.note')}</span>
                    </>
                  ) : (
                    t('submit.estimate.loading')
                  )}
                </dd>
              </div>
            )}
          </dl>
          {missing.length > 0 && (
            <p className="mt-6 text-sm leading-relaxed text-slate-600">
              {t('submit.missing')} <span className="text-slate-900">{missing.join(locale === 'zh' ? '、' : ', ')}</span>
            </p>
          )}
          <button onClick={handleSubmit} disabled={submitting || submissionsPaused} className={`btn-primary w-full py-3 ${missing.length > 0 ? 'mt-3' : 'mt-6'}`}>
            {submissionsPaused ? t('submit.paused.button') : submitting ? t('submit.button.submitting') : t('submit.button.submit')}
          </button>
        </aside>
      </div>
    </div>
  );
}

function SubmitFallback() {
  const { t } = useTranslation();
  return <div className="text-center py-12">{t('submit.suspense.loading')}</div>;
}

export default function SubmitPage() {
  return (
    <Suspense fallback={<SubmitFallback />}>
      <SubmitPageContent />
    </Suspense>
  );
}
