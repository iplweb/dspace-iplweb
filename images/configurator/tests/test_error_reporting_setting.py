"""SENTRY_*: optional error reporting to Sentry/GlitchTip (docs/error-reporting.md).

Stack variables in .env.example, edited in their own group: DSNs validated as
Sentry DSNs, the sample rate as a number from 0 to 1, labels in every
language, and a change restarts only the services that read the variable.
"""

import pytest

from dspace_configurator import i18n
from dspace_configurator.core.groups import GROUPS_BY_ID, classify
from dspace_configurator.core.model import STACK
from dspace_configurator.core.stack import Compose, affected_services, parse_env_example
from dspace_configurator.core.validate import infer_type, is_dsn, validate

from .conftest import REPO

KEYS = ("SENTRY_DSN", "SENTRY_DSN_BACKEND", "SENTRY_DSN_FRONTEND", "SENTRY_ENVIRONMENT", "SENTRY_TRACES_SAMPLE_RATE")


@pytest.fixture(scope="module")
def settings():
    parsed = {s.key: s for s in parse_env_example((REPO / ".env.example").read_text(encoding="utf-8"))}
    return parsed


def test_in_env_example_as_examples(settings):
    for key in KEYS:
        s = settings[key]
        assert s.scope == STACK
        assert s.example, f"{key} must stay commented out: nothing is sent by default"
        assert s.description, key
    assert settings["SENTRY_DSN"].type == "dsn"
    assert settings["SENTRY_DSN_FRONTEND"].type == "dsn"
    assert settings["SENTRY_TRACES_SAMPLE_RATE"].type == "fraction"
    assert settings["SENTRY_ENVIRONMENT"].type == "string"
    assert "page source" in settings["SENTRY_DSN_FRONTEND"].description


@pytest.mark.parametrize(
    "dsn",
    [
        "https://0123abcd@glitchtip.example.org/7",
        "https://key@o1.ingest.sentry.io/4500000000000000",
        "http://key@localhost:8000/2",
        "https://key@example.org/sentry/12",
    ],
)
def test_dsn_accepted(dsn):
    assert is_dsn(dsn)
    assert validate("dsn", dsn) is None


@pytest.mark.parametrize(
    "value",
    [
        "glitchtip.example.org",
        "https://glitchtip.example.org/7",  # no key
        "https://key@glitchtip.example.org/",  # no project
        "https://key@glitchtip.example.org/project",
        "ftp://key@host/1",
        "https://key@host:99999/1",
    ],
)
def test_dsn_rejected(value):
    assert not is_dsn(value)
    error = validate("dsn", value)
    assert error and error.startswith("expected a Sentry DSN")
    for code in i18n.LANGUAGES:
        assert i18n.core_message(code, error) != error or code == "en"


def test_dsn_off_and_empty_accepted():
    assert validate("dsn", "") is None
    assert validate("dsn", "off") is None


@pytest.mark.parametrize(
    ("value", "ok"), [("0", True), ("0.05", True), ("1", True), ("1.5", False), ("-1", False), ("x", False)]
)
def test_sample_rate(value, ok):
    assert (validate("fraction", value) is None) is ok


def test_types_by_name():
    assert infer_type("SENTRY_DSN_BACKEND", None) == "dsn"
    assert infer_type("SENTRY_TRACES_SAMPLE_RATE", "0") == "fraction"


def test_own_group_featured_with_texts_in_every_language(settings):
    group = GROUPS_BY_ID["errors"]
    assert [f.key for f in group.featured] == list(KEYS)
    for key in KEYS:
        assert classify(settings[key]) == "errors"
    assert classify(settings["SENTRY_RELEASE"]) == "errors"
    for code in i18n.LANGUAGES:
        catalog = i18n.CATALOGS[code]
        assert catalog["groups.errors.name"], code
        assert catalog["groups.errors.description"], code
        for key in KEYS:
            assert catalog[f"featured.stack.{key}.label"], (code, key)
            assert catalog[f"featured.stack.{key}.help"], (code, key)
        for type_ in ("dsn", "fraction"):
            assert catalog[f"type.{type_}"] and catalog[f"hint.{type_}"], (code, type_)


def test_restarts_the_services_that_read_it():
    compose = Compose.load([REPO / "docker-compose.yml"])
    assert affected_services(["SENTRY_DSN_BACKEND"], compose) == ["backend", "cron"]
    # frontend and plain: the two web interfaces (only the one chosen with FRONTEND runs).
    assert affected_services(["SENTRY_DSN_FRONTEND"], compose) == ["frontend", "plain"]
    for key in ("SENTRY_DSN", "SENTRY_ENVIRONMENT", "SENTRY_TRACES_SAMPLE_RATE", "SENTRY_RELEASE"):
        assert affected_services([key], compose) == ["backend", "frontend", "plain", "cron"], key
