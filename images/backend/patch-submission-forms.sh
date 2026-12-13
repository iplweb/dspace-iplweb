#!/bin/bash
# Fields for published works in the stock submission form
# (dspace/config/submission-forms.xml), edited before the Maven build. Each
# step checks the text it expects and fails the build if upstream changed.
#
#   value-pairs common_identifiers  (the "Identifiers" drop-down + text box)
#                                   two more types: DOI (dc.identifier.doi)
#                                   and BPP (dc.identifier.bpp, the URL of the
#                                   work's record in the BPP bibliography;
#                                   field defined in registries/iplweb-types.xml)
#   form traditionalpageone         "Journal" (dc.relation.ispartof), a onebox
#                                   right before "Series/Report No."
#
# and checks (no edit) the srsc vocabulary of the subject keywords, which
# apply-site.sh replaces at start with SUBJECT_VOCABULARY.
#
# Upstream's own file does not validate against submission-forms.dtd (DSpace
# parses it without validation); with xmllint installed, the script checks
# that the edits add no validation error of their own.
#
# Installations with their own site/dspace-config/submission-forms.xml do not
# get these edits (docs/site.md#submission-forms-doi-journal-bpp).
# Usage: patch-submission-forms.sh <DSpace source dir>
set -euo pipefail

src="${1:?usage: patch-submission-forms.sh <source dir>}"
forms="$src/dspace/config/submission-forms.xml"
mark='dspace-iplweb: DOI, journal, BPP'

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

if [ ! -f "$src/dspace/config/submission-forms.dtd" ]; then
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

# 2. Journal (dc.relation.ispartof) before Series/Report No. in traditionalpageone.
expect "$forms" '        <form name="traditionalpageone">' 1
expect "$forms" ' *<dc-qualifier>ispartof</dc-qualifier>' 0
row=$(mktemp)
cat > "$row" <<EOF
            <!-- $mark (docs/site.md): the journal, book or proceedings of the work -->
            <row>
                <field>
                    <dc-schema>dc</dc-schema>
                    <dc-element>relation</dc-element>
                    <dc-qualifier>ispartof</dc-qualifier>
                    <repeatable>false</repeatable>
                    <label>Journal</label>
                    <input-type>onebox</input-type>
                    <hint>The journal or other publication this work appeared in.</hint>
                    <required></required>
                </field>
            </row>
EOF
# The <row> of "Series/Report No." starts 4 lines above its dc-qualifier.
awk -v rowfile="$row" '
    $0 == "        <form name=\"traditionalpageone\">" { inform = 1 }
    inform && $0 == "        </form>" { inform = 0 }
    { line[NR] = $0 }
    inform && $0 == "                    <dc-qualifier>ispartofseries</dc-qualifier>" {
        found++; target = NR - 4
    }
    END {
        if (found != 1 || line[target] != "            <row>" \
            || line[target + 3] != "                    <dc-element>relation</dc-element>") {
            print "patch-submission-forms: traditionalpageone: Series/Report No. row not found as expected" > "/dev/stderr"
            exit 1
        }
        for (i = 1; i <= NR; i++) {
            if (i == target) { while ((getline l < rowfile) > 0) print l }
            print line[i]
        }
    }' "$forms" > "$forms.new"
mv "$forms.new" "$forms"
rm -f "$row"
expect "$forms" '                    <dc-qualifier>ispartof</dc-qualifier>' 1
expect "$forms" '                    <hint>The journal or other publication this work appeared in.</hint>' 1
n=$(sed -n '/^        <form name="traditionalpageone">$/,/^        <\/form>$/p' "$forms" \
    | grep -cx '                    <dc-qualifier>ispartof</dc-qualifier>' || true)
if [ "$n" != 1 ]; then
    echo "patch-submission-forms: the Journal field is not in traditionalpageone" >&2
    exit 1
fi

# 3. No edit: the subject keywords (dc.subject) use upstream's srsc vocabulary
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
echo "patch-submission-forms: submission-forms.xml patched (DOI, BPP identifiers; Journal)"
