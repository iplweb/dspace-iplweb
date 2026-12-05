"""Type inference and validation of setting values."""

import re
from urllib.parse import urlsplit

_INT = re.compile(r"^-?\d+$")
_NUMBER = re.compile(r"^-?\d+(\.\d+)?$")
_EMAIL = re.compile(r"^[^@\s,]+@[^@\s,]+\.[^@\s,]+$")
_URL_KEY = re.compile(r"(^|[._])(url|uri)$", re.IGNORECASE)
_EMAIL_KEY = re.compile(r"(email|e-mail|mail\.admin|mail\.from\.address|recipient)$", re.IGNORECASE)
_INT_KEY = re.compile(r"(_PORT|_TTL|_MB|_AGE|_INSTANCES)$")
_DSN_KEY = re.compile(r"^SENTRY_DSN(_[A-Z]+)?$")
_FRACTION_KEY = re.compile(r"_SAMPLE_RATE$")
# Sentry DSN: http(s)://<public key>@<host>[:port][/path]/<project id>
_DSN_PATH = re.compile(r"^/(?:.*/)?\d+/?$")


def infer_type(key: str, default: str | None) -> str:
    """Guess the type of a setting from its default value and its name."""
    value = (default or "").strip()
    if _DSN_KEY.match(key):
        return "dsn"
    if _FRACTION_KEY.search(key):
        return "fraction"
    if value.lower() in ("true", "false"):
        return "boolean"
    if value and "${" not in value:
        if _INT.match(value):
            return "integer"
        if value.startswith(("http://", "https://")) and "," not in value:
            return "url"
        if _EMAIL.match(value):
            return "email"
    if not value:
        if _URL_KEY.search(key):
            return "url"
        if _EMAIL_KEY.search(key):
            return "email"
        if _INT_KEY.search(key):
            return "integer"
    return "string"


def validate(type_: str, value: str) -> str | None:
    """Return an error message, or None if the value is acceptable.

    An empty value is always accepted (it means "empty", e.g. no mail server).
    Values with variable references (${...}) are not checked.
    """
    if value == "" or "${" in value:
        return None
    if type_ == "boolean":
        if value.lower() not in ("true", "false"):
            return "expected true or false"
    elif type_ == "integer":
        if not _INT.match(value.strip()):
            return "expected an integer"
    elif type_ == "number":
        if not _NUMBER.match(value.strip()):
            return "expected a number"
    elif type_ == "url":
        parts = urlsplit(value)
        if parts.scheme not in ("http", "https") or not parts.netloc:
            return "expected an http:// or https:// URL"
    elif type_ == "email":
        if not _EMAIL.match(value):
            return "expected an e-mail address"
    elif type_ == "dsn":
        if not is_dsn(value) and value.strip().lower() not in ("off", "none"):
            return "expected a Sentry DSN: https://<key>@<host>/<project number>"
    elif type_ == "fraction":
        if not _NUMBER.match(value.strip()) or not 0 <= float(value) <= 1:
            return "expected a number from 0 to 1"
    elif type_ == "array":
        return "arrays cannot be set through environment variables"
    return None


def is_dsn(value: str) -> bool:
    """A Sentry/GlitchTip DSN, as the project settings show it."""
    parts = urlsplit(value.strip())
    try:
        parts.port  # noqa: B018 - raises ValueError for a malformed port
    except ValueError:
        return False
    return (
        parts.scheme in ("http", "https")
        and bool(parts.username)
        and bool(parts.hostname)
        and not parts.query
        and bool(_DSN_PATH.match(parts.path))
    )


def normalize(type_: str, value: str | None) -> str | None:
    """Canonical form for comparing a value with the default."""
    if value is None:
        return None
    value = value.strip()
    if type_ == "boolean":
        return value.lower()
    # Multi-valued cfg keys: "a, b" == "a,b"
    if "," in value:
        return ",".join(part.strip() for part in value.split(","))
    return value


def differs(type_: str, value: str | None, default: str | None) -> bool:
    """True if value is set and different from the default."""
    if value is None:
        return False
    return normalize(type_, value) != normalize(type_, default)
