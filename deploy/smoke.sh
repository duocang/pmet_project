#!/usr/bin/env bash
# CI-only: boot the production stack from local images and exercise it.
set -euo pipefail
[[ ${CI:-} == true ]] || { echo "smoke.sh destroys volumes; run it in CI only" >&2; exit 1; }
cd "$(dirname "$0")/.."
# Own project name: `down -v` must never reach the real deploy_redis_data
# volume, e.g. when `act` (which also sets CI=true) runs this on a dev box.
compose=(docker compose -p pmet-smoke -f deploy/compose.prod.yml)

cleanup() {
    local rc=$?
    [[ $rc == 0 ]] || "${compose[@]}" logs --tail=100
    # Written by the container into the host-mounted results; remove them from
    # inside, and never let a failure here replace the original exit code.
    "${compose[@]}" exec -T worker sh -c 'rm -rf /app/results/smoke* /app/results/tasks/smoke.json' ||
        echo "WARN: could not remove smoke files" >&2
    "${compose[@]}" down -v
    exit "$rc"
}
trap cleanup EXIT

mkdir -p results/app/tasks
"${compose[@]}" up -d --wait --wait-timeout 180

# Demo data; runs both engines and the MEME tools.
"${compose[@]}" exec -T worker bash scripts/workflows/intervals.sh \
    -o /app/results/smoke/indexing -x /app/results/smoke/pairing
"${compose[@]}" exec -T worker test -s /app/results/smoke/pairing/motif_output.txt
"${compose[@]}" exec -T worker celery -A pmet_backend.worker.celery_app inspect ping

curl -fsS -o /dev/null http://localhost:5960/
curl -fsS -o /dev/null http://localhost:5960/api/demo/example-result

"${compose[@]}" exec -T worker sh -c 'echo zip > /app/results/smoke.zip; echo "{}" > /app/results/tasks/smoke.json'
expect() {
    local got
    got=$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:5960$2")
    [[ $got == "$1" ]] || { echo "FAIL: $2 returned $got, expected $1"; exit 1; }
}
expect 404 /result/
expect 404 /result/tasks/smoke.json
expect 200 /result/smoke.zip
expect 200 /result/dl/smoke
echo "ok: smoke"
