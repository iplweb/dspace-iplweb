#!/bin/bash
# Fields for published works in the stock submission form
# (dspace/config/submission-forms.xml), edited in the installer's copy of the
# configuration after the Maven build (the build copies dspace/config there
# unchanged). Each step checks the text it expects and fails the build if
# upstream changed.
#
#   value-pairs common_identifiers  (the "Identifiers" drop-down + text box)
#                                   two more types: DOI (dc.identifier.doi)
#                                   and BPP (dc.identifier.bpp, the URL of the
#                                   work's record in the BPP bibliography;
#                                   field defined in registries/iplweb-types.xml)
#   value-pairs common_iso_languages (the "Language" drop-down) Polish (pl),
#                                   first after N/A: upstream lists no Polish
#   form traditionalpageone         "Editor" (dc.contributor.editor, repeatable
#                                   onebox like "Author") right after "Author";
#                                   "Journal or book" (dc.relation.ispartof),
#                                   "Volume" + "Issue", "First page" + "Last
#                                   page" (oaire.citation.volume, .issue,
#                                   .startPage, .endPage) right before
#                                   "Series/Report No."; no type-bind
#   form traditionalpagetwo         "Licence" + "Licence URL" (dc.rights,
#                                   dc.rights.uri), one row at the end; the
#                                   plain frontend shows them as one choice
#                                   from its licence list
#
# and checks (no edit) the srsc vocabulary of the subject keywords, which
# apply-site.sh replaces at start with SUBJECT_VOCABULARY.
#
# Upstream's own file does not validate against submission-forms.dtd (DSpace
# parses it without validation); with xmllint installed, the script checks
# that the edits add no validation error of their own.
#
# Installations with their own site/dspace-config/submission-forms.xml do not
# get these edits (docs/site.md#submission-forms-fields-for-published-works).
# Usage: patch-submission-forms.sh <config dir>  (dspace/config of the DSpace
# sources, or config/ of the installer the Maven build makes)
set -euo pipefail

config="${1:?usage: patch-submission-forms.sh <config dir>}"
forms="$config/submission-forms.xml"
mark='dspace-iplweb: fields for published works'

expect() {  # expect <file> <whole line, regular expression> <count>
    local n
    n=$(grep -cE -- "^$2\$" "$1" || true)
    if [ "$n" != "$3" ]; then
        echo "patch-submission-forms: $1: expected $3 line(s) with '$2', found $n" >&2
        exit 1
    fi
}

dtd_errors() {  # validation errors without line numbers, one per line
    # --valid reads the DTD named in the DOCTYPE (submission-forms.dtd next to
    # the file); --dtdvalid would not list the errors.
    { xmllint --noout --valid "$forms" 2>&1 || true; } \
        | { grep -E 'validity error' || true; } | sed -E 's/^[^:]*:[0-9]+: //' | sort
}

if [ ! -f "$config/submission-forms.dtd" ]; then
    echo "patch-submission-forms: submission-forms.dtd not found next to the form" >&2
    exit 1
fi
have_xmllint=
if command -v xmllint >/dev/null; then
    have_xmllint=1
    errors_before=$(dtd_errors)
fi

# 1. DOI and BPP in the identifier types, after the last upstream pair.
expect "$forms" '<!DOCTYPE input-forms SYSTEM "submission-forms.dtd">' 1
expect "$forms" '        <value-pairs value-pairs-name="common_identifiers" dc-term="identifier">' 1
expect "$forms" '                <stored-value>isbn</stored-value>' 1
expect "$forms" '                <stored-value>(doi|bpp)</stored-value>' 0
sed -i '/^        <value-pairs value-pairs-name="common_identifiers" dc-term="identifier">$/,/^        <\/value-pairs>$/{
s|^        </value-pairs>$|            <!-- '"$mark"' (docs/site.md): DOI of the work, URL of its record in BPP -->\
            <pair>\
                <displayed-value>DOI</displayed-value>\
                <stored-value>doi</stored-value>\
            </pair>\
            <pair>\
                <displayed-value>BPP</displayed-value>\
                <stored-value>bpp</stored-value>\
            </pair>\
&|
}' "$forms"
expect "$forms" '                <stored-value>doi</stored-value>' 1
expect "$forms" '                <stored-value>bpp</stored-value>' 1

# 1b. Polish in the languages, first after N/A (upstream has no Polish).
expect "$forms" '        <value-pairs value-pairs-name="common_iso_languages" dc-term="language_iso">' 1
expect "$forms" '                <stored-value>pl</stored-value>' 0
awk -v mark="$mark" '
    /^        <value-pairs value-pairs-name="common_iso_languages" dc-term="language_iso">$/ { inlang = 1 }
    { print }
    inlang && /^            <\/pair>$/ && !done {
        print "            <!-- " mark " (docs/site.md): Polish -->"
        print "            <pair>"
        print "                <displayed-value>Polish</displayed-value>"
        print "                <stored-value>pl</stored-value>"
        print "            </pair>"
        done = 1
    }
    /^        <\/value-pairs>$/ { inlang = 0 }
' "$forms" > "$forms.tmp" && mv "$forms.tmp" "$forms"
expect "$forms" '                <stored-value>pl</stored-value>' 1

# 2.-3. Rows of traditionalpageone. insert_rows <rows file> <element> <qualifier>
# <before|after>: puts the rows before or after the row of the (only) field
# dc.<element>.<qualifier> of that form, whose <row> starts 4 lines above its
# dc-qualifier and ends at the next "</row>".
insert_rows() {
    awk -v rowfile="$1" -v element="$2" -v qualifier="$3" -v where="$4" '
        $0 == "        <form name=\"traditionalpageone\">" { inform = 1 }
        inform && $0 == "        </form>" { inform = 0 }
        { line[NR] = $0 }
        inform && $0 == "                    <dc-qualifier>" qualifier "</dc-qualifier>" {
            found++; start = NR - 4
        }
        found == 1 && !end && NR > start + 4 && $0 == "            </row>" { end = NR }
        END {
            if (found != 1 || line[start] != "            <row>" \
                || line[start + 3] != "                    <dc-element>" element "</dc-element>" || !end) {
                print "patch-submission-forms: traditionalpageone: the row of dc." element "." qualifier \
                    " not found as expected" > "/dev/stderr"
                exit 1
            }
            target = (where == "before") ? start : end + 1
            for (i = 1; i <= NR; i++) {
                if (i == target) { while ((getline l < rowfile) > 0) print l }
                print line[i]
            }
            if (target == NR + 1) { while ((getline l < rowfile) > 0) print l }
        }' "$forms" > "$forms.new"
    mv "$forms.new" "$forms"
}

in_form() {  # in_form <dc-qualifier>: how many fields of traditionalpageone have it
    sed -n '/^        <form name="traditionalpageone">$/,/^        <\/form>$/p' "$forms" \
        | grep -cE "^ *<dc-qualifier>$1</dc-qualifier>\$" || true
}

expect "$forms" '        <form name="traditionalpageone">' 1
expect "$forms" ' *<dc-qualifier>ispartof</dc-qualifier>' 0
# Upstream's other forms have editor (publicationStep) and the oaire.citation
# fields (openairePublicationPageoneForm), traditionalpageone none of them.
for qualifier in editor volume issue startPage endPage; do
    if [ "$(in_form "$qualifier")" != 0 ]; then
        echo "patch-submission-forms: traditionalpageone already has a $qualifier field" >&2
        exit 1
    fi
done
row=$(mktemp)

# 2. Editor (dc.contributor.editor) right after Author, the same input type
# as upstream's Author of this form (onebox).
expect "$forms" '                    <dc-qualifier>author</dc-qualifier>' 1
if ! grep -qx '                    <input-type>onebox</input-type>' \
    < <(grep -A3 -x '                    <dc-qualifier>author</dc-qualifier>' "$forms"); then
    echo "patch-submission-forms: Author is no longer a onebox, check the Editor field" >&2
    exit 1
fi
cat > "$row" <<EOF
            <!-- $mark (docs/site.md): editors of the work, or of the book of a chapter -->
            <row>
                <field>
                    <dc-schema>dc</dc-schema>
                    <dc-element>contributor</dc-element>
                    <dc-qualifier>editor</dc-qualifier>
                    <repeatable>true</repeatable>
                    <label>Editor</label>
                    <input-type>onebox</input-type>
                    <hint>Enter the editor's name (Family name, Given names). For a chapter: the editors of the book.</hint>
                    <required></required>
                </field>
            </row>
EOF
insert_rows "$row" contributor author after

# 3. Journal or book (dc.relation.ispartof), then volume and issue, first and
# last page (oaire.citation.*), before Series/Report No.
cat > "$row" <<EOF
            <!-- $mark (docs/site.md): the journal or book of the work, and where in it -->
            <row>
                <field>
                    <dc-schema>dc</dc-schema>
                    <dc-element>relation</dc-element>
                    <dc-qualifier>ispartof</dc-qualifier>
                    <repeatable>false</repeatable>
                    <label>Journal or book</label>
                    <input-type>onebox</input-type>
                    <hint>The journal, book or conference proceedings this work appeared in.</hint>
                    <required></required>
                </field>
            </row>
            <row>
                <field>
                    <dc-schema>oaire</dc-schema>
                    <dc-element>citation</dc-element>
                    <dc-qualifier>volume</dc-qualifier>
                    <repeatable>false</repeatable>
                    <label>Volume</label>
                    <style>col-md-6</style>
                    <input-type>onebox</input-type>
                    <hint>The volume of the journal or of a multi-volume book.</hint>
                    <required></required>
                </field>
                <field>
                    <dc-schema>oaire</dc-schema>
                    <dc-element>citation</dc-element>
                    <dc-qualifier>issue</dc-qualifier>
                    <repeatable>false</repeatable>
                    <label>Issue</label>
                    <style>col-md-6</style>
                    <input-type>onebox</input-type>
                    <hint>The issue (number) of the journal.</hint>
                    <required></required>
                </field>
            </row>
            <row>
                <field>
                    <dc-schema>oaire</dc-schema>
                    <dc-element>citation</dc-element>
                    <dc-qualifier>startPage</dc-qualifier>
                    <repeatable>false</repeatable>
                    <label>First page</label>
                    <style>col-md-6</style>
                    <input-type>onebox</input-type>
                    <hint>The page of the journal or book the work starts on.</hint>
                    <required></required>
                </field>
                <field>
                    <dc-schema>oaire</dc-schema>
                    <dc-element>citation</dc-element>
                    <dc-qualifier>endPage</dc-qualifier>
                    <repeatable>false</repeatable>
                    <label>Last page</label>
                    <style>col-md-6</style>
                    <input-type>onebox</input-type>
                    <hint>The page the work ends on.</hint>
                    <required></required>
                </field>
            </row>
EOF
insert_rows "$row" relation ispartofseries before

# 3b. Licence (dc.rights) and its address (dc.rights.uri), one row at the end
# of traditionalpagetwo. DSpace takes in a submission only values of fields of
# its form (DescribeStep), so both are needed for plain's licence choice, which
# sets the two together; dspace-angular shows them as two text boxes.
page_two_rights() {  # how many fields of traditionalpagetwo are dc.rights[.*]
    sed -n '/^        <form name="traditionalpagetwo">$/,/^        <\/form>$/p' "$forms" \
        | grep -cx '                    <dc-element>rights</dc-element>' || true
}
expect "$forms" '        <form name="traditionalpagetwo">' 1
if [ "$(page_two_rights)" != 0 ]; then
    echo "patch-submission-forms: traditionalpagetwo already has a rights field" >&2
    exit 1
fi
cat > "$row" <<EOF
            <!-- $mark (docs/site.md): the licence of the work, its name and address -->
            <row>
                <field>
                    <dc-schema>dc</dc-schema>
                    <dc-element>rights</dc-element>
                    <dc-qualifier></dc-qualifier>
                    <repeatable>false</repeatable>
                    <label>Licence</label>
                    <style>col-md-6</style>
                    <input-type>onebox</input-type>
                    <hint>The licence the work is published under, e.g. CC BY 4.0.</hint>
                    <required></required>
                </field>
                <field>
                    <dc-schema>dc</dc-schema>
                    <dc-element>rights</dc-element>
                    <dc-qualifier>uri</dc-qualifier>
                    <repeatable>false</repeatable>
                    <label>Licence URL</label>
                    <style>col-md-6</style>
                    <input-type>onebox</input-type>
                    <hint>The address of the licence, e.g. https://creativecommons.org/licenses/by/4.0/</hint>
                    <required></required>
                </field>
            </row>
EOF
awk -v rowfile="$row" '
    $0 == "        <form name=\"traditionalpagetwo\">" { inform = 1 }
    inform && $0 == "        </form>" { while ((getline l < rowfile) > 0) print l; inform = 0; done = 1 }
    { print }
    END { if (!done) { print "patch-submission-forms: the end of traditionalpagetwo not found" > "/dev/stderr"; exit 1 } }
' "$forms" > "$forms.new"
mv "$forms.new" "$forms"
rm -f "$row"
if [ "$(page_two_rights)" != 2 ]; then
    echo "patch-submission-forms: the licence fields are not in traditionalpagetwo" >&2
    exit 1
fi

# Each field once, and in traditionalpageone.
expect "$forms" ' *<dc-qualifier>ispartof</dc-qualifier>' 1
for qualifier in editor ispartof volume issue startPage endPage; do
    if [ "$(in_form "$qualifier")" != 1 ]; then
        echo "patch-submission-forms: the $qualifier field is not in traditionalpageone" >&2
        exit 1
    fi
done

# The fields are in the metadata registries DSpace loads (dublin-core-types.xml,
# openaire4-types.xml): no registry change, nothing to create at start.
registries="$config/registries"
if [ -n "$have_xmllint" ] && [ -d "$registries" ]; then
    for field in dc.contributor.editor dc.relation.ispartof dc.identifier.doi oaire.citation.volume \
        oaire.citation.issue oaire.citation.startPage oaire.citation.endPage dc.rights dc.rights.uri; do
        IFS=. read -r schema element qualifier <<<"$field"
        n=0
        for f in "$registries"/*.xml; do
            c=$(xmllint --xpath "count(//dc-type[normalize-space(schema)='$schema' and normalize-space(element)='$element' and normalize-space(qualifier)='$qualifier'])" "$f")
            n=$((n + c))
        done
        if [ "$n" != 1 ]; then
            echo "patch-submission-forms: $field is defined $n time(s) in $registries, expected once" >&2
            exit 1
        fi
    done
    for f in dublin-core-types.xml openaire4-types.xml; do
        grep -qx "registry.metadata.load = $f" "$config/dspace.cfg" || {
            echo "patch-submission-forms: dspace.cfg does not load $f" >&2
            exit 1
        }
    done
fi

# 4. No edit: the subject keywords (dc.subject) use upstream's srsc vocabulary
# in two forms. apply-site.sh replaces it at start when SUBJECT_VOCABULARY is
# set (docs/site.md#subject-vocabulary), so check that it is still there.
expect "$forms" '                    <vocabulary>srsc</vocabulary>' 2

if [ -n "$have_xmllint" ]; then
    xmllint --noout "$forms"
    errors_after=$(dtd_errors)
    if [ "$errors_before" != "$errors_after" ]; then
        echo "patch-submission-forms: the edits changed the validation against submission-forms.dtd:" >&2
        diff <(echo "$errors_before") <(echo "$errors_after") >&2 || true
        exit 1
    fi
    echo "patch-submission-forms: well-formed, no new error against submission-forms.dtd" \
        "($(grep -c . <<<"$errors_before") upstream one(s) unchanged)"
else
    echo "patch-submission-forms: xmllint not installed, DTD check skipped" >&2
fi
echo "patch-submission-forms: submission-forms.xml patched (DOI, BPP identifiers; editor, journal or book, volume, issue, pages; licence)"
