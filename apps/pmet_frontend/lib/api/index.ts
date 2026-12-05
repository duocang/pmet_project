// The only way pages talk to the backend. Types come from ./schema.d.ts,
// generated from the backend (`make api-types`). See docs/api-contract.md.
export { ApiError, API_URL, errorDetail, UPLOAD_LIMITS } from './client';
export { apiUrl } from './urls';
export { taskApi } from './tasks';
export { resultsApi } from './results';
export { indexingApi } from './indexing';
export { fileApi } from './files';
export { adminApi } from './admin';
export type {
  AdminAuditRecord, AdminRuntimeStats, AdminSettings, AdminStatsResponse, AdminTopError,
  AdminTrendPoint, CleanupReport, FilePreview, GenomeCatalogEntry, HealthCheck,
  IndexingEntry, IndexingFixedParams, IndexingMotifDbDetail, IndexingSpeciesDetail,
  IssueSessionResponse, MotifDbCatalogEntry,
} from '../types';
