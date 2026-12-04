#!/usr/bin/env bash
# Settings used to be files in deploy/configure/. Copy them once to deploy/.env and
# deploy/state/. The old folder is left alone, so an older version still runs.
set -euo pipefail
cd "$(dirname "$0")"
umask 077

[[ ! -e state/.migrated ]] || exit 0
mkdir -p state
chmod 700 state
# configure.bak: the copy docs/deployment.md suggests before updating an old checkout.
old=configure; [[ ! -d configure.bak ]] || old=configure.bak
[[ -d $old ]] || { [[ ! -e .env ]] || chmod 600 .env
touch state/.migrated; exit 0; }

for f in admin_token.txt admin_settings.json admin_audit.jsonl admin_audit.jsonl.1 runtime_history.jsonl; do
    [[ ! -s $old/$f || -s state/$f ]] || cp "$old/$f" state/
done

# Start on a new line, whatever the last one ended with.
[[ ! -s .env || -z $(tail -c 1 .env) ]] || echo >> .env
set_env() {  # <name> <value>; keeps a value that is already there
    local value=$2
    value=${value//\\/\\\\}; value=${value//\"/\\\"}; value=${value//\$/\\\$}
    if [[ -n $2 ]] && ! grep -Eq "^$1=['\"]?[^'\" #]" .env 2>/dev/null; then printf '%s="%s"\n' "$1" "$value" >> .env; fi
}
line() { [[ ! -f $old/$1 ]] || sed -n "${2}p" "$old/$1" | tr -d '\r' | sed 's/^[[:space:]]*//; s/[[:space:]]*$//'; }

# git removes the first two files when it updates the checkout; these were their values.
threads=$(line cpu_configuration.txt 1); url=$(line public_base_url.txt 1)
set_env PMET_THREADS "${threads:-2}"
set_env PMET_PUBLIC_URL "${url:-https://pmet.online}"
n=1
for name in SMTP_USER SMTP_PASSWORD SMTP_FROM SMTP_HOST SMTP_PORT; do
    set_env "$name" "$(line email_credential.txt $n)"
    n=$((n + 1))
done
[[ ! -e .env ]] || chmod 600 .env
touch state/.migrated
echo "Settings copied from deploy/$old to deploy/.env and deploy/state"
