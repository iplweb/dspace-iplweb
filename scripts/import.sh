#!/bin/bash
# Import an existing DSpace installation into this stack:
#   database dump + assetstore -> migrate schema -> rebuild search and OAI indexes.
#
# Usage:
#   scripts/import.sh --db dump.{dump,sql,sql.gz} --assetstore /path/to/assetstore [--yes]
#   scripts/import.sh --db dump.dump --assetstore user@oldhost:/dspace/assetstore
#   scripts/import.sh --db dump.dump --skip-assetstore [--statistics DIR]
#
# The database dump comes from the old server, e.g.
#   pg_dump -Fc -U dspace dspace > dspace.dump
# A remote assetstore (user@host:/path) is first copied with rsync into
# import/assetstore/ (resumable), then into the stack's assetstore volume.
#
# --skip-assetstore: the assetstore is already in place, e.g. the old directory
# bind-mounted with docker-compose.adopt.yml (make adopt does this).
# --statistics DIR: CSV files written by "dspace solr-export-statistics" on the old
# server (statistics_export_*.csv, authority_export_*.csv), imported with
# solr-import-statistics after the reindex; events without a country get one
# from the GeoIP database (dspace-geoip-backfill).
#
# REPLACES the stack's current database and adds to its assetstore.
# Not covered: the handle server (docs/adopt.md).
set -euo pipefail

cd "$(dirname "$0")/.."
compose=(docker compose)

db_dump=""
assetstore=""
skip_assetstore=0
statistics=""
assume_yes=0
while [ $# -gt 0 ]; do
    case "$1" in
        --db) db_dump="$2"; shift 2 ;;
        --assetstore) assetstore="$2"; shift 2 ;;
        --skip-assetstore) skip_assetstore=1; shift ;;
        --statistics) statistics="$2"; shift 2 ;;
        --yes) assume_yes=1; shift ;;
        -h|--help) sed -n '2,24p' "$0"; exit 0 ;;
        *) echo "Unknown argument: $1" >&2; exit 2 ;;
    esac
done
[ -n "$db_dump" ] && [ -f "$db_dump" ] || { echo "--db: file not found: '$db_dump'" >&2; exit 2; }
if [ "$skip_assetstore" -eq 1 ]; then
    [ -z "$assetstore" ] || { echo "--assetstore and --skip-assetstore exclude each other" >&2; exit 2; }
else
    [ -n "$assetstore" ] || { echo "--assetstore (or --skip-assetstore) is required" >&2; exit 2; }
fi
if [ -n "$statistics" ]; then
    [ -d "$statistics" ] || { echo "--statistics: not a directory: '$statistics'" >&2; exit 2; }
    statistics="$(cd "$statistics" && pwd)"
fi

if [ "$assume_yes" -ne 1 ]; then
    read -r -p "This REPLACES the DSpace database of this stack. Continue? [y/N] " answer
    [ "$answer" = y ] || [ "$answer" = Y ] || exit 1
fi

step() { echo; echo "==> $*"; }

# A remote source is rsynced to a local staging directory first.
if [ "$skip_assetstore" -eq 0 ]; then
    if [[ "$assetstore" == *:* && ! -d "$assetstore" ]]; then
        step "Copying assetstore from $assetstore to import/assetstore/"
        mkdir -p import/assetstore
        rsync -a --info=progress2 "${assetstore%/}/" import/assetstore/
        assetstore="import/assetstore"
    fi
    [ -d "$assetstore" ] || { echo "--assetstore: not a directory: '$assetstore'" >&2; exit 2; }
    assetstore="$(cd "$assetstore" && pwd)"
fi

step "Stopping DSpace services"
"${compose[@]}" stop proxy frontend plain cron handle backend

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
    *)        "${compose[@]}" exec -T db pg_restore --no-owner --no-acl --role=dspace -U dspace -d dspace < "$db_dump" ;;
esac

if [ "$skip_assetstore" -eq 0 ]; then
    step "Copying assetstore into the volume"
    "${compose[@]}" run --rm --no-deps -v "$assetstore:/import:ro" --entrypoint bash backend \
        -c 'cp -a /import/. /dspace/assetstore/ && du -sh /dspace/assetstore'
fi

step "Starting the backend (runs database migrations)"
"${compose[@]}" up -d --wait backend

step "Rebuilding the search index"
"${compose[@]}" exec -T backend /dspace/bin/dspace index-discovery -b

step "Rebuilding the OAI-PMH index"
"${compose[@]}" exec -T backend /dspace/bin/dspace oai import -c

# The sitemaps written while the index was rebuilt (the backend's start, the
# nightly task) list only part of the repository: write them again now.
step "Generating the sitemaps"
"${compose[@]}" exec -T backend /dspace/bin/dspace generate-sitemaps

if [ -n "$statistics" ]; then
    for index in statistics authority; do
        compgen -G "$statistics/${index}_export_*.csv" >/dev/null || continue
        step "Importing $index from $statistics"
        "${compose[@]}" run --rm --no-deps -v "$statistics:/import-statistics:ro" \
            --entrypoint /dspace/bin/dspace backend solr-import-statistics -i "$index" -d /import-statistics
    done
fi

step "Starting the rest of the stack"
"${compose[@]}" up -d

# Events of an installation without a GeoIP database have no country or city:
# look their addresses up, as DSpace does for new events (exit 3: no database).
# After the start: the site is up while it runs.
if [ -n "$statistics" ]; then
    step "Country and city for statistics events recorded without them"
    if ! "${compose[@]}" exec -T backend sh -c 'command -v dspace-geoip-backfill' >/dev/null; then
        echo "This backend image has no dspace-geoip-backfill; skipped."
    else
        rc=0
        "${compose[@]}" exec -T backend dspace-geoip-backfill || rc=$?
        if [ "$rc" -eq 3 ]; then
            echo "No GeoIP database (GEOIP_SOURCE=off?): events keep no country. Later: docker compose exec backend dspace-geoip-backfill"
        elif [ "$rc" -ne 0 ]; then
            echo "dspace-geoip-backfill failed (exit $rc); the statistics are imported. Run it again: docker compose exec backend dspace-geoip-backfill" >&2
            exit "$rc"
        fi
    fi
fi

echo
if [ -n "$statistics" ]; then
    echo "Import done. Check the repository in the browser."
else
    echo "Import done. Check the repository in the browser; usage statistics were not imported."
fi
