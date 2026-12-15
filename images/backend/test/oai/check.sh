#!/bin/sh
# Build-time check of the oai_openaire crosswalk (patches/openaire4-crosswalk.patch):
# each fixture (an item in the xoai format, as DSpace's OAI import stores it) goes
# through the openaire4 transformer and the oai_openaire format with Saxon, as
# DSpace runs them, must validate against the OpenAIRE Guidelines for
# Literature Repositories v4 schema (xsd/, copied from
# https://www.openaire.eu/schema/repo-lit/4.0/, xml.xsd from the W3C, made
# local) and must contain the lines given below.
# Usage: check.sh <installer dir, with lib/ and config/>
set -eu
install=$1
here=$(dirname "$0")
xw="$install/config/crosswalks/oai"
cp=$(printf '%s:' "$install"/lib/Saxon-HE-*.jar "$install"/lib/xmlresolver-*.jar)
command -v xmllint >/dev/null || { echo "check.sh: xmllint is needed" >&2; exit 1; }
out=$(mktemp -d)
fail=0

render() {
    java -cp "$cp" net.sf.saxon.Transform -s:"$here/fixtures/$1.xml" \
        -xsl:"$xw/transformers/openaire4.xsl" -o:"$out/$1.t.xml"
    java -cp "$cp" net.sf.saxon.Transform -s:"$out/$1.t.xml" \
        -xsl:"$xw/metadataFormats/oai_openaire.xsl" -o:"$out/$1.xml"
    xmllint --nonet --noout --schema "$here/xsd/openaire.xsd" "$out/$1.xml" 2>&1 \
        | grep -v 'Schemas parser warning' || true
    xmllint --nonet --noout --schema "$here/xsd/openaire.xsd" "$out/$1.xml" 2>/dev/null \
        || { echo "FAIL $1: not valid against openaire.xsd"; fail=1; }
}
# expect <fixture> <fixed string expected in the record (after xmllint --format)>
expect() {
    xmllint --format "$out/$1.xml" | grep -qF -- "$2" \
        || { echo "FAIL $1: missing: $2"; fail=1; }
}
reject() {
    ! xmllint --format "$out/$1.xml" | grep -qF -- "$2" \
        || { echo "FAIL $1: unexpected: $2"; fail=1; }
}

# An edited book: no dc.contributor.author, one editor, an ISBN, Polish.
render edited-book
expect edited-book '<datacite:creatorName>Szajewska, Anna</datacite:creatorName>'
expect edited-book '<datacite:contributor contributorType="Editor">'
expect edited-book '<datacite:alternateIdentifier alternateIdentifierType="ISBN">978-83-88446-80-1</datacite:alternateIdentifier>'
reject edited-book 'relatedIdentifier'
expect edited-book '<dc:language>pol</dc:language>'

# A book with authors, a DOI and an ISBN, in English.
render book-doi-en
expect book-doi-en '<datacite:alternateIdentifier alternateIdentifierType="DOI">10.70402/apoz.2024.9788396829382</datacite:alternateIdentifier>'
reject book-doi-en 'relationType="IsPartOf"'
reject book-doi-en 'contributorType="Editor"'
expect book-doi-en '<dc:language>eng</dc:language>'

# A book chapter (its ISBN is the book's), oaire.version VoR, language pt-BR.
render chapter-version
expect chapter-version '<datacite:relatedIdentifier relatedIdentifierType="ISBN" relationType="IsPartOf">'
reject chapter-version 'alternateIdentifierType="ISBN"'
expect chapter-version '<oaire:version uri="http://purl.org/coar/version/c_970fb48d4fbd8a85">VoR</oaire:version>'
expect chapter-version '<dc:language>por</dc:language>'

rm -rf "$out"
[ "$fail" = 0 ] && echo "oai_openaire crosswalk: OK"
exit "$fail"
