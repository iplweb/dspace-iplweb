"""LOGIN_LABEL_OIDC: text of plain's OIDC login button (docs/frontend.md#text-of-the-oidc-login-button).

Read only by the plain frontend (passed in docker-compose.yml); empty by
default (standard DSpace's "Log in with OIDC"). Listed under "Accounts" next
to the OIDC settings, with texts in every language; a change recreates plain
alone.
"""

import json

from dspace_configurator.core.groups import GROUPS, classify
from dspace_configurator.core.stack import Compose, affected_services, parse_env_example

from .conftest import REPO

I18N = REPO / "images" / "configurator" / "src" / "dspace_configurator" / "i18n"
KEY = "LOGIN_LABEL_OIDC"


def _setting():
    return next(s for s in parse_env_example((REPO / ".env.example").read_text()) if s.key == KEY)


def test_empty_by_default_and_documented():
    s = _setting()
    assert s.default == ""
    assert "docs/frontend.md#text-of-the-oidc-login-button" in s.description


def test_featured_in_accounts():
    assert classify(_setting()) == "accounts"
    group = next(g for g in GROUPS if g.id == "accounts")
    assert any(f.key == KEY for f in group.featured)


def test_texts_in_every_language():
    for path in sorted(I18N.glob("*.json")):
        texts = json.loads(path.read_text(encoding="utf-8"))
        for suffix in ("label", "help"):
            assert texts.get(f"featured.stack.{KEY}.{suffix}"), (path.name, suffix)


def test_recreates_plain_only():
    compose = Compose.load([REPO / "docker-compose.yml"])
    assert KEY in compose.services["plain"]["environment"]
    assert affected_services([KEY], compose) == ["plain"]
