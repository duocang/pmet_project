import re
import subprocess
import json
import os
from pathlib import Path
from datetime import datetime
from urllib.parse import urlparse

from celery import shared_task

from ..celery_app import celery_app
from ..watchdog import KILLED_BY_WATCHDOG
from ...config import config
from ...task_store import task_lock, write_task_meta
from ...services.executor import PMETExecutor
from ...services.mail import MailService
from ...services.storage import StorageService
from ...services.stage_status import (
    derive_effective_status,
    derive_warnings,
    infer_stages,
)

# Substrings that mean "retrying will not help" — celery skips its
# default 3x60s backoff when any of these appear in the error message,
# freeing the worker slot for queued tasks immediately.
#
# Two flavours, kept together for one-stop-shop maintenance:
#  - environment / build mismatch (e.g. mac binary on linux worker)
#  - user input is incompatible with the index (gene/interval namespace,
#    missing required files, FASTA/GFF3 chromosome mismatch)
#
# Substring match — keep snippets distinctive enough not to false-match
# transient errors. If you change one of these source-of-truth messages
# in scripts/workflows/*.sh or core/pairing/src/*.rs, update the
# matching snippet here too (covered by tests/unit/test_error_classification.py).
NON_RETRYABLE_ERROR_SNIPPETS = (
    # Environment / build mismatch
    "cannot run inside the Linux Docker worker",
    "cannot execute binary file",
    "Exec format error",
    "Script not found",
    "Required PMET binary is missing",
    "targets Linux/",
    # User input has no overlap with the index — covers all three
    # workflow variants: pair.sh, promoter.sh, intervals.sh.
    "the input list match",
    "is in the index universe",
    # File presence checks (gene file, index files, etc.).
    "missing or empty",
    # A day was not enough (services/executor.py): three more would not be.
    "Execution timed out",
    # FASTA / GFF3 mismatch — uploaded files are incompatible.
    "chromosome name mismatch",
    "same assembly",
    "is compressed",
    "no promoter found",
    "no FASTA records",
    "no interval has",
    "no motif has a hit",
    "error: motif",
    "start and end must be numbers",
    "-p must exceed -G",
    # Pairing engine: gene-id namespace mismatch or empty input.
    "not in the promoter lengths file",
    "no gene cluster",
)


# The workflows, their Python helpers and both engines report what they
# cannot work with as a line starting with "error: ". They are deterministic:
# the same input fails the same way again, hours later. What may pass on a
# second try is a crash without such a line (killed, disk, connection).
_WORKFLOW_ERROR_LINE = re.compile(r"^(?:Command failed: )?error: ", re.MULTILINE)


def is_retryable_task_error(message: str) -> bool:
    if _WORKFLOW_ERROR_LINE.search(message):
        return False
    message = message.lower()
    return not any(snippet.lower() in message for snippet in NON_RETRYABLE_ERROR_SNIPPETS)


def _build_partial_result_link(task_id: str) -> str:
    """Public URL for /api/tasks/<id>/partial-result, derived from
    PUBLIC_BASE_URL (the bare scheme + host of this deployment, e.g.
    https://pmet.online). Empty when PUBLIC_BASE_URL is unset or
    malformed."""
    base = (config.PUBLIC_BASE_URL or "").strip().rstrip("/")
    if not base:
        return ""
    parsed = urlparse(base)
    if not parsed.scheme or not parsed.netloc:
        return ""
    return f"{base}/api/tasks/{task_id}/partial-result"


def _summarize_error(msg: str) -> str:
    """Pick a single user-facing line out of a verbose worker error.
    Mirrors the frontend summarizeError heuristic so the email body
    leads with the same line the UI shows in its collapsed banner."""
    if not msg:
        return ""
    lines = [ln.strip() for ln in msg.splitlines() if ln.strip()]
    for ln in lines:
        if ln.lower().startswith("error"):
            return ln if len(ln) <= 200 else ln[:197] + "…"
    for ln in lines:
        if ln.startswith("!"):
            return ln if len(ln) <= 200 else ln[:197] + "…"
    for ln in lines:
        if ln.lower().startswith("command failed"):
            return ln if len(ln) <= 200 else ln[:197] + "…"
    pick = lines[0] if lines else msg
    return pick if len(pick) <= 200 else pick[:197] + "…"


def _log_runtime_history(task_meta: dict) -> None:
    """Append one JSON line to STATE_DIR/runtime_history.jsonl with the
    features needed to fit a future empirical runtime model. Best-effort —
    failure here must not block result delivery to the user.
    """
    try:
        from datetime import datetime as _dt

        # STATE_DIR is writable in docker (data/ is mounted read-only) and,
        # unlike the results dir, never served by nginx.
        history_path = config.STATE_DIR / "runtime_history.jsonl"
        history_path.parent.mkdir(parents=True, exist_ok=True)

        started = task_meta.get("started_at")
        completed = task_meta.get("completed_at")
        duration_s = None
        if started and completed:
            try:
                duration_s = (
                    _dt.fromisoformat(completed) - _dt.fromisoformat(started)
                ).total_seconds()
            except ValueError:
                pass

        # File-based features. The worker's PROJECT_ROOT === host repo root
        # via bind-mount, and the file paths in task_meta are relative to it.
        n_motifs = None
        if task_meta.get("meme_file"):
            p = config.PROJECT_ROOT / task_meta["meme_file"]
            if p.exists():
                n_motifs = sum(
                    1 for line in p.read_text(errors="replace").splitlines()
                    if line.startswith("MOTIF ")
                )

        fasta_size = None
        if task_meta.get("fasta_file"):
            p = config.PROJECT_ROOT / task_meta["fasta_file"]
            if p.exists():
                fasta_size = p.stat().st_size

        n_target_genes = None
        if task_meta.get("genes_file"):
            p = config.PROJECT_ROOT / task_meta["genes_file"]
            if p.exists():
                n_target_genes = sum(
                    1 for line in p.read_text(errors="replace").splitlines()
                    if line.strip()
                )

        record = {
            "task_id": task_meta.get("task_id"),
            "mode": task_meta.get("mode"),
            "duration_s": duration_s,
            "n_motifs": n_motifs,
            "fasta_size_bytes": fasta_size,
            "n_target_genes": n_target_genes,
            "ncpu": config.NCPU,
            "ic_threshold": task_meta.get("ic_threshold"),
            "max_match": task_meta.get("max_match"),
            "promoter_num": task_meta.get("promoter_num"),
            "completed_at": completed,
        }
        with history_path.open("a") as fh:
            fh.write(json.dumps(record) + "\n")
    except Exception as e:
        # Best-effort — never let logging take down a task completion.
        print(f"runtime-history write failed: {e}", flush=True)


def _read_task_file(task_file: Path) -> dict:
    """Current on-disk task metadata, or {} if absent / unreadable."""
    try:
        return json.loads(task_file.read_text())
    except (OSError, json.JSONDecodeError):
        return {}


def _save(task_file: Path, task_meta: dict, **changes) -> bool:
    """Apply changes (None removes a key) to the task as it is on disk now: the
    admin may have edited it meanwhile. False if the task has been cancelled."""
    with task_lock(task_file):
        current = _read_task_file(task_file) or dict(task_meta)
        if current.get("status") == "cancelled":
            return False
        current.update(changes)
        task_meta.clear()
        task_meta.update({key: value for key, value in current.items() if value is not None or key not in changes})
        write_task_meta(task_file, task_meta)
        return True


def _killed_by_watchdog(meta: dict) -> bool:
    return meta.get("status") == "failed" and meta.get("killed_by") == KILLED_BY_WATCHDOG


@shared_task(bind=True, max_retries=3, default_retry_delay=60)
def run_pmet_task(self, task_meta: dict, task_dir: str):
    """Execute PMET task asynchronously"""
    task_id = task_meta["task_id"]
    mode = task_meta["mode"]

    executor = PMETExecutor()
    storage = StorageService()
    mail = MailService()

    task_file = config.TASKS_DIR / f"{task_id}.json"

    # Cancelled while queued, or redelivered after the watchdog gave up on
    # it: the state on disk is final.
    current = _read_task_file(task_file)
    if current.get("status") == "cancelled" or _killed_by_watchdog(current):
        return {"success": False, "error": current["status"]}

    try:
        preflight_error = executor.preflight_check(task_meta)
        if preflight_error:
            raise Exception(preflight_error)

        # Update status to running
        if not _save(task_file, task_meta, status="running", started_at=datetime.utcnow().isoformat(),
                     completed_at=None, error_message=None):
            return {"success": False, "error": "cancelled"}

        # Notify admin + user that task has started. Both switches are
        # hot-reloaded from deploy/state/admin_settings.json.
        if self.request.retries == 0:
            config.reload()
            if config.NOTIFY_ON_SUBMIT:
                mail.send_admin_notification(task_meta["email"], task_meta)
            if config.NOTIFY_USER_ON_START:
                mail.send_started_notification(task_meta["email"], task_meta)

        # Build and execute PMET command
        result = executor.execute(task_meta)

        if result["success"]:
            # A finished workflow also wins over a watchdog mark that raced
            # with it: the results exist, so the task did complete.
            if _read_task_file(task_file).get("status") == "cancelled":
                return {"success": False, "error": "cancelled"}

            # Zip results
            result_dir = Path(task_dir)
            # The workflow's progress file is gone by now. Without a fresh
            # one the watchdog would measure from started_at and flag a long
            # run as hung while it is being zipped.
            heartbeat = result_dir / "progress.json"
            heartbeat.write_text(json.dumps({"stage": "packaging", "label": "Packaging results"}))
            try:
                storage.zip_results(result_dir, task_id)
            finally:
                heartbeat.unlink(missing_ok=True)

            # Build the public link from the configured deployment URL
            # (PMET_PUBLIC_URL in deploy/.env) and persist it to
            # task_meta so both the email and later GET /tasks/{id} return
            # the same URL. Points at the frontend task-detail page, which
            # exposes the actual zip Download button.
            base = config.PUBLIC_BASE_URL.rstrip("/")
            result_link = f"{base}/tasks/{task_id}" if base else ""

            # Update status to completed
            if not _save(task_file, task_meta, status="completed", completed_at=datetime.utcnow().isoformat(),
                         result_link=result_link, error_message=None, killed_by=None):
                return {"success": False, "error": "cancelled"}

            # Append a runtime-history record. Static estimator (Plan A)
            # doesn't read this yet — it's accumulating fuel for the empirical
            # estimator (Plan B) we may slot in later. ~200 bytes per record,
            # safe to keep forever.
            _log_runtime_history(task_meta)

            # Send result email — include any non-fatal warnings derived
            # from the on-disk artifacts (e.g. heatmap was skipped). Empty
            # list passes through untouched, preserving the legacy mail
            # body for clean runs.
            stages = infer_stages(task_meta, config.RESULT_DIR / task_id)
            warnings = derive_warnings(stages)
            mail.send_result_notification(
                task_meta["email"], result_link, task_meta, warnings=warnings
            )
        else:
            raise Exception(result.get("error", "PMET execution failed"))

    except Exception as e:
        # The cancel endpoint and the liveness watchdog both write their
        # final state BEFORE killing the subprocess. Don't overwrite it.
        # Cancellation has already emailed the user; the watchdog has not,
        # so its kills skip the retry but still reach the notification below.
        current = _read_task_file(task_file)
        if current.get("status") == "cancelled":
            return {"success": False, "error": "cancelled"}

        if _killed_by_watchdog(current):
            task_meta = current
            error = current.get("error_message") or str(e)
        else:
            error = str(e)
            _save(task_file, task_meta, status="failed", error_message=error,
                  completed_at=datetime.utcnow().isoformat())

            # Retry logic
            if self.request.retries < self.max_retries and is_retryable_task_error(error):
                raise self.retry(exc=e)

        # Final failure — branch by recoverability. If the pairing stage
        # produced motif_output.txt despite the late-stage crash, mail
        # the user a partial-result link instead of a generic "failed".
        # Otherwise send the failure email with an error summary + the
        # common-causes checklist.
        try:
            stages = infer_stages(task_meta, config.RESULT_DIR / task_id)
            effective = derive_effective_status("failed", stages)
            warnings = derive_warnings(stages)
            error_summary = _summarize_error(error)

            if effective == "partial_success":
                partial_link = _build_partial_result_link(task_id)
                mail.send_partial_result_notification(
                    task_meta["email"],
                    partial_link,
                    error_summary,
                    warnings,
                    task_meta,
                )
            else:
                mail.send_failed_notification(
                    task_meta["email"], error_summary, task_meta
                )
        except Exception as mail_err:
            # Never let a mail failure mask the original exception path.
            print(f"failure-notification dispatch error: {mail_err}", flush=True)

        return {"success": False, "error": error}

    return {"success": True, "task_id": task_id}
