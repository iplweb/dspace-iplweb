# DSpace Angular UI (server-side rendered), built from an upstream release tag.
# Based on upstream dspace-angular/Dockerfile.dist. overlay/ is copied over the
# source tree before the build (themes, config, translations).

ARG NODE_VERSION=22

FROM docker.io/node:${NODE_VERSION}-alpine AS build
ARG DSPACE_VERSION
# Needed to build some node modules
# (git: applies patches/)
RUN apk --no-cache add python3 make g++ git
ADD https://github.com/DSpace/dspace-angular.git#dspace-${DSPACE_VERSION} /app
WORKDIR /app
# Dependencies first, from upstream's package.json and package-lock.json alone
# (neither patches/ nor overlay/ touch them; npm's postinstall only builds
# upstream's lint/ plugins), so a change to the patches, the overlay or any
# build script below reuses the installed node_modules.
RUN --mount=type=cache,target=/root/.npm npm ci
# Packages the overlay adds, in ONE install (a later "npm install --no-save"
# would prune the packages an earlier one added):
# - TipTap, the visual HTML editor of "Site texts" and "End user agreement"
#   (overlay src/app/shared/iplweb-html-editor), framework-independent, pinned;
# - citation-js (MIT; its CSL engine citeproc-js is CPAL-1.0 or AGPL-3.0),
#   the citation export (overlay src/app/iplweb-citation, docs/citation.md),
#   loaded lazily in the browser when the dialog opens;
# - optional error reporting (docs/error-reporting.md): @sentry/angular, loaded
#   in its own chunk only when a DSN is set.
ARG SENTRY_JS_VERSION=10.78.0
RUN --mount=type=cache,target=/root/.npm \
    npm install --no-save --no-audit --no-fund \
        @tiptap/core@3.35.1 @tiptap/pm@3.35.1 @tiptap/starter-kit@3.35.1 @tiptap/extension-image@3.35.1 \
        @citation-js/core@0.9.0 @citation-js/plugin-csl@0.9.0 @citation-js/plugin-bibtex@0.9.0 @citation-js/plugin-ris@0.9.0 \
        @sentry/angular@${SENTRY_JS_VERSION}
# The own dependencies of the appearance designer and of error reporting
# (their package.json, separate from the app's node_modules; used below).
COPY appearance/package.json appearance/package-lock.json /tmp/appearance/
RUN --mount=type=cache,target=/root/.npm \
    cd /tmp/appearance && npm ci --omit=dev --no-audit --no-fund
COPY error-reporting/package.json error-reporting/package-lock.json /tmp/error-reporting/
RUN --mount=type=cache,target=/root/.npm \
    cd /tmp/error-reporting && npm ci --omit=dev --no-audit --no-fund
# dspace-iplweb: fixes sent upstream but not in this release yet
# (patches/*.patch, see the header of each file), applied to the pristine
# upstream tree. git apply refuses a patch whose context does not match
# exactly, so the build fails instead of drifting when upstream changes.
COPY patches/ /tmp/patches/
RUN for p in /tmp/patches/*.patch; do \
        git apply --check "$p" && git apply --verbose "$p" || exit 1; \
    done
COPY overlay/ /app/
# Translation fixes (i18n/<lang>.overrides.json5) on top of upstream files.
COPY i18n/ /tmp/i18n/
RUN node /tmp/i18n/merge-i18n.js /tmp/i18n src/assets/i18n
# Runtime site content (site/ directory, see site/apply-site.js): templates of
# the privacy statement / end user agreement take text from translation keys,
# and the upstream defaults the runtime script needs are extracted.
COPY site/ /tmp/site/
RUN node /tmp/site/patch-templates.js /app \
    && node /tmp/site/extract-defaults.js src/config/default-app-config.ts > /tmp/site/defaults.json
# UI settings upstream lacks (settings/patch-settings.js: search.pageSize).
COPY settings/ /tmp/settings/
RUN node /tmp/settings/patch-settings.js /app
# Appearance designer (docs/appearance.md; code in overlay src/app/appearance
# and src/appearance-server): registers itself in upstream files, adds its
# translations, the self-hosted fonts and the CSS editor bundle (own
# package.json, installed above).
COPY appearance/ /tmp/appearance/
RUN node /tmp/appearance/build.js /app
# News pages (docs/news.md; code in overlay src/app/iplweb-news):
# routes, admin menu entry, home page block and the homePage.news.pageSize
# setting in upstream files, and its translations (news/build.js).
COPY news/build.js /tmp/news/build.js
COPY news/i18n/ /tmp/news/i18n/
RUN node /tmp/news/build.js /app
# Share button (docs/share.md; code in overlay src/app/iplweb-share): in front
# of the edit menu of item, collection and community pages, the
# shareButton.enabled setting, a warning on addToAnyPlugin in
# config.example.yml, and its translations (share/build.js).
COPY share/build.js /tmp/share/build.js
COPY share/i18n/ /tmp/share/i18n/
RUN node /tmp/share/build.js /app
# Quick search (docs/quick-search.md; code in overlay src/app/iplweb-quick-search):
# the header magnifier and "/" open a search dialog with grouped results
# instead of upstream's sliding input; search.quickSearch settings and
# translations (quick-search/build.js).
COPY quick-search/build.js /tmp/quick-search/build.js
COPY quick-search/i18n/ /tmp/quick-search/i18n/
RUN node /tmp/quick-search/build.js /app
# Follow button and RSS icon (docs/follow.md; code in overlay src/app/iplweb-follow):
# "Follow" (e-mail notifications, RSS feed address) next to the title of
# communities and collections, feed links in the page head, upstream's RSS
# icon hidden by follow.rssIcon; settings and translations (follow/build.js).
COPY follow/build.js /tmp/follow/build.js
COPY follow/i18n/ /tmp/follow/i18n/
RUN node /tmp/follow/build.js /app
# Citation export (docs/citation.md; code in overlay src/app/iplweb-citation):
# "Cite" next to the title of item pages opens a dialog with the reference in
# a chosen style (CSL styles and the Polish locale bundled in assets/), copy
# and download; citationExport settings and translations (citation/build.js).
COPY citation/build.js /tmp/citation/build.js
COPY citation/assets/ /tmp/citation/assets/
COPY citation/i18n/ /tmp/citation/i18n/
RUN node /tmp/citation/build.js /app
# File downloads report (docs/statistics-downloads.md; code in overlay
# src/app/iplweb-statistics-downloads): /statistics/downloads for site
# administrators (downloads of every file in a period, XLSX and CSV from the
# backend's /api/iplweb/statistics/downloads), its admin menu entry, the link
# on the statistics pages, and its translations (statistics-downloads/build.js).
COPY statistics-downloads/build.js /tmp/statistics-downloads/build.js
COPY statistics-downloads/i18n/ /tmp/statistics-downloads/i18n/
RUN node /tmp/statistics-downloads/build.js /app
# Two-factor login (docs/two-factor.md; code in overlay src/app/iplweb-two-factor):
# the second step in the login form, /profile/two-factor and its card in the
# profile, the administrators' button on the page of an account, and its
# translations (two-factor/build.js).
COPY two-factor/build.js /tmp/two-factor/build.js
COPY two-factor/i18n/ /tmp/two-factor/i18n/
RUN node /tmp/two-factor/build.js /app
# Optional error reporting to Sentry/GlitchTip (docs/error-reporting.md; code in
# overlay src/app/iplweb-error-reporting; @sentry/angular is installed above):
# the error handler and SSR hooks in upstream files, and the SSR instrumentation
# bundle (error-reporting/build.js, @sentry/node-core light mode, preloaded by PM2;
# its dependencies are installed above).
COPY error-reporting/ /tmp/error-reporting/
RUN node /tmp/error-reporting/build.js /app
# Build with Angular's esbuild-based application builder instead of
# upstream's custom webpack configuration (esbuild/convert.js, run last, on
# the tree as every step above left it; docs/upstream-differences.md#built-with-esbuild):
# about 8 times faster, and Node's default heap is enough (no NODE_OPTIONS).
# Measured on a 32-thread machine, empty build cache: webpack 234 s, and its
# server build ran out of memory with a 3072 MB heap (4096 MB was set here);
# esbuild 33 s, passing with 1536 MB (not with 1024 MB). The total memory is
# not lower, 8.3 GB at the peak against webpack's 7.6 GB on 32 threads (less
# with fewer CPUs): the builder runs its work in parallel.
COPY esbuild/ /tmp/esbuild/
RUN node /tmp/esbuild/convert.js /app
# Angular's build cache (.angular/cache) is kept between builds in a cache
# mount, so a rebuild after a small change compiles only what changed. After
# the build: server-side rendering waits for lazily loaded chunks (as with
# webpack, esbuild/zone-imports.js), the bundled Nunito instead of Google
# Fonts (appearance), a check of the output, and pre-compressed .br/.gz copies
# (what webpack's compression plugin made; the server sends them).
# NG_BUILD_OPTIMIZE_CHUNKS: the builder merges its small chunks (Angular's
# option, not yet on by default), so a first visit loads 3 initial files as
# with webpack instead of about 300; without it one page view made over 350
# requests, and the UI server's rate limit (500 per minute and address)
# answered the second view with 429. Same build time.
RUN --mount=type=cache,target=/app/.angular/cache \
    NG_BUILD_OPTIMIZE_CHUNKS=1 npm run build:prod \
    && node /tmp/esbuild/zone-imports.js /app/dist/server \
    && node /tmp/appearance/post-build.js /app \
    && node /tmp/esbuild/check-dist.js /app \
    && node /tmp/esbuild/compress.js /app/dist/browser
# The proxy's Content-Security-Policy allows only the inline event handlers
# listed in csp/inline-handlers.json (script-src-attr in proxy/Caddyfile); fail
# here rather than ship a UI whose handler the browser would block.
COPY csp/check-inline-handlers.js csp/inline-handlers.json /tmp/csp/
RUN node /tmp/csp/check-inline-handlers.js /app/dist/browser

FROM docker.io/node:${NODE_VERSION}-alpine
# Before the version arguments, so a new release reuses this layer.
ARG PM2_VERSION=6
RUN npm install --global pm2@${PM2_VERSION}
ARG DSPACE_VERSION
ARG STACK_VERSION
LABEL org.opencontainers.image.title="dspace-iplweb frontend" \
      org.opencontainers.image.version="${STACK_VERSION}-dspace${DSPACE_VERSION}" \
      pl.iplweb.dspace.version="${DSPACE_VERSION}"
COPY --chown=node:node --from=build /app/dist /app/dist
COPY --chown=node:node --from=build /app/config /app/config
COPY --from=build /tmp/site/apply-site.js /tmp/site/defaults.json /app/site-tools/
COPY --from=build /tmp/error-reporting/settings.js /app/site-tools/error-reporting-settings.js
COPY --from=build /tmp/error-reporting/dist/instrument.cjs /tmp/error-reporting/dist/send-test.cjs /app/error-reporting/
COPY entrypoint.sh /usr/local/bin/dspace-ui-entrypoint
WORKDIR /app
USER node
# DSPACE_IPLWEB_VERSION: the release of error reports (dspace-iplweb@<version>).
# IPLWEB_STACK_VERSION / IPLWEB_DSPACE_VERSION: the versions in the footer
# (apply-site.js, footerVersions; CREDIT_VERSIONS=0 leaves them out).
ENV NODE_ENV=production \
    DSPACE_IPLWEB_VERSION=${STACK_VERSION}-dspace${DSPACE_VERSION} \
    IPLWEB_STACK_VERSION=${STACK_VERSION} \
    IPLWEB_DSPACE_VERSION=${DSPACE_VERSION}
EXPOSE 4000
ENTRYPOINT ["/usr/local/bin/dspace-ui-entrypoint"]
