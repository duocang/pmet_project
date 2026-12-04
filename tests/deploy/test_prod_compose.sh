#!/usr/bin/env bash
# The production stack must run published images only.
set -euo pipefail
cd "$(dirname "$0")/../.."
f=deploy/compose.prod.yml
fail() { echo "FAIL: $1"; exit 1; }

[[ -f $f ]] || fail "$f missing"
if grep -Eq '^[[:space:]]*build:' "$f"; then fail "build: in prod compose"; fi
if grep -q -- '--reload' "$f"; then fail "--reload in prod compose"; fi
if grep -Eq '\.\./(apps|scripts)|nginx\.conf' "$f"; then fail "source mounted in prod compose"; fi
[[ -f .dockerignore ]] || fail "root .dockerignore missing"
grep -qx 'data/' .dockerignore || fail "data/ not excluded from build context"
grep -q 'npm ci' apps/pmet_frontend/Dockerfile || fail "frontend does not use the lockfile"
# Worker health must target this node only, and must not leak into the
# shared x-backend anchor (api / watchdog reuse it).
worker=$(awk '/^  worker:$/ {on=1; next} /^[^ ]|^  [^ #]/ {on=0} on' "$f")
grep -q 'healthcheck:' <<<"$worker" || fail "worker has no healthcheck"
grep -qF 'inspect ping -d celery@$$HOSTNAME' <<<"$worker" || fail "worker healthcheck not node-scoped"
if sed -n '/^x-backend:/,/^services:/p' "$f" | grep -q 'healthcheck:'; then fail "healthcheck in x-backend"; fi
# smoke.sh must delete its files from the host-mounted results before teardown.
cleanup=$(sed -n '/^cleanup()/,/^}/p' deploy/smoke.sh)
rm_line=$(grep -nF 'rm -rf /app/results/smoke* /app/results/tasks/smoke.json' <<<"$cleanup" | cut -d: -f1 || true)
down_line=$(grep -n 'down -v' <<<"$cleanup" | cut -d: -f1 || true)
[[ -n $rm_line && -n $down_line ]] && (( rm_line < down_line )) || fail "smoke files not removed before down -v"
echo "ok: prod compose"
