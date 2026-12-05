#!/bin/sh
# Fail if any of the given image references already exists in the registry:
# a published tag is never overwritten (any change means a new stack version).
#
#   .github/scripts/check-not-published.sh ghcr.io/iplweb/dspace-backend:0.1.0-dspace10.1 ...
#
# Run after "docker login ghcr.io". "not found" means free. A package that does
# not exist yet answers with an authorization error (403 / denied) instead; that
# is also taken as free: if the package exists but this token cannot read it,
# the same token cannot push to it either.
set -eu

status=0
for ref in "$@"; do
    if out=$(docker buildx imagetools inspect "$ref" 2>&1); then
        echo "::error::$ref is already published; bump VERSION instead of overwriting it"
        status=1
        continue
    fi
    case "$out" in
        *"not found"*|*MANIFEST_UNKNOWN*|*NAME_UNKNOWN*|*"manifest unknown"*)
            echo "free: $ref" ;;
        *403*|*denied*|*unauthorized*|*UNAUTHORIZED*|*DENIED*)
            echo "free (package not created yet or not readable): $ref" ;;
        *)
            echo "::error::cannot check $ref: $out"
            status=1 ;;
    esac
done
exit $status
