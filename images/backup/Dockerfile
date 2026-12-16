# Scheduled, encrypted backups and health checks of the stack (docs/backup.md).
# pg_dump of this major version reads the db service's PostgreSQL of the same or
# an older major version (POSTGRES_VERSION in docker-compose.yml, default 17).
ARG POSTGRES_VERSION=17
FROM docker.io/postgres:${POSTGRES_VERSION}-alpine

ARG STACK_VERSION
ARG DSPACE_VERSION
ENV DSPACE_IPLWEB_VERSION=${STACK_VERSION} \
    DSPACE_VERSION=${DSPACE_VERSION} \
    RCLONE_CONFIG=/config/rclone/rclone.conf

# rclone: upload (crypt remotes encrypt before anything leaves the server);
# curl/jq: Solr export, Healthchecks pings, GlitchTip events; openssl: certificate
# expiry; busybox crond runs the schedule.
RUN apk add --no-cache rclone curl jq openssl tar tzdata coreutils findutils

COPY lib.sh /usr/local/lib/dspace-backup/lib.sh
COPY entrypoint.sh /usr/local/bin/entrypoint.sh
COPY dspace-backup.sh /usr/local/bin/dspace-backup
COPY dspace-check.sh /usr/local/bin/dspace-check
COPY dspace-solr-export.sh /usr/local/bin/dspace-solr-export
COPY dspace-solr-import.sh /usr/local/bin/dspace-solr-import
RUN chmod 755 /usr/local/bin/dspace-* /usr/local/bin/entrypoint.sh

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD ["crond"]
