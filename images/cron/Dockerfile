# Scheduled DSpace tasks with a web UI (Cronicle).
#
# Built FROM the backend image, so jobs call /dspace/bin/dspace locally with the
# same code and configuration as the REST API: no Docker socket needed.
# "backend" is a build context pointing at the backend service image
# (see additional_contexts in docker-compose.yml).

ARG NODE_VERSION=22

FROM docker.io/node:${NODE_VERSION}-bookworm-slim AS cronicle
ARG CRONICLE_VERSION
ADD https://github.com/jhuckaby/Cronicle.git#v${CRONICLE_VERSION} /opt/cronicle
WORKDIR /opt/cronicle
# Serve the web UI under a URL prefix (<site>/cronicle/) as well as on its own port.
COPY patch-subpath.js /tmp/
RUN node /tmp/patch-subpath.js . \
    && npm install --omit=dev && node bin/build.js dist
COPY jobs.json add-jobs.js jobs-lib.js /tmp/
RUN node /tmp/add-jobs.js /tmp/jobs.json conf/setup.json
# For the entrypoint: tasks new since an installation's first start
# (upgrade-jobs.js), added to it once.
COPY jobs.json conf/dspace-jobs.json
COPY jobs-lib.js conf/jobs-lib.js
COPY upgrade-jobs.js conf/dspace-upgrade-jobs.js

FROM docker.io/node:${NODE_VERSION}-bookworm-slim AS node

FROM backend
ARG DSPACE_VERSION
ARG STACK_VERSION
ARG CRONICLE_VERSION
LABEL org.opencontainers.image.title="dspace-iplweb cron" \
      org.opencontainers.image.version="${STACK_VERSION}-dspace${DSPACE_VERSION}" \
      pl.iplweb.dspace.version="${DSPACE_VERSION}" \
      pl.iplweb.cronicle.version="${CRONICLE_VERSION}"
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=cronicle /opt/cronicle /opt/cronicle
COPY entrypoint.sh /usr/local/bin/cron-entrypoint
COPY admin-password.sh /usr/local/lib/cron-admin-password.sh
# Login bridge DSpace -> Cronicle (run as the separate cron-auth service).
COPY sso/cronicle-sso.js /opt/cronicle-sso/cronicle-sso.js
WORKDIR /opt/cronicle
# Job runs need the JVM for the DSpace CLI; give it a modest default heap.
ENV JAVA_OPTS=-Xmx1g \
    CRONICLE_foreground=1 \
    CRONICLE_echo=1
EXPOSE 3012
ENTRYPOINT ["/usr/local/bin/cron-entrypoint"]
