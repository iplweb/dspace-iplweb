"""Settings added by the upstream fixes the images apply (images/*/patches/).

oai.bitstream.url.type (DSpace#12987) comes with the backend patch to
modules/oai.cfg, rateLimitRetry (dspace-angular#6365) with the frontend patch
to config.example.yml. The catalog is built from the patched files, so the
configurator lists them, featured, with texts in every language.
rest.authn.login.allow-auth-cookie (DSpace#13469) comes with the backend patch
to modules/rest.cfg; it is for installations with a login page on another
host, so it is listed (off by default) but not featured.
discovery.fold-diacritics (DSpace#11521) comes with the backend patch to
modules/discovery.cfg; on by default, listed in the search group.
"""

from dspace_configurator import i18n
from dspace_configurator.core.cfgparse import parse_cfg
from dspace_configurator.core.groups import GROUPS_BY_ID, classify
from dspace_configurator.core.model import BACKEND, FRONTEND, Setting
from dspace_configurator.core.stack import Compose, affected_services
from dspace_configurator.core.uiconfig import parse_ui_config

from .conftest import REPO

BACKEND_PATCH = REPO / "images" / "backend" / "patches" / "12987-oai-bitstream-url-type.patch"
AUTH_COOKIE_PATCH = REPO / "images" / "backend" / "patches" / "13469-authn-login-auth-cookie.patch"
FOLD_DIACRITICS_PATCH = REPO / "images" / "backend" / "patches" / "11521-fold-diacritics-facet-prefix.patch"
FRONTEND_PATCH = REPO / "images" / "frontend" / "patches" / "6365-retry-on-429.patch"


def patched_fragment(patch, path):
    """The new side of the hunks of one file of a patch (context and added lines)."""
    lines, inside = [], False
    for line in patch.read_text(encoding="utf-8").splitlines():
        if line.startswith("diff --git "):
            inside = line.endswith(f" b/{path}")
        elif inside and not line.startswith(("---", "+++", "@@", "index ", "-")):
            lines.append(line[1:])
    assert lines, f"{path} not in {patch.name}"
    return "\n".join(lines) + "\n"


def test_oai_bitstream_url_type_from_the_patched_oai_cfg():
    text = patched_fragment(BACKEND_PATCH, "dspace/config/modules/oai.cfg")
    s = {x.key: x for x in parse_cfg(text, "modules/oai.cfg")}["oai.bitstream.url.type"]
    assert s.scope == BACKEND
    assert s.env == "oai__P__bitstream__P__url__P__type"
    assert s.default == "ui"
    assert "rest" in s.description
    assert classify(s) == "oai"


def test_authn_login_auth_cookie_from_the_patched_rest_cfg():
    text = patched_fragment(AUTH_COOKIE_PATCH, "dspace/config/modules/rest.cfg")
    s = {x.key: x for x in parse_cfg(text, "modules/rest.cfg")}["rest.authn.login.allow-auth-cookie"]
    assert s.scope == BACKEND
    assert s.env == "rest__P__authn__P__login__P__allow__D__auth__D__cookie"
    assert s.default == "false"
    assert "setCookie=true" in s.description
    assert classify(s) == "accounts"


def test_fold_diacritics_from_the_patched_discovery_cfg():
    text = patched_fragment(FOLD_DIACRITICS_PATCH, "dspace/config/modules/discovery.cfg")
    s = {x.key: x for x in parse_cfg(text, "modules/discovery.cfg")}["discovery.fold-diacritics"]
    assert s.scope == BACKEND
    assert s.env == "discovery__P__fold__D__diacritics"
    assert s.default == "true"
    assert "index-discovery -b" in s.description
    assert classify(s) == "search"


def test_rate_limit_retry_from_the_patched_ui_config():
    text = patched_fragment(FRONTEND_PATCH, "config/config.example.yml")
    # the added top-level section, without the end of the section above it
    text = text[text.index("# Retrying of REST API") :]
    parsed = {x.key: x for x in parse_ui_config(text)}
    s = parsed["rateLimitRetry.enabled"]
    assert (s.scope, s.env, s.default, s.type) == (FRONTEND, "DSPACE_RATELIMITRETRY_ENABLED", "true", "boolean")
    for key in ("maxRetries", "maxWaitSeconds", "totalWaitSeconds"):
        assert parsed[f"rateLimitRetry.{key}"].type == "integer"
    assert classify(s) == "address"


def test_featured_with_texts_in_every_language():
    oai = {(f.scope, f.key): f for f in GROUPS_BY_ID["oai"].featured}
    url_type = oai[(BACKEND, "oai.bitstream.url.type")]
    assert url_type.choices == ("ui", "rest")
    address = {(f.scope, f.key) for f in GROUPS_BY_ID["address"].featured}
    assert (FRONTEND, "rateLimitRetry.enabled") in address
    for code in i18n.LANGUAGES:
        catalog = i18n.CATALOGS[code]
        for key in ("backend.oai.bitstream.url.type", "frontend.rateLimitRetry.enabled"):
            assert catalog[f"featured.{key}.label"], code
            assert catalog[f"featured.{key}.help"], code
        for value in url_type.choices:
            assert catalog[f"featured.backend.oai.bitstream.url.type.choice:{value}"], code


def test_restarts(project):
    compose = Compose.load([project / "docker-compose.yml"])
    assert affected_services(["DSPACE_RATELIMITRETRY_ENABLED"], compose) == ["frontend"]
    assert "backend" in affected_services(["oai__P__bitstream__P__url__P__type"], compose)
    assert classify(Setting(scope=FRONTEND, key="rateLimitRetry.maxRetries", env="X", group="")) == "address"
