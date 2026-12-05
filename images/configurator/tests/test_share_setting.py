"""shareButton.enabled: the self-hosted share button, and the AddToAny warning.

The frontend image adds the setting to dspace-angular's config.example.yml and
puts a warning on addToAnyPlugin there (images/frontend/share/build.js); the
catalog is built from that file. The configurator features the share button in
the "appearance" group (where AddToAny was) and shows a translated warning on
the page of addToAnyPlugin.socialNetworksEnabled, which stays in the full list.
"""

import re

from starlette.testclient import TestClient

from dspace_configurator import i18n
from dspace_configurator.core.catalog import Catalog, build_catalog
from dspace_configurator.core.groups import GROUPS_BY_ID, classify
from dspace_configurator.core.model import FRONTEND, Setting
from dspace_configurator.core.stack import Compose, affected_services
from dspace_configurator.core.uiconfig import parse_ui_config
from dspace_configurator.web.app import LANG_COOKIE, create_app

from .conftest import FIXTURES, REPO
from .test_web import BASE, TOKEN

KEY = "shareButton.enabled"
ENV = "DSPACE_SHAREBUTTON_ENABLED"
ADDTOANY = "addToAnyPlugin.socialNetworksEnabled"
BUILD_JS = REPO / "images" / "frontend" / "share" / "build.js"

# What share/build.js makes of the AddToAny section of config.example.yml.
SNIPPET = """\
# dspace-iplweb: share
shareButton:
  # "Share" button next to the title of items, collections, communities and news items.
  # Opens the system share sheet where the browser has one (phones, Safari, Chrome/Edge on Windows),
  # otherwise a small menu: copy link, send by e-mail. Self-hosted: no third-party script, no tracking.
  enabled: true

# Configuration of social links using AddToAny plugin
addToAnyPlugin:
  # WARNING (dspace-iplweb): loads a third-party script (static.addtoany.com) into every page,
  # which sends visitors' data to AddToAny. Enabling it needs a mention in the privacy policy
  # and cookie consent. The self-hosted share button (shareButton.enabled) is the recommended
  # alternative.
  # This is enabled flag
  socialNetworksEnabled: false
  # If you want to self-host check https://www.addtoany.com/buttons/customize/host_cache
  scriptUrl: "https://static.addtoany.com/menu/page.js"
"""


def _parsed():
    return {x.key: x for x in parse_ui_config(SNIPPET)}


def test_parsed_from_the_patched_ui_config():
    s = _parsed()[KEY]
    assert s.scope == FRONTEND
    assert s.env == ENV
    assert s.default == "true" and s.type == "boolean"
    assert "no third-party script" in s.description
    assert s.settable


def test_addtoany_stays_off_with_a_warning_in_its_description():
    s = _parsed()[ADDTOANY]
    assert s.default == "false"
    assert s.description.startswith("WARNING")
    assert "privacy policy" in s.description and "shareButton.enabled" in s.description


def test_build_script_writes_the_snippet():
    if not BUILD_JS.exists():  # the image has no repository checkout
        return
    text = BUILD_JS.read_text(encoding="utf-8")
    assert "'shareButton:\\n'" in text and "'  enabled: true\\n\\n'" in text
    for line in SNIPPET.splitlines():
        if line.startswith(("  # WARNING", "  # which sends", "  # and cookie", "  # alternative", '  # "Share"')):
            assert line.replace("'", "\\'") in text or line in text, line


def test_featured_in_appearance_instead_of_addtoany():
    assert classify(Setting(scope=FRONTEND, key=KEY, env=ENV, group="shareButton")) == "appearance"
    featured = {f.key for f in GROUPS_BY_ID["appearance"].featured if f.scope == FRONTEND}
    assert KEY in featured
    assert ADDTOANY not in featured
    # the raw upstream setting is still in the appearance group's full list
    assert classify(Setting(scope=FRONTEND, key=ADDTOANY, env="X", group="addToAnyPlugin")) == "appearance"


def test_texts_in_every_language():
    for code in i18n.LANGUAGES:
        catalog = i18n.CATALOGS[code]
        assert catalog[f"featured.frontend.{KEY}.label"], code
        assert catalog[f"featured.frontend.{KEY}.help"], code
        warning = catalog[f"warning.frontend.{ADDTOANY}"]
        assert "static.addtoany.com" in warning and "shareButton.enabled" in warning, code
        assert f"featured.frontend.{ADDTOANY}.label" not in catalog, code


def test_restarts_only_the_frontend(project):
    compose = Compose.load([project / "docker-compose.yml"])
    assert affected_services([ENV], compose) == ["frontend"]


def test_stack_does_not_enable_addtoany():
    for rel in (".env.example", "docker-compose.yml"):
        path = REPO / rel
        if not path.exists():  # the image has no repository checkout
            continue
        text = path.read_text(encoding="utf-8")
        assert not re.search(r"^\s*DSPACE_ADDTOANYPLUGIN_SOCIALNETWORKSENABLED\s*[=:]\s*\"?true", text, re.I | re.M), (
            rel
        )
    for path in (REPO / "site.example").rglob("*.yml") if (REPO / "site.example").exists() else ():
        assert "addToAnyPlugin" not in path.read_text(encoding="utf-8"), path


def test_setting_page_shows_the_translated_warning(project, tmp_path):
    ui = tmp_path / "config.example.yml"
    ui.write_text((FIXTURES / "ui" / "config.example.yml").read_text(encoding="utf-8") + "\n" + SNIPPET)
    catalog = Catalog(build_catalog(FIXTURES / "config", ui, "10.1", "0.1.0", FIXTURES / "ui" / "defaults.json"))
    (project / "postgres").mkdir()
    with TestClient(create_app(project, catalog, TOKEN), base_url=BASE) as client:
        client.get(f"/?token={TOKEN}", follow_redirects=False)
        for lang in ("en", "pl"):
            client.cookies.set(LANG_COOKIE, lang)
            page = client.get(f"/settings/edit?scope=frontend&key={ADDTOANY}").text
            assert 'data-test="setting-warning"' in page, lang
            assert i18n.CATALOGS[lang][f"warning.frontend.{ADDTOANY}"].split(" ")[0] in page, lang
        page = client.get(f"/settings/edit?scope=frontend&key={KEY}").text
        assert 'data-test="setting-warning"' not in page
