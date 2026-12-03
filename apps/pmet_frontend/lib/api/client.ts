import createClient from 'openapi-fetch';
import type { paths } from './schema';

// Empty string = same-origin: nginx proxies /api/* to the backend. For
// `next dev` on :3000, set NEXT_PUBLIC_API_URL=http://localhost:8000 and
// start the API with PMET_CORS_ORIGINS=http://localhost:3000.
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? '';

/** Every failed API call rejects with this. `message` is the server's
 *  `detail` string and is safe to show to the user. */
export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

export function toApiError(status: number, body: unknown): ApiError {
  const detail = (body as { detail?: unknown } | null | undefined)?.detail;
  return new ApiError(status, typeof detail === 'string' ? detail : `Request failed (${status})`);
}

// credentials: the admin session is an httpOnly cookie.
export const client = createClient<paths>({ baseUrl: API_URL, credentials: 'include' });

export async function unwrap<T>(
  request: Promise<{ data?: T; error?: unknown; response: Response }>,
): Promise<T> {
  const { data, error, response } = await request;
  if (!response.ok) throw toApiError(response.status, error);
  return data as T;
}
