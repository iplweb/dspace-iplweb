#!/bin/bash
# Copy the privacy statement, end user agreement and deposit licence from the
# site/ directory into the Site metadata that administrators edit in the UI
# (docs/site.md, "Texts administrators edit in the UI"). Installed as
# /usr/local/bin/dspace-seed-site-texts; run by the entrypoint at every start
# (each text once per UI language) and by "make reseed-texts" (--force).
set -euo pipefail

# The UI languages (webui.supported.locales) come from UI_LANGUAGES; sourced
# here too because "docker compose exec" does not go through the entrypoint.
# shellcheck source=images/backend/site-env.sh
. /usr/local/lib/dspace-site-env.sh

exec /dspace/bin/dspace dsrun pl.iplweb.dspace.cms.SeedSiteTexts --site "${SITE_MOUNT:-/site}" "$@"
