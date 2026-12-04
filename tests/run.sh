#!/usr/bin/env bash
# Fast tests: every test_* file under tests/{backend,pipeline,deploy}, plus the
# frontend TypeScript tests when its packages are installed.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

python=python3
[[ -x /tmp/pmet_test_venv/bin/python ]] && python=/tmp/pmet_test_venv/bin/python
log=$(mktemp)
# The backend writes tasks, logs and settings while it is tested: not into the real ones.
scratch=results/tests/unit
rm -rf "${scratch:?}"; mkdir -p "$scratch/state"
export PMET_RESULT_DIR_REL=$scratch/app PMET_STATE_DIR=$PWD/$scratch/state
trap 'rm -rf "${log:?}" "${scratch:?}"' EXIT
total=0 failed=()

run() {  # <name> <command...>
    local name=$1; shift
    total=$((total + 1))
    if "$@" > "$log" 2>&1; then
        printf 'ok   %s\n' "$name"
    else
        printf 'FAIL %s\n' "$name"; cat "$log"; failed+=("$name")
    fi
}

for f in tests/{backend,pipeline,deploy}/test_*.py; do [[ -f $f ]] && run "$f" "$python" "$f"; done
for f in tests/{backend,pipeline,deploy}/test_*.sh; do [[ -f $f ]] && run "$f" bash "$f"; done
if [[ -x apps/pmet_frontend/node_modules/.bin/tsx ]]; then
    run "apps/pmet_frontend/tests" bash -c "cd apps/pmet_frontend && npm run --silent test:unit"
else
    echo "skip apps/pmet_frontend/tests (run npm ci there)"
fi

printf '\n%d test files, %d failed\n' "$total" "${#failed[@]}"
(( ${#failed[@]} == 0 ))
