import os
import stat

from dspace_configurator.core.model import BACKEND, FRONTEND, STACK
from dspace_configurator.core.stack import Compose, affected_services, iter_refs, parse_env_example
from dspace_configurator.core.workspace import CHANGED, DEFAULT, SAME, Workspace

from .conftest import ENV_EXAMPLE, REPO


def find(ws, scope, key):
    return next(s for s in ws.settings[scope] if s.key == key)


def test_iter_refs_nested():
    refs = list(iter_refs("${MCP_PUBLIC_URL:-${DSPACE_PUBLIC_URL}/mcp} $${not.a.ref} ${X:?msg}"))
    assert ("MCP_PUBLIC_URL", ":-", "${DSPACE_PUBLIC_URL}/mcp") in refs
    assert ("DSPACE_PUBLIC_URL", "", "") in refs
    assert ("X", ":?", "msg") in refs
    assert all(name != "not" for name, _, _ in refs)


def test_env_example():
    s = {x.key: x for x in parse_env_example(ENV_EXAMPLE)}
    assert s["DSPACE_PUBLIC_URL"].group == "Site"
    assert s["DSPACE_PUBLIC_URL"].description == "Public address of the repository."
    assert s["HTTP_PORT"].example and s["HTTP_PORT"].default == "80"
    assert s["CRON_PORT"].description == "Cronicle panel, bound to 127.0.0.1 only"  # not the example block
    assert s["mail__P__server"].group == "Mail"


def test_repository_env_example_parses():
    path = REPO / ".env.example"
    if path.exists():
        settings = parse_env_example(path.read_text(encoding="utf-8"))
        assert any(s.key == "DSPACE_PUBLIC_URL" for s in settings)


def test_service_mapping(project):
    compose = Compose.load([project / "docker-compose.yml"])
    assert compose.default_services == ["db", "backend", "frontend", "cron", "mcp", "proxy"]
    assert affected_services(["dspace__P__name"], compose) == ["backend", "cron"]
    assert affected_services(["DSPACE_DEFAULTLANGUAGE"], compose) == ["frontend"]
    assert affected_services(["UI_INSTANCES"], compose) == ["frontend"]
    # UI settings of the appearance/search groups
    assert affected_services(["DSPACE_SEARCH_PAGESIZE"], compose) == ["frontend"]
    assert affected_services(["DSPACE_HOMEPAGE_RECENTSUBMISSIONS_PAGESIZE"], compose) == ["frontend"]
    assert affected_services(["websvc__P__opensearch__P__enable"], compose) == ["backend", "cron"]
    assert affected_services(["MCP_ACCESS_TOKEN_TTL"], compose) == ["mcp"]
    assert affected_services(["CRON_PORT"], compose) == ["cron"]  # no cron-auth service here
    assert affected_services(["POSTGRES_PASSWORD"], compose) == ["db", "backend", "cron"]
    assert affected_services(["HTTP_PORT", "CADDY_SITE_ADDRESS"], compose) == ["proxy"]
    assert affected_services(["DSPACE_PUBLIC_URL"], compose) == compose.default_services
    assert affected_services(["SOMETHING_ELSE"], compose) == ["backend", "frontend", "cron"]
    assert affected_services(["BACKEND_JAVA_OPTS"], compose) == ["backend"]
    assert compose.required >= {"DSPACE_PUBLIC_URL", "POSTGRES_PASSWORD", "CRON_SECRET_KEY"}
    assert compose.defaults["TZ"] == "Europe/Warsaw"


def test_repository_compose_parses():
    path = REPO / "docker-compose.yml"
    if path.exists():
        compose = Compose.load([path])
        assert "backend" in compose.default_services
        # plain shows the name too (SITE_NAME); it is recreated with no replica when Angular runs.
        assert affected_services(["dspace__P__name"], compose) == ["backend", "plain", "cron"]
        assert "db" not in compose.env_file_services  # db reads postgres/postgresql*.env only


def test_workspace(project, catalog):
    ws = Workspace(project, catalog)
    url = find(ws, STACK, "DSPACE_PUBLIC_URL")
    assert url.required and ws.status(url) == SAME  # as in .env.example
    tz = find(ws, STACK, "TZ")
    assert tz.default == "Europe/Warsaw" and ws.status(tz) == SAME
    assert find(ws, STACK, "POSTGRES_VERSION").group == "Other (docker-compose.yml)"
    # backend key in .env.example gets the description from dspace.cfg
    assert "Name of the site" in find(ws, STACK, "dspace__P__name").description

    # fixed by docker-compose.yml "environment:" -> not settable
    assert not find(ws, BACKEND, "dspace.dir").settable
    assert not find(ws, FRONTEND, "ui.port").settable
    assert find(ws, FRONTEND, "ui.ssl").settable

    name = find(ws, BACKEND, "dspace.name")
    assert ws.current(name) == "Repozytorium" and ws.status(name) == CHANGED
    assert ws.set(name, "My repo") is None
    assert ws.set(find(ws, BACKEND, "db.maxwait"), "soon") == "expected an integer"
    assert ws.set(find(ws, BACKEND, "solr.client.maxPerRoute"), "20") is None
    assert ws.set(find(ws, FRONTEND, "cache.serverSide.debug"), "true") is None
    assert ws.unset(url) == "required by docker-compose.yml, cannot be unset"
    assert ws.unset(tz) is None
    assert ws.status(tz) == DEFAULT
    assert ws.changed_keys() == {
        "dspace__P__name",
        "solr__P__client__P__maxPerRoute",
        "DSPACE_CACHE_SERVERSIDE_DEBUG",
        "TZ",
    }
    assert [s.key for s in ws.search(BACKEND, "per solr instance")] == ["solr.client.maxPerRoute"]
    assert {s.key for s in ws.search(BACKEND, "", changed_only=True)} == {"dspace.name", "solr.client.maxPerRoute"}

    assert sorted(ws.save()) == sorted(ws.saved_changes)
    text = (project / ".env").read_text()
    assert "dspace__P__name=My repo\n" in text
    assert "# TZ=Europe/Warsaw\n" in text
    assert "# handle__P__prefix=123456789\nsolr__P__client__P__maxPerRoute=20\n" in text
    assert "# DSPACE_UI_SSL=false\nDSPACE_CACHE_SERVERSIDE_DEBUG=true\n" in text
    assert "Set by make configure" not in text
    assert stat.S_IMODE(os.stat(project / ".env").st_mode) == 0o600
    assert (project / ".env.bak").exists()
    assert not ws.dirty

    assert ws.write_apply_file() == ["backend", "frontend", "cron"]
    assert (project / ".configure-apply").read_text() == "backend frontend cron\n"


def test_unknown_env_keys_listed(project, catalog):
    with open(project / ".env", "a") as f:
        f.write("MY_OWN_THING=1\n")
    ws = Workspace(project, catalog)
    own = find(ws, STACK, "MY_OWN_THING")
    assert own.group == "Only in .env (unknown)"


def test_no_changes_no_apply_file(project, catalog):
    (project / ".configure-apply").write_text("old\n")
    ws = Workspace(project, catalog)
    assert ws.save() == []
    assert ws.write_apply_file() == []
    assert not (project / ".configure-apply").exists()
