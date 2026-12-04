// A failed call must expose the server's own message separately from the
// generic fallback, so pages can show translated text when there is none.
// Run: cd apps/pmet_frontend && npm run test:unit

import assert from 'node:assert';
import { ApiError, errorDetail, toApiError } from '../lib/api/client';

const fromApi = toApiError(422, { detail: 'fimo_threshold: too large' });
assert.strictEqual(errorDetail(fromApi), 'fimo_threshold: too large');
assert.strictEqual(fromApi.message, 'fimo_threshold: too large');
console.log('  ok   server detail is surfaced');

const fromProxy = toApiError(502, '<html>Bad Gateway</html>');
assert.strictEqual(errorDetail(fromProxy), undefined);
assert.strictEqual(fromProxy.status, 502);
assert.ok(fromProxy instanceof ApiError);
console.log('  ok   a proxy error page has no detail, so callers use their own text');

assert.strictEqual(errorDetail(new TypeError('Failed to fetch')), undefined);
console.log('  ok   network errors have no detail');

console.log('\n[api_error] 3 passed, 0 failed');
