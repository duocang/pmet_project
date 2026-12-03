from typing import Any, Literal, Optional

from pydantic import BaseModel, ConfigDict

from .base import ResponseModel


class AdminMeResponse(ResponseModel):
    is_admin: bool
    submissions_paused: bool


class AdminSettingsResponse(ResponseModel):
    notify_on_submit: bool
    notify_user_on_start: bool
    submissions_paused: bool
    admin_notify_email: str
    minhash_threshold: Optional[int] = None
    result_retention_days: Optional[int] = None


class AuditRecord(BaseModel):
    model_config = ConfigDict(extra="allow")

    ts: str
    category: str
    action: str
    ok: bool
    ip: Optional[str] = None
    target: Optional[str] = None
    detail: Any = None


class AuditResponse(BaseModel):
    records: list[AuditRecord]


class HealthCheck(ResponseModel):
    name: str
    status: Literal["ok", "warn", "fail"]
    detail: dict[str, Any]


class HealthResponse(ResponseModel):
    checks: list[HealthCheck]


class CleanupPreviewResponse(ResponseModel):
    retention_days: int
    eligible: int


class CleanupReport(BaseModel):
    retention_days: int
    removed_dirs: int
    removed_zips: int
    removed_metas: int
    errors: list[str]
    skipped: Optional[bool] = None
    reason: Optional[str] = None
    dry_run: Optional[bool] = None
    candidates: Optional[int] = None


class RotateTokenResponse(ResponseModel):
    token: str


class TaskDebugResponse(ResponseModel):
    task_id: str
    meta: dict[str, Any]
    stderr_tail: Optional[list[str]] = None


class TaskNoteResponse(ResponseModel):
    task_id: str
    admin_note: Optional[str] = None


class TaskRerunResponse(ResponseModel):
    task_id: str
    rerun_of: str
