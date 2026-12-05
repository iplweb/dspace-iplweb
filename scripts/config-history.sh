#!/bin/bash
# Configuration snapshots (.configure-history/), run in the configurator image:
#
#   scripts/config-history.sh IMAGE snapshot --tool web|tui   prints the snapshot id
#   scripts/config-history.sh IMAGE finish ID                 drops it if nothing changed
#   scripts/config-history.sh IMAGE list | diff ID | restore ID
#
# make configure / make web-configure take a snapshot before the session and
# finish it afterwards; make config-history / config-diff / config-restore use
# the rest. Like the editors, the container sees only the project directory
# (and an absolute SITE_DIR), runs as the host user and has no network.
set -euo pipefail

image="${1:?usage: $0 CONFIGURATOR_IMAGE ACTION [ARGS...]}"
shift
action="${1:?usage: $0 CONFIGURATOR_IMAGE ACTION [ARGS...]}"
cd "$(dirname "$0")/.."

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

if ! docker run --rm --network none "$image" history --help >/dev/null 2>&1; then
    case "$action" in
        snapshot|finish)
            # The editors still work with an older image, only without a snapshot.
            echo "warning: $image cannot take configuration snapshots (built before they existed);" >&2
            echo "         rebuild it: docker compose --profile tools build configurator" >&2
            exit 0
            ;;
        *)
            echo "$image has no configuration history (built before it existed)." >&2
            echo "Rebuild it: docker compose --profile tools build configurator" >&2
            exit 1
            ;;
    esac
fi

exec docker run --rm --network none \
    --user "$(id -u):$(id -g)" \
    --cap-drop ALL --security-opt no-new-privileges \
    --read-only --tmpfs /tmp \
    -v "$PWD:/project" ${site_args[@]+"${site_args[@]}"} \
    -e CONFIGURATOR_USER="${USER:-$(id -un)}" -e CONFIG_HISTORY_KEEP \
    ${tty_args[@]+"${tty_args[@]}"} \
    "$image" history "$@"
