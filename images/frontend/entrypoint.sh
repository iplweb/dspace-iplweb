#!/bin/sh
# Derive the UI's REST settings from DSPACE_PUBLIC_URL (one URL in .env instead
# of four variables), apply the site/ directory (logo, texts, CSS, languages;
# see /app/site-tools/apply-site.js), then start the SSR server under PM2.
# Any variable already set (e.g. DSPACE_REST_HOST in .env) wins.
set -eu

url="${DSPACE_PUBLIC_URL:?DSPACE_PUBLIC_URL must be set, e.g. https://repozytorium.example.edu.pl}"
proto="${url%%://*}"
hostport="${url#*://}"
hostport="${hostport%%/*}"
host="${hostport%%:*}"
if [ "$host" = "$hostport" ]; then
    if [ "$proto" = https ]; then port=443; else port=80; fi
else
    port="${hostport##*:}"
fi
if [ "$proto" = https ]; then ssl=true; else ssl=false; fi

export DSPACE_REST_SSL="${DSPACE_REST_SSL:-$ssl}"
export DSPACE_REST_HOST="${DSPACE_REST_HOST:-$host}"
export DSPACE_REST_PORT="${DSPACE_REST_PORT:-$port}"
export DSPACE_REST_NAMESPACE="${DSPACE_REST_NAMESPACE:-/server}"
export DSPACE_UI_BASEURL="${DSPACE_UI_BASEURL:-${url%/}}"

# Per-installation content from site/ (mounted at /site) and the language list
# (UI_LANGUAGES) go into the built files and config/config.prod.yml.
node /app/site-tools/apply-site.js

# Optional extra UI configuration (YAML, same format as config.yml), read after
# config.prod.yml; environment variables (DSPACE_*) still win over it.
if [ -z "${DSPACE_APP_CONFIG_PATH:-}" ] && [ -f /site/ui/config.yml ]; then
    export DSPACE_APP_CONFIG_PATH=/site/ui/config.yml
fi

# Upstream uses "instances": "max" (one process per CPU); make it configurable.
# The error reporting instrumentation (docs/error-reporting.md) is preloaded in
# every server process; it does nothing without SENTRY_DSN_FRONTEND/SENTRY_DSN.
# A larger young generation (UI_SEMI_SPACE_MB, default 64) makes SSR garbage
# collection cheaper: measured -9..-17% CPU per render, +17% pages/s, for about
# +100-150 MB of memory per process. Set it to 0 to keep Node's default.
semi="${UI_SEMI_SPACE_MB:-64}"
if [ "$semi" -gt 0 ]; then semi_arg=", \"--max-semi-space-size=$semi\""; else semi_arg=""; fi
cat > /tmp/dspace-ui.json <<EOF
{"apps": [{"name": "dspace-ui", "cwd": "/app", "script": "dist/server/main.js",
           "node_args": ["--require", "/app/error-reporting/instrument.cjs"$semi_arg],
           "instances": ${UI_INSTANCES:-2}, "exec_mode": "cluster"}]}
EOF
exec pm2-runtime start /tmp/dspace-ui.json --json
