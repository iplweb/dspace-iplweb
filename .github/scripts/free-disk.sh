#!/bin/sh
# Make room on a GitHub-hosted runner for the image builds (Maven repository,
# node_modules, BuildKit cache): drop preinstalled SDKs the builds do not use.
# Paths missing on a runner image (e.g. the arm64 one) are simply skipped.
set -eu
df -h /
sudo rm -rf /usr/share/dotnet /usr/local/lib/android /opt/ghc /usr/local/.ghcup \
    /usr/share/swift /opt/hostedtoolcache/CodeQL /usr/local/share/boost
sudo docker image prune --all --force >/dev/null
df -h /
