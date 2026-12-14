# shellcheck shell=bash
# Sourced by the backend and cron entrypoints (installed as
# /usr/local/lib/dspace-site-env.sh): DSpace settings derived from .env.
#
# Languages: without webui.supported.locales DSpace knows only default.locale
# (en), so it ignores the UI's Accept-Language and always picks the English
# deposit licence (default_en.license), e-mail templates and forms. Derive both
# from UI_LANGUAGES / UI_DEFAULT_LANGUAGE, as the UI does; explicit
# webui__P__supported__P__locales / default__P__locale in .env win.
if [ -n "${UI_LANGUAGES:-}" ]; then
    _langs="$(printf '%s' "$UI_LANGUAGES" | tr -d '[:space:]')"
    _default="$(printf '%s' "${UI_DEFAULT_LANGUAGE:-}" | tr -d '[:space:]')"
    [ -n "$_default" ] || _default="${_langs%%,*}"
    if [ -z "${webui__P__supported__P__locales:-}" ]; then
        export webui__P__supported__P__locales="$_langs"
    fi
    if [ -z "${default__P__locale:-}" ]; then
        export default__P__locale="$_default"
    fi
    unset _langs _default
fi

# Usage statistics geolocation (docs/configuration.md#usage-statistics-country-and-city-geoip): the
# database downloaded by dspace-geoip-update to the "geoip" volume, unless
# GEOIP_SOURCE=off or usage__D__statistics__P__dbfile is set in .env (an own
# GeoLite2/GeoIP2 file; then nothing is downloaded).
if [ "${GEOIP_SOURCE:-}" != off ] && [ -z "${usage__D__statistics__P__dbfile:-}" ]; then
    export usage__D__statistics__P__dbfile="${GEOIP_FILE:-/dspace/geoip/city.mmdb}"
    export DSPACE_IPLWEB_GEOIP_MANAGED=1
fi

# Authors and editors with authority keys (docs/configuration.md#authors-with-authority-keys-bpp):
# AUTHOR_AUTHORITY_KEYS=true lets dc.contributor.author and
# dc.contributor.editor carry an authority key (e.g. bpp:123|orcid:..., sent
# by BPP), which upstream refuses for a field that is not authority
# controlled. Search, facets and the author browse keep using the names only
# (discovery.*.authority.ignore), so an author with a key and the same name
# typed by hand stay one entry. No lookup in the submission form, no key
# required. Explicit values of these keys in .env win.
case "$(printf '%s' "${AUTHOR_AUTHORITY_KEYS:-}" | tr '[:upper:]' '[:lower:]')" in
    true | 1 | yes | on)
        for _key in \
            authority__P__controlled__P__dc__P__contributor__P__author \
            authority__P__controlled__P__dc__P__contributor__P__editor \
            discovery__P__index__P__authority__P__ignore__P__dc__P__contributor__P__author \
            discovery__P__index__P__authority__P__ignore__P__dc__P__contributor__P__editor \
            discovery__P__browse__P__authority__P__ignore__P__author; do
            if [ -z "$(printenv "$_key")" ]; then
                export "$_key=true"
            fi
        done
        unset _key
        ;;
    '' | false | 0 | no | off) ;;
    *)
        echo "site: AUTHOR_AUTHORITY_KEYS='$AUTHOR_AUTHORITY_KEYS' is not true or false, authors take no authority keys" >&2
        ;;
esac
