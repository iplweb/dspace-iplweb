#!/bin/sh
# Overrides for "docker buildx bake -f docker-compose.yml" in CI, one per line
# (the "set" input of docker/bake-action). Build arguments, contexts and the
# cron/configurator dependency on the backend/frontend images all come from
# docker-compose.yml itself.
#
#   bake-set.sh <arch> cache            build only, nothing exported (CI)
#   bake-set.sh <arch> push <registry>  push by digest, untagged (release);
#                                       tags are added when the per-arch
#                                       digests are merged
#
# GitHub Actions cache: one scope per image and architecture.
set -eu

arch=${1:?usage: bake-set.sh <arch> cache|push [registry]}
mode=${2:?usage: bake-set.sh <arch> cache|push [registry]}
images="solr backend frontend cron configurator backup"

echo "*.platform=linux/${arch}"
for image in $images; do
    echo "${image}.cache-from=type=gha,scope=${image}-${arch}"
    echo "${image}.cache-to=type=gha,scope=${image}-${arch},mode=max"
    case "$mode" in
        cache)
            echo "${image}.output=type=cacheonly" ;;
        push)
            registry=${3:?registry required for push}
            echo "${image}.tags=${registry}/dspace-${image}"
            echo "${image}.output=type=image,push-by-digest=true,name-canonical=true,push=true" ;;
        *)
            echo "unknown mode: $mode" >&2
            exit 1 ;;
    esac
done
