#!/bin/sh
# Derive the UI's REST settings from DSPACE_PUBLIC_URL (one URL in .env instead
# of four variables), then start the SSR server under PM2.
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

# Upstream uses "instances": "max" (one process per CPU); make it configurable.
cat > /tmp/dspace-ui.json <<EOF
{"apps": [{"name": "dspace-ui", "cwd": "/app", "script": "dist/server/main.js",
           "instances": ${UI_INSTANCES:-2}, "exec_mode": "cluster"}]}
EOF
exec pm2-runtime start /tmp/dspace-ui.json --json
