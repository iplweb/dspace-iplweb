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
