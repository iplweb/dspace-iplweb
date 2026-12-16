"""SEARCH_VIEWS, COVERS_COLUMNS, COVERS_COLUMNS_DEFAULT: the views of plain's
search results (docs/frontend.md#views-of-search-results).

Read only by the plain frontend (passed in docker-compose.yml): defaults
list,cards,grid,covers, 2-5 and 4. Listed under "Search" as choices, with texts in
every language; a change recreates plain alone.
"""

import json

import pytest

from dspace_configurator.core.groups import GROUPS, classify
from dspace_configurator.core.stack import Compose, affected_services, parse_env_example

from .conftest import REPO

I18N = REPO / "images" / "configurator" / "src" / "dspace_configurator" / "i18n"
SETTINGS = {
    "SEARCH_VIEWS": (
        "list,cards,grid,covers",
        (
            "list,cards,grid,covers",
            "list,cards,covers",
            "cards,list,covers",
            "list,grid,covers",
            "list,covers",
            "covers,list",
            "covers",
            "list,grid",
            "list",
        ),
    ),
    "COVERS_COLUMNS": ("2-5", ("2-5", "2-4", "3-5", "3-6", "4", "5")),
    "COVERS_COLUMNS_DEFAULT": ("4", ("2", "3", "4", "5", "6")),
}


def _setting(key):
    return next(s for s in parse_env_example((REPO / ".env.example").read_text()) if s.key == key)


@pytest.mark.parametrize("key", SETTINGS)
def test_default_and_documented(key):
    s = _setting(key)
    assert s.default == SETTINGS[key][0]
    assert "docs/frontend.md#views-of-search-results" in s.description


@pytest.mark.parametrize("key", SETTINGS)
def test_featured_in_search_with_its_choices(key):
    assert classify(_setting(key)) == "search"
    group = next(g for g in GROUPS if g.id == "search")
    featured = next(f for f in group.featured if f.key == key)
    assert featured.choices == SETTINGS[key][1]
    assert SETTINGS[key][0] in featured.choices


@pytest.mark.parametrize("key", SETTINGS)
def test_texts_in_every_language(key):
    for path in sorted(I18N.glob("*.json")):
        texts = json.loads(path.read_text(encoding="utf-8"))
        for suffix in ("label", "help", *(f"choice:{c}" for c in SETTINGS[key][1])):
            assert texts.get(f"featured.stack.{key}.{suffix}"), (path.name, suffix)


def test_recreate_plain_only():
    compose = Compose.load([REPO / "docker-compose.yml"])
    for key in SETTINGS:
        assert key in compose.services["plain"]["environment"]
    assert affected_services(list(SETTINGS), compose) == ["plain"]
