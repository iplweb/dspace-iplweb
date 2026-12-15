"""HANDLE_INTERNAL_ONLY: handles internal only (docs/handle-server.md#handles-internal-only).

Read by the plain frontend (passed in docker-compose.yml) and, through the
whole .env, by the backend and cron, whose site-env.sh turns it into the
DSpace key the Polish e-mail templates test. Off by default, listed under
"Identifiers" next to the Handle server, with texts in every language.
"""

import json

from dspace_configurator.core.groups import GROUPS, classify
from dspace_configurator.core.stack import Compose, affected_services, parse_env_example

from .conftest import REPO

I18N = REPO / "images" / "configurator" / "src" / "dspace_configurator" / "i18n"


def _setting(key):
    return next(s for s in parse_env_example((REPO / ".env.example").read_text()) if s.key == key)


def test_off_by_default_and_documented():
    s = _setting("HANDLE_INTERNAL_ONLY")
    assert s.default == "0"
    assert "docs/handle-server.md#handles-internal-only" in s.description


def test_featured_next_to_the_handle_server():
    assert classify(_setting("HANDLE_INTERNAL_ONLY")) == "identifiers"
    group = next(g for g in GROUPS if g.id == "identifiers")
    keys = [f.key for f in group.featured]
    assert keys.index("HANDLE_INTERNAL_ONLY") == keys.index("HANDLE_SERVER_ENABLED") + 1


def test_texts_in_every_language():
    for path in sorted(I18N.glob("*.json")):
        texts = json.loads(path.read_text(encoding="utf-8"))
        for suffix in ("label", "help", "choice:0", "choice:1"):
            assert texts.get("featured.stack.HANDLE_INTERNAL_ONLY." + suffix), (path.name, suffix)


def test_recreates_what_reads_it():
    compose = Compose.load([REPO / "docker-compose.yml"])
    assert "HANDLE_INTERNAL_ONLY" in compose.services["plain"]["environment"]
    assert set(affected_services(["HANDLE_INTERNAL_ONLY"], compose)) == {"backend", "cron", "plain"}
