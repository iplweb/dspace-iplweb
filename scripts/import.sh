#!/bin/bash
# Import an existing DSpace installation into this stack:
#   database dump + assetstore -> migrate schema -> rebuild search and OAI indexes.
#
# Usage:
#   scripts/import.sh --db dump.{dump,sql,sql.gz} --assetstore /path/to/assetstore [--yes]
#   scripts/import.sh --db dump.dump --assetstore user@oldhost:/dspace/assetstore
#
# The database dump comes from the old server, e.g.
#   pg_dump -Fc -U dspace dspace > dspace.dump
# A remote assetstore (user@host:/path) is first copied with rsync into
# import/assetstore/ (resumable), then into the stack's assetstore volume.
#
# REPLACES the stack's current database and adds to its assetstore.
# Not covered yet: Solr statistics (usage stats) export/import, handle server.
set -euo pipefail

cd "$(dirname "$0")/.."
compose=(docker compose)

db_dump=""
assetstore=""
assume_yes=0
while [ $# -gt 0 ]; do
    case "$1" in
        --db) db_dump="$2"; shift 2 ;;
        --assetstore) assetstore="$2"; shift 2 ;;
        --yes) assume_yes=1; shift ;;
        -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
        *) echo "Unknown argument: $1" >&2; exit 2 ;;
    esac
done
[ -n "$db_dump" ] && [ -f "$db_dump" ] || { echo "--db: file not found: '$db_dump'" >&2; exit 2; }
[ -n "$assetstore" ] || { echo "--assetstore is required" >&2; exit 2; }

if [ "$assume_yes" -ne 1 ]; then
    read -r -p "This REPLACES the DSpace database of this stack. Continue? [y/N] " answer
    [ "$answer" = y ] || [ "$answer" = Y ] || exit 1
fi

step() { echo; echo "==> $*"; }

# A remote source is rsynced to a local staging directory first.
if [[ "$assetstore" == *:* && ! -d "$assetstore" ]]; then
    step "Copying assetstore from $assetstore to import/assetstore/"
    mkdir -p import/assetstore
    rsync -a --info=progress2 "${assetstore%/}/" import/assetstore/
    assetstore="import/assetstore"
fi
[ -d "$assetstore" ] || { echo "--assetstore: not a directory: '$assetstore'" >&2; exit 2; }
assetstore="$(cd "$assetstore" && pwd)"

step "Stopping DSpace services"
"${compose[@]}" stop proxy frontend cron backend

step "Starting the database"
"${compose[@]}" up -d --wait db

step "Recreating database 'dspace'"
"${compose[@]}" exec -T db psql -v ON_ERROR_STOP=1 -U dspace -d postgres <<'SQL'
DROP DATABASE IF EXISTS dspace;
CREATE DATABASE dspace OWNER dspace;
\c dspace
CREATE EXTENSION IF NOT EXISTS pgcrypto;
SQL

step "Restoring $db_dump"
case "$db_dump" in
    *.sql.gz) gunzip -c "$db_dump" | "${compose[@]}" exec -T db psql -v ON_ERROR_STOP=1 -q -U dspace -d dspace ;;
    *.sql)    "${compose[@]}" exec -T db psql -v ON_ERROR_STOP=1 -q -U dspace -d dspace < "$db_dump" ;;
    *)        "${compose[@]}" exec -T db pg_restore --no-owner --role=dspace -U dspace -d dspace < "$db_dump" ;;
esac

step "Copying assetstore into the volume"
"${compose[@]}" run --rm --no-deps -v "$assetstore:/import:ro" --entrypoint bash backend \
    -c 'cp -a /import/. /dspace/assetstore/ && du -sh /dspace/assetstore'

step "Starting the backend (runs database migrations)"
"${compose[@]}" up -d --wait backend

step "Rebuilding the search index"
"${compose[@]}" exec -T backend /dspace/bin/dspace index-discovery -b

step "Rebuilding the OAI-PMH index"
"${compose[@]}" exec -T backend /dspace/bin/dspace oai import -c

step "Starting the rest of the stack"
"${compose[@]}" up -d

echo
echo "Import done. Check the repository in the browser; usage statistics were not imported."
