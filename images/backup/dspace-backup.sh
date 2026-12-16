#!/bin/sh
# dspace-backup daily|full: one backup of the stack into /backups/auto/<date>-<kind>/,
# then local retention and, with BACKUP_RCLONE_REMOTE, an upload to an rclone
# remote (crypt: encrypted on this server). Pings Healthchecks (start, success,
# fail) and reports problems to GlitchTip/Sentry. docs/backup.md.
#
#   daily  database, usage statistics (Solr), configuration (.env, site/,
#          proxy/, ...), Cronicle and MCP data
#   full   the same and the assetstore (the repository's files)
set -eu
umask 077
# shellcheck source=images/backup/lib.sh
. /usr/local/lib/dspace-backup/lib.sh

kind=${1:-}
case "$kind" in
    daily|full) ;;
    *) echo "usage: dspace-backup daily|full" >&2; exit 2 ;;
esac

# Everything written belongs to the owner of backups/ (the host user), mode 600/700.
root=/backups/auto
owner=$(stat -c %u:%g /backups)
mkdir -p "$root"
chmod 700 "$root"
chown "$owner" "$root"

exec 9>"$root/.lock"
flock -n 9 || die "another backup is running"

name=$(date +%Y%m%d-%H%M%S)-$kind
dir="$root/$name.part"
mkdir -m 700 "$dir"
logf="$root/.last-$kind.log"
: > "$logf"
chown "$owner" "$root/.lock" "$logf"
step=start

finish_fail() {
    rc=$?
    [ "$rc" -eq 0 ] && return 0
    log "FAILED at step '$step' (exit $rc)" >> "$logf"
    cat "$logf" >&2 2>/dev/null || true
    hc_ping backup fail "$logf"
    report error "failed-$step" "Backup $kind of $(site_host) failed at step '$step' (exit $rc)"
    # A finished backup stays when only the upload or the retention failed.
    case "$dir" in *.part) rm -rf "$dir" ;; esac
    exit "$rc"
}
trap finish_fail EXIT

run() { log "$*" | tee -a "$logf"; }

hc_ping backup start
run "backup $name started (dspace-iplweb ${DSPACE_IPLWEB_VERSION:-?})"

# --- Free space ----------------------------------------------------------------
step=disk
need_kb=200000
[ "$kind" = full ] && need_kb=$((need_kb + $(du -sk /data/assetstore | cut -f1)))
min_free_kb=$(( ${BACKUP_MIN_FREE_GB:-5} * 1024 * 1024 ))
avail_kb=$(df -Pk /backups | awk 'NR==2 {print $4}')
if [ "$avail_kb" -lt $((need_kb + min_free_kb)) ]; then
    report error "no-space" "Backup $kind of $(site_host): not enough disk space (free $((avail_kb / 1024)) MB, needed $(( (need_kb + min_free_kb) / 1024 )) MB)"
    die "not enough disk space: free $((avail_kb / 1024)) MB, needed $(( (need_kb + min_free_kb) / 1024 )) MB" 2>>"$logf"
fi

# --- Database ------------------------------------------------------------------
step=database
export PGHOST="${PGHOST:-db}" PGUSER="${PGUSER:-dspace}" PGDATABASE="${PGDATABASE:-dspace}"
export PGPASSWORD="${POSTGRES_PASSWORD:?POSTGRES_PASSWORD is not set}"
pg_dump -Fc -f "$dir/dspace.dump"
items=$(psql -tAc "select count(*) from item where in_archive and not withdrawn")
bitstreams=$(psql -tAc "select count(*) from bitstream where not deleted")
run "database: $(du -h "$dir/dspace.dump" | cut -f1), $items items, $bitstreams bitstreams"

# --- Solr cores that cannot be rebuilt (usage statistics) ------------------------
step=solr
solr_docs=""
for core in ${BACKUP_SOLR_CORES:-statistics}; do
    if ! curl -fsS -m 30 -o /dev/null "${SOLR_URL:-http://solr:8983/solr}/$core/admin/ping"; then
        run "WARNING: Solr core $core does not answer, not backed up"
        report warning "solr-$core" "Backup of $(site_host): Solr core $core does not answer"
        continue
    fi
    n=$(dspace-solr-export "$core" "$dir/solr-$core.jsonl.gz")
    solr_docs="$solr_docs $core=$n"
    run "solr $core: $n documents"
done

# --- Configuration -------------------------------------------------------------
step=config
cd /stack
set --
for f in .env VERSION proxy postgres/postgresql.env postgres/postgresql.local.env handle-server \
         docker-compose*.yml; do
    [ -e "$f" ] && set -- "$@" "$f"
done
tar -czf "$dir/config.tar.gz" --exclude='*.part' "$@"
cd /
if [ -d /stack-site ]; then
    tar -czf "$dir/site.tar.gz" -C /stack-site .
fi
run "configuration: $* site/"

step=app-data
set --
for d in cronicle mcp; do [ -d "/data/$d" ] && set -- "$@" "$d"; done
[ $# -eq 0 ] || tar -czf "$dir/app-data.tar.gz" -C /data "$@"

# --- Assetstore ----------------------------------------------------------------
files=""
if [ "$kind" = full ]; then
    step=assetstore
    files=$(find /data/assetstore -type f | wc -l)
    # PDFs hardly compress: plain tar.
    tar -cf "$dir/assetstore.tar" -C /data/assetstore .
    run "assetstore: $files files, $(du -h "$dir/assetstore.tar" | cut -f1)"
fi

# --- Manifest, checksums, permissions ---------------------------------------------
step=manifest
cp "$logf" "$dir/backup.log"
{
    echo "name=$name"
    echo "kind=$kind"
    echo "date=$(date -Iseconds)"
    echo "site=${DSPACE_PUBLIC_URL:-}"
    echo "stack_version=${DSPACE_IPLWEB_VERSION:-}"
    echo "dspace_version=${DSPACE_VERSION:-}"
    echo "items=$items"
    echo "bitstreams=$bitstreams"
    [ -z "$files" ] || echo "assetstore_files=$files"
    echo "solr=${solr_docs# }"
} > "$dir/MANIFEST"
(cd "$dir" && sha256sum -- * > SHA256SUMS)
chmod 600 "$dir"/*
chown -R "$owner" "$dir"
final="$root/$name"
mv "$dir" "$final"
dir=$final
run "written: $final ($(du -sh "$final" | cut -f1))"

# --- Local retention -------------------------------------------------------------
step=retention
prune() {
    keep=$1 suffix=$2
    find "$root" -mindepth 1 -maxdepth 1 -type d -name "*-$suffix" | sort -r | tail -n +$((keep + 1)) | while read -r old; do
        rm -rf "$old"
        log "removed old backup $(basename "$old")"
    done
}
prune "${BACKUP_KEEP_DAILY:-7}" daily | tee -a "$logf"
prune "${BACKUP_KEEP_FULL:-2}" full | tee -a "$logf"

# --- Upload ----------------------------------------------------------------------
if [ -n "${BACKUP_RCLONE_REMOTE:-}" ]; then
    step=upload
    remote=$BACKUP_RCLONE_REMOTE
    rname=${remote%%:*}
    rtype=$(rclone listremotes --long 2>/dev/null | awk -v r="$rname:" '$1 == r {print $2}')
    [ -n "$rtype" ] || die "rclone remote '$rname' is not configured (make backup-rclone-config)" 2>>"$logf"
    if [ "$rtype" != crypt ] && [ "${BACKUP_RCLONE_ALLOW_UNENCRYPTED:-0}" != 1 ]; then
        die "rclone remote '$rname' is of type $rtype, not crypt: refusing to upload unencrypted (BACKUP_RCLONE_ALLOW_UNENCRYPTED=1 to allow)" 2>>"$logf"
    fi
    case "$remote" in *:) base=$remote ;; *) base=${remote%/}/ ;; esac
    if [ "${BACKUP_RCLONE_UPLOAD:-all}" = all ] || [ "$kind" = full ]; then
        month=$(date +%Y-%m)
        rclone copy --no-traverse "$dir" "$base$month/$name" 2>>"$logf"
        run "uploaded to $base$month/$name"
        keep=${BACKUP_RCLONE_KEEP_MONTHS:-12}
        cutoff=$(date -d "$(date +%Y-%m-15) -$keep months" +%Y-%m)
        months=$(rclone lsf --dirs-only "$base" 2>>"$logf" | sed 's,/$,,' | grep -E '^[0-9]{4}-[0-9]{2}$' || true)
        for m in $months; do
            if [ "$(echo "$m" | tr -d -)" -le "$(echo "$cutoff" | tr -d -)" ]; then
                rclone purge "$base$m" 2>>"$logf"
                run "removed $base$m from the remote (older than $keep months)"
            fi
        done
    fi
fi

# --- Done ------------------------------------------------------------------------
step=finish
used=$(df -P /backups | awk 'NR==2 {sub("%", "", $5); print $5}')
if [ "$used" -gt "${BACKUP_DISK_MAX_PCT:-85}" ]; then
    run "WARNING: disk ${used}% full"
    report warning "disk" "$(site_host): disk ${used}% full after the backup"
fi
run "backup $name done"
trap - EXIT
hc_ping backup success "$logf"
