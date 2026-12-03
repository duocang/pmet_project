#!/usr/bin/env bash
# Run all unit tests in tests/unit/. Each individual test file exits
# non-zero on failure; this wrapper aggregates and reports a summary.
#
# Designed to be cheap (< 5s wall) and self-contained — no docker, no
# full pipeline dependency. Use `tests/integration/` for the longer
# behavior-preserving tests, `tests/audit/` for canonical-input runs.
#
# Usage:
#   bash tests/unit/run.sh
#
# Exit code: 0 if all pass, 1 if any fail.

set -uo pipefail

repo_root=$(cd -- "$(dirname "$0")/../.." && pwd)
cd "$repo_root"

failed=0
total=0

run_one() {
    local label=$1; shift
    total=$((total + 1))
    printf '\n[unit] %s\n' "$label"
    if "$@"; then
        :
    else
        failed=$((failed + 1))
    fi
}

# Python unit tests
PYTHON=python3
if [[ -x /tmp/pmet_test_venv/bin/python ]]; then
    PYTHON=/tmp/pmet_test_venv/bin/python
fi
run_one "static heatmaps vs recorded reference (Python)" \
    "$PYTHON" tests/unit/test_heatmap.py

run_one "GFF3 sort + interval lengths (Python)" \
    "$PYTHON" tests/unit/test_indexing_helpers.py

run_one "workflow scripts: flags, gene filter, run record (Python)" \
    "$PYTHON" tests/unit/test_workflows.py

run_one "watchdog staleness (Python)" \
    "$PYTHON" tests/unit/test_watchdog_staleness.py

run_one "worker task state: cancel / watchdog kills are final (Python)" \
    "$PYTHON" tests/unit/test_worker_task_state.py

run_one "task inputs, runtime files, non-blocking upload (Python)" \
    "$PYTHON" tests/unit/test_task_api_inputs.py

run_one "partial-result rescue link (Python)" \
    "$PYTHON" tests/unit/test_partial_result_link.py

run_one "stage status inference (Python)" \
    "$PYTHON" tests/unit/test_stage_status.py

run_one "mail dispatch templates (Python)" \
    "$PYTHON" tests/unit/test_mail_dispatch.py

run_one "error classification permanent vs transient (Python)" \
    "$PYTHON" tests/unit/test_error_classification.py

run_one "minhash resolver policy (bash)" \
    bash tests/unit/test_minhash_resolver.sh

run_one "fimo progress monitor (bash)" \
    bash tests/unit/test_fimo_monitor.sh

run_one "API response baseline (Python)" \
    "$PYTHON" tests/unit/test_api_contract.py

run_one "API schema + error shape (Python)" \
    "$PYTHON" tests/unit/test_api_schema.py

run_one "CORS, cookie flags, admin session store (Python)" \
    "$PYTHON" tests/unit/test_api_security.py

run_one "edited files + session store failures (Python)" \
    "$PYTHON" tests/unit/test_api_robustness.py

run_one "list_tasks pagination + filter (Python)" \
    "$PYTHON" tests/unit/test_list_tasks_pagination.py

run_one "list_tasks access control (Python)" \
    "$PYTHON" tests/unit/test_list_tasks_auth.py

# Backend security: upload-session binding + task-creation hardening.
run_one "task creation security: session binding + token (Python)" \
    "$PYTHON" tests/unit/test_task_creation_security.py

run_one "upload routes: types / gzip / size caps / sessions (Python)" \
    "$PYTHON" tests/unit/test_upload_routes.py

run_one "admin stats aggregator (Python)" \
    "$PYTHON" tests/unit/test_admin_stats.py

run_one "admin audit log helper (Python)" \
    "$PYTHON" tests/unit/test_audit.py

run_one "admin retention cleanup (Python)" \
    "$PYTHON" tests/unit/test_cleanup.py

run_one "admin self-test probes (Python)" \
    "$PYTHON" tests/unit/test_healthcheck.py

run_one "admin task-level endpoints (Python)" \
    "$PYTHON" tests/unit/test_admin_tasks.py

run_one "admin login throttle + token rotate (Python)" \
    "$PYTHON" tests/unit/test_admin_auth.py

run_one "nginx result directory exposure (bash)" \
    bash tests/unit/test_nginx_results.sh

run_one "result archive appears only when complete (Python)" \
    "$PYTHON" tests/unit/test_zip_atomic.py

# Frontend tsx tests (zustand stores + runtime formatters). Skip if
# node_modules isn't installed (CI / fresh checkout where the user
# hasn't run npm install yet).
if [[ -x "$repo_root/apps/pmet_frontend/node_modules/.bin/tsx" ]]; then
    run_one "frontend stores + runtime formatters (TypeScript)" \
        bash -c "cd apps/pmet_frontend && npm run --silent test:unit"
else
    printf '\n[unit] frontend stores + runtime formatters (TypeScript): SKIP — apps/pmet_frontend/node_modules not installed\n'
fi

printf '\n========================================\n'
if (( failed == 0 )); then
    printf '[unit] all %d test file(s) passed\n' "$total"
    exit 0
else
    printf '[unit] %d / %d test file(s) FAILED\n' "$failed" "$total"
    exit 1
fi
