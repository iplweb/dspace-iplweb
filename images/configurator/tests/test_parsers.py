from dspace_configurator.core.cfgparse import parse_cfg
from dspace_configurator.core.names import cfg_to_env, env_to_cfg, is_backend_env, ui_path_to_env
from dspace_configurator.core.reference import write_reference
from dspace_configurator.core.uiconfig import parse_ui_config
from dspace_configurator.core.validate import differs, infer_type, validate


def by_key(settings):
    return {s.key: s for s in settings}


def test_names():
    assert cfg_to_env("dspace.name") == "dspace__P__name"
    assert cfg_to_env("foo-bar.baz") == "foo__D__bar__P__baz"
    assert env_to_cfg("solr__D__statistics__P__query__P__filter") == "solr-statistics.query.filter"
    assert env_to_cfg(cfg_to_env("authentication-ip.MY_UNIVERSITY")) == "authentication-ip.MY_UNIVERSITY"
    assert ui_path_to_env("cache.serverSide.debug") == "DSPACE_CACHE_SERVERSIDE_DEBUG"
    assert is_backend_env("dspace__P__name") and is_backend_env("module_dir")
    assert not is_backend_env("DSPACE_PUBLIC_URL")


def test_cfg_parsing():
    text = """\
#---------------------------------------------------------------#
#--------------GENERAL CONFIGURATIONS---------------------------#
#---------------------------------------------------------------#
##### Basic information ######

# Name of the site
dspace.name = DSpace at My University
dspace.shortname = DSpace

# Directory
dspace.dir = /dspace
assetstore.dir = ${dspace.dir}/assetstore

# Maximum open connections to Solr:
# solr.client.maxTotalConnections = 20
#
# Maximum open connections per Solr instance:
#solr.client.maxPerRoute = 15

# Checks to run.
healthcheck.checks = General Information,\\
    Checksum,\\
    Log Analyser Check

# example with continuation
# bulkedit.ignore-on-export = dc.date.accessioned, \\
#                    dc.description.provenance

# repeated key = list
event.consumer.x.filters = Item+Create
event.consumer.x.filters = Bundle+Add

# (default = 30)
include = ${module_dir}/x.cfg
mail.admin =
"""
    s = by_key(parse_cfg(text, "dspace.cfg"))
    assert "include" not in s
    assert s["dspace.name"].description == "Name of the site"
    assert s["dspace.name"].section == "Basic information"
    assert s["dspace.name"].env == "dspace__P__name"
    assert s["dspace.shortname"].description == "Name of the site"  # shares the block
    assert s["assetstore.dir"].default == "${dspace.dir}/assetstore"
    assert s["solr.client.maxTotalConnections"].example
    assert s["solr.client.maxTotalConnections"].default == "20"
    assert s["solr.client.maxTotalConnections"].description == "Maximum open connections to Solr:"
    assert s["solr.client.maxPerRoute"].description == "Maximum open connections per Solr instance:"
    assert s["solr.client.maxPerRoute"].type == "integer"
    assert s["healthcheck.checks"].default == "General Information, Checksum, Log Analyser Check"
    assert not s["healthcheck.checks"].example
    assert s["bulkedit.ignore-on-export"].default == "dc.date.accessioned, dc.description.provenance"
    assert s["bulkedit.ignore-on-export"].env == "bulkedit__P__ignore__D__on__D__export"
    assert s["event.consumer.x.filters"].values == ["Item+Create", "Bundle+Add"]
    assert s["event.consumer.x.filters"].default == "Item+Create, Bundle+Add"
    assert s["mail.admin"].default == ""
    assert s["mail.admin"].type == "email"


def test_cfg_fixture_catalog(catalog):
    s = by_key(catalog.backend)
    assert s["dspace.name"].group == "dspace.cfg"
    assert s["healthcheck.checks"].group == "modules/healthcheck.cfg"
    assert s["authentication-ip.MY_UNIVERSITY"].example
    assert "12.7.8.9/255.255.128.0" in s["authentication-ip.MY_UNIVERSITY"].default
    assert s["db.maxwait"].type == "integer"
    assert s["solr.server"].type == "url"
    assert "module_dir" in s


def test_ui_config(catalog):
    s = by_key(catalog.frontend)
    assert s["ui.port"].env == "DSPACE_UI_PORT"
    assert s["ui.port"].type == "integer" and s["ui.port"].default == "4000"
    assert s["ui.rateLimiter.windowMs"].description == "1 minute"  # inline comment
    assert s["cache.serverSide.debug"].env == "DSPACE_CACHE_SERVERSIDE_DEBUG"
    assert s["cache.serverSide.debug"].type == "boolean"
    assert "cache hits" in s["cache.serverSide.debug"].description
    assert s["rest.ssrBaseUrl"].example and s["rest.ssrBaseUrl"].type == "url"
    assert not s["ssr.excludePathPatterns"].settable
    assert s["ssr.excludePathPatterns"].type == "array"
    assert not any(k.startswith("ssr.excludePathPatterns.") for k in s)  # no keys from inside arrays


def test_ui_config_inline():
    text = """\
# top comment
debug: false
section:
  # Comment for a
  a: "x # not a comment" # real comment
  list: [ A, B ]
  nested:
    b: 1.5
  #c: true
"""
    s = by_key(parse_ui_config(text))
    assert s["debug"].description == "top comment"
    assert s["section.a"].default == "x # not a comment"
    assert s["section.a"].description == "Comment for a\nreal comment"
    assert s["section.list"].type == "array"
    assert s["section.nested.b"].type == "number"
    assert s["section.c"].example and s["section.c"].env == "DSPACE_SECTION_C"


def test_validation():
    assert validate("boolean", "TRUE") is None
    assert validate("boolean", "yes")
    assert validate("integer", "12a")
    assert validate("url", "ftp://x")
    assert validate("url", "https://repo.example.org") is None
    assert validate("email", "admin@example.org") is None
    assert validate("email", "admin")
    assert validate("integer", "${OTHER}") is None
    assert validate("integer", "") is None
    assert infer_type("MCP_ACCESS_TOKEN_TTL", None) == "integer"
    assert infer_type("dspace.ui.url", "http://localhost:4000") == "url"
    assert differs("boolean", "True", "true") is False
    assert differs("string", "a,b", "a, b") is False
    assert differs("string", None, "x") is False
    assert differs("integer", "5", "4") is True


def test_reference(catalog, tmp_path):
    written = write_reference(catalog, tmp_path)
    names = sorted(p.relative_to(tmp_path).as_posix() for p in written)
    assert "index.md" in names and "frontend.md" in names and "backend/dspace.md" in names
    page = (tmp_path / "backend" / "dspace.md").read_text()
    assert "### `dspace.name`" in page and "`dspace__P__name`" in page
    assert "default: `DSpace at My University`" in page
    assert "[`modules/healthcheck.cfg`](backend/healthcheck.md)" in (tmp_path / "index.md").read_text()
