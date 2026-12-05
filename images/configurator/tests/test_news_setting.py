"""homePage.news.pageSize: the number of news items on the home page.

The frontend image adds the setting to dspace-angular's config.example.yml
(images/frontend/news/build.js); the catalog is built from that file, so the
configurator lists it in the "appearance" group with a label in every language.
"""

from dspace_configurator import i18n
from dspace_configurator.core.groups import GROUPS_BY_ID, classify
from dspace_configurator.core.model import FRONTEND, Setting
from dspace_configurator.core.stack import Compose, affected_services
from dspace_configurator.core.uiconfig import parse_ui_config

from .conftest import REPO

KEY = "homePage.news.pageSize"
BUILD_JS = REPO / "images" / "frontend" / "news" / "build.js"

# What news/build.js appends to the homePage section of config.example.yml.
SNIPPET = """\
homePage:
  # Enable or disable the Discover filters on the homepage
  showDiscoverFilters: false
  # dspace-iplweb: news
  news:
    # Number of news items shown on the home page (latest, pinned first); 0 hides the news block.
    # The items are edited by administrators in Administration > News; all of them are at /news.
    pageSize: 5
"""


def test_parsed_from_the_patched_ui_config():
    s = {x.key: x for x in parse_ui_config(SNIPPET)}[KEY]
    assert s.scope == FRONTEND
    assert s.env == "DSPACE_HOMEPAGE_NEWS_PAGESIZE"
    assert s.default == "5" and s.type == "integer"
    assert "0 hides the news block" in s.description
    assert s.settable


def test_build_script_writes_the_snippet():
    if not BUILD_JS.exists():  # the image has no repository checkout
        return
    text = BUILD_JS.read_text(encoding="utf-8")
    assert "'  news:\\n'" in text and "'    pageSize: 5\\n'" in text
    assert "0 hides the news block" in text


def test_featured_in_appearance_with_texts_in_every_language():
    assert classify(Setting(scope=FRONTEND, key=KEY, env="DSPACE_HOMEPAGE_NEWS_PAGESIZE", group="homePage")) == "appearance"
    assert any(f.scope == FRONTEND and f.key == KEY for f in GROUPS_BY_ID["appearance"].featured)
    for code in i18n.LANGUAGES:
        catalog = i18n.CATALOGS[code]
        assert catalog[f"featured.frontend.{KEY}.label"], code
        assert "0" in catalog[f"featured.frontend.{KEY}.help"], code


def test_restarts_only_the_frontend(project):
    compose = Compose.load([project / "docker-compose.yml"])
    assert affected_services(["DSPACE_HOMEPAGE_NEWS_PAGESIZE"], compose) == ["frontend"]
