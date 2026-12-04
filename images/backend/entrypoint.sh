#!/bin/bash
# Start the DSpace REST API: run pending database migrations, then the runnable jar.
set -euo pipefail

/dspace/bin/dspace database migrate

# JAVA_OPTS is intentionally unquoted: it holds several JVM flags.
# shellcheck disable=SC2086
exec java ${JAVA_OPTS} -jar /dspace/webapps/server-boot.jar "$@"
