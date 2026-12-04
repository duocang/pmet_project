#!/usr/bin/env bash
# Update this server to the images built for the current main.
#   make deploy                    latest main
#   PMET_TAG=<sha> make deploy     roll back / pin (checkout untouched)
#   FORCE=1 make deploy            restart even with running tasks
set -euo pipefail

require_idle() {
    if [[ ${FORCE:-} != 1 ]] && grep -l '"status": "running"' results/app/tasks/*.json 2>/dev/null; then
        echo "Tasks above are running; restarting would kill them. Wait, or use FORCE=1." >&2
        exit 1
    fi
}

# Wrapped in main() so bash has parsed the whole file before git pull
# can rewrite it.
main() {
    cd "$(dirname "$0")/.."
    local compose=(docker compose -f deploy/compose.yml)

    require_idle

    if [[ -z ${PMET_TAG:-} ]]; then
        git pull --ff-only
        PMET_TAG=$(git rev-parse HEAD)
    fi
    export PMET_TAG

    bash deploy/migrate.sh
    # A missing image (CI still running or failed) stops here, before
    # anything is restarted.
    "${compose[@]}" pull
    # Pulling can take minutes; a task may have started meanwhile.
    require_idle
    "${compose[@]}" up -d --wait --wait-timeout 180
    "${compose[@]}" ps
    echo "Deployed $PMET_TAG"
}

# One line: bash must not read past main from a file git pull rewrote.
main "$@"; exit
