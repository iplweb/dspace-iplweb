#!/bin/bash
# Entrypoint of the "handle" service: the CNRI Handle server bundled with DSpace,
# resolving the repository's handles from the DSpace database through
# org.dspace.handle.HandlePlugin. Runs from the backend image; this file is
# bind-mounted (like postgres/entrypoint.sh), so it needs no image rebuild.
# See docs/handle-server.md.
#
#   dspace-handle-server          start the server (the default command)
#   dspace-handle-server health   healthcheck: resolve the Site handle <prefix>/0
#
# Watchdog: Docker only marks a container "unhealthy", it does not restart it.
# So the server runs under this script, which asks it the health question every
# HANDLE_WATCHDOG_INTERVAL s (default 30) after HANDLE_WATCHDOG_GRACE s (default
# 180) and stops it after HANDLE_WATCHDOG_FAILURES failures in a row (default 6,
# 3 min; 0 = no watchdog): the container exits and restart: unless-stopped
# starts it again. A server that exits by itself (also when its
# delete_this_to_stop_server is removed) ends the container the same way.
#
# The server directory (/dspace/handle-server = HANDLE_SERVER_DIR on the host)
# holds config.dct, siteinfo.json (or siteinfo.bin), sitebndl.zip and the
# private keys. Without config.dct it is generated once, non-interactively,
# the way DSpace's bin/make-handle-config does it, from:
#   HANDLE_PUBLIC_ADDRESS   IPv4 address (or host name) clients connect to;
#                           default: the host of DSPACE_PUBLIC_URL, resolved
#   HANDLE_PORT             TCP+UDP port (default 2641)
#   HANDLE_HTTP_PORT        HTTP interface port (default 8000)
#   HANDLE_CONTACT_EMAIL    contact e-mail in the site record (default: mail.admin,
#                           then ADMIN_EMAIL)
# An existing directory (e.g. from an old installation) is used as it is, except
# that the server binds to all addresses inside the container.
set -euo pipefail

DIR=/dspace/handle-server
HANDLE_PORT="${HANDLE_PORT:-2641}"
HANDLE_HTTP_PORT="${HANDLE_HTTP_PORT:-8000}"
HEALTH_FILE="${HANDLE_HEALTH_FILE:-/tmp/handle-health-handle}"

log() { echo "handle-server: $*" >&2; }
die() {
    log "ERROR: $*"
    exit 1
}

dsprop() { /dspace/bin/dspace dsprop --property "$1"; }

# The Site object's handle (<prefix>/0) exists in every DSpace database:
# this goes through the HTTP interface, the plugin and the database.
health() {
    [ -s "$HEALTH_FILE" ] || return 1
    curl -fsS -o /dev/null --max-time 8 "http://127.0.0.1:${HANDLE_HTTP_PORT}/api/handles/$(cat "$HEALTH_FILE")"
}

# supervise CMD...: run the server, pass SIGTERM/SIGINT on, stop it when the
# health check fails HANDLE_WATCHDOG_FAILURES times in a row; exit with its status
# (1 after a watchdog stop).
supervise() {
    local interval="${HANDLE_WATCHDOG_INTERVAL:-30}" limit="${HANDLE_WATCHDOG_FAILURES:-6}"
    local grace="${HANDLE_WATCHDOG_GRACE:-180}" failures=0 stopping=0 code=0 pid nap
    case "$interval$limit$grace" in
        *[!0-9]*) die "HANDLE_WATCHDOG_INTERVAL, _FAILURES and _GRACE must be whole numbers" ;;
    esac
    [ "$interval" -gt 0 ] || interval=30
    "$@" &
    pid=$!
    trap 'stopping=1; kill -TERM "$pid" 2>/dev/null || true' TERM INT
    local started=$SECONDS
    while [ "$stopping" = 0 ] && kill -0 "$pid" 2>/dev/null; do
        sleep "$interval" &
        nap=$!
        # Returns when the server exits, the nap ends or a signal comes.
        wait -n "$pid" "$nap" 2>/dev/null || true
        kill "$nap" 2>/dev/null || true
        if [ "$stopping" != 0 ] || ! kill -0 "$pid" 2>/dev/null; then break; fi
        [ "$limit" -gt 0 ] && [ $((SECONDS - started)) -ge "$grace" ] || continue
        if health; then
            [ "$failures" = 0 ] || log "health check passes again"
            failures=0
            continue
        fi
        failures=$((failures + 1))
        log "health check failed ($failures/$limit)"
        if [ "$failures" -ge "$limit" ]; then
            log "ERROR: no answer for $((failures * interval)) s: stopping the server, Docker starts it again"
            kill -TERM "$pid" 2>/dev/null || true
            for _ in $(seq 30); do
                kill -0 "$pid" 2>/dev/null || break
                sleep 1
            done
            kill -KILL "$pid" 2>/dev/null || true
            wait "$pid" 2>/dev/null || true
            exit 1
        fi
    done
    # After a signal the first wait returns early: wait until it has exited.
    while :; do
        code=0
        wait "$pid" || code=$?
        kill -0 "$pid" 2>/dev/null || break
    done
    log "server exited (status $code)"
    exit "$code"
}

case "${1:-}" in
    health) health; exit ;;
    # supervise CMD...: only the watchdog (tests)
    supervise) shift; supervise "$@" ;;
esac

case "$HANDLE_PORT$HANDLE_HTTP_PORT" in
    *[!0-9]*) die "HANDLE_PORT and HANDLE_HTTP_PORT must be port numbers (got '$HANDLE_PORT', '$HANDLE_HTTP_PORT')" ;;
esac

# The same DSpace configuration as the backend: site/dspace-config files,
# languages (handle.prefix and friends normally come from .env).
# shellcheck source=images/backend/site-env.sh
. /usr/local/lib/dspace-site-env.sh
dspace-apply-site

prefix="${handle__P__prefix:-}"
[ -n "$prefix" ] || prefix="$(dsprop handle.prefix)"
[ -n "$prefix" ] || die "handle.prefix is not set"
if [ "$prefix" = 123456789 ]; then
    log "WARNING: handle.prefix is the placeholder 123456789: nobody outside resolves it." \
        "Set handle__P__prefix in .env to the prefix registered at handle.net."
fi

# IPv4 address for the site record: HANDLE_PUBLIC_ADDRESS, else the host of
# DSPACE_PUBLIC_URL (what make-handle-config does with dspace.server.url).
public_ipv4() {
    local host="${HANDLE_PUBLIC_ADDRESS:-}"
    if [ -z "$host" ]; then
        host="${DSPACE_PUBLIC_URL#*://}"
        host="${host%%/*}"
        host="${host%%:*}"
    fi
    if [[ "$host" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
        echo "$host"
        return
    fi
    getent ahostsv4 "$host" | awk 'NR == 1 { print $1 }'
}

generate() {
    local ip name email answers
    ip="$(public_ipv4)"
    [ -n "$ip" ] || die "cannot determine the public IPv4 address: set HANDLE_PUBLIC_ADDRESS in .env"
    case "$ip" in
        127.*) die "the public address resolves to $ip (loopback): set HANDLE_PUBLIC_ADDRESS in .env" ;;
    esac
    name="${dspace__P__name:-}"
    [ -n "$name" ] || name="$(dsprop dspace.name)"
    email="${HANDLE_CONTACT_EMAIL:-${mail__P__admin:-}}"
    [ -n "$email" ] || email="$(dsprop mail.admin)"
    [ -n "$email" ] || email="${ADMIN_EMAIL:-}"
    log "no config.dct in HANDLE_SERVER_DIR: generating a new server configuration and keys" \
        "(address $ip, ports $HANDLE_PORT/tcp+udp, $HANDLE_HTTP_PORT/http, prefix $prefix)"

    # Answers to SimpleSetup's questions, in order (see bin/make-handle-config):
    # primary server, dual-stack, public IP, bind address, TCP/UDP port, HTTP port,
    # log accesses, site serial number, description, organisation, contact
    # name, phone, e-mail, disable UDP, encrypt the server key, encrypt the admin key.
    answers="$(printf '%s\n' "y" "n" "$ip" "0.0.0.0" "$HANDLE_PORT" "$HANDLE_HTTP_PORT" "n" "1" \
        "$name Handle Server" "$name" "" "" "$email" "n" "n" "n")"
    local tmp
    tmp="$(mktemp -d /tmp/handle-setup.XXXXXX)"
    # SimpleSetup is chatty and repeats every question; its output is in the
    # log only when it fails.
    if ! printf '%s\n' "$answers" | java -cp "/dspace/lib/*" net.handle.server.SimpleSetup "$tmp" > "$tmp.log" 2>&1; then
        cat "$tmp.log" >&2
        die "SimpleSetup failed"
    fi
    [ -f "$tmp/config.dct" ] || {
        cat "$tmp.log" >&2
        die "SimpleSetup wrote no config.dct"
    }
    # The DSpace handle plugin instead of the handle server's own storage, no
    # transaction queue, our prefix (as bin/make-handle-config does).
    sed -i "s/YOUR_PREFIX/$prefix/g" "$tmp/config.dct"
    awk '{ print } /"server_config" = \{/ {
            print "    \"storage_type\" = \"CUSTOM\""
            print "    \"storage_class\" = \"org.dspace.handle.HandlePlugin\""
            print "    \"enable_txn_queue\" = \"no\""
        }' "$tmp/config.dct" > "$tmp/config.dct.new"
    mv "$tmp/config.dct.new" "$tmp/config.dct"
    rm -f "$tmp.log"
    cp -a "$tmp/." "$DIR/"
    rm -rf "$tmp"
    log "generated $DIR (on the host: HANDLE_SERVER_DIR). Register sitebndl.zip at handle.net," \
        "see docs/handle-server.md; back the directory up (make backup does)."
}

[ -d "$DIR" ] || die "$DIR is not mounted"
if [ ! -f "$DIR/config.dct" ]; then
    generate
fi
chmod 700 "$DIR"
for key in admpriv.bin privkey.bin; do
    if [ -f "$DIR/$key" ]; then chmod 600 "$DIR/$key"; fi
done

conf="$DIR/config.dct"
grep -q 'org.dspace.handle.HandlePlugin' "$conf" ||
    die "config.dct does not use org.dspace.handle.HandlePlugin (\"storage_class\" in \"server_config\"): it would not resolve DSpace handles"

# bind_port of an interface section in config.dct (hdl_tcp_config, hdl_http_config).
conf_port() {
    awk -v sec="\"$1\"" '
        $1 == sec { inside = 1; next }
        inside && /^[[:space:]]*}/ { inside = 0 }
        inside && $1 == "\"bind_port\"" { gsub(/"/, "", $3); print $3; exit }' "$conf"
}
for pair in "hdl_tcp_config:$HANDLE_PORT:HANDLE_PORT" "hdl_udp_config:$HANDLE_PORT:HANDLE_PORT" \
    "hdl_http_config:$HANDLE_HTTP_PORT:HANDLE_HTTP_PORT"; do
    IFS=: read -r section wanted var <<< "$pair"
    have="$(conf_port "$section")"
    if [ -n "$have" ] && [ "$have" != "$wanted" ]; then
        die "config.dct ($section) listens on port $have, but $var=$wanted. The ports in config.dct are" \
            "the ones registered in the site record: set $var=$have in .env (Docker publishes the same port)."
    fi
done

# Inside the container the server must bind to all addresses: the public
# address of an existing configuration belongs to the host, not the container.
if grep -Eq '"bind_address" = "[^"]+"' "$conf" && ! grep -Eq '"bind_address" = "0\.0\.0\.0"' "$conf"; then
    [ -f "$conf.orig" ] || cp -p "$conf" "$conf.orig"
    sed -i -E 's/("bind_address" = )"[^"]+"/\1"0.0.0.0"/' "$conf"
    log "config.dct: bind_address set to 0.0.0.0 (the container's addresses); the original is config.dct.orig"
fi

# Lock left over by a server that did not shut down cleanly (start-handle-server does the same).
rm -f "$DIR/txns/lock"
printf '%s/0\n' "$prefix" > "$HEALTH_FILE"

# The handle server's own error log, to the container log as well.
touch "$DIR/error.log"
tail -n 0 -F "$DIR/error.log" &

log "starting (prefix $prefix, ports $HANDLE_PORT/tcp+udp, $HANDLE_HTTP_PORT/http)"
# The DSpace plugin logs to the console (LOGGING_CONFIG), not to [dspace]/log.
# JAVA_OPTS is intentionally unquoted: it holds several JVM flags.
# shellcheck disable=SC2086
supervise java ${JAVA_OPTS:-} -cp "$(/dspace/bin/dspace classpath)" \
    -Ddspace.log.init.disable=true \
    -Dlog4j2.configurationFile="${LOGGING_CONFIG:-/dspace/config/log4j2-container.xml}" \
    net.handle.server.Main "$DIR"
