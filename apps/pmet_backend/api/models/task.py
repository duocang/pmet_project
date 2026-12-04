from datetime import datetime
from enum import Enum
from typing import Literal, Optional
from pydantic import BaseModel, EmailStr, Field, model_validator

from .base import ResponseModel


class TaskMode(str, Enum):
    PROMOTERS_PRE = "promoters_pre"
    PROMOTERS = "promoters"
    INTERVALS = "intervals"


class TaskStatus(str, Enum):
    PENDING = "pending"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"


# Input files each mode's workflow reads (see services/executor.py).
_REQUIRED_FILES = {
    TaskMode.PROMOTERS_PRE: ("genes_file", "premade_index"),
    TaskMode.PROMOTERS: ("genes_file", "fasta_file", "gff3_file", "meme_file"),
    TaskMode.INTERVALS: ("genes_file", "fasta_file", "meme_file"),
}


class TaskCreate(BaseModel):
    email: EmailStr
    mode: TaskMode
    # Server-issued upload-session id used as both the upload root and task id.
    # POST /api/tasks requires the matching session_token; keeping both fields
    # optional at the model layer lets the route return a clearer 400/401 than
    # Pydantic's generic 422 for legacy callers.
    task_id: Optional[str] = None
    session_token: Optional[str] = None

    # Common parameters
    ic_threshold: int = Field(default=4, ge=2, le=32)
    max_match: int = Field(default=5, ge=2, le=20)
    # The scripts accept any positive value; the upper bounds only stop
    # absurd input, well above what the submit form offers.
    promoter_num: int = Field(default=5000, ge=1, le=1_000_000)
    # A p-value cutoff.
    fimo_threshold: float = Field(default=0.05, gt=0, le=1)

    # promoters mode specific
    promoter_length: int = Field(default=1000, ge=1, le=100_000)
    utr5: Literal["Yes", "No"] = "Yes"
    promoters_overlap: Literal["NoOverlap", "AllowOverlap"] = "NoOverlap"

    # File paths (relative to result dir)
    genes_file: str
    fasta_file: Optional[str] = None
    gff3_file: Optional[str] = None
    meme_file: Optional[str] = None
    premade_index: Optional[str] = None

    @model_validator(mode="after")
    def _require_mode_files(self):
        missing = [name for name in _REQUIRED_FILES[self.mode] if not getattr(self, name)]
        if missing:
            raise ValueError(f"mode {self.mode.value} requires: {', '.join(missing)}")
        return self


class TaskStage(ResponseModel):
    name: Literal["indexing", "pairing", "heatmap", "zip"]
    # "precomputed" = absent by mode design; "empty" = ran, nothing to show.
    state: Literal["pending", "running", "completed", "failed", "skipped", "precomputed", "empty"]
    note: Optional[str] = None


class EstimateFactors(ResponseModel):
    mode: str
    ncpu: int
    n_motifs: int
    n_target_genes: int
    n_intervals: int
    fasta_size_bytes: int


class EstimateResponse(ResponseModel):
    estimate_seconds: int
    lower_seconds: int
    upper_seconds: int
    factors: EstimateFactors


class TaskProgressResponse(BaseModel):
    """Only ``running`` is present when nothing is being executed."""

    running: bool
    stage: Optional[str] = None
    stage_index: Optional[int] = None
    total_stages: Optional[int] = None
    label: Optional[str] = None
    updated_at: Optional[str] = None


class CancelResponse(ResponseModel):
    ok: bool
    killed_pids: list[int]
    task_id: str


class TaskResponse(ResponseModel):
    task_id: str
    status: TaskStatus
    mode: TaskMode
    email: str
    result_link: Optional[str] = None
    # Size of the result zip when result_link is set, so the UI can label
    # "Download Results (123 MB)" on the success path. Mirrors the partial
    # field below; populated whenever <task_id>.zip exists on disk.
    result_size_bytes: Optional[int] = None
    # Set when status==failed but the pairing stage finished and
    # motif_output.txt is on disk. Lets the user download partial
    # scientific output even after the late-stage (heatmap / zip)
    # crash that flipped the task to failed. Points at
    # /api/tasks/<id>/partial-result.
    partial_result_link: Optional[str] = None
    # Size of motif_output.txt in bytes when partial_result_link is set, so
    # the UI can label the download with how big the user is about to pull.
    # On big libraries × many clusters this can hit the GB range.
    partial_result_size_bytes: Optional[int] = None
    created_at: datetime
    started_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    error_message: Optional[str] = None

    # Parameters the task was submitted with — surfaced on the detail page
    # so a user inspecting an old run can see exactly what was asked for.
    ic_threshold: Optional[int] = None
    max_match: Optional[int] = None
    promoter_num: Optional[int] = None
    fimo_threshold: Optional[float] = None
    promoter_length: Optional[int] = None
    utr5: Optional[str] = None
    promoters_overlap: Optional[str] = None

    # Input file paths (relative to repo root). The detail page only
    # displays the basename; full path is preserved for debugging.
    genes_file: Optional[str] = None
    fasta_file: Optional[str] = None
    gff3_file: Optional[str] = None
    meme_file: Optional[str] = None
    premade_index: Optional[str] = None
    indexing_species: Optional[str] = None
    indexing_motif_db: Optional[str] = None
    runtime_estimate: Optional[EstimateResponse] = None

    # Worker thread count read from current config (deploy/configure/
    # cpu_configuration.txt). Not historically frozen — reflects what
    # the worker would use *now* if the same task were rerun.
    ncpu: Optional[int] = None

    # Filesystem-derived per-stage view (services/stage_status.py). The
    # binary `status` field above is the worker's authority; `stages`
    # adds the "WHICH stage produced output" detail that lets the UI
    # render a timeline + warnings panel without changing the persisted
    # status. Each stage entry: {name, state, note?}.
    stages: Optional[list[TaskStage]] = None
    # Human-readable warnings derived from skipped stages with notes
    # (e.g. "heatmap: rendering failed; motif_output.txt is complete").
    warnings: Optional[list[str]] = None
    # Display-only label that may be `completed_with_warnings` when a
    # successful task had a non-fatal skip. UI uses this for badge
    # text/colour; never overwrites the persisted `status`.
    effective_status: Optional[str] = None
    # Free-form note set by an admin via /admin/task/<id>/note. Rendered
    # as a banner on the user's task detail page; null when unset.
    admin_note: Optional[str] = None



class TaskListResponse(ResponseModel):
    tasks: list[TaskResponse]
    total: int
