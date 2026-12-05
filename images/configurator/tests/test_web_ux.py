"""The grouped, Polish-by-default web UI: start page, groups, search, i18n."""

import re
from pathlib import Path

import pytest
from starlette.testclient import TestClient

from dspace_configurator.core.essentials import checklist
from dspace_configurator.core.groups import GROUPS
from dspace_configurator.core.site import SLOTS, SiteDir
from dspace_configurator.core.stack import Compose
from dspace_configurator.core.workspace import Workspace
from dspace_configurator.web import i18n
from dspace_configurator.web.app import CHECK_ANCHORS, ESSENTIALS, FILTERS, SITE_GROUPS, create_app

from .conftest import REPO
from .test_web import BASE, TOKEN, csrf

TEMPLATES = Path(i18n.__file__).parent / "templates"


@pytest.fixture
def app(project, catalog):
    (project / "postgres").mkdir()
    return create_app(project, catalog, TOKEN)


@pytest.fixture
def pl(app):
    with TestClient(app, base_url=BASE) as c:
        c.get(f"/?token={TOKEN}")
        yield c


# --- language -------------------------------------------------------------------------


def test_polish_by_default_english_on_request(app):
    with TestClient(app, base_url=BASE) as c:
        response = c.get(f"/?token={TOKEN}")
        assert response.url.path == "/start"
        assert '<html lang="pl">' in response.text and "Najważniejsze ustawienia" in response.text
        english = c.get("/start?lang=en")
        assert "Essential settings" in english.text
        assert "dspace_configurator_lang=en" in english.headers["set-cookie"]
        assert "Essential settings" in c.get("/start").text  # remembered
        assert "Najważniejsze ustawienia" in c.get("/start?lang=pl").text


def test_accept_language(app):
    with TestClient(app, base_url=BASE, headers={"accept-language": "de-DE,en;q=0.8"}) as c:
        assert "Essential settings" in c.get(f"/start?token={TOKEN}").text
    with TestClient(app, base_url=BASE, headers={"accept-language": "fr"}) as c:
        assert "Najważniejsze" in c.get(f"/start?token={TOKEN}").text


def test_guard_messages_in_polish(app):
    with TestClient(app, base_url=BASE) as c:
        assert "Otwórz konfigurator" in c.get("/start").text
        assert c.get("/start", headers={"host": "evil.test"}).status_code == 403


# --- i18n completeness ------------------------------------------------------------------


def test_catalogs_have_the_same_keys():
    assert set(i18n.MESSAGES["pl"]) == set(i18n.MESSAGES["en"])
    assert set(i18n.SERVICES["pl"]) == set(i18n.SERVICES["en"])
    for lang in i18n.LANGUAGES:
        assert all(i18n.MESSAGES[lang].values()) or lang  # no empty strings except hint.array
        empty = [k for k, v in i18n.MESSAGES[lang].items() if not v]
        assert empty == ["hint.array"]


def test_every_key_used_exists():
    used = set()
    for path in list(TEMPLATES.glob("*.html")) + [Path(i18n.__file__).parent / "app.py"]:
        used |= set(re.findall(r"""\bt\(\s*["']([a-z][a-z0-9_.-]+)["']""", path.read_text()))
        used |= set(re.findall(r'i18n\.text\(lang, "([a-z0-9_.]+)"', path.read_text()))
    # keys built in templates: prefix ~ value
    used = {k for k in used if not k.endswith(".")}
    for section, _ in ESSENTIALS:
        used |= {f"start.section.{section}", f"start.section.{section}.help"}
    for item in CHECK_ANCHORS:
        used |= {f"check.{item}", f"check.{item}.hint"}
    used |= {f"filter.{f}" for f in FILTERS}
    used |= {f"type.{t}" for t in ("string", "boolean", "integer", "number", "url", "email", "array")}
    used |= {f"hint.{t}" for t in ("string", "boolean", "integer", "number", "url", "email", "array")}
    used |= {f"site.group.{g}" for g, _ in SITE_GROUPS}
    used |= {f"site.no_file.{s.kind}" for s in SLOTS if s.param == "lang"}
    used |= {f"site.not_set.{s.id}" for s in SLOTS if not s.param and s.kind != "image"}
    used |= {"summary.action.written", "summary.action.removed"}
    for lang in i18n.LANGUAGES:
        missing = sorted(used - set(i18n.MESSAGES[lang]))
        assert missing == [], (lang, missing)


def test_checklist_items_have_anchors_and_texts(project, catalog):
    ws = Workspace(project, catalog)
    ids = {item.id for item in checklist(ws, SiteDir(project / "site"), ["en"])}
    assert ids == set(CHECK_ANCHORS)


def test_slots_and_services_translated():
    assert {s.id for s in SLOTS} == set(i18n.SLOTS_PL)
    compose = Compose.load([REPO / "docker-compose.yml"])
    assert set(compose.default_services) <= set(i18n.SERVICES["pl"])


def test_core_messages_translated():
    assert i18n.core_message("pl", "expected an integer") == "oczekiwano liczby całkowitej"
    assert i18n.core_message("pl", "line 3: multi-line values are not supported").startswith("linia 3:")
    assert i18n.core_message("en", "expected an integer") == "expected an integer"
    assert i18n.core_message("pl", "something new") == "something new"


# --- pages ------------------------------------------------------------------------------


def test_start_page_checklist_and_form(pl):
    page = pl.get("/start").text
    assert "Gotowe:" in page and "<progress" in page
    assert 'name="v:backend:dspace.name"' in page
    assert 'name="v:stack:DSPACE_PUBLIC_URL"' in page
    assert 'name="langs"' in page and 'value="pt-BR"' in page
    assert 'href="#stack-DSPACE_PUBLIC_URL"' in page
    assert "wymagane" in page


def test_sidebar_lists_every_group(pl):
    page = pl.get("/start").text
    for g in GROUPS:
        assert f'href="/group/{g.id}"' in page
        assert g.name["pl"] in page
    assert pl.get("/group/nope").status_code == 404


def test_group_page_featured_first_all_on_demand(pl):
    page = pl.get("/group/general").text
    assert "Najczęściej zmieniane" in page and "Nazwa repozytorium" in page
    assert "Pokaż wszystkie" in page
    assert "dspace.server.ssr.url" not in page  # not featured: only in the full list
    full = pl.get("/group/general?all=1").text
    assert "dspace.server.ssr.url" in full
    advanced = pl.get("/group/advanced").text
    assert ">healthcheck.cfg<" in advanced and "modules/*.cfg" in advanced and "healthcheck.last_n_days" not in advanced
    sub = pl.get("/group/advanced?sub=modules/healthcheck.cfg").text
    assert "healthcheck.last_n_days" in sub


def test_group_paging(pl):
    page = pl.get("/group/address?all=1&page=99").text  # clamped to the last page
    assert "ustawień" in page


def test_save_group_form(pl, project):
    token = csrf(pl, "/start")
    data = {
        "csrf": token,
        "view": "general",
        "v:backend:dspace.name": "Repozytorium Testowe",
        "v:backend:dspace.shortname": "DSpace",  # the default, unset: not written
        "v:stack:TZ": "Europe/Warsaw",  # unchanged
    }
    response = pl.post("/settings/save", data=data)
    assert response.status_code == 200
    assert "Zapisano: Nazwa repozytorium" in response.text
    text = (project / ".env").read_text()
    assert "dspace__P__name=Repozytorium Testowe" in text
    assert "dspace__P__shortname" not in text


def test_save_errors_are_shown_per_field(pl, project):
    token = csrf(pl, "/start")
    data = {
        "csrf": token,
        "view": "start",
        "v:stack:DSPACE_PUBLIC_URL": "not a url",
        "v:backend:dspace.name": "Nowa nazwa",
    }
    response = pl.post("/settings/save", data=data)
    assert response.status_code == 400
    assert "popraw pola" in response.text
    assert "oczekiwano adresu" in response.text
    assert 'value="not a url"' in response.text  # what was typed stays in the field
    text = (project / ".env").read_text()
    assert "dspace__P__name=Nowa nazwa" in text  # the valid field was saved
    assert "not a url" not in text


def test_toggle_and_reset(pl, project):
    token = csrf(pl, "/start")
    # toggle: hidden "false" then the checkbox's "true"
    pl.post(
        "/settings/save",
        data={"csrf": token, "view": "advanced", "v:frontend:cache.serverSide.debug": ["false", "true"]},
    )
    assert "DSPACE_CACHE_SERVERSIDE_DEBUG=true" in (project / ".env").read_text()
    page = pl.get("/settings/edit?scope=frontend&key=cache.serverSide.debug").text
    assert 'type="checkbox"' in page and "checked" in page
    response = pl.post(
        "/settings/save",
        data={"csrf": token, "view": "general", "reset": "backend:dspace.name", "v:backend:dspace.name": "ignored"},
    )
    assert response.status_code == 200
    text = (project / ".env").read_text()
    assert "# dspace__P__name=" in text and "ignored" not in text
    response = pl.post("/settings/save", data={"csrf": token, "view": "address", "reset": "stack:DSPACE_PUBLIC_URL"})
    assert response.status_code == 400 and "nie można usunąć" in response.text


def test_languages_widget(pl, project):
    token = csrf(pl, "/start")
    # the languages already chosen keep their order, new ones follow in catalog order
    pl.post("/settings/save", data={"csrf": token, "view": "start", "langs-present": "1", "langs": ["de", "pl"]})
    assert "UI_LANGUAGES=pl,de\n" in (project / ".env").read_text()
    pl.post("/settings/save", data={"csrf": token, "view": "start", "langs-present": "1", "langs": ["en", "de", "pl"]})
    assert "UI_LANGUAGES=pl,de,en\n" in (project / ".env").read_text()
    pl.post("/settings/save", data={"csrf": token, "view": "start", "langs-present": "1"})
    assert "# UI_LANGUAGES=" in (project / ".env").read_text()


def test_save_needs_csrf_and_known_view(pl):
    assert pl.post("/settings/save", data={"view": "start", "v:stack:TZ": "UTC"}).status_code == 403
    token = csrf(pl, "/start")
    assert pl.post("/settings/save", data={"csrf": token, "view": "nope"}).status_code == 404
    response = pl.post("/settings/save", data={"csrf": token, "view": "start", "v:backend:no.such.key": "x"})
    assert response.status_code == 404


def test_secret_masked_with_reveal(pl):
    page = pl.get("/group/database").text
    assert 'type="password"' in page and 'data-reveal="' in page
    search = pl.get("/search?q=POSTGRES_PASSWORD").text
    assert "ukryte" in search and ">secret<" not in search


def test_search_grouped_and_polish(pl):
    page = pl.get("/search?q=baza").text  # matches the group name "Baza danych"
    assert 'id="r-database"' in page
    page = pl.get("/search?q=nazwa+repozytorium").text
    assert 'id="r-general"' in page and "dspace.name" in page
    assert "Nic nie pasuje" in pl.get("/search?q=zzzz-nothing").text


def test_setting_page_in_polish(pl):
    page = pl.get("/settings/edit?scope=backend&key=dspace.dir").text
    assert "ustawione przez docker-compose.yml dla backend" in page
    page = pl.get("/settings/edit?scope=backend&key=solr.client.maxPerRoute").text
    assert "Przykład z dokumentacji" in page and "Opis z pliku konfiguracyjnego" in page


def test_summary_explains_restarts(pl, project):
    token = csrf(pl, "/start")
    pl.post("/settings/save", data={"csrf": token, "view": "general", "v:backend:dspace.name": "Nowa"})
    page = pl.get("/summary").text
    assert "Serwer DSpace (REST API)" in page and "Dlaczego: Nazwa repozytorium" in page
    assert "Repozytorium" in page and "Nowa" in page  # before and after
    assert "Zakończ" in page


def test_postgres_in_database_group(pl, project):
    token = csrf(pl, "/group/database")
    response = pl.post("/postgres", data={"csrf": token, "content": "WRONG=1\n"})
    assert response.status_code == 400 and "linia 1" in response.text
    response = pl.post("/postgres", data={"csrf": token, "content": "POSTGRESQL_CONF_work_mem=64MB\n"})
    assert "Zapisano postgres/postgresql.local.env" in response.text
    assert pl.get("/postgres", follow_redirects=False).headers["location"] == "/group/database#postgres"


def test_upload_from_start_page_returns_there(pl, project):
    from .test_site import SVG

    token = csrf(pl, "/start")
    response = pl.post(
        "/site/upload",
        data={"csrf": token, "slot": "logo", "back": "/start"},
        files={"file": ("logo.svg", SVG, "image/svg+xml")},
        follow_redirects=False,
    )
    assert response.headers["location"] == "/start#logo"
    response = pl.post(
        "/site/upload",
        data={"csrf": token, "slot": "logo", "back": "//evil.test"},
        files={"file": ("logo.svg", SVG, "image/svg+xml")},
        follow_redirects=False,
    )
    assert response.headers["location"] == "/group/appearance#logo"
