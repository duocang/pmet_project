'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ApiError, adminApi } from '@/lib/api';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { useTranslation } from '@/lib/i18n';
import { useAdminStore } from '@/lib/adminStore';

export default function AdminLoginPage() {
  return (
    <Suspense fallback={null}>
      <AdminLoginPageInner />
    </Suspense>
  );
}

function AdminLoginPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { t } = useTranslation();
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  // While locked out, the time the server allows the next try, and a ticking clock for the countdown.
  const [lockedUntil, setLockedUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const locked = lockedUntil > now;
  useEffect(() => {
    if (!lockedUntil) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [lockedUntil]);

  // Whitelist `next` to internal absolute paths only. Without this
  // guard `?next=//evil.com` (or `next=https://evil.com`) made
  // router.push send a freshly-authenticated admin off-site,
  // a textbook phishing primitive.
  const rawNext = searchParams.get('next');
  const next =
    rawNext &&
    rawNext.startsWith('/') &&
    !rawNext.startsWith('//') &&
    !rawNext.startsWith('/\\')
      ? rawNext
      : '/admin/settings';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await adminApi.login(token.trim());
      // AdminInitializer only fires on root-layout mount, so the
      // useAdminStore still says isAdmin=false at this point. Push the
      // truth in before navigating, otherwise /admin's auth guard sees
      // stale state and bounces us back to /admin/login.
      const paused = useAdminStore.getState().submissionsPaused;
      useAdminStore.getState().setStatus(true, paused);
      router.push(next);
    } catch (e: any) {
      const status = e instanceof ApiError ? e.status : undefined;
      if (status === 401) setErr(t('admin.login.error_invalid'));
      else if (status === 503) setErr(t('admin.login.error_disabled'));
      else if (status === 429) {
        setErr(null);
        setNow(Date.now());
        setLockedUntil(Date.now() + ((e as ApiError).retryAfter ?? 15 * 60) * 1000);
      }
      else setErr(e?.message ?? 'Failed');
    } finally {
      setBusy(false);
    }
  };

  const left = Math.max(0, Math.ceil((lockedUntil - now) / 1000));
  const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;

  return (
    <div className="mx-auto flex min-h-[70vh] max-w-sm flex-col justify-center py-12">
      <p className="mb-6 text-center">
        <span className="text-2xl font-extrabold tracking-tight text-slate-900">PMET</span>
        <span className="mono ml-2 rounded border border-hairline px-1.5 py-0.5 align-middle text-[11px] uppercase tracking-wider text-slate-500">admin</span>
      </p>
      <div className="card">
        <h1 className="text-xl font-bold">{t('admin.login.title')}</h1>
        <p className="mt-1.5 text-sm text-slate-600">{t('admin.login.subtitle')}</p>
        <form onSubmit={submit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="admin-token" className="label">{t('admin.login.token')}</label>
            <div className="relative">
              <input
                id="admin-token"
                type={shown ? 'text' : 'password'}
                autoFocus
                autoComplete="current-password"
                spellCheck={false}
                value={token}
                onChange={(e) => setToken(e.target.value)}
                className="input-field mono pr-16"
                placeholder={t('admin.login.placeholder')}
              />
              <button
                type="button"
                onClick={() => setShown((v) => !v)}
                aria-pressed={shown}
                className="absolute inset-y-0 right-0 px-3 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                {t(shown ? 'admin.login.hide' : 'admin.login.show')}
              </button>
            </div>
          </div>
          {locked ? (
            <p role="alert" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
              {t('admin.login.locked').replace('{t}', clock)}
            </p>
          ) : (
            err && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>
          )}
          <button
            type="submit"
            disabled={busy || locked || !token.trim()}
            className="btn-primary w-full py-2.5 disabled:bg-slate-200 disabled:text-slate-500 disabled:opacity-100"
          >
            {busy ? t('admin.login.busy') : t('admin.login.submit')}
          </button>
        </form>
      </div>
      <p className="mt-6 text-center text-sm">
        <Link href="/" className="text-slate-600 hover:text-slate-900">← {t('admin.login.home')}</Link>
      </p>
    </div>
  );
}
