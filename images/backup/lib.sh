# Shared by dspace-backup and dspace-check (POSIX sh, busybox).
# shellcheck shell=sh

log() { printf '%s %s\n' "$(date '+%F %T')" "$*"; }
die() { log "ERROR: $*" >&2; exit 1; }

# Host name of the site, e.g. repozytorium.example.edu.pl.
site_host() {
    h=${DSPACE_PUBLIC_URL#*://}
    h=${h%%/*}
    printf '%s' "${h%%:*}"
}

# --- Healthchecks (healthchecks.io or self-hosted) ---------------------------
# hc_url <check>: the ping URL of the "backup" or "alive" check, or nothing.
# HEALTHCHECKS_<CHECK>_URL (a full ping URL) wins over HEALTHCHECKS_PING_KEY,
# which names checks by slug (<host with dashes>-<check>) and creates them on
# the first ping.
hc_url() {
    case "$1" in
        backup) full=${HEALTHCHECKS_BACKUP_URL:-} ;;
        alive) full=${HEALTHCHECKS_ALIVE_URL:-} ;;
    esac
    if [ -n "$full" ]; then
        printf '%s' "${full%/}"
    elif [ -n "${HEALTHCHECKS_PING_KEY:-}" ]; then
        slug=$(site_host | tr '.' '-')-$1
        printf '%s/%s/%s' "${HEALTHCHECKS_URL:-https://hc-ping.com}" "$HEALTHCHECKS_PING_KEY" "$slug"
    fi
}

# hc_ping <check> <start|success|fail> [file with the message body]
hc_ping() {
    url=$(hc_url "$1")
    [ -n "$url" ] || return 0
    case "$2" in
        start) url="$url/start" ;;
        fail) url="$url/fail" ;;
    esac
    case "$url" in
        */"${HEALTHCHECKS_PING_KEY:-//}"/*) url="$url?create=1" ;;
    esac
    if [ -n "${3:-}" ] && [ -f "$3" ]; then
        tail -c 10000 "$3" | curl -fsS -m 15 --retry 3 -o /dev/null --data-binary @- "$url" \
            || log "WARNING: Healthchecks ping failed ($1 $2)"
    else
        curl -fsS -m 15 --retry 3 -o /dev/null "$url" || log "WARNING: Healthchecks ping failed ($1 $2)"
    fi
}

# --- GlitchTip / Sentry ------------------------------------------------------
# report <warning|error> <fingerprint> <message>: one event to the project of
# BACKUP_SENTRY_DSN, SENTRY_DSN_BACKEND or SENTRY_DSN (the first set; "off" =
# none). The fingerprint keeps repeats of one problem in one issue.
sentry_dsn() {
    for d in "${BACKUP_SENTRY_DSN:-}" "${SENTRY_DSN_BACKEND:-}" "${SENTRY_DSN:-}"; do
        [ -n "$d" ] || continue
        [ "$d" = off ] && return 0
        printf '%s' "$d"
        return 0
    done
}

report() {
    level=$1 fp=$2 msg=$3
    dsn=$(sentry_dsn)
    [ -n "$dsn" ] || return 0
    scheme=${dsn%%://*}
    rest=${dsn#*://}
    key=${rest%%@*}
    key=${key%%:*}
    hostpath=${rest#*@}
    project=${hostpath##*/}
    base="$scheme://${hostpath%/*}"
    body=$(jq -n --arg msg "$msg" --arg level "$level" --arg fp "$fp" \
        --arg host "$(site_host)" --arg env "${SENTRY_ENVIRONMENT:-production}" \
        --arg rel "dspace-iplweb@${DSPACE_IPLWEB_VERSION:-unknown}-dspace${DSPACE_VERSION:-}" \
        '{message: $msg, level: $level, logger: "dspace-backup", platform: "other",
          server_name: $host, environment: $env, release: $rel,
          fingerprint: ["dspace-backup", $host, $fp], tags: {component: "backup", check: $fp}}')
    printf '%s' "$body" | curl -fsS -m 15 --retry 2 -o /dev/null \
        -H 'Content-Type: application/json' \
        -H "X-Sentry-Auth: Sentry sentry_version=7, sentry_client=dspace-backup/${DSPACE_IPLWEB_VERSION:-0}, sentry_key=$key" \
        --data-binary @- "$base/api/$project/store/" \
        || log "WARNING: could not send the report to GlitchTip/Sentry"
}
