#!/bin/bash
# make web-configure: the configurator's web version, in a container.
#
#   scripts/web-configure.sh IMAGE
#
# A thin wrapper over what works without make (docs/configurator.md):
#
#   docker run --rm -it -p 127.0.0.1:8765:8765 -v "$PWD:/project" IMAGE
#
# The container does the rest by itself: it becomes the owner of the project
# directory, offers to create .env if there is none, snapshots the
# configuration, prints the address with its token, and at the end (Finish in
# the browser, or Ctrl-C here) finishes the snapshot and writes
# .configure-apply / .configure-restart. On top of that, this script picks a
# free port (8765 or the next free one; CONFIGURATOR_PORT to start elsewhere),
# runs the container hardened (no capabilities except the two needed to switch
# to the directory's owner, read-only root filesystem), mounts an absolute
# SITE_DIR, opens the browser on a desktop, passes the host name for the SSH
# tunnel hint, and afterwards scripts/configure-apply.sh asks what to
# recreate/restart.
set -euo pipefail

image="${1:?usage: $0 CONFIGURATOR_IMAGE}"
cd "$(dirname "$0")/.."

if ! grep -q -- --public-port < <(docker run --rm --network none "$image" web --help 2>/dev/null); then
    echo "$image is older than this make target (it cannot run on its own yet)." >&2
    echo "Rebuild it: docker compose --profile tools build configurator" >&2
    exit 1
fi

port_in_use() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
first="${CONFIGURATOR_PORT:-8765}"
port=""
for candidate in $(seq "$first" "$((first + 30))"); do
    if ! port_in_use "$candidate"; then port="$candidate"; break; fi
done
[ -n "$port" ] || { echo "No free port in $first-$((first + 30)) (set CONFIGURATOR_PORT)." >&2; exit 1; }

CONFIGURATOR_TOKEN="$(od -An -tx1 -N24 /dev/urandom | tr -d ' \n')"
CONFIGURATOR_USER="${USER:-$(id -un)}"
CONFIGURATOR_SSH_HOST=""
if [ -n "${SSH_CONNECTION:-}" ]; then CONFIGURATOR_SSH_HOST="$(hostname -f 2>/dev/null || hostname)"; fi
export CONFIGURATOR_TOKEN CONFIGURATOR_USER CONFIGURATOR_SSH_HOST
url="http://127.0.0.1:$port/?token=$CONFIGURATOR_TOKEN"
rm -f .configure-apply .configure-restart

# An absolute SITE_DIR lies outside the project directory: mount it as well.
site_args=()
if [ -f .env ]; then
    site_dir="$(sed -n 's/^SITE_DIR=//p' .env | tail -n 1)"
    site_dir="${site_dir%\"}"; site_dir="${site_dir#\"}"; site_dir="${site_dir%\'}"; site_dir="${site_dir#\'}"
    case "$site_dir" in
        /*) site_args=(-v "$site_dir:/site" -e CONFIGURATOR_SITE=/site) ;;
    esac
fi
tty_args=()
if [ -t 0 ] && [ -t 1 ]; then tty_args=(-it); fi

# On a desktop, open the browser as soon as the server answers (at most ~20 s).
open_browser() {
    local _
    for _ in $(seq 1 100); do
        if port_in_use "$port"; then break; fi
        sleep 0.2
    done
    sleep 0.5
    if [ "$(uname -s)" = Darwin ] && command -v open >/dev/null; then
        open "$url"
    elif [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] && command -v xdg-open >/dev/null; then
        xdg-open "$url" >/dev/null 2>&1
    fi
}
opener=""
if [ -z "${SSH_CONNECTION:-}" ]; then
    open_browser &
    opener=$!
fi
cleanup() {
    if [ -n "$opener" ]; then kill "$opener" 2>/dev/null || :; fi  # already done
}
trap cleanup EXIT

status=0
docker run --rm ${tty_args[@]+"${tty_args[@]}"} \
    --cap-drop ALL --cap-add SETUID --cap-add SETGID --security-opt no-new-privileges \
    --read-only --tmpfs /tmp \
    -v "$PWD:/project" ${site_args[@]+"${site_args[@]}"} \
    -e CONFIGURATOR_TOKEN -e CONFIGURATOR_USER -e CONFIGURATOR_SSH_HOST -e CONFIG_HISTORY_KEEP \
    -e CONFIGURATOR_WRAPPER=make -e PUBLIC_PORT="$port" \
    -p "127.0.0.1:$port:8765" \
    "$image" web || status=$?
if [ "$status" != 0 ]; then
    echo "The configurator exited with status $status." >&2
    exit 1
fi

scripts/configure-apply.sh
