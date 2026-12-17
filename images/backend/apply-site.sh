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
# Then the vocabulary of the stock form's subject keywords (dc.subject):
#
#   SUBJECT_VOCABULARY=<name>             config/controlled-vocabularies/<name>.xml
#                                         instead of upstream's srsc, which also
#                                         makes it the hierarchical browse
#                                         (/browse/<name>); unset or srsc =
#                                         upstream's form
#
# Then the language of the e-mails (docs/configuration.md#e-mails):
#
#   MAIL_LANGUAGE=<code>                  config/emails/<name>_<code> becomes
#                                         config/emails/<name> (unless site/
#                                         has its own <name>); unset = the
#                                         language of default.locale (derived
#                                         from UI_DEFAULT_LANGUAGE by
#                                         site-env.sh, sourced before this
#                                         script); en = upstream's templates
#
# Then authority keys on authors and editors (docs/configuration.md#authors-with-authority-keys-bpp):
#
#   AUTHOR_AUTHORITY_KEYS=true            config/modules/authority.cfg gets the
#                                         keys that let dc.contributor.author
#                                         and .editor carry an authority key
#                                         and keep search and browse by name
#                                         (in a file, so that the CLI run with
#                                         docker compose exec sees them too)
#   AUTHOR_SUGGEST=bpp,orcid              the same file also gets the authority
#                                         source that suggests authors and
#                                         editors in the submission form (BPP_URL,
#                                         AUTHOR_SUGGEST_BPP_AUTHORS,
#                                         AUTHOR_SUGGEST_ORCID_CLIENT_ID/_SECRET)
#
# Idempotent: originals are saved to /dspace/.site-orig and restored first, so
# removing a file from site/ (or the setting) and restarting brings back the
# upstream file.
set -euo pipefail

SITE="${SITE_MOUNT:-/site}"
DSPACE="${APPLY_SITE_DSPACE_DIR:-/dspace}"  # another directory only in tests
ORIG="$DSPACE/.site-orig"
CREATED="$ORIG/.created"

# Restore the originals and remove files that site/ added last time.
if [ -d "$ORIG" ]; then
    while IFS= read -r -d '' rel; do
        cp -p "$ORIG/$rel" "$DSPACE/$rel"
    done < <(cd "$ORIG" && find . -type f ! -name .created -printf '%P\0')
    if [ -f "$CREATED" ]; then
        while IFS= read -r rel; do
            rm -f "${DSPACE:?}/$rel"
        done < "$CREATED"
    fi
fi
mkdir -p "$ORIG"
: > "$CREATED"

# install_file <source> <path relative to /dspace> [<origin, for the log>]
install_file() {
    local src="$1" rel="$2" origin="${3:-${1#"$SITE"/}}"
    if [ ! -e "$ORIG/$rel" ] && ! grep -qxF -- "$rel" "$CREATED"; then
        if [ -e "$DSPACE/$rel" ]; then
            mkdir -p "$(dirname "$ORIG/$rel")"
            cp -p "$DSPACE/$rel" "$ORIG/$rel"
        else
            printf '%s\n' "$rel" >> "$CREATED"
        fi
    fi
    mkdir -p "$(dirname "$DSPACE/$rel")"
    cp "$src" "$DSPACE/$rel"
    echo "site: $rel from $origin"
}

if [ -d "$SITE" ]; then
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
else
    echo "site: $SITE not mounted, upstream configuration only"
fi

# Subject vocabulary (docs/site.md#subject-vocabulary). The stock form has
# <vocabulary>srsc</vocabulary> on dc.subject in two forms (checked at build
# time by patch-submission-forms.sh). DSpace builds the hierarchical browse
# from the vocabularies the forms use, so this replaces the browse as well.
vocabulary="${SUBJECT_VOCABULARY:-srsc}"
if [ "$vocabulary" != srsc ]; then
    if [[ ! "$vocabulary" =~ ^[A-Za-z0-9_-]+$ ]]; then
        echo "site: SUBJECT_VOCABULARY='$vocabulary' is not a vocabulary name (letters, digits, - and _)" >&2
        exit 1
    fi
    if [ ! -f "$DSPACE/config/controlled-vocabularies/$vocabulary.xml" ]; then
        echo "site: SUBJECT_VOCABULARY=$vocabulary, but config/controlled-vocabularies/$vocabulary.xml" \
            "does not exist (built in: dyscypliny, srsc, nsi; others: site/dspace-config/controlled-vocabularies/)" >&2
        exit 1
    fi
    if [ -f "$SITE/dspace-config/submission-forms.xml" ]; then
        echo "site: SUBJECT_VOCABULARY=$vocabulary not applied: site/dspace-config/submission-forms.xml is" \
            "the installation's own form, set <vocabulary>$vocabulary</vocabulary> there"
    else
        forms="$DSPACE/config/submission-forms.xml"
        n=$(grep -c '<vocabulary>srsc</vocabulary>' "$forms" || true)
        if [ "$n" = 0 ]; then
            echo "site: SUBJECT_VOCABULARY=$vocabulary: config/submission-forms.xml has no <vocabulary>srsc</vocabulary>" >&2
            exit 1
        fi
        tmp=$(mktemp)
        sed "s|<vocabulary>srsc</vocabulary>|<vocabulary>$vocabulary</vocabulary>|" "$forms" > "$tmp"
        install_file "$tmp" config/submission-forms.xml "SUBJECT_VOCABULARY=$vocabulary ($n field(s))"
        rm -f "$tmp"
    fi
fi

# Descriptors of the National Library of Poland (docs/site.md#descriptors-of-the-national-library-dbn).
# SUBJECT_DBN=true adds the field dc.subject.dbn (iplweb-types.xml) right after
# the subject keywords of the two forms that have the vocabulary of the
# subject keywords, with the vocabulary dbn (only its entries), and registers
# dbn: pl.iplweb.dspace.authority.DbnAuthority (overlay), which searches
# config/dbn/dbn.tsv best match first.
dbn="$(printf '%s' "${SUBJECT_DBN:-}" | tr -d '[:space:]' | tr '[:upper:]' '[:lower:]')"
case "$dbn" in
    true | 1 | yes | on) dbn=true ;;
    '' | false | 0 | no | off) dbn=false ;;
    *)
        echo "site: SUBJECT_DBN='$SUBJECT_DBN' is not true or false, no descriptors field" >&2
        dbn=false
        ;;
esac
if [ "$dbn" = true ]; then
    forms="$DSPACE/config/submission-forms.xml"
    if [ ! -f "$DSPACE/config/dbn/dbn.tsv" ]; then
        echo "site: SUBJECT_DBN=true, but config/dbn/dbn.tsv does not exist" >&2
        exit 1
    elif [ -f "$SITE/dspace-config/submission-forms.xml" ]; then
        echo "site: SUBJECT_DBN=true not applied to the form: site/dspace-config/submission-forms.xml is" \
            "the installation's own form, add the field dc.subject.dbn with <vocabulary closed=\"true\">dbn</vocabulary> there"
    else
        tmp=$(mktemp)
        # After the </row> of the dc.subject field that has a vocabulary, in
        # traditionalpagetwo and openairePublicationPagetwoForm.
        awk '
            /^        <form name="(traditionalpagetwo|openairePublicationPagetwoForm)">$/ { inform = 1 }
            inform && /^        <\/form>$/ { inform = 0 }
            # upstream has commented-out examples of subject fields (datacite.subject.fos)
            incomment && /-->/ { incomment = 0; print; next }
            incomment { print; next }
            /<!--/ && !/-->/ { incomment = 1; print; next }
            inform { if ($0 ~ /^                    <dc-schema>/) schema = $0 }
            inform && schema == "                    <dc-schema>dc</dc-schema>" \
                && $0 == "                    <dc-element>subject</dc-element>" { subject = 1 }
            subject && /^                    <dc-qualifier>.+<\/dc-qualifier>$/ { subject = 0 }
            subject && /^                    <vocabulary>/ { pending = 1 }
            { print }
            pending && $0 == "            </row>" {
                print "            <!-- dspace-iplweb: SUBJECT_DBN (docs/site.md#descriptors-of-the-national-library-dbn) -->"
                print "            <row>"
                print "                <field>"
                print "                    <dc-schema>dc</dc-schema>"
                print "                    <dc-element>subject</dc-element>"
                print "                    <dc-qualifier>dbn</dc-qualifier>"
                print "                    <repeatable>true</repeatable>"
                print "                    <label>National Library of Poland descriptors</label>"
                print "                    <input-type>tag</input-type>"
                print "                    <hint>Choose descriptors of the National Library of Poland (DBN): start typing and pick from the list.</hint>"
                print "                    <required></required>"
                print "                    <vocabulary closed=\"true\">dbn</vocabulary>"
                print "                </field>"
                print "            </row>"
                pending = 0; subject = 0; added++
            }
            /^                <\/field>$/ && !pending { subject = 0 }
            END { print added > "/dev/stderr" }
        ' "$forms" > "$tmp" 2> "$tmp.n"
        n=$(cat "$tmp.n")
        if [ "$n" != 2 ]; then
            echo "site: SUBJECT_DBN=true: expected 2 subject fields with a vocabulary in config/submission-forms.xml, found $n" >&2
            rm -f "$tmp" "$tmp.n"
            exit 1
        fi
        install_file "$tmp" config/submission-forms.xml "SUBJECT_DBN=true (descriptors field in $n form(s))"
        rm -f "$tmp" "$tmp.n"
    fi
    # The authority source named in the form. A second value of the list of
    # named plugins, so upstream's and AUTHOR_SUGGEST's stay.
    dbn_cfg=config/modules/authority.cfg
    if [ -f "$DSPACE/$dbn_cfg" ]; then
        tmp=$(mktemp)
        {
            cat "$DSPACE/$dbn_cfg"
            printf '\n# dspace-iplweb: SUBJECT_DBN=true (apply-site.sh)\n'
            printf '%s\n' 'plugin.named.org.dspace.content.authority.ChoiceAuthority = pl.iplweb.dspace.authority.DbnAuthority = dbn'
        } > "$tmp"
        install_file "$tmp" "$dbn_cfg" "SUBJECT_DBN=true (descriptors searched best match first)"
        rm -f "$tmp"
    else
        echo "site: no $dbn_cfg, SUBJECT_DBN=true cannot register the descriptors" >&2
        exit 1
    fi
fi

# E-mail language (docs/configuration.md#e-mails). DSpace picks
# config/emails/<name>_<lang> only for the locale of the request or of the
# recipient, and some e-mails (healthcheck, harvesting, DOI and internal-error
# alerts) with the JVM's locale or none, so on a site whose default is not
# English the translation also becomes the template DSpace falls back to.
# A site without the setting and with an English default keeps upstream's.
mail_language="${MAIL_LANGUAGE:-${default__P__locale:-}}"
mail_language="$(printf '%s' "$mail_language" | tr -d '[:space:]' | tr '[:upper:]' '[:lower:]')"
mail_language="${mail_language%%[_.-]*}"
if [ -n "$mail_language" ] && [ "$mail_language" != en ]; then
    if [[ ! "$mail_language" =~ ^[a-z]{2,3}$ ]]; then
        echo "site: MAIL_LANGUAGE='$mail_language' is not a language code (pl, de, ...), e-mails stay as they are" >&2
    else
        installed=0
        kept=()
        for f in "$DSPACE/config/emails/"*_"$mail_language"; do
            [ -f "$f" ] || continue
            name="${f##*/}"
            base="${name%_"$mail_language"}"
            if [ -f "$SITE/dspace-config/emails/$base" ]; then
                kept+=("$base")
                continue
            fi
            install_file "$f" "config/emails/$base" >/dev/null
            installed=$((installed + 1))
        done
        if [ "$installed" = 0 ] && [ "${#kept[@]}" = 0 ]; then
            echo "site: WARNING: no e-mail templates in language '$mail_language' (config/emails/*_$mail_language)," \
                "e-mails stay in English" >&2
        else
            echo "site: e-mails in language '$mail_language': $installed template(s) from config/emails/*_$mail_language${kept[*]:+, site/dspace-config/emails/ kept for: ${kept[*]}}"
        fi
        # The field labels of subscription e-mails (Title, Author(s)) are in a
        # Spring file, not in a template.
        subs=config/spring/api/subscriptions_email_configuration.xml
        if [ "$mail_language" = pl ] && [ ! -f "$SITE/dspace-config/spring/api/subscriptions_email_configuration.xml" ] \
            && [ -f "$DSPACE/$subs" ]; then
            if grep -qF '<constructor-arg value="Author(s)"/>' "$DSPACE/$subs"; then
                tmp=$(mktemp)
                sed -e 's|<constructor-arg value="Title"/>|<constructor-arg value="Tytuł"/>|' \
                    -e 's|<constructor-arg value="Author(s)"/>|<constructor-arg value="Autor(zy)"/>|' \
                    "$DSPACE/$subs" > "$tmp"
                install_file "$tmp" "$subs" "MAIL_LANGUAGE=pl (labels of subscription e-mails)"
                rm -f "$tmp"
            else
                echo "site: WARNING: $subs has no Author(s) label, labels of subscription e-mails stay as they are" >&2
            fi
        fi
    fi
fi

# Authority keys on authors and editors (docs/configuration.md#authors-with-authority-keys-bpp)
# and author suggestions from BPP and ORCID (docs/configuration.md#author-suggestions-bpp-and-orcid).
# authority.controlled.<field> lets the field carry a key without an authority
# source (no lookup in the form, no key required); the discovery keys keep
# search, facets and the author browse by name (browse: our patch
# browse-authority-ignore.patch). AUTHOR_SUGGEST adds the authority source
# (pl.iplweb.dspace.authority.BppOrcidAuthorAuthority, overlay) that the form
# asks while a name is typed; it needs the keys, so it turns them on too.
# Keys set in .env or local.cfg win over this file, so each one can still be
# changed.
author_keys="$(printf '%s' "${AUTHOR_AUTHORITY_KEYS:-}" | tr -d '[:space:]' | tr '[:upper:]' '[:lower:]')"
case "$author_keys" in
    true | 1 | yes | on) author_keys=true ;;
    '' | false | 0 | no | off) author_keys=false ;;
    *)
        echo "site: AUTHOR_AUTHORITY_KEYS='$AUTHOR_AUTHORITY_KEYS' is not true or false, authors take no authority keys" >&2
        author_keys=false
        ;;
esac
suggest_bpp=false
suggest_orcid=false
suggest="$(printf '%s' "${AUTHOR_SUGGEST:-}" | tr -d '[:space:]' | tr '[:upper:]' '[:lower:]')"
IFS=',' read -r -a suggest_sources <<< "$suggest"
for source in "${suggest_sources[@]}"; do
    case "$source" in
        bpp) suggest_bpp=true ;;
        orcid) suggest_orcid=true ;;
        '' | off | false | no | none) ;;
        *) echo "site: AUTHOR_SUGGEST: unknown source '$source' (bpp, orcid), ignored" >&2 ;;
    esac
done
bpp_url="$(printf '%s' "${BPP_URL:-}" | tr -d '[:space:]')"
bpp_url="${bpp_url%/}"
if [ "$suggest_bpp" = true ] && [[ ! "$bpp_url" =~ ^https?://[^[:space:]]+$ ]]; then
    echo "site: AUTHOR_SUGGEST=bpp, but BPP_URL is not set to the address of the BPP bibliography; no suggestions from BPP" >&2
    suggest_bpp=false
fi
if [ "$suggest_orcid" = true ] && { [ -z "${AUTHOR_SUGGEST_ORCID_CLIENT_ID:-}" ] || [ -z "${AUTHOR_SUGGEST_ORCID_CLIENT_SECRET:-}" ]; }; then
    echo "site: AUTHOR_SUGGEST=orcid, but AUTHOR_SUGGEST_ORCID_CLIENT_ID and AUTHOR_SUGGEST_ORCID_CLIENT_SECRET are not both set; no suggestions from ORCID" >&2
    suggest_orcid=false
fi
suggest_on=false
if [ "$suggest_bpp" = true ] || [ "$suggest_orcid" = true ]; then
    suggest_on=true
fi
bpp_authors="$(printf '%s' "${AUTHOR_SUGGEST_BPP_AUTHORS:-employees}" | tr -d '[:space:]' | tr '[:upper:]' '[:lower:]')"
case "$bpp_authors" in
    employees | '') employees_only=true ;;
    all) employees_only=false ;;
    *)
        echo "site: AUTHOR_SUGGEST_BPP_AUTHORS='$AUTHOR_SUGGEST_BPP_AUTHORS' is not employees or all, using employees" >&2
        employees_only=true
        ;;
esac
if [ "$author_keys" = true ] || [ "$suggest_on" = true ]; then
    authority_cfg=config/modules/authority.cfg
    # set_key <key> <value>: unless the file sets the key already (it would become a list)
    set_key() {
        if ! grep -qE "^[[:space:]]*${1//./\\.}[[:space:]]*=" "$DSPACE/$authority_cfg"; then
            printf '%s = %s\n' "$1" "$2"
        fi
    }
    if [ -f "$DSPACE/$authority_cfg" ]; then
        tmp=$(mktemp)
        {
            cat "$DSPACE/$authority_cfg"
            printf '\n# dspace-iplweb: AUTHOR_AUTHORITY_KEYS=true (apply-site.sh)\n'
            for key in authority.controlled.dc.contributor.author \
                authority.controlled.dc.contributor.editor \
                discovery.index.authority.ignore.dc.contributor.author \
                discovery.index.authority.ignore.dc.contributor.editor \
                discovery.browse.authority.ignore.author; do
                set_key "$key" true
            done
            if [ "$suggest_on" = true ]; then
                printf '\n# dspace-iplweb: AUTHOR_SUGGEST (apply-site.sh)\n'
                # a second value of the list of named plugins (upstream's EPersonAuthority stays)
                printf '%s\n' 'plugin.named.org.dspace.content.authority.ChoiceAuthority = pl.iplweb.dspace.authority.BppOrcidAuthorAuthority = IplwebAuthor'
                for field in dc.contributor.author dc.contributor.editor; do
                    set_key "choices.plugin.$field" IplwebAuthor
                    set_key "choices.presentation.$field" suggest
                    set_key "choices.closed.$field" false
                done
                if [ "$suggest_bpp" = true ]; then
                    set_key iplweb.author-suggest.bpp.url "$bpp_url"
                    set_key iplweb.author-suggest.bpp.employees-only "$employees_only"
                fi
                set_key iplweb.author-suggest.orcid "$suggest_orcid"
            fi
        } > "$tmp"
        origin="AUTHOR_AUTHORITY_KEYS=true (authors and editors take authority keys)"
        if [ "$suggest_on" = true ]; then
            sources=""
            [ "$suggest_bpp" = true ] && sources="BPP"
            [ "$suggest_orcid" = true ] && sources="${sources:+$sources and }ORCID"
            origin="AUTHOR_SUGGEST (authors and editors suggested from $sources, with authority keys)"
            if [ "$author_keys" != true ] && [ -n "${AUTHOR_AUTHORITY_KEYS:-}" ]; then
                echo "site: AUTHOR_SUGGEST needs authority keys on authors and editors: on, whatever AUTHOR_AUTHORITY_KEYS says" >&2
            fi
        fi
        install_file "$tmp" "$authority_cfg" "$origin"
        rm -f "$tmp"
    else
        echo "site: WARNING: no $authority_cfg, AUTHOR_AUTHORITY_KEYS / AUTHOR_SUGGEST not applied" >&2
    fi
fi
