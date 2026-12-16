"""MCP_PUBLIC: anonymous read-only MCP endpoint (docs/mcp.md#public-access-without-login).

Passed to the mcp service in docker-compose.yml, off by default, listed under
"MCP" next to the MCP address with its two rate limits, with texts in every language.
"""

import json

from dspace_configurator.core.groups import GROUPS, classify
from dspace_configurator.core.stack import Compose, affected_services, parse_env_example

from .conftest import REPO

I18N = REPO / "images" / "configurator" / "src" / "dspace_configurator" / "i18n"
KEYS = ("MCP_PUBLIC", "MCP_RATE_PUBLIC", "MCP_RATE_PUBLIC_TOTAL")


def _setting(key):
    return next(s for s in parse_env_example((REPO / ".env.example").read_text()) if s.key == key)


def test_off_by_default_and_documented():
    s = _setting("MCP_PUBLIC")
    assert s.default == "false"
    assert "docs/mcp.md#public-access-without-login" in s.description
    assert _setting("MCP_RATE_PUBLIC").default == "300/600"
    assert _setting("MCP_RATE_PUBLIC_TOTAL").default == "3000/600"


def test_featured_in_the_mcp_group():
    group = next(g for g in GROUPS if g.id == "mcp")
    keys = [f.key for f in group.featured]
    assert keys[keys.index("MCP_PUBLIC_URL") + 1 : keys.index("MCP_PUBLIC_URL") + 4] == list(KEYS)
    for key in KEYS:
        assert classify(_setting(key)) == "mcp"


def test_texts_in_every_language():
    for path in sorted(I18N.glob("*.json")):
        texts = json.loads(path.read_text(encoding="utf-8"))
        for suffix in ("label", "help", "choice:false", "choice:true"):
            assert texts.get("featured.stack.MCP_PUBLIC." + suffix), (path.name, suffix)
        for key in KEYS[1:]:
            assert texts.get(f"featured.stack.{key}.label") and texts.get(f"featured.stack.{key}.help"), (path.name, key)


def test_recreates_the_mcp_service():
    compose = Compose.load([REPO / "docker-compose.yml"])
    env = compose.services["mcp"]["environment"]
    for key in KEYS:
        assert key in env
        assert set(affected_services([key], compose)) == {"mcp"}
