#!/bin/sh
# dspace-solr-export <core> <file.jsonl.gz>: every document of a Solr core, one
# JSON object per line (cursorMark paging, _version_ dropped). For the usage
# statistics, which exist only in Solr; dspace-solr-import loads them back.
set -eu
core=$1 out=$2
solr=${SOLR_URL:-http://solr:8983/solr}
rows=${SOLR_EXPORT_ROWS:-5000}

key=$(curl -fsS -m 30 "$solr/$core/schema/uniquekey?wt=json" | jq -er .uniqueKey)
cursor='*'
tmp="$out.part"
: > "$tmp"
n=0
while :; do
    page=$(curl -fsS -m 300 -G "$solr/$core/select" \
        --data-urlencode 'q=*:*' --data-urlencode "sort=$key asc" \
        --data-urlencode "rows=$rows" --data-urlencode 'fl=*' --data-urlencode 'wt=json' \
        --data-urlencode "cursorMark=$cursor")
    printf '%s' "$page" | jq -c '.response.docs[] | del(._version_)' >> "$tmp"
    n=$((n + $(printf '%s' "$page" | jq '.response.docs | length')))
    next=$(printf '%s' "$page" | jq -r .nextCursorMark)
    [ "$next" = "$cursor" ] && break
    cursor=$next
done
gzip -c "$tmp" > "$out"
rm -f "$tmp"
echo "$n"
