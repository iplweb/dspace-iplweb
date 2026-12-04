#!/bin/bash
# Start the DSpace REST API: apply the site/ directory (licence, config files),
# run pending database migrations, then the runnable jar.
set -euo pipefail

dspace-apply-site
# webui.supported.locales / default.locale from UI_LANGUAGES (see the file).
# shellcheck source=images/backend/site-env.sh
. /usr/local/lib/dspace-site-env.sh

/dspace/bin/dspace database migrate

# JAVA_OPTS is intentionally unquoted: it holds several JVM flags.
# shellcheck disable=SC2086
exec java ${JAVA_OPTS} -jar /dspace/webapps/server-boot.jar "$@"
