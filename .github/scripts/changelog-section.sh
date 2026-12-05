#!/bin/sh
# Print the CHANGELOG.md section of one version (without its heading), for the
# GitHub release notes. Fails when the section is missing or empty.
#
#   .github/scripts/changelog-section.sh 0.1.0
set -eu

version=${1:?usage: changelog-section.sh <version>}
file=${2:-CHANGELOG.md}

# Headings look like "## [0.1.0] - 2026-12-05" or "## 0.1.0".
notes=$(awk -v v="$version" '
    /^## / {
        if (found) exit
        h = $2; gsub(/[][]/, "", h)
        if (h == v) { found = 1; next }
    }
    found { print }
' "$file" | sed -e '/./,$!d')

if [ -z "$(printf '%s' "$notes" | tr -d '[:space:]')" ]; then
    echo "$file has no section for $version (a heading \"## [$version] - <date>\")" >&2
    exit 1
fi
printf '%s\n' "$notes"
