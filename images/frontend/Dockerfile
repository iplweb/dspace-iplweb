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
# dspace-iplweb: fixes sent upstream but not in this release yet
# (patches/*.patch, see the header of each file), applied to the pristine
# upstream tree. git apply refuses a patch whose context does not match
# exactly, so the build fails instead of drifting when upstream changes.
COPY patches/ /tmp/patches/
RUN for p in /tmp/patches/*.patch; do \
        git apply --check "$p" && git apply --verbose "$p" || exit 1; \
    done
COPY overlay/ /app/
# dspace-iplweb experiment-frontend-speedups: community and collection pages render their
# item list and facets on the server (ssr.enableSearchComponent, upstream
# default false), so the browser takes them over instead of requesting them.
# Only the default view (no query parameters) is rendered on the server; the
# patch keeps filtered and paged views in the browser (crawler load).
# A build-time setting (src/environments/environment.production.ts), not a
# runtime one: DSPACE_SSR_* environment variables do not change it.
RUN grep -q '^    enableSearchComponent: false,$' src/environments/environment.production.ts \
    && sed -i 's/^    enableSearchComponent: false,$/    enableSearchComponent: true,/' src/environments/environment.production.ts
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
# package.json, separate from the app's node_modules).
COPY appearance/package.json appearance/package-lock.json /tmp/appearance/
RUN --mount=type=cache,target=/root/.npm \
    cd /tmp/appearance && npm ci --omit=dev --no-audit --no-fund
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
# Optional error reporting to Sentry/GlitchTip (docs/error-reporting.md; code in
# overlay src/app/iplweb-error-reporting; @sentry/angular is installed above):
# the error handler and SSR hooks in upstream files, and the SSR instrumentation
# bundle (error-reporting/build.js, @sentry/node-core light mode, preloaded by PM2).
COPY error-reporting/package.json error-reporting/package-lock.json /tmp/error-reporting/
RUN --mount=type=cache,target=/root/.npm \
    cd /tmp/error-reporting && npm ci --omit=dev --no-audit --no-fund
COPY error-reporting/ /tmp/error-reporting/
RUN node /tmp/error-reporting/build.js /app
# Around 4 GB of memory is needed for the production build.
ENV NODE_OPTIONS="--max_old_space_size=4096"
RUN npm run build:prod \
    && node /tmp/appearance/post-build.js /app

FROM docker.io/node:${NODE_VERSION}-alpine
ARG DSPACE_VERSION
ARG STACK_VERSION
ARG PM2_VERSION=6
LABEL org.opencontainers.image.title="dspace-iplweb frontend" \
      org.opencontainers.image.version="${STACK_VERSION}-dspace${DSPACE_VERSION}" \
      pl.iplweb.dspace.version="${DSPACE_VERSION}"
RUN npm install --global pm2@${PM2_VERSION}
COPY --chown=node:node --from=build /app/dist /app/dist
COPY --chown=node:node --from=build /app/config /app/config
COPY --from=build /tmp/site/apply-site.js /tmp/site/defaults.json /app/site-tools/
COPY --from=build /tmp/error-reporting/settings.js /app/site-tools/error-reporting-settings.js
COPY --from=build /tmp/error-reporting/dist/instrument.cjs /tmp/error-reporting/dist/send-test.cjs /app/error-reporting/
COPY entrypoint.sh /usr/local/bin/dspace-ui-entrypoint
WORKDIR /app
USER node
# DSPACE_IPLWEB_VERSION: the release of error reports (dspace-iplweb@<version>).
ENV NODE_ENV=production \
    DSPACE_IPLWEB_VERSION=${STACK_VERSION}-dspace${DSPACE_VERSION}
EXPOSE 4000
ENTRYPOINT ["/usr/local/bin/dspace-ui-entrypoint"]
