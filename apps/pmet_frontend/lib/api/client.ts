import createClient from 'openapi-fetch';
import type { paths } from './schema';

// Empty string = same-origin: nginx proxies /api/* to the backend. For
// `next dev` on :3000, set NEXT_PUBLIC_API_URL=http://localhost:8000 and
// start the API with PMET_CORS_ORIGINS=http://localhost:3000.
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? '';

/** False in `./pmet web`, which accepts files of any size. */
export const UPLOAD_LIMITS = process.env.NEXT_PUBLIC_UPLOAD_LIMITS !== 'off';

/** Every failed API call rejects with this. `message` is the server's
 *  `detail` string and is safe to show to the user. */
export class ApiError extends Error {
  /** The server's own explanation; absent when the body carried none
   *  (an HTML error page from the proxy, say). */
  constructor(readonly status: number, readonly detail?: string, readonly retryAfter?: number) {
    super(detail ?? `Request failed (${status})`);
    this.name = 'ApiError';
  }
}

/** `retryAfter` is the server's Retry-After header in seconds, when it sent one. */
export function toApiError(status: number, body: unknown, retryAfter?: number): ApiError {
  const detail = (body as { detail?: unknown } | null | undefined)?.detail;
  return new ApiError(status, typeof detail === 'string' ? detail : undefined, retryAfter);
}

/** Pages fall back to their own translated text when this is undefined. */
export function errorDetail(error: unknown): string | undefined {
  return error instanceof ApiError ? error.detail : undefined;
}

// credentials: the admin session is an httpOnly cookie.
export const client = createClient<paths>({ baseUrl: API_URL, credentials: 'include' });

export async function unwrap<T>(
  request: Promise<{ data?: T; error?: unknown; response: Response }>,
): Promise<T> {
  const { data, error, response } = await request;
  if (!response.ok) {
    const wait = Number(response.headers.get('retry-after'));
    throw toApiError(response.status, error, wait > 0 ? wait : undefined);
  }
  return data as T;
}
