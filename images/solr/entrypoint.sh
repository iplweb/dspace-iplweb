#!/bin/bash
# Create the DSpace cores (no-op if they exist), refresh their config from the
# image (so a new image brings new schemas), then run Solr as the "solr" user.
set -euo pipefail

cd /var/solr/data
init-var-solr
for core in ${DSPACE_SOLR_CORES}; do
    precreate-core "$core" "/opt/solr/server/solr/configsets/$core"
    cp -r "/opt/solr/server/solr/configsets/$core/"* "$core"
done
chown -R solr:solr /var/solr
exec runuser -u solr -- solr-foreground "$@"
