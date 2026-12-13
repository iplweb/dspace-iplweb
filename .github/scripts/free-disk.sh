#!/bin/sh
# Make room on a GitHub-hosted runner for the image builds (Maven repository,
# node_modules, BuildKit cache): drop preinstalled SDKs the builds do not use.
# Deleting them takes minutes, so it is skipped when the runner already has
# enough free space (ubuntu-24.04 runners now start with over 80 GB free).
# Paths missing on a runner image (e.g. the arm64 one) are simply skipped.
#
#   free-disk.sh [GB needed, default 40]
set -eu
need_gb=${1:-40}
df -h /
avail_gb=$(df -BG --output=avail / | tail -n 1 | tr -dc 0-9)
if [ "$avail_gb" -ge "$need_gb" ]; then
    echo "${avail_gb} GB free, ${need_gb} GB needed: nothing to delete"
    exit 0
fi
sudo rm -rf /usr/share/dotnet /usr/local/lib/android /opt/ghc /usr/local/.ghcup \
    /usr/share/swift /opt/hostedtoolcache/CodeQL /usr/local/share/boost
sudo docker image prune --all --force >/dev/null
df -h /
