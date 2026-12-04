# Solr with the DSpace configsets from the same upstream release as the backend.
# Based on upstream dspace/src/main/docker/dspace-solr/Dockerfile.

ARG SOLR_VERSION=9.8

FROM docker.io/alpine:3 AS source
ARG DSPACE_VERSION
ADD https://github.com/DSpace/DSpace.git#dspace-${DSPACE_VERSION} /src

# Not "-slim": DSpace needs the extra modules (e.g. icu4j).
FROM docker.io/solr:${SOLR_VERSION}
ARG DSPACE_VERSION
ARG STACK_VERSION
LABEL org.opencontainers.image.title="dspace-iplweb solr" \
      org.opencontainers.image.version="${STACK_VERSION}-dspace${DSPACE_VERSION}" \
      pl.iplweb.dspace.version="${DSPACE_VERSION}"
# Enable "<lib>" tags in solrconfig.xml files.
ENV SOLR_OPTS="-Dsolr.config.lib.enabled=true" \
    DSPACE_SOLR_CORES="authority oai search statistics qaevent suggestion audit"
USER root
COPY --from=source --chown=solr:solr /src/dspace/solr/ /opt/solr/server/solr/configsets/
COPY entrypoint.sh /usr/local/bin/dspace-solr-entrypoint
ENTRYPOINT ["/usr/local/bin/dspace-solr-entrypoint"]
