#!/bin/bash
# Restore a backup made by the backup service (dspace-backup, docs/backup.md):
#
#   scripts/restore-backup.sh backups/auto/<date>-full [--with-config] [--yes]
#   (make restore DIR=backups/auto/<date>-full [WITH_CONFIG=1])
#
# Checks the checksums, then restores with scripts/import.sh: the database, the
# assetstore (full backups only; a daily backup leaves the assetstore volume as it
# is), the search and OAI indexes rebuilt; then the usage statistics (Solr), and
# compares the number of items with the backup's MANIFEST.
#
# --with-config: also puts the backup's configuration in place (.env, proxy/,
# PostgreSQL settings, handle server, site/), for a new server or a restore
# test. The current files are kept as *.before-restore-<date>. On a test
# machine change DSPACE_PUBLIC_URL (and mail settings) in .env before it starts.
#
# REPLACES the stack's current database.
set -euo pipefail

cd "$(dirname "$0")/.."
compose=(docker compose)

dir=""
with_config=0
assume_yes=0
while [ $# -gt 0 ]; do
    case "$1" in
        --with-config) with_config=1; shift ;;
        --yes|-y) assume_yes=1; shift ;;
        -h|--help) sed -n '2,17p' "$0"; exit 0 ;;
        *) [ -z "$dir" ] || { echo "unexpected argument: $1" >&2; exit 2; }; dir="$1"; shift ;;
    esac
done
[ -n "$dir" ] || { echo "usage: scripts/restore-backup.sh backups/auto/<backup> [--with-config] [--yes]" >&2; exit 2; }
[ -f "$dir/MANIFEST" ] || { echo "$dir: no MANIFEST, not a backup of the backup service" >&2; exit 2; }
dir="$(cd "$dir" && pwd)"

step() { echo; echo "==> $*"; }
manifest() { sed -n "s/^$1=//p" "$dir/MANIFEST"; }

step "Checking $dir"
(cd "$dir" && sha256sum -c --quiet SHA256SUMS)
cat "$dir/MANIFEST"
if [ "$(manifest stack_version)" != "$(cat VERSION)" ]; then
    echo "WARNING: the backup was made with dspace-iplweb $(manifest stack_version), this checkout is $(cat VERSION)."
    echo "         Restore with the same version (git checkout v$(manifest stack_version)), then upgrade."
fi

if [ "$assume_yes" -ne 1 ]; then
    read -r -p "This REPLACES the DSpace database of this stack$([ "$with_config" -eq 1 ] && echo ' and its configuration'). Continue? [y/N] " answer
    [ "$answer" = y ] || [ "$answer" = Y ] || exit 1
fi

stamp=$(date +%Y%m%d-%H%M%S)
if [ "$with_config" -eq 1 ]; then
    step "Putting the configuration in place"
    [ ! -e .env ] || cp -p .env ".env.before-restore-$stamp"
    # Files of the repository itself stay as checked out (git checkout v<version>
    # of the backup first); local compose files, proxy/ and the rest come back.
    tar -xzf "$dir/config.tar.gz" --exclude=VERSION --exclude=docker-compose.yml \
        --exclude=docker-compose.behind-proxy.yml --exclude=docker-compose.adopt.yml
    if [ -f "$dir/site.tar.gz" ]; then
        site_dir=$(sed -n 's/^SITE_DIR=//p' .env | tail -1)
        site_dir=${site_dir:-./site}
        [ ! -e "$site_dir" ] || mv "$site_dir" "$site_dir.before-restore-$stamp"
        mkdir -p "$site_dir"
        tar -xzf "$dir/site.tar.gz" -C "$site_dir"
    fi
    echo "Configuration of $(manifest site) restored (old .env: .env.before-restore-$stamp)."
    echo "On another server: check DSPACE_PUBLIC_URL and the mail settings in .env now."
    if [ "$assume_yes" -ne 1 ]; then
        read -r -p "Continue with the database? [y/N] " answer
        [ "$answer" = y ] || [ "$answer" = Y ] || exit 1
    fi
fi

import_args=(--yes --db "$dir/dspace.dump")
if [ -f "$dir/assetstore.tar" ]; then
    staging="import/restore-$(manifest name)"
    step "Unpacking the assetstore into $staging/"
    rm -rf "$staging"
    mkdir -p "$staging/assetstore"
    tar -xf "$dir/assetstore.tar" -C "$staging/assetstore"
    import_args+=(--assetstore "$staging/assetstore")
else
    echo "Daily backup: no assetstore in it, the assetstore volume stays as it is."
    import_args+=(--skip-assetstore)
fi

scripts/import.sh "${import_args[@]}"

for f in "$dir"/solr-*.jsonl.gz; do
    [ -e "$f" ] || continue
    core=$(basename "$f" .jsonl.gz)
    core=${core#solr-}
    step "Restoring Solr core $core"
    "${compose[@]}" --profile backup run --rm --no-deps -T -v "$dir:/restore:ro" backup \
        dspace-solr-import "$core" "/restore/$(basename "$f")"
done

step "Comparing with the backup"
items=$("${compose[@]}" exec -T db psql -U dspace -d dspace -tAc \
    "select count(*) from item where in_archive and not withdrawn" | tr -d '[:space:]')
expected=$(manifest items)
echo "items: $items (backup: $expected)"
if [ -n "${staging:-}" ]; then
    rm -rf "$staging"
fi
if [ "$items" != "$expected" ]; then
    echo "The number of items differs from the backup." >&2
    exit 1
fi
cat <<EOF

Restored $(manifest name). Cronicle and MCP data (app-data.tar.gz) are not put
back automatically: see docs/backup.md#restore. Check the site in the browser:
a few items, their files, login, statistics of an item.
EOF
