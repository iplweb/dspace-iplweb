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
