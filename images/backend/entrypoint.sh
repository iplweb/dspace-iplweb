#!/bin/bash
# Start the DSpace REST API: apply the site/ directory (licence, config files),
# run pending database migrations, load our metadata fields, then the
# runnable jar.
set -euo pipefail

# webui.supported.locales / default.locale from UI_LANGUAGES (see the file),
# before dspace-apply-site: the e-mail language follows default.locale.
# shellcheck source=images/backend/site-env.sh
. /usr/local/lib/dspace-site-env.sh
dspace-apply-site

# IP geolocation database for usage statistics (country, city), on the
# "geoip" volume: downloaded when missing or older than 40 days (the Cronicle
# job "geoip-update" refreshes it monthly; DSpace reads it at start). Without
# it DSpace still records statistics, only without a country and city, so a
# failed download (no Internet access) must not keep the REST API from
# starting; an older file stays in use.
if [ "${DSPACE_IPLWEB_GEOIP_MANAGED:-}" = 1 ]; then
    if ! dspace-geoip-update --max-age-days 40; then
        echo "geoip: WARNING: no geolocation database, statistics without country/city (see above)" >&2
    fi
fi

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
