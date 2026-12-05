#!/usr/bin/env bash
# The web application on this machine, without Docker. Called by ./pmet web.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

port=${PMET_WEB_PORT:-5961}
api=$((port + 1))
logs=build/logs

if [[ ${1:-} == -h || ${1:-} == --help ]]; then
    cat <<USAGE
Usage: ./pmet web

Starts the web application at http://localhost:$port; Ctrl-C stops it.
Uploads have no size limit.
Needs Python 3.11 or newer, Node 20 or newer and Redis. The first start
installs the Python packages (build/venv) and the frontend packages.

PMET_WEB_PORT   another port; the next two are used as well
REDIS_URL       a Redis that is already running, instead of starting one
USAGE
    exit 0
fi

for tool in python3 node npm $([[ -n ${REDIS_URL:-} ]] || echo redis-server); do
    command -v "$tool" >/dev/null && continue
    echo "error: $tool not found. macOS: brew install python node redis; Debian / Ubuntu: apt install python3-venv nodejs npm redis-server" >&2
    exit 1
done
for p in $port $api; do
    if (exec 3<>"/dev/tcp/127.0.0.1/$p") 2>/dev/null; then
        echo "error: port $p is in use; choose another one: PMET_WEB_PORT=7000 ./pmet web" >&2
        exit 1
    fi
done

lock=apps/pmet_backend/requirements.lock
if ! cmp -s $lock build/venv/installed.lock; then
    echo "Installing the Python packages"
    python3 -m venv build/venv
    build/venv/bin/pip install -q -r $lock
    cp $lock build/venv/installed.lock
fi
if [[ ! -d apps/pmet_frontend/node_modules ]]; then
    echo "Installing the frontend packages"
    (cd apps/pmet_frontend && npm ci --silent)
fi

mkdir -p $logs
trap 'kill $(jobs -p) 2>/dev/null || true; wait' EXIT
trap 'exit 130' INT TERM

if [[ -z ${REDIS_URL:-} ]]; then
    redis-server --port $((port + 2)) --bind 127.0.0.1 --save '' > $logs/redis.log 2>&1 &
    export REDIS_URL=redis://localhost:$((port + 2))/0
fi
export PATH=$PWD/build/venv/bin:$PATH PYTHONPATH=apps
export PMET_UPLOAD_LIMITS=off NEXT_PUBLIC_UPLOAD_LIMITS=off CELERY_BROKER_URL=$REDIS_URL PMET_CORS_ORIGINS=http://localhost:$port PMET_PUBLIC_URL=http://localhost:$port
python -m uvicorn pmet_backend.api.main:app --port $api > $logs/api.log 2>&1 &
python -m celery -A pmet_backend.worker.celery_app worker > $logs/worker.log 2>&1 &
(cd apps/pmet_frontend && NEXT_PUBLIC_API_URL=http://localhost:$api exec node node_modules/next/dist/bin/next dev -p "$port") > $logs/frontend.log 2>&1 &

echo "Starting ..."
for url in http://localhost:$api/health http://localhost:$port/; do
    if ! curl -fsS --retry 60 --retry-delay 1 --retry-connrefused -o /dev/null "$url" 2>/dev/null; then
        echo "error: $url does not answer; see $logs/" >&2
        exit 1
    fi
done
echo "PMET: http://localhost:$port   (Ctrl-C stops it, logs are in $logs/)"
wait
