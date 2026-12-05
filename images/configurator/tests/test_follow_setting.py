"""follow.enabled / follow.rssIcon: the "Follow" button and upstream's RSS icon.

The frontend image adds the settings to dspace-angular's config.example.yml
(images/frontend/follow/build.js); the catalog is built from that file, so
the configurator lists them in the "search" group, featured where the old
"RSS icon" entry (websvc.opensearch.enable, which switched the whole feed
service off) was. That service switch stays, with a label that says so.
"""

from dspace_configurator import i18n
from dspace_configurator.core.groups import GROUPS_BY_ID, classify
from dspace_configurator.core.model import BACKEND, FRONTEND, Setting
from dspace_configurator.core.stack import Compose, affected_services
from dspace_configurator.core.uiconfig import parse_ui_config

from .conftest import REPO

BUILD_JS = REPO / "images" / "frontend" / "follow" / "build.js"
KEYS = {
    "follow.enabled": ("DSPACE_FOLLOW_ENABLED", "true", "boolean"),
    "follow.rssIcon": ("DSPACE_FOLLOW_RSSICON", "false", "boolean"),
}

# What follow/build.js puts between the search section and Notify metrics.
SNIPPET = """\
search:
  filterPlaceholdersCount: 5


# dspace-iplweb: follow
follow:
  # "Follow" button next to the title of communities and collections: e-mail notifications
  # about new items (DSpace subscriptions, needs mail settings) and the address of the RSS feed.
  enabled: true
  # The RSS icon by search results, recent items and community/collection lists. Hidden by default:
  # the feeds keep working for feed readers and websites (switch the service off with
  # websvc.opensearch.enable), and pages still announce them in their head for feed readers.
  rssIcon: false


# Notify metrics
"""


def test_parsed_from_the_patched_ui_config():
    parsed = {x.key: x for x in parse_ui_config(SNIPPET)}
    for key, (env, default, kind) in KEYS.items():
        s = parsed[key]
        assert s.scope == FRONTEND
        assert (s.env, s.default, s.type) == (env, default, kind)
        assert s.settable
    assert "websvc.opensearch.enable" in parsed["follow.rssIcon"].description
    assert parsed["search.filterPlaceholdersCount"].default == "5"


def test_build_script_writes_the_snippet():
    if not BUILD_JS.exists():  # the image has no repository checkout
        return
    text = BUILD_JS.read_text(encoding="utf-8")
    assert "'follow:\\n'" in text
    assert "'  enabled: true\\n'" in text and "'  rssIcon: false\\n'" in text


def test_featured_in_search_instead_of_the_old_rss_icon():
    featured = [(f.scope, f.key) for f in GROUPS_BY_ID["search"].featured]
    for key, (env, _, _) in KEYS.items():
        assert classify(Setting(scope=FRONTEND, key=key, env=env, group="search")) == "search"
        assert (FRONTEND, key) in featured
    # the service switch stays, right after the icon
    i = featured.index((FRONTEND, "follow.rssIcon"))
    assert featured[i + 1] == (BACKEND, "websvc.opensearch.enable")


def test_texts_in_every_language():
    keys = [f"featured.frontend.{k}.{part}" for k in KEYS for part in ("label", "help")]
    for code in i18n.LANGUAGES:
        catalog = i18n.CATALOGS[code]
        for k in keys:
            assert catalog[k], (code, k)
        # the service switch no longer calls itself the "RSS icon"
        service = catalog["featured.backend.websvc.opensearch.enable.label"]
        assert service != catalog["featured.frontend.follow.rssIcon.label"], code
        assert "/server/opensearch" in catalog["featured.backend.websvc.opensearch.enable.help"], code
    assert i18n.CATALOGS["pl"]["featured.frontend.follow.enabled.label"] == "Przycisk „Obserwuj”"
    assert i18n.CATALOGS["pl"]["featured.frontend.follow.rssIcon.label"] == "Ikona RSS"


def test_restarts_only_the_frontend(project):
    compose = Compose.load([project / "docker-compose.yml"])
    for env, _, _ in KEYS.values():
        assert affected_services([env], compose) == ["frontend"]
