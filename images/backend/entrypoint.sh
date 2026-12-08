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
# dspace.cms.deposit-license, ...; the item field dc.identifier.bpp). DSpace
# loads the registry files only when a migration ran, so load ours at every
# start (idempotent, a few seconds).
/dspace/bin/dspace registry-loader -metadata /dspace/config/registries/iplweb-cms-types.xml
/dspace/bin/dspace registry-loader -metadata /dspace/config/registries/iplweb-types.xml

# Copy the privacy statement, end user agreement and deposit licence from
# site/ into the Site metadata, once per field and UI language, so that
# "Edit CMS metadata" shows the text in use (docs/site.md). A failure must not
# keep the repository down: the pages then fall back to the site/ files.
if ! dspace-seed-site-texts; then
    echo "site-texts: WARNING: seeding the editable texts failed (see above), continuing" >&2
fi

# JAVA_OPTS is intentionally unquoted: it holds several JVM flags.
# shellcheck disable=SC2086
exec java ${JAVA_OPTS} -jar /dspace/webapps/server-boot.jar "$@"
