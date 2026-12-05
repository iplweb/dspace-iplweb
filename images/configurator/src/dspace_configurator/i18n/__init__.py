"""Translations of the configurator: one JSON file per language, next to this module.

Adding a language means adding one file, <code>.json (a BCP 47 code: fr, pt-BR,
zh-Hans), with the same keys as en.json. Keys starting with "_" are metadata:
"_language" (the language's own name, shown in the menu), "_english_name" and
"_machine_translated" (true shows a note asking for corrections). A key that is
missing or empty in a language falls back to English; English is the reference.

The core works in English; core_message() translates its known messages
(validation, site/ and PostgreSQL checks), CORE_MESSAGES lists them.
"""

import json
import logging
import re
from collections.abc import Iterable
from pathlib import Path

log = logging.getLogger("dspace_configurator.i18n")

HERE = Path(__file__).parent
DEFAULT = "pl"  # no ?lang=, no cookie and nothing in Accept-Language that we have
FALLBACK = "en"  # the reference language: every key is there

_PLACEHOLDER = re.compile(r"\{([a-z_]+)\}")


def _load() -> dict[str, dict]:
    catalogs = {}
    for path in sorted(HERE.glob("*.json")):
        with path.open(encoding="utf-8") as fh:
            catalogs[path.stem] = json.load(fh)
    return catalogs


CATALOGS: dict[str, dict] = _load()
# Menu order: the default language, English, then the others by code.
LANGUAGES: tuple[str, ...] = tuple(sorted(CATALOGS, key=lambda c: (c != DEFAULT, c != FALLBACK, c.lower())))
NAMES: dict[str, str] = {code: CATALOGS[code].get("_language", code) for code in LANGUAGES}
_BY_LOWER = {code.lower(): code for code in LANGUAGES}


def is_machine_translated(lang: str) -> bool:
    return bool(CATALOGS.get(lang, {}).get("_machine_translated"))


def fill(template: str, **kwargs) -> str:
    """{name} placeholders filled in; other braces are left alone."""
    if not kwargs:
        return template
    return _PLACEHOLDER.sub(lambda m: str(kwargs[m[1]]) if m[1] in kwargs else m[0], template)


def lookup(lang: str, key: str) -> str | None:
    """The string in lang, else in English (None only if English lacks it too)."""
    for code in (lang, FALLBACK):
        value = CATALOGS.get(code, {}).get(key)
        if value:
            return value
    return CATALOGS[FALLBACK].get(key)  # "" where English is empty on purpose, or None


def text(lang: str, key: str, **kwargs) -> str:
    message = lookup(lang, key)
    if message is None:
        log.error("UI string %s is missing in %s.json", key, FALLBACK)
        message = key
    return fill(message, **kwargs)


def all_texts(*keys: str) -> list[str]:
    """Every translation of the keys (for search in any language)."""
    return [c[k] for c in CATALOGS.values() for k in keys if c.get(k)]


# --- language negotiation -------------------------------------------------------------

_TRADITIONAL = {"hant", "tw", "hk", "mo"}


def match(tag: str) -> str | None:
    """The language file for a BCP 47 tag (zh-CN -> zh-Hans, fr-CA -> fr), or None."""
    tag = tag.strip().replace("_", "-").lower()
    if not tag or tag == "*":
        return None
    if tag in _BY_LOWER:
        return _BY_LOWER[tag]
    parts = tag.split("-")
    if parts[0] == "zh":
        # Chinese: the script decides (zh-TW, zh-HK, zh-Hant are Traditional).
        traditional = bool(_TRADITIONAL & set(parts[1:]))
        for code in LANGUAGES:
            sub = code.lower().split("-")
            if sub[0] == "zh" and (("hant" in sub) == traditional):
                return code
        return None
    while len(parts) > 1:
        parts.pop()
        if "-".join(parts) in _BY_LOWER:
            return _BY_LOWER["-".join(parts)]
    for code in LANGUAGES:  # pt -> pt-BR
        if code.lower().split("-")[0] == parts[0]:
            return code
    return None


def negotiate(accept_language: str) -> str | None:
    """The best available language for an Accept-Language header, by quality."""
    wanted = []
    for position, part in enumerate(accept_language.split(",")):
        tag, _, params = part.partition(";")
        quality = 1.0
        for param in params.split(";"):
            name, _, value = param.strip().partition("=")
            if name == "q":
                try:
                    quality = float(value)
                except ValueError:
                    quality = 0.0  # malformed: ignore this tag
        if quality > 0:
            wanted.append((-quality, position, tag))
    for _, _, tag in sorted(wanted):
        code = match(tag)
        if code:
            return code
    return None


# --- messages of the core ---------------------------------------------------------------

# id -> the English message of the core (named groups become {placeholders} of "core.<id>").
CORE_MESSAGES: tuple[tuple[str, re.Pattern], ...] = tuple(
    (cid, re.compile(pattern))
    for cid, pattern in (
        ("expected_boolean", r"^expected true or false$"),
        ("expected_integer", r"^expected an integer$"),
        ("expected_number", r"^expected a number$"),
        ("expected_url", r"^expected an http:// or https:// URL$"),
        ("expected_email", r"^expected an e-mail address$"),
        ("expected_dsn", r"^expected a Sentry DSN: https://<key>@<host>/<project number>$"),
        ("expected_fraction", r"^expected a number from 0 to 1$"),
        ("arrays_not_env", r"^arrays cannot be set through environment variables$"),
        ("required_by_compose", r"^required by docker-compose.yml, cannot be unset$"),
        ("not_settable", r"^this setting cannot be set through .env$"),
        (
            "fixed_by_compose",
            r"^set by docker-compose.yml for (?P<services>\S+): (?P<value>.*) \(.env cannot override it\)$",
        ),
        ("env_example_suggests", r"^.env.example suggests: (?P<value>.*)$"),
        ("not_utf8", r"^not UTF-8 text \(byte (?P<byte>\d+)\)$"),
        ("too_large_kib", r"^too large: (?P<size>\d+) KiB, at most (?P<max>\d+) KiB$"),
        ("file_empty", r"^the file is empty$"),
        ("not_svg", r"^not an SVG image \(no <svg> element at the start\)$"),
        ("svg_unsafe", r"^SVG with scripts, event handlers, embedded HTML or entities is not accepted$"),
        ("wrong_image_type", r"^the content is not a (?P<format>\w+) image \(wrong file type or extension\)$"),
        ("banner_narrow", r"^only (?P<width>\d+) px wide; about 2000 px is recommended$"),
        ("not_square", r"^not square$"),
        ("nul_bytes", r"^contains NUL bytes: not a text file$"),
        ("licence_html", r"^looks like HTML: the licence is plain text, submitters see tags as written$"),
        ("html_document", r"^a fragment is expected \(paragraphs, headings, lists\), not a whole HTML document$"),
        ("html_stripped", r"^scripts, styles, frames and event attributes are removed when the page is shown$"),
        ("placeholders_left", r"^contains \[placeholders\] from the template: fill them in$"),
        ("invalid_json", r"^invalid JSON: (?P<error>.*)$"),
        ("json_not_object", r'^must be a JSON object of "key": "text" pairs$'),
        ("invalid_yaml", r"^invalid YAML: (?P<error>.*)$"),
        ("yaml_not_mapping", r"^must be a YAML mapping \(key: value\), like config.yml$"),
        ("unbalanced_braces", r"^unbalanced \{ \} braces$"),
        ("unknown_language", r"^unknown language code (?P<code>.*) \(DSpace UI languages: (?P<languages>.*)\)$"),
        ("bad_file_name", r"^(?P<name>.*) is not a valid file name for (?P<slot>.*) \(expected (?P<expected>.*)\)$"),
        ("bad_name", r"^(?P<name>.*) is not a valid name here \(expected (?P<expected>.*)\)$"),
        ("not_directory", r"^site/(?P<path>.*) is not a plain directory$"),
        ("symlink", r"^site/(?P<path>.*) is a symbolic link; change it by hand$"),
        ("not_regular_file", r"^site/(?P<path>.*) is not a regular file$"),
        ("image_size", r"^(?P<width>\d+)x(?P<height>\d+) px$"),
        ("translations_count", r"^(?P<n>\d+) translation\(s\)$"),
        ("too_large", r"^too large \(at most (?P<max>\d+) KiB\)$"),
        ("pg_syntax", r"^line (?P<line>\d+): expected POSTGRESQL_CONF_<parameter>=<value>$"),
        (
            "pg_name",
            r"^line (?P<line>\d+): (?P<name>\S+) is not POSTGRESQL_CONF_<parameter> \(letters, digits, _ and . only\)$",
        ),
        ("pg_multiline", r"^line (?P<line>\d+): multi-line values are not supported$"),
    )
)


def core_message(lang: str, message: str) -> str:
    """A message of the core in the UI language (unknown ones stay English)."""
    for cid, pattern in CORE_MESSAGES:
        found = pattern.match(message)
        if found:
            return text(lang, f"core.{cid}", **found.groupdict())
    return message


class Translator:
    """t("key", name=value) in templates, plus the names of groups, settings, files, services."""

    def __init__(self, lang: str):
        self.lang = lang if lang in CATALOGS else DEFAULT

    def __call__(self, key: str, **kwargs) -> str:
        return text(self.lang, key, **kwargs)

    @property
    def native_name(self) -> str:
        return NAMES[self.lang]

    @property
    def machine_translated(self) -> bool:
        return is_machine_translated(self.lang)

    def optional(self, key: str) -> str:
        """A string that may not exist (help of a setting): "" then."""
        return fill(lookup(self.lang, key) or "")

    def group_name(self, group) -> str:
        return self(f"groups.{group.id}.name")

    def group_description(self, group) -> str:
        return self(f"groups.{group.id}.description")

    def featured_label(self, featured) -> str:
        return self(f"{featured.i18n_key}.label")

    def featured_help(self, featured) -> str:
        return self.optional(f"{featured.i18n_key}.help")

    def setting_warning(self, setting) -> str:
        """A warning shown on the page of one setting (e.g. a third-party script): "" when none."""
        return self.optional(f"warning.{setting.scope}.{setting.key}")

    def choice_label(self, featured, value: str) -> str:
        return self(f"{featured.i18n_key}.choice:{value}")

    def slot_title(self, slot) -> str:
        return self(f"slot.{slot.id}.title")

    def slot_help(self, slot) -> str:
        return self(f"slot.{slot.id}.help")

    def service_name(self, name: str) -> str:
        return self.optional(f"service.{name}") or name

    def service_impact(self, name: str) -> str:
        return self.optional(f"service.{name}.impact")


def languages_in(names: Iterable[str]) -> list[str]:
    """The codes among names that have a language file."""
    return [n for n in names if n in CATALOGS]
