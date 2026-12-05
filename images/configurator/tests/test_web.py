import os
import re
import stat

import pytest
from starlette.testclient import TestClient

from dspace_configurator.web.app import create_app

from .test_site import SVG, png

TOKEN = "t0ken-for-tests"
BASE = "http://127.0.0.1:8123"


@pytest.fixture
def app(project, catalog):
    (project / "postgres").mkdir()
    example = project / "site.example" / "texts"
    example.mkdir(parents=True)
    (example / "privacy.en.html.example").write_text("<p>[Institution]</p>\n")
    return create_app(project, catalog, TOKEN)


@pytest.fixture
def client(app):
    # The messages below are checked in English; test_web_ux.py covers the Polish default.
    with TestClient(app, base_url=BASE, headers={"accept-language": "en"}) as c:
        response = c.get(f"/?token={TOKEN}", follow_redirects=False)
        assert response.status_code == 303
        yield c


def csrf(client, url="/summary"):
    return re.search(r'name="csrf" value="([^"]+)"', client.get(url).text).group(1)


# --- access ------------------------------------------------------------------------


def test_token_sets_cookie_and_is_stripped(app):
    with TestClient(app, base_url=BASE) as c:
        assert c.get("/start").status_code == 403
        assert c.get("/start?token=wrong").status_code == 403
        response = c.get(f"/group/general?all=1&token={TOKEN}", follow_redirects=False)
        assert response.status_code == 303
        assert response.headers["location"] == "/group/general?all=1"
        cookie = response.headers["set-cookie"]
        assert "HttpOnly" in cookie and "SameSite=strict" in cookie.replace("Strict", "strict")
        assert TOKEN not in cookie
        page = c.get("/group/general?all=1")
        assert page.status_code == 200
        assert "dspace.name" in page.text
        assert page.headers["x-frame-options"] == "DENY"
        assert "frame-ancestors 'none'" in page.headers["content-security-policy"]
        assert page.headers["referrer-policy"] == "same-origin"


@pytest.mark.parametrize("host", ["evil.example.com", "127.0.0.1.nip.io", "attacker:8123", "10.0.0.1:8123"])
def test_host_header_checked(client, host):
    assert client.get("/start", headers={"host": host}).status_code == 403


@pytest.mark.parametrize("host", ["127.0.0.1:9999", "localhost", "LOCALHOST:8123", "[::1]:8123"])
def test_local_hosts_allowed(client, host):
    assert client.get("/start", headers={"host": host}).status_code == 200


def test_post_needs_csrf(client, project):
    data = {"scope": "backend", "key": "dspace.name", "value": "Hacked"}
    assert client.post("/settings/set", data=data).status_code == 403
    assert client.post("/settings/set", data={**data, "csrf": "wrong"}).status_code == 403
    token = csrf(client)
    cross = {"origin": "http://evil.example.com"}
    assert client.post("/settings/set", data={**data, "csrf": token}, headers=cross).status_code == 403
    same = {"origin": "http://127.0.0.1:8123", "sec-fetch-site": "same-origin"}
    assert client.post("/settings/set", data={**data, "csrf": "wrong"}, headers=same).status_code == 403
    sec = {"sec-fetch-site": "cross-site"}
    assert client.post("/settings/set", data={**data, "csrf": token}, headers=sec).status_code == 403
    assert "Hacked" not in (project / ".env").read_text()
    # what a browser sends for the configurator's own forms
    for origin in ("http://127.0.0.1:8123", "null"):
        headers = {"origin": origin, "sec-fetch-site": "same-origin"}
        response = client.post("/settings/set", data={**data, "csrf": token}, headers=headers, follow_redirects=False)
        assert response.status_code == 303


def test_post_without_cookie_rejected(app, project):
    with TestClient(app, base_url=BASE) as c:
        response = c.post("/settings/set", data={"scope": "backend", "key": "dspace.name", "value": "x"})
        assert response.status_code == 403
    assert "dspace__P__name=x" not in (project / ".env").read_text()


# --- settings -----------------------------------------------------------------------


def test_settings_search_and_filter(client):
    page = client.get("/search?q=per+solr+instance")
    assert "solr.client.maxPerRoute" in page.text
    assert ">dspace.name<" not in page.text
    changed = client.get("/group/general?filter=changed").text
    assert "dspace.name" in changed and "dspace.shortname" not in changed.split('id="all"')[1]
    assert client.get("/settings/edit?scope=backend&key=nope").status_code == 404
    detail = client.get("/settings/edit?scope=backend&key=solr.client.maxPerRoute").text
    assert "Takes effect" in detail and "backend, cron" in detail
    # the former list page now searches
    old = client.get("/settings?scope=backend&q=maxPerRoute", follow_redirects=False)
    assert old.status_code == 303 and old.headers["location"] == "/search?q=maxPerRoute"


def test_set_unset_writes_env(client, project):
    token = csrf(client)
    original = (project / ".env").read_text()
    response = client.post(
        "/settings/set",
        data={"csrf": token, "scope": "backend", "key": "solr.client.maxPerRoute", "value": "many"},
    )
    assert response.status_code == 400 and "expected an integer" in response.text
    response = client.post(
        "/settings/set",
        data={
            "csrf": token,
            "scope": "backend",
            "key": "solr.client.maxPerRoute",
            "value": "25",
            "back": "//evil.example.com",
        },
        follow_redirects=False,
    )
    assert response.status_code == 303
    assert "evil" not in response.headers["location"]
    text = (project / ".env").read_text()
    assert "# handle__P__prefix=123456789\nsolr__P__client__P__maxPerRoute=25\n" in text
    assert stat.S_IMODE(os.stat(project / ".env").st_mode) == 0o600
    assert (project / ".env.bak").read_text() == original

    # value with "$" and " #" round-trips as compose reads it; second save keeps the first backup
    client.post("/settings/set", data={"csrf": token, "scope": "backend", "key": "dspace.name", "value": "A $x #1"})
    assert (
        "dspace__P__name='A $x #1'\n" in (project / ".env").read_text()
        or 'dspace__P__name="A $$x #1"' in (project / ".env").read_text()
    )
    assert (project / ".env.bak").read_text() == original

    response = client.post("/settings/unset", data={"csrf": token, "scope": "stack", "key": "DSPACE_PUBLIC_URL"})
    assert response.status_code == 400 and "required" in response.text
    client.post("/settings/unset", data={"csrf": token, "scope": "stack", "key": "TZ"})
    assert "# TZ=Europe/Warsaw\n" in (project / ".env").read_text()

    summary = client.get("/summary").text
    assert "solr.client.maxPerRoute" in summary and "TZ" in summary
    assert "backend" in summary


def test_output_is_escaped(client, project):
    token = csrf(client)
    client.post(
        "/settings/set",
        data={"csrf": token, "scope": "backend", "key": "dspace.name", "value": "<script>alert(1)</script>"},
    )
    page = client.get("/settings/edit?scope=backend&key=dspace.name").text
    assert "<script>alert(1)" not in page
    assert "&lt;script&gt;alert(1)" in page


def test_not_settable(client):
    token = csrf(client)
    response = client.post(
        "/settings/set", data={"csrf": token, "scope": "backend", "key": "dspace.dir", "value": "/x"}
    )
    assert response.status_code == 400 and "docker-compose.yml" in response.text


# --- site/ ---------------------------------------------------------------------------


def test_upload_logo_preview_replace_remove(client, project):
    token = csrf(client, "/site")
    response = client.post(
        "/site/upload", data={"csrf": token, "slot": "logo"}, files={"file": ("my logo.svg", SVG, "image/svg+xml")}
    )
    assert response.status_code == 200 and "Saved branding/logo.svg" in response.text
    assert (project / "site" / "branding" / "logo.svg").read_bytes() == SVG
    preview = client.get("/site/file?path=branding/logo.svg")
    assert preview.headers["content-type"] == "image/svg+xml"
    assert "sandbox" in preview.headers["content-security-policy"]
    assert preview.headers["x-content-type-options"] == "nosniff"

    client.post(
        "/site/upload", data={"csrf": token, "slot": "logo"}, files={"file": ("logo.PNG", png(120, 40), "image/png")}
    )
    assert not (project / "site" / "branding" / "logo.svg").exists()
    assert (project / "site" / "branding" / "logo.png").exists()
    backups = list((project / ".configure-backup").glob("*/site/branding/logo.svg"))
    assert len(backups) == 1

    client.post("/site/remove", data={"csrf": token, "slot": "logo", "name": "logo.png"})
    assert not (project / "site" / "branding" / "logo.png").exists()


@pytest.mark.parametrize(
    "data,file,message",
    [
        ({"slot": "logo"}, ("logo.png", b"GIF89a fake", "image/png"), "not a PNG"),
        ({"slot": "logo"}, ("logo.exe", b"MZ", "application/octet-stream"), "expected a file ending in"),
        ({"slot": "logo"}, ("evil.svg", b"<svg><script>alert(1)</script></svg>", "image/svg+xml"), "scripts"),
        ({"slot": "i18n", "param": "pl"}, ("pl.json", b"{nope", "application/json"), "invalid JSON"),
        ({"slot": "i18n", "param": "xx"}, ("xx.json", b"{}", "application/json"), "unknown language"),
        ({"slot": "i18n", "param": "../../.env"}, ("x.json", b"{}", "application/json"), "not a valid file name"),
        ({"slot": "css", "param": "../../.env"}, ("x.css", b"a{}", "text/css"), "not a valid file name"),
        ({"slot": "privacy", "param": "en/../../../x"}, ("x.html", b"<p>", "text/html"), "not a valid file name"),
        ({"slot": "banner"}, ("banner.jpg", b"\xff\xd8\xff" + b"0" * (8 * 1024 * 1024), "image/jpeg"), "too large"),
    ],
)
def test_bad_uploads_rejected(client, project, data, file, message):
    token = csrf(client, "/site")
    before = sorted(p.relative_to(project) for p in project.rglob("*"))
    response = client.post("/site/upload", data={"csrf": token, **data}, files={"file": file})
    assert response.status_code == 200
    assert message in response.text
    after = sorted(p.relative_to(project) for p in project.rglob("*"))
    assert before == after or all("site" not in str(p) or p.is_dir() for p in set(after) - set(before))
    assert not (project / ".env").read_text().startswith("{")


def test_unknown_slot_and_paths(client):
    token = csrf(client, "/site")
    assert (
        client.post("/site/upload", data={"csrf": token, "slot": "../x"}, files={"file": ("a", b"a")}).status_code
        == 404
    )
    assert client.get("/site/file?path=../.env").status_code == 404
    assert client.get("/site/file?path=license/default.license").status_code == 404
    assert client.get("/site/edit?slot=logo").status_code == 404
    response = client.post("/site/remove", data={"csrf": token, "slot": "css", "name": "../../.env"})
    assert "not a valid file name" in response.text


def test_edit_licence_and_texts(client, project):
    token = csrf(client, "/site")
    page = client.get("/site/edit?slot=privacy&param=en")
    assert "Load the template" in page.text
    assert "[Institution]" in client.get("/site/edit?slot=privacy&param=en&from=template").text
    response = client.post(
        "/site/save", data={"csrf": token, "slot": "licence", "param": "", "content": "Licence\r\nline 2"}
    )
    assert "Saved license/default.license" in response.text
    assert "backend, cron" in response.text
    assert (project / "site" / "license" / "default.license").read_text() == "Licence\nline 2"
    assert stat.S_IMODE(os.stat(project / "site" / "license" / "default.license").st_mode) == 0o644
    response = client.post(
        "/site/save", data={"csrf": token, "slot": "privacy", "param": "en", "content": "<p>[Name]</p>"}
    )
    assert "placeholders" in response.text
    response = client.post("/site/save", data={"csrf": token, "slot": "i18n", "param": "pl", "content": '{"a": 1}'})
    assert response.status_code == 400 and "key" in response.text
    assert not (project / "site" / "i18n" / "pl.json").exists()
    response = client.post(
        "/site/save", data={"csrf": token, "slot": "ui-config", "param": "", "content": "markdown:\n  enabled: true\n"}
    )
    assert "Saved ui/config.yml" in response.text
    site = client.get("/group/appearance").text
    assert "Edit CMS metadata" in site and "initial content" in site
    assert client.get("/site", follow_redirects=False).headers["location"] == "/group/appearance#content"


# --- PostgreSQL, summary, finish -------------------------------------------------------------


def test_postgres_page(client, project):
    token = csrf(client, "/postgres")
    response = client.post("/postgres", data={"csrf": token, "content": "WRONG=1\n"})
    assert response.status_code == 400 and "POSTGRESQL_CONF_" in response.text
    client.post("/postgres", data={"csrf": token, "content": "POSTGRESQL_CONF_work_mem=64MB\n"})
    assert (project / "postgres" / "postgresql.local.env").read_text() == "POSTGRESQL_CONF_work_mem=64MB\n"


def test_finish_writes_apply_files(app, client, project):
    stopped = []
    app.state.session.stop = lambda: stopped.append(True)
    token = csrf(client)
    client.post(
        "/settings/set", data={"csrf": token, "scope": "backend", "key": "solr.client.maxPerRoute", "value": "30"}
    )
    client.post("/site/upload", data={"csrf": token, "slot": "logo"}, files={"file": ("logo.svg", SVG)})
    client.post("/postgres", data={"csrf": token, "content": "POSTGRESQL_CONF_work_mem=64MB\n"})
    summary = client.get("/summary").text
    assert "branding/logo.svg" in summary and "postgresql.local.env" in summary
    response = client.post("/finish", data={"csrf": token})
    assert response.status_code == 200 and "To apply the changes, run these commands" in response.text
    assert "docker compose up -d --no-deps db backend cron</code>" in response.text
    assert "docker compose restart frontend</code>" in response.text
    assert 'data-copy="cmd-1"' in response.text
    assert stopped == [True]
    assert (project / ".configure-apply").read_text() == "db backend cron\n"
    assert (project / ".configure-restart").read_text() == "frontend\n"


def test_finish_nothing_changed(app, client, project):
    (project / ".configure-apply").write_text("stale\n")
    response = client.post("/finish", data={"csrf": csrf(client, "/summary")})
    assert "Nothing to apply" in response.text
    assert not (project / ".configure-apply").exists()
    assert not (project / ".configure-restart").exists()


def test_shutdown_without_finish_writes_apply_file(project, catalog):
    app = create_app(project, catalog, TOKEN)
    with TestClient(app, base_url=BASE) as c:
        c.get(f"/?token={TOKEN}")
        token = csrf(c)
        c.post(
            "/settings/set", data={"csrf": token, "scope": "frontend", "key": "cache.serverSide.debug", "value": "true"}
        )
    assert (project / ".configure-apply").read_text() == "frontend\n"


def test_secrets_hidden_in_list(client):
    page = client.get("/search?q=POSTGRES_PASSWORD").text
    assert "POSTGRES_PASSWORD" in page and "(set, hidden)" in page
    assert ">secret<" not in page
