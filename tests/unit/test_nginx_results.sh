#!/usr/bin/env bash
# results/app holds per-task JSON with user emails: nginx must never list
# the directory or serve anything but the zip archives.
set -euo pipefail
cd "$(dirname "$0")/../.."
conf=deploy/nginx/nginx.conf
fail() { echo "FAIL: $1"; exit 1; }

if grep -Eq '^[[:space:]]*autoindex[[:space:]]+on' "$conf"; then fail "autoindex is on"; fi
grep -Eq '^[[:space:]]*location /result/ \{[[:space:]]*return 404;' "$conf" || fail "/result/ does not default to 404"
grep -Fq 'location ~ ^/result/([A-Za-z0-9._+-]+\.zip)$' "$conf" || fail "zip-only location missing"
echo "ok: nginx result exposure"
