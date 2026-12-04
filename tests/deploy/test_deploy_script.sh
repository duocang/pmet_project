#!/usr/bin/env bash
# deploy.sh behaviour, with docker and git replaced by recording stubs.
set -euo pipefail
repo=$(cd -- "$(dirname "$0")/../.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/deploy" "$tmp/results/app/tasks" "$tmp/bin"
cp "$repo/deploy/deploy.sh" "$repo/deploy/migrate.sh" "$tmp/deploy/"

cat > "$tmp/bin/docker" <<'EOF'
#!/bin/sh
echo "docker $* tag=$PMET_TAG" >> "$CALLS"
case "$*" in *" pull")
  [ -z "${FAIL_PULL:-}" ] || exit 1
  [ -z "${TASK_ON_PULL:-}" ] || echo '{"status": "running"}' > "$TASK_ON_PULL"
  ;;
esac
EOF
cat > "$tmp/bin/git" <<'EOF'
#!/bin/sh
echo "git $*" >> "$CALLS"
if [ "$1" = rev-parse ]; then echo abc123; fi
EOF
chmod +x "$tmp/bin/docker" "$tmp/bin/git"
export CALLS="$tmp/calls" PATH="$tmp/bin:$PATH"
unset PMET_TAG FORCE FAIL_PULL TASK_ON_PULL

run() { : > "$CALLS"; env "$@" bash "$tmp/deploy/deploy.sh" > "$tmp/out" 2>&1; }
fail() { echo "FAIL: $1"; cat "$tmp/out" "$CALLS"; exit 1; }
called() { grep -q -- "$1" "$CALLS"; }

run || fail "default deploy"
called 'git pull --ff-only' || fail "checkout not updated"
called 'compose.yml pull tag=abc123' || fail "images not pulled by HEAD sha"
called 'up -d --wait --wait-timeout 180 tag=abc123' || fail "stack not started"

run PMET_TAG=old123 || fail "rollback deploy"
if called 'git pull'; then fail "rollback must not move the checkout"; fi
called 'pull tag=old123' || fail "rollback tag ignored"

if run FAIL_PULL=1; then fail "pull failure ignored"; fi
if called ' up -d'; then fail "restarted after failed pull"; fi

echo '{"status": "running"}' > "$tmp/results/app/tasks/t1.json"
if run; then fail "running task ignored"; fi
if called 'docker'; then fail "touched docker with a running task"; fi
run FORCE=1 || fail "FORCE=1 override"

# A task that starts while images are downloading must still block the restart.
rm "$tmp/results/app/tasks/t1.json"
if run TASK_ON_PULL="$tmp/results/app/tasks/t2.json"; then fail "task started during pull ignored"; fi
called ' pull ' || fail "pull not reached"
if called ' up -d'; then fail "restarted over a task started during pull"; fi

echo "ok: deploy script"
