"""search.quickSearch: the quick search dialog of the header ("/").

The frontend image adds the settings to dspace-angular's config.example.yml
(images/frontend/quick-search/build.js); the catalog is built from that file,
so the configurator lists them in the "search" group with a label in every
language.
"""

from dspace_configurator import i18n
from dspace_configurator.core.groups import GROUPS_BY_ID, classify
from dspace_configurator.core.model import FRONTEND, Setting
from dspace_configurator.core.stack import Compose, affected_services
from dspace_configurator.core.uiconfig import parse_ui_config

from .conftest import REPO

BUILD_JS = REPO / "images" / "frontend" / "quick-search" / "build.js"
KEYS = {
    "search.quickSearch.enabled": ("DSPACE_SEARCH_QUICKSEARCH_ENABLED", "true", "boolean"),
    "search.quickSearch.resultsPerGroup": ("DSPACE_SEARCH_QUICKSEARCH_RESULTSPERGROUP", "10", "integer"),
}

# What quick-search/build.js appends to the search section of config.example.yml.
SNIPPET = """\
search:
  defaultFiltersCount: 5

  # dspace-iplweb: quick search
  quickSearch:
    # Quick search dialog: "/" or the magnifier in the header opens it, results appear while typing
    # (items, authors, communities and collections, subjects). false: the magnifier opens the search page.
    enabled: true
    # Number of results shown in each group of the quick search dialog (1-50).
    resultsPerGroup: 10


# Notify metrics
"""


def test_parsed_from_the_patched_ui_config():
    parsed = {x.key: x for x in parse_ui_config(SNIPPET)}
    for key, (env, default, kind) in KEYS.items():
        s = parsed[key]
        assert s.scope == FRONTEND
        assert (s.env, s.default, s.type) == (env, default, kind)
        assert s.settable
    assert "magnifier opens the search page" in parsed["search.quickSearch.enabled"].description


def test_build_script_writes_the_snippet():
    if not BUILD_JS.exists():  # the image has no repository checkout
        return
    text = BUILD_JS.read_text(encoding="utf-8")
    assert "'  quickSearch:\\n'" in text
    assert "'    enabled: true\\n'" in text and "'    resultsPerGroup: 10\\n'" in text


def test_featured_in_search_with_texts_in_every_language():
    featured = {(f.scope, f.key) for f in GROUPS_BY_ID["search"].featured}
    for key, (env, _, _) in KEYS.items():
        assert classify(Setting(scope=FRONTEND, key=key, env=env, group="search")) == "search"
        assert (FRONTEND, key) in featured
        for code in i18n.LANGUAGES:
            catalog = i18n.CATALOGS[code]
            assert catalog[f"featured.frontend.{key}.label"], code
            assert catalog[f"featured.frontend.{key}.help"], code
    for code in i18n.LANGUAGES:
        assert "50" in i18n.CATALOGS[code]["featured.frontend.search.quickSearch.resultsPerGroup.help"], code


def test_restarts_only_the_frontend(project):
    compose = Compose.load([project / "docker-compose.yml"])
    for env, _, _ in KEYS.values():
        assert affected_services([env], compose) == ["frontend"]
