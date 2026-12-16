#!/bin/sh
# dspace-solr-import <core> <file.jsonl.gz>: loads a dspace-solr-export file
# back (in batches; documents with the same unique key are replaced).
set -eu
core=$1 in=$2
solr=${SOLR_URL:-http://solr:8983/solr}
batch=${SOLR_IMPORT_BATCH:-5000}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

gunzip -c "$in" | split -l "$batch" - "$work/part-"
n=0
for f in "$work"/part-*; do
    [ -s "$f" ] || continue
    jq -s . "$f" | curl -fsS -m 600 -o /dev/null -H 'Content-Type: application/json' \
        --data-binary @- "$solr/$core/update?commit=false"
    n=$((n + $(wc -l < "$f")))
done
curl -fsS -m 600 -o /dev/null "$solr/$core/update?commit=true"
echo "$core: $n documents imported"
