#!/bin/sh
# Release coordinates from VERSION and the Makefile, in GITHUB_OUTPUT format
# (also readable by a person: .github/scripts/release-info.sh).
#
#   version      0.1.0                 (VERSION)
#   dspace       10.1                  (DSPACE_VERSION in the Makefile)
#   tag          0.1.0-dspace10.1      image tag used by docker-compose.yml
#   prerelease   true when VERSION has a suffix (0.2.0-rc.1)
#   tags         tags to publish: tag, plus version and latest unless prerelease
set -eu

version=$(tr -d ' \n' < VERSION)
dspace=$(sed -n 's/^DSPACE_VERSION := *//p' Makefile | tr -d ' ')
if [ -z "$version" ] || [ -z "$dspace" ]; then
    echo "Cannot read VERSION or DSPACE_VERSION (Makefile)" >&2
    exit 1
fi
tag="${version}-dspace${dspace}"
case "$version" in
    *-*) prerelease=true; tags="$tag" ;;
    *) prerelease=false; tags="$tag $version latest" ;;
esac

echo "version=$version"
echo "dspace=$dspace"
echo "tag=$tag"
echo "prerelease=$prerelease"
echo "tags=$tags"
