"""citationExport: the "Cite" button of item pages (citation export dialog).

The frontend image adds the settings to dspace-angular's config.example.yml
(images/frontend/citation/build.js); the catalog is built from that file, so
the configurator lists them in the "appearance" group with a label in every
language, the default format as a select.
"""

from dspace_configurator import i18n
from dspace_configurator.core.groups import GROUPS_BY_ID, classify
from dspace_configurator.core.model import FRONTEND, Setting
from dspace_configurator.core.stack import Compose, affected_services
from dspace_configurator.core.uiconfig import parse_ui_config

from .conftest import REPO

BUILD_JS = REPO / "images" / "frontend" / "citation" / "build.js"
KEYS = {
    "citationExport.enabled": ("DSPACE_CITATIONEXPORT_ENABLED", "true", "boolean"),
    "citationExport.defaultStyle": ("DSPACE_CITATIONEXPORT_DEFAULTSTYLE", "apa", "string"),
    "citationExport.styles": ("DSPACE_CITATIONEXPORT_STYLES", "", "string"),
}
STYLES = ("apa", "mla", "chicago", "harvard", "ieee", "vancouver", "iso690", "iso690-numeric", "bibtex", "ris", "csl-json")

# What citation/build.js inserts in front of the item section of config.example.yml.
SNIPPET = """\
# dspace-iplweb: citation
citationExport:
  # "Cite" button next to the title of item pages (publications, datasets, plain items): a dialog
  # with the formatted reference (preview, copy, download) and files for reference managers.
  enabled: true
  # Format selected until the visitor picks another one (the browser remembers the visitor's choice).
  defaultStyle: apa
  # Formats offered, in this order, separated by commas; empty: all of them.
  # Names: apa, mla, chicago, harvard, ieee, vancouver, iso690, iso690-numeric, bibtex, ris, csl-json
  styles: ''

# Item Config
item:
  showAccessStatuses: false
"""


def test_parsed_from_the_patched_ui_config():
    parsed = {x.key: x for x in parse_ui_config(SNIPPET)}
    for key, (env, default, kind) in KEYS.items():
        s = parsed[key]
        assert s.scope == FRONTEND
        assert (s.env, s.default, s.type) == (env, default, kind), key
        assert s.settable
    assert "reference managers" in parsed["citationExport.enabled"].description
    assert "csl-json" in parsed["citationExport.styles"].description


def test_build_script_writes_the_snippet():
    if not BUILD_JS.exists():  # the image has no repository checkout
        return
    text = BUILD_JS.read_text(encoding="utf-8")
    assert "'citationExport:\\n'" in text
    assert "'  enabled: true\\n'" in text and "'  defaultStyle: apa\\n'" in text
    assert "const KEYS = '" + ", ".join(STYLES) + "'" in text


def test_featured_in_appearance_with_texts_in_every_language():
    featured = {(f.scope, f.key): f for f in GROUPS_BY_ID["appearance"].featured}
    for key, (env, _, _) in KEYS.items():
        assert classify(Setting(scope=FRONTEND, key=key, env=env, group="citationExport")) == "appearance"
        assert (FRONTEND, key) in featured
        for code in i18n.LANGUAGES:
            catalog = i18n.CATALOGS[code]
            assert catalog[f"featured.frontend.{key}.label"], code
            assert catalog[f"featured.frontend.{key}.help"], code
    assert featured[(FRONTEND, "citationExport.defaultStyle")].choices == STYLES
    for code in i18n.LANGUAGES:
        catalog = i18n.CATALOGS[code]
        for style in STYLES:
            assert catalog[f"featured.frontend.citationExport.defaultStyle.choice:{style}"], (code, style)
        assert "csl-json" in catalog["featured.frontend.citationExport.styles.help"], code


def test_restarts_only_the_frontend(project):
    compose = Compose.load([project / "docker-compose.yml"])
    for env, _, _ in KEYS.values():
        assert affected_services([env], compose) == ["frontend"]
