#!/bin/bash
# Apply per-installation files from the site/ directory (mounted read-only at
# /site) to the DSpace installation, at every start of the backend and cron
# containers. Nothing here needs an image rebuild.
#
#   site/license/default.license          deposit licence (all languages)
#   site/license/default_<lang>.license   deposit licence for one UI language
#   site/dspace-config/<path>             any file under /dspace/config, e.g.
#                                         local.cfg, emails/*, submission-forms.xml
#
# Idempotent: originals are saved to /dspace/.site-orig and restored first, so
# removing a file from site/ and restarting brings back the upstream file.
set -euo pipefail

SITE="${SITE_MOUNT:-/site}"
ORIG=/dspace/.site-orig
CREATED="$ORIG/.created"

# Restore the originals and remove files that site/ added last time.
if [ -d "$ORIG" ]; then
    while IFS= read -r -d '' rel; do
        cp -p "$ORIG/$rel" "/dspace/$rel"
    done < <(cd "$ORIG" && find . -type f ! -name .created -printf '%P\0')
    if [ -f "$CREATED" ]; then
        while IFS= read -r rel; do
            rm -f "/dspace/$rel"
        done < "$CREATED"
    fi
fi
mkdir -p "$ORIG"
: > "$CREATED"

# install_file <source> <path relative to /dspace>
install_file() {
    local src="$1" rel="$2"
    if [ ! -e "$ORIG/$rel" ] && ! grep -qxF -- "$rel" "$CREATED"; then
        if [ -e "/dspace/$rel" ]; then
            mkdir -p "$(dirname "$ORIG/$rel")"
            cp -p "/dspace/$rel" "$ORIG/$rel"
        else
            printf '%s\n' "$rel" >> "$CREATED"
        fi
    fi
    mkdir -p "$(dirname "/dspace/$rel")"
    cp "$src" "/dspace/$rel"
    echo "site: $rel from ${src#"$SITE"/}"
}

if [ ! -d "$SITE" ]; then
    echo "site: $SITE not mounted, upstream configuration only"
    exit 0
fi

if [ -d "$SITE/dspace-config" ]; then
    while IFS= read -r -d '' rel; do
        install_file "$SITE/dspace-config/$rel" "config/$rel"
    done < <(cd "$SITE/dspace-config" && find . -type f ! -name '.*' ! -name '*.example' ! -name 'README*' -printf '%P\0' | sort -z)
fi

if [ -d "$SITE/license" ]; then
    for f in "$SITE"/license/default.license "$SITE"/license/default_*.license; do
        [ -f "$f" ] || continue
        install_file "$f" "config/$(basename "$f")"
    done
fi
