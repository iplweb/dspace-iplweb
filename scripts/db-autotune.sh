#!/usr/bin/env bash
# ============================================================================
# db-autotune.sh - PostgreSQL tuning for the db container, computed ON THE HOST
# ============================================================================
# Adapted from bpp-deploy (iplweb) scripts/db-autotune.sh.
#
#   make db-autotune                     # compute and write postgres/postgresql.env
#   make db-autotune DRY_RUN=1           # only print what would change
#   make db-autotune DIR=/path           # measure the disk in this directory
#   make db-autotune FORCE=1             # even with the db container running
#   scripts/db-autotune.sh --help
#
# What it computes:
#   * memory / WAL / parallelism (pgtune-style formulas, scripts/lib-db-tune.sh)
#     from the RAM and CPUs given to the db container: DB_MEM_LIMIT x 0.95 and
#     DB_CPU_LIMIT from .env (the same values docker-compose.yml uses as
#     mem_limit / cpus). Unset = the whole host (with a warning: the host also
#     runs Solr, the DSpace backend and the frontend).
#   * random_page_cost / effective_io_concurrency / maintenance_io_concurrency
#     from a MEASUREMENT of the disk holding the pgdata volume: fio, random
#     8 kB reads (PostgreSQL page size), queue depth 1, O_DIRECT, ~5 s.
#     Latency -> class -> settings: scripts/lib-db-tune.sh.
#
# Output: postgres/postgresql.env, POSTGRESQL_CONF_<parameter>=<value> lines,
# rewritten WHOLE on every run (git-ignored; only the db service reads it,
# docker-compose.yml env_file). The container (postgres/entrypoint.sh) just
# renders these variables into a config file; it computes nothing.
# The operator's own settings go in postgres/postgresql.local.env (never
# touched here, read after postgresql.env so it wins); parameters set there
# are left out of postgresql.env.
#
# Measure with the db container STOPPED: database traffic and containers
# starting in parallel inflate the latency. With the db running the script
# refuses (--force = measure anyway).
#
# fio: installed if missing (apt-get / dnf, via sudo when not root; never
# asks for a password when stdin is not a terminal). If that is impossible,
# the disk settings stay at PostgreSQL defaults and the script says so.
# ============================================================================
set -uo pipefail

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib-db-tune.sh
. "$REPO_DIR/scripts/lib-db-tune.sh"

RAM_PERCENT=0.95       # share of DB_MEM_LIMIT PostgreSQL plans for
TEST_SIZE_MB=256       # fio test file
TEST_TIME_S=5          # fio read time

ENV_FILE="$REPO_DIR/.env"
OUT_FILE="$REPO_DIR/postgres/postgresql.env"
LOCAL_FILE="$REPO_DIR/postgres/postgresql.local.env"
DRY_RUN=0
FORCE_RUN=0
NO_DISK=0
BENCH_DIR="${DIR:-}"
[ "${FORCE:-}" = "1" ] && FORCE_RUN=1

usage() {
    cat <<EOF
Usage: $0 [--dry-run] [--dir DIR] [--force] [--no-disk] [--env-file FILE] [--out FILE]

  --dry-run        compute and print the settings and the diff, write nothing
                   (fio is used if present, but not installed)
  --dir DIR        measure the disk in DIR (default: the pgdata volume)
  --force          run even if the db container is running (noisy measurement)
  --no-disk        skip the disk measurement (disk settings stay PostgreSQL defaults)
  --env-file FILE  .env to read DB_MEM_LIMIT / DB_CPU_LIMIT from (default: $REPO_DIR/.env)
  --out FILE       file to write (default: $REPO_DIR/postgres/postgresql.env);
                   settings in postgresql.local.env next to it are left out

Environment: DIR, FORCE=1 (as from make), COMPOSE_PROJECT_NAME.
EOF
}

while [ $# -gt 0 ]; do
    case "$1" in
        --dry-run) DRY_RUN=1 ;;
        --force) FORCE_RUN=1 ;;
        --no-disk) NO_DISK=1 ;;
        --dir) [ $# -ge 2 ] || { usage >&2; exit 2; }; BENCH_DIR="$2"; shift ;;
        --dir=*) BENCH_DIR="${1#--dir=}" ;;
        --env-file) [ $# -ge 2 ] || { usage >&2; exit 2; }; ENV_FILE="$2"; shift ;;
        --env-file=*) ENV_FILE="${1#--env-file=}" ;;
        --out) [ $# -ge 2 ] || { usage >&2; exit 2; }; OUT_FILE="$2"; shift ;;
        --out=*) OUT_FILE="${1#--out=}" ;;
        -h|--help) usage; exit 0 ;;
        *) echo "unknown option: $1" >&2; usage >&2; exit 2 ;;
    esac
    shift
done

info() { echo "  $*"; }
warn() { echo "  WARNING: $*" >&2; }
die()  { echo "ERROR: $*" >&2; exit 1; }

[ -f "$ENV_FILE" ] || die "$ENV_FILE not found (make init creates it)"
if grep -qE '^[[:space:]]*POSTGRESQL_CONF_' "$ENV_FILE"; then
    warn "$ENV_FILE has POSTGRESQL_CONF_* lines: the db service no longer reads .env, so they"
    warn "  have no effect. Move your own ones to postgres/postgresql.local.env and delete the"
    warn "  old '# >>> make db-autotune' block."
fi
OUT_DIR="$(cd "$(dirname "$OUT_FILE")" && pwd)" || die "no directory for $OUT_FILE"
OUT_FILE="$OUT_DIR/$(basename "$OUT_FILE")"
LOCAL_FILE="$OUT_DIR/postgresql.local.env"

# get VAR - last value of VAR in .env, without \r, surrounding blanks and quotes
get() {
    grep -E "^$1=" "$ENV_FILE" | tail -1 | cut -d= -f2- | tr -d '\r' \
        | sed "s/^[[:space:]]*//; s/[[:space:]]*\$//; s/^\"\\(.*\\)\"\$/\\1/; s/^'\\(.*\\)'\$/\\1/"
}

# Docker memory notation (2g, 1536m, 512M, 4GB; bare number = bytes) -> MB
mem_to_mb() {
    printf '%s' "$1" | LC_ALL=C awk '
        match(tolower($0), /^[0-9]+(\.[0-9]+)?(b|k|kb|m|mb|g|gb)?$/) {
            v = $0 + 0; u = tolower($0); sub(/^[0-9.]+/, "", u)
            if (u == "" || u == "b") v = v / 1048576
            else if (u ~ /^k/) v = v / 1024
            else if (u ~ /^g/) v = v * 1024
            printf "%d", v; ok = 1
        }
        END { exit ok ? 0 : 1 }'
}

host_ram_mb() { awk '/^MemTotal:/ { printf "%d", $2 / 1024; exit }' /proc/meminfo; }
host_nproc() { getconf _NPROCESSORS_ONLN 2>/dev/null || nproc; }

[ "$(uname -s)" = "Linux" ] || die "Linux only (on other systems the data lives in Docker's VM)"

# --- RAM and CPUs given to the database -------------------------------------
HOST_RAM_MB="$(host_ram_mb)"
HOST_NPROC="$(host_nproc)"
_lim="$(get DB_MEM_LIMIT)"
if [ -z "$_lim" ] || [ "$_lim" = "0" ]; then
    _lim_mb="$HOST_RAM_MB"
    RAM_SRC="host RAM, DB_MEM_LIMIT not set"
    warn "DB_MEM_LIMIT is not set - tuning for ALL host RAM ($HOST_RAM_MB MB)."
    warn "  The host also runs Solr, the DSpace backend and the frontend; consider setting DB_MEM_LIMIT."
elif _lim_mb="$(mem_to_mb "$_lim")"; then
    RAM_SRC="DB_MEM_LIMIT=$_lim"
    if [ "$_lim_mb" -gt "$HOST_RAM_MB" ]; then
        warn "DB_MEM_LIMIT ($_lim_mb MB) > host RAM ($HOST_RAM_MB MB) - using host RAM"
        _lim_mb="$HOST_RAM_MB"
        RAM_SRC="host RAM, DB_MEM_LIMIT=$_lim larger than host"
    fi
else
    die "cannot parse DB_MEM_LIMIT='$_lim' (use e.g. 4g, 1536m)"
fi
RAM_MB="$(LC_ALL=C awk -v m="$_lim_mb" -v p="$RAM_PERCENT" 'BEGIN { printf "%d", m * p }')"
[ "$RAM_MB" -ge 256 ] || die "database RAM $RAM_MB MB is too small (minimum 256 MB)"
RAM_DESC="$RAM_MB MB ($RAM_SRC, x $RAM_PERCENT)"

_cpu="$(get DB_CPU_LIMIT)"
if [ -z "$_cpu" ] || [ "$_cpu" = "0" ]; then
    CPU="$HOST_NPROC"
    CPU_DESC="$CPU (all host cores, DB_CPU_LIMIT not set)"
    warn "DB_CPU_LIMIT is not set - tuning for all $CPU host cores."
elif CPU="$(printf '%s' "$_cpu" | LC_ALL=C awk '
        /^[0-9]+(\.[0-9]+)?$/ { v = $0 + 0; c = int(v); if (c < v) c++; if (c < 1) c = 1; print c; ok = 1 }
        END { exit ok ? 0 : 1 }')"; then
    # fractional limits (1.5) round up to a whole core
    [ "$CPU" -gt "$HOST_NPROC" ] && CPU="$HOST_NPROC"
    CPU_DESC="$CPU (DB_CPU_LIMIT=$_cpu)"
else
    die "cannot parse DB_CPU_LIMIT='$_cpu' (use e.g. 2 or 1.5)"
fi
INPUT_TXT="DB_MEM_LIMIT=${_lim:-unset} DB_CPU_LIMIT=${_cpu:-unset}"

# --- Docker: compose project, db container, pgdata volume --------------------
# Compose project name as `docker compose` derives it: COMPOSE_PROJECT_NAME
# (environment, then .env), else the directory name, lowercased, [a-z0-9_-].
PROJECT="${COMPOSE_PROJECT_NAME:-$(get COMPOSE_PROJECT_NAME)}"
if [ -z "$PROJECT" ]; then
    PROJECT="$(basename "$REPO_DIR" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9_-')"
fi
HAVE_DOCKER=0
if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    HAVE_DOCKER=1
else
    warn "docker is not reachable - cannot check the db container nor locate the pgdata volume"
fi

if [ "$HAVE_DOCKER" -eq 1 ]; then
    running="$(docker ps -q --filter "label=com.docker.compose.project=$PROJECT" \
        --filter "label=com.docker.compose.service=db")"
    if [ -n "$running" ]; then
        if [ "$FORCE_RUN" -eq 1 ]; then
            warn "the db container of project '$PROJECT' is running - the measured latency may be too high"
        elif [ "$NO_DISK" -eq 0 ]; then
            die "the db container of project '$PROJECT' is running - the disk measurement would be skewed.
       Stop it first: docker compose stop db && make db-autotune && docker compose up -d db
       (or FORCE=1 / --force to measure anyway, or --no-disk to skip the measurement)"
        fi
    fi
fi

SUDO=""
# sudo usable? Never prompts for a password without a terminal.
sudo_cmd() {
    command -v sudo >/dev/null 2>&1 || return 1
    if [ -t 0 ]; then echo "sudo"; return 0; fi
    sudo -n true 2>/dev/null || return 1
    echo "sudo -n"
}

# Mount entry from /proc/self/mountinfo for a path (longest matching mount
# point; needs no access to the directory - /var/lib/docker is 0710 root).
# Prints "maj:min<TAB>fstype<TAB>source<TAB>mountpoint".
mount_of() {
    awk -v p="$1" '
        {
            mp = $5; gsub(/\\040/, " ", mp)
            for (i = 7; i <= NF; i++) if ($i == "-") break
            if (mp == "/" || p == mp || index(p, mp "/") == 1) {
                if (length(mp) >= best) { best = length(mp); w = $3 "\t" $(i + 1) "\t" $(i + 2) "\t" mp }
            }
        }
        END { if (w == "") exit 1; print w }' /proc/self/mountinfo
}

# --- fio ------------------------------------------------------------------
ensure_fio() {
    command -v fio >/dev/null 2>&1 && return 0
    if [ "$DRY_RUN" -eq 1 ]; then
        warn "fio is not installed (--dry-run does not install packages)"
        return 1
    fi
    local pm s=""
    if command -v apt-get >/dev/null 2>&1; then pm=apt-get
    elif command -v dnf >/dev/null 2>&1; then pm=dnf
    else
        warn "fio is not installed and no apt-get/dnf found - install fio by hand"
        return 1
    fi
    if [ "$(id -u)" -ne 0 ]; then
        s="$(sudo_cmd)" || {
            warn "fio is not installed and installing it needs root (no passwordless sudo) - run: sudo $pm install fio"
            return 1
        }
    fi
    info "fio is not installed - installing it ($pm${s:+ via $s})..."
    # $s: empty or "sudo [-n]", split on purpose
    # shellcheck disable=SC2086
    case "$pm" in
        apt-get)
            $s env DEBIAN_FRONTEND=noninteractive apt-get install -y -q fio >/dev/null \
                || { info "apt-get install failed - running apt-get update and retrying..."
                     $s apt-get update -q >/dev/null
                     $s env DEBIAN_FRONTEND=noninteractive apt-get install -y -q fio >/dev/null; } ;;
        dnf)
            $s dnf install -y -q fio >/dev/null ;;
    esac
    if command -v fio >/dev/null 2>&1; then
        info "fio installed: $(fio --version)"
        return 0
    fi
    warn "installing fio failed (no network? no permissions?)"
    return 1
}

# fio: random 8 kB reads, queue depth 1, O_DIRECT. fio lays out the test file
# itself (real data, not holes - holes read "for free").
# Prints "latency_us iops", or exit 1.
measure_fio() {
    local dir="$1" out iops
    # shellcheck disable=SC2086  # $SUDO: empty or "sudo [-n]"
    out="$($SUDO fio --name=db-autotune --directory="$dir" --filename=db-autotune.fio \
        --size="${TEST_SIZE_MB}M" --rw=randread --bs=8k --direct=1 --ioengine=psync \
        --iodepth=1 --numjobs=1 --runtime="$TEST_TIME_S" --time_based --minimal 2>&1)" || {
        warn "fio failed: $(printf '%s' "$out" | tail -1)"
        return 1
    }
    # terse v3: field 5 = error, field 8 = read IOPS
    iops="$(printf '%s\n' "$out" | awk -F';' 'NF > 8 && $5 == 0 { print int($8); exit }')"
    case "$iops" in ''|0|*[!0-9]*) warn "fio: unreadable result"; return 1 ;; esac
    awk -v i="$iops" 'BEGIN { printf "%d %d", 1000000 / i, i }'
}

# --- where to measure --------------------------------------------------------
DISK_DESC=""; FSTYPE=""; LAT_US=""; IOPS=""; METHOD=""; CLASS=""; BENCH_TMP=""
# shellcheck disable=SC2317,SC2329  # called from trap
cleanup() {
    # shellcheck disable=SC2086
    if [ -n "$BENCH_TMP" ]; then $SUDO rm -rf "$BENCH_TMP"; fi
    return 0
}
trap cleanup EXIT

if [ "$NO_DISK" -eq 1 ]; then
    DISK_RESULT="not measured (--no-disk) - disk settings stay PostgreSQL defaults (random_page_cost 4.0)"
else
    if [ -n "$BENCH_DIR" ]; then
        [ -d "$BENCH_DIR" ] || die "--dir $BENCH_DIR: no such directory"
        DATA="$BENCH_DIR"; DATA_SRC="given directory"
    elif [ "$HAVE_DOCKER" -eq 1 ] && DATA="$(docker volume inspect -f '{{.Mountpoint}}' "${PROJECT}_pgdata" 2>/dev/null)" && [ -n "$DATA" ]; then
        DATA_SRC="volume ${PROJECT}_pgdata"
    elif [ "$HAVE_DOCKER" -eq 1 ] && DATA="$(docker info -f '{{.DockerRootDir}}')" && [ -n "$DATA" ]; then
        DATA_SRC="Docker root dir; volume ${PROJECT}_pgdata does not exist yet"
    else
        DATA="$PWD"; DATA_SRC="current directory; Docker data dir unknown"
        warn "measuring in the current directory ($DATA) - it may not be the disk PostgreSQL will use"
    fi
    DATA="$(readlink -m "$DATA")"
    DISK_DESC="$DATA ($DATA_SRC)"

    if MNT="$(mount_of "$DATA")"; then
        IFS=$'\t' read -r MAJMIN FSTYPE FSSRC _mp <<<"$MNT"
        DISK_DESC="$DISK_DESC -> $FSSRC ($FSTYPE)"
    else
        MAJMIN=""
    fi

    # Test file next to the data, on the SAME filesystem. Not inside PGDATA
    # itself: for a volume (.../_data) use the volume directory.
    WHERE="$DATA"
    [ -z "$BENCH_DIR" ] && [ "$(basename "$DATA")" = "_data" ] && WHERE="$(dirname "$DATA")"
    if [ -w "$WHERE" ]; then
        BENCH_TMP="$(mktemp -d "$WHERE/.db-autotune.XXXXXX")" || BENCH_TMP=""
    fi
    # Not writable (Docker's directories belong to root): any writable
    # directory on the same filesystem gives the same measurement.
    if [ -z "$BENCH_TMP" ] && [ -z "$BENCH_DIR" ] && [ -n "$MAJMIN" ]; then
        for c in /var/tmp "$REPO_DIR" "${HOME:-}" /tmp; do
            if [ -z "$c" ] || [ ! -d "$c" ] || [ ! -w "$c" ]; then continue; fi
            _m="$(mount_of "$(readlink -m "$c")")" || continue
            [ "$(cut -f1 <<<"$_m")" = "$MAJMIN" ] || continue
            BENCH_TMP="$(mktemp -d "$c/.db-autotune.XXXXXX")" && { info "measuring in $c (same filesystem as $DATA)"; break; }
            BENCH_TMP=""
        done
    fi
    if [ -z "$BENCH_TMP" ] && [ -z "$BENCH_DIR" ] && SUDO="$(sudo_cmd)"; then
        info "$WHERE is not writable for $(id -un) - measuring via $SUDO"
        # shellcheck disable=SC2086
        BENCH_TMP="$($SUDO mktemp -d "$WHERE/.db-autotune.XXXXXX")" || { BENCH_TMP=""; SUDO=""; }
    fi

    case "$FSTYPE" in tmpfs|ramfs|overlay)
        warn "$DATA is on $FSTYPE - this is not a real disk, the result is meaningless" ;;
    esac

    if [ -z "$BENCH_TMP" ]; then
        warn "no writable directory on the PostgreSQL data filesystem (no passwordless sudo either)"
        warn "  run as root, from a terminal (sudo can ask for the password), or give --dir / DIR="
    else
        # shellcheck disable=SC2086
        free_mb="$($SUDO df -Pk "$BENCH_TMP" | awk 'NR == 2 { printf "%d", $4 / 1024 }')"
        if [ -n "$free_mb" ] && [ "$free_mb" -lt $(( TEST_SIZE_MB * 4 )) ]; then
            warn "not enough free space to measure ($free_mb MB free, need $(( TEST_SIZE_MB * 4 )) MB)"
        elif ensure_fio; then
            info "disk measurement: $DISK_DESC"
            info "  random 8 kB reads, queue depth 1, O_DIRECT, ${TEST_SIZE_MB} MB file, ${TEST_TIME_S} s..."
            if _w="$(measure_fio "$BENCH_TMP")"; then
                LAT_US="${_w% *}"; IOPS="${_w#* }"
                METHOD="$(fio --version)"
            fi
        fi
    fi

    if [ -n "$LAT_US" ]; then
        CLASS="$(dbtune_class_from_latency_us "$LAT_US")"
        DISK_RESULT="$METHOD: mean $(LC_ALL=C awk -v u="$LAT_US" 'BEGIN { printf "%.2f", u / 1000 }') ms, $IOPS IOPS -> class $CLASS"
    else
        DISK_RESULT="not measured - disk settings stay PostgreSQL defaults (random_page_cost 4.0)"
        warn "$DISK_RESULT"
    fi
fi

# --- settings -------------------------------------------------------------
LINES="$(dbtune_memory_cpu_lines "$RAM_MB" "$CPU")" || die "computing the settings failed"
if [ -n "$CLASS" ]; then
    LINES="$(dbtune_merge_lines "$LINES" "$(dbtune_disk_settings "$CLASS")")"
fi

# Parameters the operator set in postgresql.local.env - not duplicated (that
# file wins anyway; this keeps postgresql.env honest about what applies).
OWN=""
if [ -f "$LOCAL_FILE" ]; then
    OWN="$(sed -n 's/^[[:space:]]*POSTGRESQL_CONF_\([A-Za-z0-9_.]*\)=.*/\1/p' "$LOCAL_FILE")"
fi

CONTENT="# Written by make db-autotune ($(date '+%Y-%m-%d %H:%M')); the next run rewrites
# this WHOLE file. Your own settings: postgres/postgresql.local.env (same
# format, wins over this file). postgres/entrypoint.sh renders these 1:1 into
# the PostgreSQL config; apply with: docker compose up -d db
# Database RAM: $RAM_DESC; cores: $CPU_DESC
# Disk: ${DISK_DESC:-not measured}
# Result: $DISK_RESULT
# input: $INPUT_TXT"
SKIPPED=""
while IFS= read -r l; do
    [ -n "$l" ] || continue
    k="${l%% = *}"; v="${l#* = }"
    if [ -n "$OWN" ] && grep -qxF "$k" <<<"$OWN"; then
        SKIPPED="$SKIPPED $k"
        continue
    fi
    CONTENT="$CONTENT
POSTGRESQL_CONF_$k=$v"
done <<<"$LINES"

# Temp file in the same directory, owner-only (umask 077 in the subshell).
tmp="$OUT_DIR/.postgresql.env.db-autotune.$$"
trap 'cleanup; rm -f "$tmp"' EXIT
( umask 077; printf '%s\n' "$CONTENT" > "$tmp" ) || die "cannot write $tmp"

echo
info "Database RAM: $RAM_DESC; cores: $CPU_DESC"
info "Disk: $DISK_RESULT"
[ -n "$SKIPPED" ] && info "Skipped (set by you in $LOCAL_FILE):$SKIPPED"
echo
if [ -f "$OUT_FILE" ]; then
    info "Changes to $OUT_FILE:"
    # diff exits 1 when the files differ - that is the expected case here
    diff -u --label "$OUT_FILE" --label "$OUT_FILE (new)" "$OUT_FILE" "$tmp" | sed 's/^/    /'
    [ "${PIPESTATUS[0]}" -le 1 ] || die "diff failed"
else
    info "New $OUT_FILE:"
    sed 's/^/    /' "$tmp"
fi

if [ "$DRY_RUN" -eq 1 ]; then
    echo
    info "--dry-run: $OUT_FILE not changed."
    exit 0
fi
mv -f "$tmp" "$OUT_FILE" || die "cannot write $OUT_FILE"
echo
info "Written. Apply with: docker compose up -d db   (recreates the db container - short database outage)"
exit 0
