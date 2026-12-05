#!/bin/bash
# Applies what make configure / make web-configure left behind:
#   .configure-apply    services to recreate (docker compose up -d --no-deps),
#                       because their configuration (.env, postgresql.local.env) changed
#   .configure-restart  services to restart: only their site/ files changed, which
#                       they read at start, so "up -d" alone would not restart them
# Asks first. If the stack is not running, there is nothing to apply: the next
# make up starts it with the new settings.
set -euo pipefail

cd "$(dirname "$0")/.."
compose=(docker compose)

recreate=()
restart=()
if [ -s .configure-apply ]; then read -r -a recreate < .configure-apply; fi
if [ -s .configure-restart ]; then read -r -a restart < .configure-restart; fi
rm -f .configure-apply .configure-restart
[ "${#recreate[@]}" -gt 0 ] || [ "${#restart[@]}" -gt 0 ] || exit 0

later() {
    if [ "${#recreate[@]}" -gt 0 ]; then echo "  docker compose up -d --no-deps ${recreate[*]}"; fi
    if [ "${#restart[@]}" -gt 0 ]; then echo "  docker compose restart ${restart[*]}"; fi
}

running="$("${compose[@]}" ps --status running --services)"
if [ -z "$running" ]; then
    echo "The stack is not running, so there is nothing to apply now: make up starts it with the new settings."
    exit 0
fi

plan=""
if [ "${#recreate[@]}" -gt 0 ]; then plan="recreate ${recreate[*]}"; fi
if [ "${#restart[@]}" -gt 0 ]; then plan="${plan:+$plan, }restart ${restart[*]}"; fi
printf 'Apply the changes now (%s)? [y/N] ' "$plan"
answer=""
read -r answer || answer=""  # no terminal / end of input: treated as "no"
case "$answer" in
    [yY]*)
        if [ "${#recreate[@]}" -gt 0 ]; then "${compose[@]}" up -d --no-deps "${recreate[@]}"; fi
        if [ "${#restart[@]}" -gt 0 ]; then "${compose[@]}" restart "${restart[@]}"; fi
        ;;
    *)
        echo "Not applied. To apply later:"
        later
        ;;
esac
