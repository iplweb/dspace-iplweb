import json
import os
from pathlib import Path

import pytest

from dspace_configurator import i18n
from dspace_configurator.core.catalog import Catalog
from dspace_configurator.core.essentials import OK, SUGGEST, TODO, checklist
from dspace_configurator.core.groups import ADVANCED, GROUPS, GROUPS_BY_ID, Index, classify, is_secret, source
from dspace_configurator.core.model import BACKEND, FRONTEND, STACK, Setting
from dspace_configurator.core.site import SiteDir
from dspace_configurator.core.workspace import Workspace


def test_every_setting_in_exactly_one_group(project, catalog):
    ws = Workspace(project, catalog)
    index = Index(ws.settings)
    placed = [(s.scope, s.key) for items in index.by_group.values() for s in items]
    assert len(placed) == len(set(placed)) == len(index.entries)
    assert set(index.by_group) == {g.id for g in GROUPS}
    for s in index.entries:
        assert classify(s) in GROUPS_BY_ID


def test_catalog_keys_all_mapped(catalog):
    """Every key of the release catalog lands in a known group (unmapped: advanced, by file)."""
    for s in catalog.backend + catalog.frontend:
        assert classify(s) in GROUPS_BY_ID
        assert source(s)


def test_stack_duplicates_listed_once(project, catalog):
    # dspace__P__name is both in .env.example and the backend catalog: shown as dspace.name only.
    index = Index(Workspace(project, catalog).settings)
    envs = [s.env for s in index.entries]
    assert envs.count("dspace__P__name") == 1
    assert index.by_env("dspace__P__name").key == "dspace.name"


@pytest.mark.parametrize(
    "scope,key,group,expected",
    [
        (BACKEND, "mail.server", "dspace.cfg", "mail"),
        (BACKEND, "db.maxconnections", "dspace.cfg", "database"),
        (BACKEND, "handle.prefix", "dspace.cfg", "identifiers"),
        (BACKEND, "oai.enabled", "modules/oai.cfg", "oai"),
        (BACKEND, "authentication-ldap.provider_url", "modules/authentication-ldap.cfg", "accounts"),
        (BACKEND, "solr-statistics.server", "modules/solr-statistics.cfg", "statistics"),
        (BACKEND, "thumbnail.maxwidth", "dspace.cfg", "files"),
        (BACKEND, "healthcheck.last_n_days", "modules/healthcheck.cfg", ADVANCED),
        (BACKEND, "crosswalk.mods.properties.MODS", "dspace.cfg", ADVANCED),
        (FRONTEND, "homePage.recentSubmissions.pageSize", "homePage", "appearance"),
        (FRONTEND, "auth.ui.timeUntilIdle", "auth", "accounts"),
        (FRONTEND, "search.pageSize", "search", "search"),
        (BACKEND, "websvc.opensearch.enable", "dspace.cfg", "search"),
        (FRONTEND, "cache.serverSide.debug", "cache", ADVANCED),
        (STACK, "DSPACE_PUBLIC_URL", "Site", "address"),
        (STACK, "POSTGRES_PASSWORD", "Secrets", "database"),
        (STACK, "CRON_SECRET_KEY", "Secrets", "tasks"),
        (STACK, "MCP_SECRET_KEY", "Secrets", "mcp"),
        (STACK, "BACKEND_JAVA_OPTS", "Resources", "resources"),
        (STACK, "UI_LANGUAGES", "UI languages", "languages"),
        (STACK, "IMAGE_REGISTRY", "Other", ADVANCED),
    ],
)
def test_classify(scope, key, group, expected):
    assert classify(Setting(scope=scope, key=key, env=key, group=group)) == expected


def test_groups_and_featured_have_texts():
    for lang in ("pl", "en"):
        catalog = i18n.CATALOGS[lang]
        for g in GROUPS:
            assert catalog[f"groups.{g.id}.name"] and catalog[f"groups.{g.id}.description"]
            for f in g.featured:
                assert catalog[f"{f.i18n_key}.label"], f.key
                assert all(catalog[f"{f.i18n_key}.choice:{c}"] for c in f.choices), f.key
    for g in GROUPS:
        for f in g.featured:
            # a featured setting is shown in the group it belongs to
            assert classify(Setting(scope=f.scope, key=f.key, env=f.key, group=_file_of(f.key))) == g.id, f.key


def _file_of(key: str) -> str:
    for prefix, name in (
        ("authentication-", "modules/{}.cfg"),
        ("orcid.", "modules/orcid.cfg"),
        ("oai.", "modules/oai.cfg"),
        ("matomo.", "modules/matomo.cfg"),
        ("irus.", "modules/irus-statistics.cfg"),
        ("usage-statistics.", "modules/usage-statistics.cfg"),
        ("anonymize_statistics.", "modules/usage-statistics.cfg"),
        ("request.item.", "modules/requestitem.cfg"),
        ("versioning.", "modules/versioning.cfg"),
        ("workflow.", "modules/workflow.cfg"),
        ("citation-page.", "modules/citation-page.cfg"),
        ("assetstore.", "modules/assetstore.cfg"),
        ("user.", "modules/authentication-password.cfg"),
        ("plugin.sequence.org.dspace.authenticate", "modules/authentication.cfg"),
    ):
        if key.startswith(prefix):
            return name.format(key.split(".", 1)[0])
    return "dspace.cfg"


@pytest.mark.skipif(not os.environ.get("CONFIGURATOR_TEST_CATALOG"), reason="needs a release catalog.json")
def test_featured_keys_exist_in_release_catalog():
    """CONFIGURATOR_TEST_CATALOG=catalog.json (from the configurator image): no featured key is a typo."""
    catalog = Catalog(json.loads(Path(os.environ["CONFIGURATOR_TEST_CATALOG"]).read_text()))
    keys = {(BACKEND, s.key) for s in catalog.backend} | {(FRONTEND, s.key) for s in catalog.frontend}
    missing = [f.key for g in GROUPS for f in g.featured if f.scope != STACK and (f.scope, f.key) not in keys]
    assert missing == []
    for s in catalog.backend + catalog.frontend:
        assert classify(s) in GROUPS_BY_ID


def test_featured_stack_keys_exist_in_env_example(project, catalog):
    from .conftest import REPO

    text = (REPO / ".env.example").read_text()
    compose = (REPO / "docker-compose.yml").read_text()
    for g in GROUPS:
        for f in g.featured:
            if f.scope == STACK:
                assert f.key in text or f.key in compose, f.key


@pytest.mark.parametrize(
    "key,secret",
    [
        ("mail.server.password", True),
        ("orcid.application-client-secret", True),
        ("POSTGRES_PASSWORD", True),
        ("MCP_SECRET_KEY", True),
        ("TWO_FACTOR_KEY", True),
        ("MCP_ACCESS_TOKEN_TTL", False),
        ("jwt.login.encryption.enabled", False),
        ("mail.server", False),
    ],
)
def test_is_secret(key, secret):
    scope = STACK if key.isupper() else BACKEND
    assert is_secret(Setting(scope=scope, key=key, env=key)) is secret


def test_search_finds_polish_labels(project, catalog):
    index = Index(Workspace(project, catalog).settings)
    assert [s.key for s in index.search("nazwa repozytorium")][:1] == ["dspace.name"]
    assert index.search("strefa czasowa")[0].key == "TZ"
    assert all(index.group(s).id == "database" for s in index.search("maxconnections"))


def test_checklist(project, catalog):
    ws = Workspace(project, catalog)
    site = SiteDir(project / "site")
    items = {i.id: i for i in checklist(ws, site, ["pl", "en"])}
    assert items["name"].status == OK  # "Repozytorium" from .env.example
    assert items["url"].status == TODO  # repo.example.edu.pl is a placeholder
    assert items["secrets"].status == OK
    assert items["admin"].status == TODO
    assert items["mail"].status == TODO
    assert items["handle"].status == SUGGEST and not items["handle"].required
    assert items["logo"].status == SUGGEST
    assert items["texts"].detail == "pl, en"
    ws.env.set("DSPACE_PUBLIC_URL", "https://repo.uni.test")
    ws.env.set("mail__P__server__P__disabled", "true")
    items = {i.id: i for i in checklist(ws, site, ["pl"])}
    assert items["url"].status == OK
    assert items["mail"].status == OK and items["mail-from"].status == OK
