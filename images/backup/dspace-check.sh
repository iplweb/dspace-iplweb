#!/bin/sh
# dspace-check [--quiet]: is the stack alive? REST API, web interface through
# the proxy, TLS certificate, free disk space and the age of the last backup.
# Pings the Healthchecks "alive" check (success, or fail with the reasons);
# exit 1 when something is wrong. docs/backup.md#monitoring.
set -u
# shellcheck source=images/backup/lib.sh
. /usr/local/lib/dspace-backup/lib.sh

quiet=0
[ "${1:-}" = --quiet ] && quiet=1
out=$(mktemp)
trap 'rm -f "$out"' EXIT
problems=0
ok() { echo "OK    $*" >> "$out"; }
bad() { echo "FAIL  $*" >> "$out"; problems=$((problems + 1)); }

host=$(site_host)

# REST API, inside the stack's network.
code=$(curl -s -o /dev/null -m 30 -w '%{http_code}' "${BACKEND_URL:-http://backend:8080}/server/api")
if [ "$code" = 200 ]; then ok "REST API ($code)"; else bad "REST API answers $code"; fi

# The web interface through the proxy, under the public host name (the server
# often cannot reach its own public address: no hairpin NAT).
case "${DSPACE_PUBLIC_URL:-}" in
    https://*)
        port=443
        code=$(curl -s -o /dev/null -m 30 -w '%{http_code}' -k \
            --connect-to "$host:443:${PROXY_HOST:-proxy}:443" "https://$host/")
        ;;
    *)
        port=80
        code=$(curl -s -o /dev/null -m 30 -w '%{http_code}' \
            --connect-to "$host:80:${PROXY_HOST:-proxy}:80" "http://$host/")
        ;;
esac
case "$code" in
    2??|3??) ok "web interface ($code)" ;;
    *) bad "web interface answers $code" ;;
esac

# Certificate served by the proxy for the public host name.
if [ "$port" = 443 ] && [ "${BACKUP_CHECK_TLS:-1}" != 0 ]; then
    end=$(echo | openssl s_client -connect "${PROXY_HOST:-proxy}:443" -servername "$host" 2>/dev/null \
        | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)
    if [ -z "$end" ]; then
        bad "TLS certificate: none served for $host"
    else
        days=$(( ($(date -d "$end" +%s) - $(date +%s)) / 86400 ))
        min=${BACKUP_TLS_MIN_DAYS:-14}
        if [ "$days" -lt "$min" ]; then
            bad "TLS certificate expires in $days days ($end)"
        else
            ok "TLS certificate valid $days more days"
        fi
    fi
fi

# Disk of the backups directory (the host's disk).
read -r free_kb used <<EOT
$(df -Pk /backups | awk 'NR==2 {sub("%", "", $5); print $4, $5}')
EOT
free_gb=$(( free_kb / 1024 / 1024 ))
if [ "$used" -gt "${BACKUP_DISK_MAX_PCT:-85}" ] || [ "$free_gb" -lt "${BACKUP_MIN_FREE_GB:-5}" ]; then
    bad "disk ${used}% full, ${free_gb} GB free"
else
    ok "disk ${used}% full, ${free_gb} GB free"
fi

# Age of the newest backup (when backups are on).
if [ "${BACKUP_ENABLED:-1}" != 0 ] && [ "${BACKUP_SCHEDULE_DAILY:-}" != off ]; then
    newest=$(find /backups/auto -mindepth 1 -maxdepth 1 -type d \( -name '*-daily' -o -name '*-full' \) \
        -exec basename {} \; 2>/dev/null | sort -r | head -1)
    if [ -z "$newest" ]; then
        bad "no backup in backups/auto/ yet"
    else
        ts=$(echo "$newest" | sed -E 's/^([0-9]{4})([0-9]{2})([0-9]{2})-([0-9]{2})([0-9]{2})([0-9]{2}).*/\1-\2-\3 \4:\5:\6/')
        age_h=$(( ($(date +%s) - $(date -d "$ts" +%s)) / 3600 ))
        max=${BACKUP_MAX_AGE_HOURS:-30}
        if [ "$age_h" -gt "$max" ]; then
            bad "newest backup $newest is $age_h h old"
        else
            ok "newest backup $newest ($age_h h old)"
        fi
    fi
fi

if [ "$problems" -eq 0 ]; then
    hc_ping alive success "$out"
else
    hc_ping alive fail "$out"
fi
if [ "$quiet" -eq 0 ] || [ "$problems" -ne 0 ]; then
    sed "s/^/$(date '+%F %T') /" "$out"
fi
[ "$problems" -eq 0 ]
