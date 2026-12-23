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

# Handles internal only (docs/handle-server.md#handles-internal-only):
# HANDLE_INTERNAL_ONLY=1 sets iplweb.handle.internal-only, which the Polish
# e-mail templates read (message.templates.allowed-config, Dockerfile) to leave
# out the item's handle address. An explicit key in .env wins.
if [ -z "${iplweb__P__handle__P__internal__D__only:-}" ]; then
    case "$(printf '%s' "${HANDLE_INTERNAL_ONLY:-}" | tr -d '[:space:]' | tr '[:upper:]' '[:lower:]')" in
        1|true|yes|on) export iplweb__P__handle__P__internal__D__only=true ;;
    esac
fi

# Two-factor login (docs/two-factor.md): offered when TWO_FACTOR_KEY is set.
if [ -n "${TWO_FACTOR_KEY:-}" ] && [ -z "${iplweb__P__two__D__factor__P__key:-}" ]; then
    export iplweb__P__two__D__factor__P__key="$TWO_FACTOR_KEY"
fi
