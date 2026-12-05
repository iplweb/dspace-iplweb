#!/bin/bash
# Start the DSpace REST API: apply the site/ directory (licence, config files),
# run pending database migrations, load our metadata fields, then the
# runnable jar.
set -euo pipefail

dspace-apply-site
# webui.supported.locales / default.locale from UI_LANGUAGES (see the file).
# shellcheck source=images/backend/site-env.sh
. /usr/local/lib/dspace-site-env.sh

/dspace/bin/dspace database migrate

# Metadata fields of dspace-iplweb (dspace.cms.privacy-statement,
# dspace.cms.deposit-license). DSpace loads the registry files only when a
# migration ran, so load ours at every start (idempotent, a few seconds).
/dspace/bin/dspace registry-loader -metadata /dspace/config/registries/iplweb-cms-types.xml

# JAVA_OPTS is intentionally unquoted: it holds several JVM flags.
# shellcheck disable=SC2086
exec java ${JAVA_OPTS} -jar /dspace/webapps/server-boot.jar "$@"
