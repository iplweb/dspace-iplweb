#!/bin/bash
# Download the IP geolocation database that DSpace uses to put a country and
# city on usage statistics events (usage-statistics.dbfile), see
# docs/configuration.md#usage-statistics-country-and-city-geoip. Installed as /usr/local/bin/dspace-geoip-update;
# run by the backend entrypoint when the file is missing or older than 40 days,
# and monthly by the Cronicle job "geoip-update".
#
# Sources (GEOIP_SOURCE in .env; default: maxmind when MAXMIND_LICENSE_KEY is
# set, else dbip):
#   dbip     DB-IP "IP to City Lite" (https://db-ip.com), MMDB, no account;
#            CC BY 4.0, attribution required (the privacy statement template
#            has it). Published monthly as dbip-city-lite-YYYY-MM.mmdb.gz.
#   maxmind  MaxMind GeoLite2 City, needs a free account: MAXMIND_ACCOUNT_ID
#            and MAXMIND_LICENSE_KEY.
#   off      nothing is downloaded and usage-statistics.dbfile is not set.
#
# The file is written to GEOIP_FILE (default /dspace/geoip/city.mmdb, the
# "geoip" volume), replaced atomically and only after it passed a check. The
# REST API reads it at start: a refreshed file is used from its next start.
#
# Usage: dspace-geoip-update [--if-missing | --max-age-days N]
#   (default: always download; with an option only when the file is missing or,
#   with --max-age-days, older than N days)
set -euo pipefail

file="${GEOIP_FILE:-/dspace/geoip/city.mmdb}"
source="${GEOIP_SOURCE:-}"
if [ -z "$source" ]; then
    if [ -n "${MAXMIND_LICENSE_KEY:-}" ]; then source=maxmind; else source=dbip; fi
fi

log() { echo "geoip: $*" >&2; }

max_age=""
case "${1:-}" in
    "") ;;
    --if-missing) max_age=never ;;
    --max-age-days)
        max_age="${2:-}"
        if ! [[ "$max_age" =~ ^[0-9]+$ ]]; then log "--max-age-days needs a number of days"; exit 2; fi
        ;;
    *) log "usage: dspace-geoip-update [--if-missing | --max-age-days N]"; exit 2 ;;
esac
if [ -n "$max_age" ] && [ -s "$file" ]; then
    if [ "$max_age" = never ] || [ -z "$(find "$file" -mtime +"$max_age")" ]; then
        exit 0
    fi
    log "$file is older than $max_age days, refreshing"
fi
case "$source" in
    off) log "GEOIP_SOURCE=off, nothing to do"; exit 0 ;;
    dbip | maxmind) ;;
    *) log "unknown GEOIP_SOURCE '$source' (dbip, maxmind or off)"; exit 2 ;;
esac

dir="$(dirname "$file")"
mkdir -p "$dir"
work="$(mktemp -d "$dir/.download.XXXXXX")"
trap 'rm -rf "$work"' EXIT

# An MMDB file ends with its metadata, after the marker "\xab\xcd\xefMaxMind.com";
# database_type must be a City database (GeoLite2-City, DBIP-City-Lite), the
# only type DSpace's reader (DatabaseReader.city) accepts.
check() {
    local mmdb="$1" size
    size="$(stat -c %s "$mmdb")"
    if [ "$size" -lt 1000000 ]; then
        log "downloaded file is too small ($size bytes)"
        return 1
    fi
    if ! grep -aq $'\xab\xcd\xefMaxMind\.com' < <(tail -c 200000 "$mmdb"); then
        log "downloaded file is not an MMDB database"
        return 1
    fi
    if ! grep -aqE 'GeoLite2-City|GeoIP2-City|DBIP-City' < <(tail -c 200000 "$mmdb"); then
        log "downloaded database is not a City database"
        return 1
    fi
}

fetch_dbip() {
    local month url
    # The file of the current month appears on the 1st; fall back to last month's.
    for month in "$(date -u +%Y-%m)" "$(date -u -d "$(date -u +%Y-%m-01) -1 month" +%Y-%m)"; do
        url="https://download.db-ip.com/free/dbip-city-lite-${month}.mmdb.gz"
        log "downloading $url"
        if curl -fsSL --retry 3 --connect-timeout 20 --max-time 900 -o "$work/db.mmdb.gz" "$url"; then
            gzip -dc "$work/db.mmdb.gz" > "$work/city.mmdb"
            rm -f "$work/db.mmdb.gz"
            echo "DB-IP IP to City Lite ${month} (https://db-ip.com, CC BY 4.0)" > "$work/source"
            return 0
        fi
    done
    return 1
}

fetch_maxmind() {
    if [ -z "${MAXMIND_ACCOUNT_ID:-}" ] || [ -z "${MAXMIND_LICENSE_KEY:-}" ]; then
        log "GEOIP_SOURCE=maxmind needs MAXMIND_ACCOUNT_ID and MAXMIND_LICENSE_KEY"
        return 1
    fi
    local url="https://download.maxmind.com/geoip/databases/GeoLite2-City/download?suffix=tar.gz"
    log "downloading GeoLite2-City from MaxMind (account ${MAXMIND_ACCOUNT_ID})"
    # The credentials go to curl on stdin, not on its command line (ps).
    if ! printf 'user = "%s:%s"\n' "$MAXMIND_ACCOUNT_ID" "$MAXMIND_LICENSE_KEY" \
        | curl -fsSL --retry 3 --connect-timeout 20 --max-time 900 --config - -o "$work/db.tar.gz" "$url"; then
        return 1
    fi
    tar -xzf "$work/db.tar.gz" -C "$work" --wildcards '*/GeoLite2-City.mmdb'
    mv "$work"/*/GeoLite2-City.mmdb "$work/city.mmdb"
    echo "MaxMind GeoLite2 City ($(date -u +%Y-%m-%d), https://www.maxmind.com)" > "$work/source"
}

if ! "fetch_$source"; then
    log "download failed; usage statistics get no country or city until it succeeds"
    exit 1
fi
check "$work/city.mmdb"
mv -f "$work/city.mmdb" "$file"
mv -f "$work/source" "$file.source"
log "installed $(cat "$file.source") as $file"
