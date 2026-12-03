// Names the UI uses for backend shapes. Nothing here is written by hand:
// change the Pydantic model and run `make api-types`.
import type { components } from './api/schema';

type Schema = components['schemas'];

export type TaskMode = Schema['TaskMode'];
export type AnalysisMode = TaskMode;
export type TaskStatus = Schema['TaskStatus'];
export type TaskCreate = Schema['TaskCreate'];
export type TaskResponse = Schema['TaskResponse'];
export type TaskStage = Schema['TaskStage'];
export type TaskListResponse = Schema['TaskListResponse'];
export type TaskProgress = Schema['TaskProgressResponse'];
export type EstimatePayload = Schema['EstimatePayload'];
export type EstimateResponse = Schema['EstimateResponse'];
export type UploadResponse = Schema['UploadResponse'];
export type IssueSessionResponse = Schema['UploadSessionResponse'];
export type FilePreview = Schema['FilePreviewResponse'];

export type IndexingEntry = Schema['IndexingEntry'];
export type IndexingFixedParams = Schema['IndexingFixedParams'];
export type IndexingSpeciesDetail = Schema['SpeciesDetail'];
export type IndexingMotifDbDetail = Schema['MotifDbDetail'];
export type GenomeCatalogEntry = Schema['GenomeCatalogEntry'];
export type MotifDbCatalogEntry = Schema['MotifDbCatalogEntry'];

export type AdminSettings = Schema['AdminSettingsResponse'];
export type AdminStatsResponse = Schema['AdminStatsResponse'];
export type AdminTrendPoint = Schema['TrendPoint'];
export type AdminRuntimeStats = Schema['RuntimeStats'];
export type AdminTopError = Schema['TopError'];
export type AdminAuditRecord = Schema['AuditRecord'];
export type HealthCheck = Schema['HealthCheck'];
export type CleanupReport = Schema['CleanupReport'];
