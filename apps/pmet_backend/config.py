import json
import os
from pathlib import Path
from dataclasses import dataclass, field
from typing import Optional


# Subdir of PROJECT_ROOT where task outputs land. Default keeps the
# host-side namespace separate from CLI output (results/app vs results/cli).
# Inside docker the host dir is bind-mounted directly onto /app/results, so
# the container has no use for the trailing /app/ — set PMET_RESULT_DIR_REL
# to "results" in docker-compose to drop it.
_DEFAULT_RESULT_DIR_REL = "results/app"


def _detect_project_root() -> Path:
    """Find the repo root from this file's location.

    Two layouts must both work:
      - host monorepo: apps/pmet_backend/config.py  ->  3 ups
      - docker mount:  /app/pmet_backend/config.py  ->  2 ups
    Pick whichever ancestor has a data/ sibling.
    """
    here = Path(__file__).resolve()
    for ups in (3, 2):
        cand = here.parents[ups - 1]
        if (cand / "data").is_dir():
            return cand
    # Fall back to the docker layout if neither matched (fresh setup).
    return here.parents[1]


@dataclass
class Config:
    PROJECT_ROOT: Path = _detect_project_root()
    # Web-app task outputs. Override via PMET_RESULT_DIR_REL (relative to
    # PROJECT_ROOT). Default = results/app on host so app and CLI outputs are
    # siblings under results/. Docker-compose sets it to "results" because
    # the host's results/app/ is mounted directly onto /app/results/, making
    # the trailing /app/ redundant inside the container.
    RESULT_DIR: Path = field(
        default_factory=lambda: _detect_project_root()
        / os.environ.get("PMET_RESULT_DIR_REL", _DEFAULT_RESULT_DIR_REL)
    )
    # Facts the backend ships with: species and motif database labels, and the
    # coefficients of the run time estimate.
    METADATA_DIR: Path = Path(__file__).resolve().parent / "metadata"
    # Read-only catalog of pre-computed species/motif databases, populated by
    # scripts/fetch_data.sh. Layout: <species>/<motif_db>/.
    # Top-level: the indexes are reusable scientific resources (CLI's
    # pair.sh can target them too), not web-only. The two JSON sidecars
    # in METADATA_DIR describe display labels for the submit form.
    PRECOMPUTED_INDEXING_DIR: Path = PROJECT_ROOT / "data" / "precomputed_indexes"
    PRECOMPUTED_INDEXING_METADATA: Path = METADATA_DIR / "indexing_metadata.json"
    GENOME_METADATA: Path = METADATA_DIR / "genome_annotation.json"
    # Global motif-database catalog (name -> source URL). Lifted out of
    # GENOME_METADATA because the URLs are species-agnostic and were being
    # duplicated across every species block.
    MOTIF_DATABASES_METADATA: Path = METADATA_DIR / "motif_databases.json"
    # Local copies of the motif databases (raw MEME files), served by the
    # Data page as a download. Filenames must match the catalog keys in
    # MOTIF_DATABASES_METADATA + ".meme".
    MOTIFS_DIR: Path = PROJECT_ROOT / "data" / "motifs"
    # TASKS_DIR is derived from RESULT_DIR in __post_init__ so the env override
    # propagates without each call site re-reading the env.
    TASKS_DIR: Path = field(init=False)
    # Workflows + helpers (bash + python + R) live under scripts/.
    # The "-r" flag the indexer takes equals str(SCRIPTS_DIR).
    SCRIPTS_DIR: Path = PROJECT_ROOT / "scripts"
    # Repo root again — executor uses this for build/ and as the workflow base
    # path. Kept under the existing name to avoid a churn-y rename across the
    # executor and Dockerfile docs.
    PMET_SCRIPTS_DIR: Path = PROJECT_ROOT
    # What the application itself saves: admin token and settings, audit log,
    # run history. Never served by nginx. Set by PMET_STATE_DIR in docker.
    STATE_DIR: Path = field(
        default_factory=lambda: Path(
            os.environ.get("PMET_STATE_DIR") or _detect_project_root() / "deploy" / "state"
        )
    )

    # Operator settings come from the environment: deploy/.env in docker.
    EMAIL_USERNAME: str = os.environ.get("SMTP_USER", "")
    EMAIL_PASSWORD: str = os.environ.get("SMTP_PASSWORD", "")
    EMAIL_ADDRESS: str = os.environ.get("SMTP_FROM", "")
    EMAIL_SERVER: str = os.environ.get("SMTP_HOST", "")
    EMAIL_PORT: str = os.environ.get("SMTP_PORT", "")

    # Server
    NCPU: int = int(os.environ.get("PMET_THREADS") or 2)
    # Public base URL of this deployment (e.g. "https://pmet.online"), used
    # to build absolute links emitted in outbound emails. The detail-page
    # path (/tasks/<id>) and the API paths are owned by the backend, so the
    # config carries only the bare scheme + host.
    PUBLIC_BASE_URL: str = os.environ.get("PMET_PUBLIC_URL", "").strip()

    # Liveness watchdog: a running task whose progress.json hasn't been
    # touched for this many seconds is killed and marked failed by the
    # watchdog container. Default 900 s (15 min) — conservative because
    # progress is currently emitted at stage boundaries and a single big
    # pair-test stage on CIS-BP2 can take ~10 min on its own. Bump per
    # deployment if you have very large libraries.
    LIVENESS_TIMEOUT_SEC: int = field(
        default_factory=lambda: int(os.environ.get("PMET_LIVENESS_TIMEOUT_SEC", "900"))
    )

    # Admin auth + behaviour. ADMIN_TOKEN comes from
    # STATE_DIR/admin_token.txt (single line). Empty token means admin
    # features are disabled — no one can log in.
    # NOTIFY_ON_SUBMIT toggles the per-task admin email.
    # NOTIFY_USER_ON_START toggles the per-task user "started" email; default
    # True preserves the existing user-facing notification behaviour.
    ADMIN_TOKEN: str = ""
    NOTIFY_ON_SUBMIT: bool = False
    NOTIFY_USER_ON_START: bool = True

    # Operational kill-switch the admin can flip on the dashboard. While
    # True, POST /api/tasks returns 503 and /submit shows a banner.
    SUBMISSIONS_PAUSED: bool = False
    # If non-empty, overrides the admin-notification recipient. Falls
    # back to EMAIL_USERNAME (the SMTP sender) when blank — that is the
    # historical behaviour.
    ADMIN_NOTIFY_EMAIL: str = ""
    # When set, exported to PMET_MINHASH_THRESHOLD for each task the
    # worker launches. None / 0 keeps the env / hardcoded default.
    MINHASH_THRESHOLD: Optional[int] = None
    # Reserved policy field — the admin states an intent ("forget runs
    # older than N days") but no cleanup script is wired yet. Persisting
    # it now means a future cleaner can read the operator's choice.
    RESULT_RETENTION_DAYS: Optional[int] = 30

    def __post_init__(self):
        self.TASKS_DIR = self.RESULT_DIR / "tasks"
        self.RESULT_DIR.mkdir(parents=True, exist_ok=True)
        self.TASKS_DIR.mkdir(parents=True, exist_ok=True)
        # SMTP_HOST may be host:port; that port wins over SMTP_PORT.
        host, _, port = self.EMAIL_SERVER.rpartition(":")
        if host and port.isdigit():
            self.EMAIL_SERVER, self.EMAIL_PORT = host, port
        self._load_configs()

    def _load_configs(self):
        admin_token_file = self.STATE_DIR / "admin_token.txt"
        if admin_token_file.exists():
            self.ADMIN_TOKEN = admin_token_file.read_text().strip()

        admin_settings_file = self.STATE_DIR / "admin_settings.json"
        if admin_settings_file.exists():
            try:
                settings = json.loads(admin_settings_file.read_text())
                if isinstance(settings, dict):
                    if isinstance(settings.get("notify_on_submit"), bool):
                        self.NOTIFY_ON_SUBMIT = settings["notify_on_submit"]
                    if isinstance(settings.get("notify_user_on_start"), bool):
                        self.NOTIFY_USER_ON_START = settings["notify_user_on_start"]
                    if isinstance(settings.get("submissions_paused"), bool):
                        self.SUBMISSIONS_PAUSED = settings["submissions_paused"]
                    val = settings.get("admin_notify_email")
                    if isinstance(val, str):
                        self.ADMIN_NOTIFY_EMAIL = val.strip()
                    val = settings.get("minhash_threshold")
                    # None and 0 both mean "use default" — only honour
                    # a strictly positive int.
                    if isinstance(val, int) and val > 0:
                        self.MINHASH_THRESHOLD = val
                    elif val is None:
                        self.MINHASH_THRESHOLD = None
                    val = settings.get("result_retention_days", self.RESULT_RETENTION_DAYS)
                    if isinstance(val, int) and val > 0:
                        self.RESULT_RETENTION_DAYS = val
                    elif val is None:
                        self.RESULT_RETENTION_DAYS = None
            except (json.JSONDecodeError, OSError):
                # Bad JSON shouldn't break config — keep defaults and let the
                # admin settings page rewrite it.
                pass

    def reload(self):
        """Re-read all *runtime-mutable* config files. Call when admin
        settings get updated through the API so the change is visible
        immediately without restarting the worker.
        """
        self._load_configs()

config = Config()
