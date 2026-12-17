#!/bin/bash
# First start: create Cronicle storage from conf/setup.json (with the DSpace
# jobs baked in at build time). Later starts keep whatever was changed in the
# web UI, except the password of Cronicle's own admin account, which is set
# from CRON_ADMIN_PASSWORD at every start (cron-admin-password.sh: without it
# the container starts only with the port bound to the host).
set -euo pipefail

# shellcheck source=images/cron/admin-password.sh
. /usr/local/lib/cron-admin-password.sh
cron_check_admin_exposure

# Same site/ files (licence, config) as the backend; jobs run the DSpace CLI here.
# webui.supported.locales / default.locale from UI_LANGUAGES (see the file),
# before dspace-apply-site: the e-mail language follows default.locale.
# shellcheck source=images/backend/site-env.sh
. /usr/local/lib/dspace-site-env.sh
dspace-apply-site

cd /opt/cronicle
if [ ! -e data/.dspace-iplweb-setup-done ]; then
    bin/control.sh setup
    node conf/dspace-upgrade-jobs.js --record conf/dspace-jobs.json
    touch data/.dspace-iplweb-setup-done
else
    # Set up by an earlier release: add the tasks that are new since (once;
    # docs/cronicle.md#tasks-added-by-an-upgrade).
    node conf/dspace-upgrade-jobs.js conf/dspace-jobs.json
fi
cron_apply_admin_password

exec node lib/main.js "$@"
