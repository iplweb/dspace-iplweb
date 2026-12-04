#!/bin/bash
# First start: create Cronicle storage from conf/setup.json (with the DSpace
# jobs baked in at build time) and set the admin password from the environment.
# Later starts keep whatever was changed in the web UI.
set -euo pipefail

cd /opt/cronicle
if [ ! -e data/.dspace-iplweb-setup-done ]; then
    bin/control.sh setup
    if [ -n "${CRON_ADMIN_PASSWORD:-}" ]; then
        bin/control.sh admin admin "${CRON_ADMIN_PASSWORD}"
    else
        echo "WARNING: CRON_ADMIN_PASSWORD not set, Cronicle admin password is 'admin'" >&2
    fi
    touch data/.dspace-iplweb-setup-done
fi

exec node lib/main.js "$@"
