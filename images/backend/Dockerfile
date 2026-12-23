# DSpace backend (REST API), built from an upstream release tag.
#
# Based on upstream DSpace/Dockerfile, which says its published images are
# "not production ready" and recommends building your own. Differences:
#   - source comes from the upstream git tag (no fork needed),
#   - overlay/ is copied over the source tree before the build, for local
#     customisations (modules/additions, ...); its dspace/config over the
#     configuration the build puts into the installer,
#   - our entrypoint waits for the database, runs migrations, honours JAVA_OPTS.

ARG JDK_VERSION=21

# Step 1 - Maven build
FROM docker.io/maven:3-eclipse-temurin-${JDK_VERSION} AS build
# xmllint: checks of patch-submission-forms.sh (below)
RUN apt-get update \
    && apt-get install -y --no-install-recommends libxml2-utils \
    && rm -rf /var/lib/apt/lists/*
ARG DSPACE_VERSION
ADD https://github.com/DSpace/DSpace.git#dspace-${DSPACE_VERSION} /app
WORKDIR /app
# dspace-iplweb: fixes and features sent (or to be proposed) upstream but not
# in this DSpace release yet (patches/*.patch, see the header of each file). git apply refuses a patch
# whose context does not match exactly, so the build fails instead of
# drifting when upstream changes the patched code.
COPY patches/ /tmp/patches/
RUN for p in /tmp/patches/*.patch; do \
        git apply --check "$p" && git apply --verbose "$p" || exit 1; \
    done
# Everything of the overlay except dspace/config (copied after the build, below).
COPY --exclude=dspace/config overlay/ /app/
# dspace-iplweb: optional error reporting to Sentry/GlitchTip (docs/error-reporting.md):
# the Sentry SDK and our log4j2 appender (overlay .../pl/iplweb/dspace/sentry),
# wired into the additions pom here and into the container/CLI logging
# configuration after the build.
ARG SENTRY_JAVA_VERSION=8.67.0
COPY patch-error-reporting.sh /tmp/
RUN bash /tmp/patch-error-reporting.sh pom /app "${SENTRY_JAVA_VERSION}"
# dspace-iplweb: two-factor login (docs/two-factor.md, overlay .../pl/iplweb/dspace/twofactor):
# the check of security keys (WebAuthn) and the QR code for authenticator apps.
# Yubico's library asks for version ranges (Maven would try snapshots and take
# alphas, and another build could get other versions), so its dependencies are
# excluded and listed here: Jackson in DSpace's version; slf4j, Guava,
# jackson-databind and -jsr310 come with DSpace; httpclient5 is not used.
ARG WEBAUTHN_SERVER_VERSION=2.10.1
ARG CBOR_VERSION=4.5.6
ARG ZXING_VERSION=3.6.0
RUN pom=/app/dspace/modules/additions/pom.xml \
    && [ "$(grep -c '^   </dependencies>$' "$pom")" = 1 ] \
    && none='<exclusions><exclusion><groupId>*</groupId><artifactId>*</artifactId></exclusion></exclusions>' \
    && dep() { printf '      <dependency><groupId>%s</groupId><artifactId>%s</artifactId><version>%s</version>%s</dependency>\\n' "$1" "$2" "$3" "${4:-}"; } \
    && deps="$(dep com.yubico webauthn-server-core "${WEBAUTHN_SERVER_VERSION}" "$none"; \
               dep com.yubico yubico-util "${WEBAUTHN_SERVER_VERSION}" "$none"; \
               dep com.fasterxml.jackson.dataformat jackson-dataformat-cbor '${jackson.version}'; \
               dep com.fasterxml.jackson.datatype jackson-datatype-jdk8 '${jackson.version}'; \
               dep com.upokecenter cbor "${CBOR_VERSION}"; \
               dep com.google.zxing core "${ZXING_VERSION}")" \
    && sed -i "s|^   </dependencies>\$|${deps}   </dependencies>|" "$pom" \
    && [ "$(grep -c '<groupId>com.yubico</groupId>' "$pom")" = 2 ] \
    && grep -q '<artifactId>jackson-datatype-jdk8</artifactId><version>${jackson.version}<' "$pom"
# No parallel build (-T): the assembly module (dspace) packs server-boot without
# depending on it, so in parallel it can run before server-boot is packaged.
ENV MAVEN_FLAGS="-P-test-environment -Denforcer.skip=true -Dcheckstyle.skip=true -Dlicense.skip=true -Dxml.skip=true"
# After the build: unit tests of the report scrubbing (test/SentryScrubberTest.java,
# JDK single-file launcher), a check that the appender plugin is registered, and
# that the REST API was compiled from the patched login filter and OIDC bean
# (patches/13469-authn-login-auth-cookie.patch, patches/oidc-login-error-redirect.patch).
# Only the installer is kept: the
# source tree with its build output would make this layer several GB.
COPY test/SentryScrubberTest.java /tmp/test/
RUN --mount=type=cache,target=/root/.m2 \
    mvn --no-transfer-progress package ${MAVEN_FLAGS} \
    && javap -constants -cp "dspace-server-webapp/target/dspace-server-webapp-${DSPACE_VERSION}.jar" \
        org.dspace.app.rest.security.StatelessLoginFilter \
        | grep -qF '"rest.authn.login.allow-auth-cookie"' \
    && javap -constants -cp "dspace-api/target/dspace-api-${DSPACE_VERSION}.jar" \
        org.dspace.authenticate.OidcAuthenticationBean \
        | grep -qF '"oidc.email-missing"' \
    && additions="dspace/modules/additions/target/additions-${DSPACE_VERSION}.jar" \
    && sentry="/root/.m2/repository/io/sentry/sentry/${SENTRY_JAVA_VERSION}/sentry-${SENTRY_JAVA_VERSION}.jar" \
    && jar tf "$additions" | grep -qx 'META-INF/org/apache/logging/log4j/core/config/plugins/Log4j2Plugins.dat' \
    && java -cp "$additions:$sentry:/root/.m2/repository/io/sentry/sentry-log4j2/${SENTRY_JAVA_VERSION}/sentry-log4j2-${SENTRY_JAVA_VERSION}.jar" \
        /tmp/test/SentryScrubberTest.java \
    && mkdir /install \
    && mv /app/dspace/target/dspace-installer/* /install \
    && rm -rf /install/webapps/server/ \
    && cd / && rm -rf /app
# The configuration: the build copies dspace/config unchanged into the
# installer's config/, so the edits below are made there, and a change to them
# or to the overlay's dspace/config does not rebuild the code.
WORKDIR /install/config
COPY overlay/dspace/config/ /install/config/
# dspace-iplweb: default deposit licence editable in the UI (Site metadata
# dspace.cms.deposit-license, see overlay/dspace/modules/additions) and the
# registry files defining that field and dspace.cms.privacy-statement
# (iplweb-cms-types.xml) and the item field dc.identifier.bpp
# (iplweb-types.xml), loaded with the upstream registries after migrations,
# and by our entrypoint.
RUN grep -q '<bean class="org.dspace.core.LicenseServiceImpl"/>' spring/api/core-services.xml \
    && sed -i 's|<bean class="org.dspace.core.LicenseServiceImpl"/>|<bean class="pl.iplweb.dspace.license.SiteLicenseServiceImpl"/>|' \
        spring/api/core-services.xml \
    && grep -q '^registry.metadata.load = journal-types.xml$' dspace.cfg \
    && sed -i 's|^registry.metadata.load = journal-types.xml$|&\nregistry.metadata.load = iplweb-cms-types.xml\nregistry.metadata.load = iplweb-types.xml|' \
        dspace.cfg \
    && grep -q '^registry.metadata.load = iplweb-cms-types.xml$' dspace.cfg \
    && grep -q '^registry.metadata.load = iplweb-types.xml$' dspace.cfg
# dspace-iplweb: two-factor login (docs/two-factor.md): the authentication service
# that asks for the second step. A build without it would let passwords alone in.
RUN grep -q '<bean class="org.dspace.authenticate.AuthenticationServiceImpl"/>' spring/api/core-services.xml \
    && sed -i 's|<bean class="org.dspace.authenticate.AuthenticationServiceImpl"/>|<bean class="pl.iplweb.dspace.twofactor.TwoFactorAuthenticationServiceImpl"/>|' \
        spring/api/core-services.xml
# dspace-iplweb: hidden news items (Site field dspace.cms.news-hidden,
# docs/news.md#storage) are returned by the REST API to site administrators
# only; everyone else gets the Site object without them.
RUN grep -qx 'metadata.hide.person.email = true' dspace.cfg \
    && sed -i 's|^metadata.hide.person.email = true$|&\nmetadata.hide.dspace.cms.news-hidden = true|' dspace.cfg \
    && [ "$(grep -cx 'metadata.hide.dspace.cms.news-hidden = true' dspace.cfg)" = 1 ]
# dspace-iplweb: handles internal only (docs/handle-server.md#handles-internal-only):
# the e-mail templates may read iplweb.handle.internal-only (set by
# site-env.sh from HANDLE_INTERNAL_ONLY), added to the keys upstream passes them.
RUN grep -qx 'message.templates.allowed-config = mail.admin.name' dspace.cfg \
    && sed -i 's|^message.templates.allowed-config = mail.admin.name$|&\nmessage.templates.allowed-config = iplweb.handle.internal-only|' \
        dspace.cfg \
    && [ "$(grep -cx 'message.templates.allowed-config = iplweb.handle.internal-only' dspace.cfg)" = 1 ]
# dspace-iplweb: thumbnails made by ImageMagick (first page of a PDF rendered
# by Ghostscript at 144 dpi, flattened on white) instead of PDFBox and the
# Java JPEG filter, and up to 600 x 800 px instead of 175 x 175: upstream's are
# blurry and unreadable when a page shows them larger than a list icon. A
# thumbnail made earlier ("Generated Thumbnail") is replaced at the next
# filter-media -f.
RUN for line in 'filter.plugins = JPEG Thumbnail' 'filter.plugins = PDFBox JPEG Thumbnail' \
        'thumbnail.maxwidth  = 175' 'thumbnail.maxheight = 175' \
        '# org.dspace.app.mediafilter.ImageMagickThumbnailFilter.ProcessStarter = /usr/bin' \
        '# org.dspace.app.mediafilter.ImageMagickThumbnailFilter.flatten = true' \
        '# org.dspace.app.mediafilter.ImageMagickThumbnailFilter.density = 144'; do \
        [ "$(grep -cxF "$line" dspace.cfg)" = 1 ] || { echo "dspace.cfg: expected once: $line" >&2; exit 1; }; \
    done \
    && sed -i \
        -e 's|^filter.plugins = JPEG Thumbnail$|filter.plugins = ImageMagick Image Thumbnail|' \
        -e 's|^filter.plugins = PDFBox JPEG Thumbnail$|filter.plugins = ImageMagick PDF Thumbnail|' \
        -e 's|^thumbnail.maxwidth  = 175$|thumbnail.maxwidth  = 600|' \
        -e 's|^thumbnail.maxheight = 175$|thumbnail.maxheight = 800|' \
        -e 's|^# org.dspace.app.mediafilter.ImageMagickThumbnailFilter.ProcessStarter = /usr/bin$|org.dspace.app.mediafilter.ImageMagickThumbnailFilter.ProcessStarter = /usr/local/lib/dspace-imagemagick|' \
        -e 's|^# \(org.dspace.app.mediafilter.ImageMagickThumbnailFilter.flatten = true\)$|\1|' \
        -e 's|^# \(org.dspace.app.mediafilter.ImageMagickThumbnailFilter.density = 144\)$|\1|' \
        dspace.cfg \
    && grep -qx 'filter.plugins = ImageMagick PDF Thumbnail' dspace.cfg \
    && grep -qx 'thumbnail.maxheight = 800' dspace.cfg \
    && grep -qx 'org.dspace.app.mediafilter.ImageMagickThumbnailFilter.ProcessStarter = /usr/local/lib/dspace-imagemagick' dspace.cfg \
    && grep -qx 'org.dspace.app.mediafilter.ImageMagickThumbnailFilter.density = 144' dspace.cfg
# dspace-iplweb: the text extractor of filter-media (Text Extractor, Apache
# Tika) is our subclass, which with TEXT_EXTRACTION_PUBLIC_ONLY=true (the
# default, set in docker-compose.yml) skips
# files anonymous visitors may not read (docs/configuration.md#text-of-files-that-are-not-public,
# overlay .../pl/iplweb/dspace/mediafilter). Its input formats are configured
# under its class name, so every key of the upstream class is renamed.
RUN grep -qx 'plugin.named.org.dspace.app.mediafilter.FormatFilter = org.dspace.app.mediafilter.TikaTextExtractionFilter = Text Extractor' dspace.cfg \
    && [ "$(grep -c '^filter.org.dspace.app.mediafilter.TikaTextExtractionFilter.inputFormats = ' dspace.cfg)" -ge 10 ] \
    && sed -i \
        -e 's|^\(plugin.named.org.dspace.app.mediafilter.FormatFilter = \)org.dspace.app.mediafilter.TikaTextExtractionFilter\( = Text Extractor\)$|\1pl.iplweb.dspace.mediafilter.PublicOnlyTextExtractionFilter\2|' \
        -e 's|^filter.org.dspace.app.mediafilter.TikaTextExtractionFilter.inputFormats = |filter.pl.iplweb.dspace.mediafilter.PublicOnlyTextExtractionFilter.inputFormats = |' \
        dspace.cfg \
    && ! grep -q '^[^#]*org.dspace.app.mediafilter.TikaTextExtractionFilter' dspace.cfg \
    && grep -qx 'plugin.named.org.dspace.app.mediafilter.FormatFilter = pl.iplweb.dspace.mediafilter.PublicOnlyTextExtractionFilter = Text Extractor' dspace.cfg
# dspace-iplweb: fields for published works in the stock submission form
# (docs/site.md#submission-forms-fields-for-published-works); xmllint checks
# that the edits add no error against submission-forms.dtd and that the fields
# are in the metadata registries.
COPY patch-submission-forms.sh /tmp/
RUN bash /tmp/patch-submission-forms.sh /install/config
# Error reporting: the appender in the logging configuration (see above).
RUN bash /tmp/patch-error-reporting.sh config /install/config
# dspace-iplweb: OAI-PMH oai_openaire records valid against the OpenAIRE v4
# schema (patches/openaire4-crosswalk.patch): the patched crosswalk, run by
# Saxon from the installer's lib/, on the fixtures of test/oai.
COPY test/oai/ /tmp/test/oai/
RUN sh /tmp/test/oai/check.sh /install

# Step 2 - Ant deploy into /dspace
FROM docker.io/eclipse-temurin:${JDK_VERSION} AS ant_build
# Before the installer is copied in, so a code change does not re-install ant.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ant \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /install /dspace-src
WORKDIR /dspace-src
RUN ant init_installation update_configs update_code update_webapps

# Step 3 - runtime
FROM docker.io/eclipse-temurin:${JDK_VERSION}
# First, so neither a new release nor a code change re-installs them.
# host: needed by bin/make-handle-config; curl: healthcheck;
# imagemagick + ghostscript: thumbnails of PDFs and images (filter-media, see
# the thumbnail settings below; ImageMagick 7's default policy reads PDF).
# DSpace (im4java) runs "magick" with -auto-orient before the input file,
# which ImageMagick 7's magick refuses ("no images found"); its search path is
# a directory where magick and convert run convert, which still takes the
# ImageMagick 6 argument order. Each run is stopped after
# IMAGEMAGICK_TIMEOUT seconds (default 300; killed 10 s later if it ignores
# TERM), together with the Ghostscript it started: timeout signals its whole
# process group. filter-media then logs an error for that file and goes on
# with the next one instead of hanging on one broken PDF.
RUN apt-get update \
    && apt-get install -y --no-install-recommends host curl imagemagick ghostscript \
    && rm -rf /var/lib/apt/lists/* \
    && convert -version >/dev/null && gs --version >/dev/null && timeout --version >/dev/null \
    && mkdir /usr/local/lib/dspace-imagemagick \
    && for n in convert magick; do \
        printf '#!/bin/sh\nexec timeout -k 10 "${IMAGEMAGICK_TIMEOUT:-300}" /usr/bin/convert "$@"\n' > /usr/local/lib/dspace-imagemagick/$n; \
        chmod 755 /usr/local/lib/dspace-imagemagick/$n; \
    done \
    && /usr/local/lib/dspace-imagemagick/convert -version >/dev/null \
    && grep -q '^exec timeout -k 10 ' /usr/local/lib/dspace-imagemagick/magick
ARG DSPACE_VERSION
ARG STACK_VERSION
LABEL org.opencontainers.image.title="dspace-iplweb backend" \
      org.opencontainers.image.version="${STACK_VERSION}-dspace${DSPACE_VERSION}" \
      org.opencontainers.image.source="https://github.com/iplweb/dspace-iplweb" \
      pl.iplweb.dspace.version="${DSPACE_VERSION}"
# "dspace__P__dir" overrides the "dspace.dir" setting (dots are written as __P__).
# DSPACE_IPLWEB_VERSION: the release of error reports (dspace-iplweb@<version>).
ENV dspace__P__dir=/dspace \
    JAVA_OPTS=-Xmx2g \
    DSPACE_IPLWEB_VERSION=${STACK_VERSION}-dspace${DSPACE_VERSION}
COPY --from=ant_build /dspace /dspace
WORKDIR /dspace
# dspace-iplweb: Polish e-mail templates (overlay dspace/config/emails/*_pl,
# docs/configuration.md#e-mails): one for every upstream template, each
# rendered with DSpace's own Velocity (test/EmailTemplatesTest.java).
# Author suggestions from BPP and ORCID (overlay .../pl/iplweb/dspace/authority,
# docs/configuration.md#author-suggestions-bpp-and-orcid): tested against a fake
# BPP and ORCID (test/AuthorSuggesterTest.java).
# dspace-iplweb: access of derivatives (overlay .../pl/iplweb/dspace/mediafilter,
# test/DerivativeAccessTest.java), and its wiring in dspace.cfg.
# dspace-iplweb: hidden news kept from visitors (test/HiddenNewsTest.java).
# dspace-iplweb: file downloads report (overlay .../pl/iplweb/dspace/statistics,
# REST controller in overlay dspace/modules/server, docs/statistics.md):
# query, CSV and XLSX (test/DownloadsReportTest.java).
# dspace-iplweb: DBN descriptors best match first (overlay .../pl/iplweb/dspace/authority/DbnIndex.java,
# docs/site.md#descriptors-of-the-national-library-dbn), on a small list and the built-in file
# (test/DbnIndexTest.java).
# dspace-iplweb: two-factor login (test/TwoFactorTest.java): codes, encryption, wiring.
COPY test/EmailTemplatesTest.java test/AuthorSuggesterTest.java test/DerivativeAccessTest.java \
     test/HiddenNewsTest.java test/DownloadsReportTest.java test/DbnIndexTest.java \
     test/TwoFactorTest.java /tmp/test/
RUN java -cp '/dspace/lib/*' /tmp/test/EmailTemplatesTest.java /dspace/config/emails \
    && java -cp '/dspace/lib/*' /tmp/test/AuthorSuggesterTest.java \
    && java -cp '/dspace/lib/*' /tmp/test/DerivativeAccessTest.java /dspace/config/dspace.cfg \
    && java -cp '/dspace/lib/*' /tmp/test/HiddenNewsTest.java /dspace/config \
    && java -cp '/dspace/lib/*' /tmp/test/DownloadsReportTest.java \
    && java -cp '/dspace/lib/*' /tmp/test/DbnIndexTest.java /dspace/config/dbn/dbn.tsv \
    && java -cp '/dspace/lib/*' /tmp/test/TwoFactorTest.java /dspace/config \
    && rm -rf /tmp/test
COPY apply-site.sh /usr/local/bin/dspace-apply-site
COPY site-env.sh /usr/local/lib/dspace-site-env.sh
COPY seed-site-texts.sh /usr/local/bin/dspace-seed-site-texts
COPY geoip-update.sh /usr/local/bin/dspace-geoip-update
COPY geoip-backfill.sh /usr/local/bin/dspace-geoip-backfill
COPY GeoipBackfill.java /tmp/geoip/
RUN javac -cp '/dspace/lib/*' -d /usr/local/lib/dspace-iplweb /tmp/geoip/GeoipBackfill.java && rm -rf /tmp/geoip
COPY entrypoint.sh /usr/local/bin/dspace-entrypoint
EXPOSE 8080 8000
ENTRYPOINT ["/usr/local/bin/dspace-entrypoint"]
