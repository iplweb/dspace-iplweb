#!/bin/bash
# make web-configure: the configurator's web version, in a container.
#
#   scripts/web-configure.sh IMAGE
#
# The container sees only the project directory (no Docker socket) and runs as
# the host user. Its port is published on 127.0.0.1 only, on a random free port;
# the URL carries a random token (exchanged for a cookie on the first visit).
# On a desktop the browser opens; over SSH the script prints the tunnel command.
# Ctrl-C here or "Finish" in the browser ends the session; then
# scripts/configure-apply.sh asks what to recreate/restart.
# The configuration is saved before the session (scripts/config-history.sh);
# the snapshot is kept only if the session changed something.
set -euo pipefail

image="${1:?usage: $0 CONFIGURATOR_IMAGE}"
cd "$(dirname "$0")/.."
[ -f .env ] || { echo "No .env yet: run make init first." >&2; exit 1; }

if ! docker run --rm --network none "$image" web --help >/dev/null 2>&1; then
    echo "$image has no web configurator (built before it existed)." >&2
    echo "Rebuild it: docker compose --profile tools build configurator" >&2
    exit 1
fi

name="dspace-configurator-web-$$"
CONFIGURATOR_TOKEN="$(od -An -tx1 -N24 /dev/urandom | tr -d ' \n')"
export CONFIGURATOR_TOKEN
snapshot="$(scripts/config-history.sh "$image" snapshot --tool web)"
rm -f .configure-apply .configure-restart

# An absolute SITE_DIR lies outside the project directory: mount it as well.
site_args=()
site_dir="$(sed -n 's/^SITE_DIR=//p' .env | tail -n 1)"
site_dir="${site_dir%\"}"; site_dir="${site_dir#\"}"; site_dir="${site_dir%\'}"; site_dir="${site_dir#\'}"
case "$site_dir" in
    /*) site_args=(-v "$site_dir:/site" -e CONFIGURATOR_SITE=/site) ;;
esac

finish_snapshot() {
    if [ -n "${snapshot:-}" ]; then
        local id="$snapshot"
        snapshot=""
        scripts/config-history.sh "$image" finish "$id"
    fi
}

cleanup() {
    docker rm -f "$name" >/dev/null 2>&1 || :  # already gone
    finish_snapshot
    if [ -n "${logs_pid:-}" ]; then kill "$logs_pid" 2>/dev/null || :; fi  # already ended
}
trap cleanup EXIT

docker run -d --name "$name" \
    --user "$(id -u):$(id -g)" \
    --cap-drop ALL --security-opt no-new-privileges \
    --read-only --tmpfs /tmp \
    -v "$PWD:/project" ${site_args[@]+"${site_args[@]}"} \
    -e CONFIGURATOR_TOKEN -e CONFIGURATOR_USER="${USER:-$(id -un)}" -e CONFIG_HISTORY_KEEP \
    -p 127.0.0.1::8000 \
    "$image" web --host 0.0.0.0 --port 8000 >/dev/null

port="$(docker port "$name" 8000/tcp | sed -n 's/^127\.0\.0\.1:\([0-9]*\)$/\1/p' | head -n 1)"
[ -n "$port" ] || { echo "Could not find the published port of $name." >&2; docker logs "$name" >&2; exit 1; }
url="http://127.0.0.1:$port/?token=$CONFIGURATOR_TOKEN"

# Wait until the server answers (at most ~10 s).
for _ in $(seq 1 50); do
    if docker logs "$name" 2>&1 | grep -q 'Web configurator running'; then break; fi
    if [ "$(docker inspect -f '{{.State.Running}}' "$name")" != true ]; then
        docker logs "$name" >&2
        exit 1
    fi
    sleep 0.2
done
sleep 0.5

echo
echo "  Web configurator: $url"
echo
opened=""
if [ -z "${SSH_CONNECTION:-}" ]; then
    if [ "$(uname -s)" = Darwin ] && command -v open >/dev/null; then
        open "$url" && opened=1
    elif [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] && command -v xdg-open >/dev/null; then
        xdg-open "$url" >/dev/null 2>&1 && opened=1
    fi
fi
if [ -z "$opened" ]; then
    host="$(hostname -f 2>/dev/null || hostname)"
    echo "  No browser here. From your computer, open a tunnel:"
    echo "      ssh -L $port:127.0.0.1:$port $host"
    echo "  and open the address above there."
    echo
fi
echo "  Finish in the browser (or press Ctrl-C here) to end the session."
echo

docker logs -f --since 0s "$name" &
logs_pid=$!

stop() { docker stop -t 10 "$name" >/dev/null; }
trap stop INT TERM
# Ctrl-C also interrupts "docker wait": wait again until the container is gone.
status=""
for _ in 1 2 3; do
    if status="$(docker wait "$name" 2>/dev/null)"; then break; fi
done
trap - INT TERM
kill "$logs_pid" 2>/dev/null || :  # already ended
wait "$logs_pid" 2>/dev/null || :  # killed above
logs_pid=""
finish_snapshot
if [ "$status" != 0 ]; then
    echo "The configurator exited with status ${status:-unknown}:" >&2
    docker logs --tail 20 "$name" >&2
    exit 1
fi

scripts/configure-apply.sh
