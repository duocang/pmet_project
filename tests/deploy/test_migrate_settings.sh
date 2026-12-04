#!/usr/bin/env bash
# Settings of an older installation must survive the move to deploy/.env.
set -euo pipefail
repo=$(cd -- "$(dirname "$0")/../.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "${tmp:?}"' EXIT
fail() { echo "FAIL: $1"; exit 1; }
cp "$repo/deploy/migrate.sh" "$tmp/"
mkdir "$tmp/configure"
echo token > "$tmp/configure/admin_token.txt"
printf '%s\n' 'me@x.org' "p'a\$s #1\"\\" 'pmet@x.org' 'smtp.x.org' 587 > "$tmp/configure/email_credential.txt"
mkdir "$tmp/state"                               # docker creates it when a stack starts too early
printf "SMTP_HOST=''\nPMET_WORKERS=4" > "$tmp/.env"   # an empty setting, no final newline

bash "$tmp/migrate.sh" > /dev/null
[[ $(cat "$tmp/state/admin_token.txt") == token ]] || fail "admin token lost"
expected=$(cat <<'END'
SMTP_HOST=''
PMET_WORKERS=4
PMET_THREADS="2"
PMET_PUBLIC_URL="https://pmet.online"
SMTP_USER="me@x.org"
SMTP_PASSWORD="p'a\$s #1\"\\"
SMTP_FROM="pmet@x.org"
SMTP_HOST="smtp.x.org"
SMTP_PORT="587"
END
)
[[ $(cat "$tmp/.env") == "$expected" ]] || { cat "$tmp/.env"; fail "settings differ"; }
[[ -s $tmp/configure/email_credential.txt ]] || fail "old settings removed"

# Once only: a setting removed later stays removed.
grep -v SMTP_ "$tmp/.env" > "$tmp/new" && mv "$tmp/new" "$tmp/.env"
bash "$tmp/migrate.sh"
if grep -q SMTP_ "$tmp/.env"; then fail "ran twice"; fi
echo "ok: settings migration"
