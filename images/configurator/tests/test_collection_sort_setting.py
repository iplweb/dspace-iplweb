"""COLLECTION_SORT: the order of plain's community and collection pages
(docs/frontend.md#order-of-community-and-collection-pages).

Read only by the plain frontend (passed in docker-compose.yml): default
dc.date.accessioned,DESC (date added, as upstream). Listed under "Search" as a
choice, with texts in every language; a change recreates plain alone.
"""

import json

from dspace_configurator.core.groups import GROUPS, classify
from dspace_configurator.core.stack import Compose, affected_services, parse_env_example

from .conftest import REPO

I18N = REPO / "images" / "configurator" / "src" / "dspace_configurator" / "i18n"
KEY = "COLLECTION_SORT"
CHOICES = ("dc.date.accessioned,DESC", "dc.date.issued,DESC", "dc.title,ASC")


def _setting():
    return next(s for s in parse_env_example((REPO / ".env.example").read_text()) if s.key == KEY)


def test_date_added_by_default_and_documented():
    s = _setting()
    assert s.default == "dc.date.accessioned,DESC"
    assert "docs/frontend.md#order-of-community-and-collection-pages" in s.description


def test_featured_in_search_with_its_choices():
    assert classify(_setting()) == "search"
    group = next(g for g in GROUPS if g.id == "search")
    featured = next(f for f in group.featured if f.key == KEY)
    assert featured.choices == CHOICES


def test_texts_in_every_language():
    for path in sorted(I18N.glob("*.json")):
        texts = json.loads(path.read_text(encoding="utf-8"))
        for suffix in ("label", "help", *(f"choice:{c}" for c in CHOICES)):
            assert texts.get(f"featured.stack.{KEY}.{suffix}"), (path.name, suffix)


def test_recreates_plain_only():
    compose = Compose.load([REPO / "docker-compose.yml"])
    assert KEY in compose.services["plain"]["environment"]
    assert affected_services([KEY], compose) == ["plain"]
