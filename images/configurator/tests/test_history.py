"""Configuration snapshots (core.history and the history command)."""

import json
import stat

import pytest

from dspace_configurator.cli import main
from dspace_configurator.core.history import HISTORY_DIR, KEEP_MIN, MASK, History, HistoryError, secret_key
from dspace_configurator.core.workspace import APPLY_FILE, RESTART_FILE, Workspace


@pytest.fixture
def site(project):
    root = project / "site"
    (root / "branding").mkdir(parents=True)
    (root / "branding" / "logo.svg").write_text("<svg>old</svg>")
    (root / "texts").mkdir()
    (root / "texts" / "privacy.en.html").write_text("<p>Old privacy</p>\n")
    (project / "postgres").mkdir()
    (project / "postgres" / "postgresql.local.env").write_text("POSTGRESQL_CONF_work_mem=8MB\n")
    return root


@pytest.fixture
def history(project, site):
    return History(project, site)


def _set_env(project, key, value):
    path = project / ".env"
    lines = [line for line in path.read_text().splitlines() if not line.startswith(f"{key}=")]
    path.write_text("\n".join(lines + [f"{key}={value}"]) + "\n")


def mode(path):
    return stat.S_IMODE(path.stat().st_mode)


def test_snapshot_permissions_and_manifest(project, history):
    snap = history.snapshot("web", user="alice")
    assert mode(project / HISTORY_DIR) == 0o700
    assert mode(snap.path) == 0o700
    assert mode(snap.path / "config.tar.gz") == 0o600
    assert mode(snap.path / "manifest.json") == 0o600
    manifest = json.loads((snap.path / "manifest.json").read_text())
    assert manifest["tool"] == "web" and manifest["user"] == "alice" and manifest["status"] == "open"
    assert set(manifest["files"]) == {
        ".env",
        "site/branding/logo.svg",
        "site/texts/privacy.en.html",
        "postgres/postgresql.local.env",
    }
    assert manifest["files"][".env"]["mode"] == 0o600
    assert snap.read(".env") == (project / ".env").read_bytes()


def test_unchanged_session_is_dropped(history):
    snap = history.snapshot("tui")
    assert history.finish(snap) is None
    assert history.snapshots() == []


def test_changed_session_is_kept_with_a_masked_summary(project, site, history):
    snap = history.snapshot("web")
    _set_env(project, "DSPACE_PUBLIC_URL", "https://repo.example.org")
    _set_env(project, "POSTGRES_PASSWORD", "new-secret")
    (site / "branding" / "logo.svg").write_text("<svg>new</svg>")
    (site / "branding" / "favicon.png").write_bytes(b"\x89PNG")
    (site / "texts" / "privacy.en.html").unlink()
    kept = history.finish(snap)
    assert kept is not None and not kept.open
    changes = json.loads((kept.path / "manifest.json").read_text())["changes"]
    env = changes["env"]
    assert env["changed"]["POSTGRES_PASSWORD"] == [MASK, MASK]
    assert env["changed"]["DSPACE_PUBLIC_URL"][1] == "https://repo.example.org"
    assert "new-secret" not in json.dumps(changes) and "secret" not in json.dumps(env["changed"]["POSTGRES_PASSWORD"])
    assert changes["site"] == {
        "added": ["site/branding/favicon.png"],
        "changed": ["site/branding/logo.svg"],
        "removed": ["site/texts/privacy.en.html"],
    }
    assert [s.id for s in history.snapshots()] == [kept.id]


def test_secret_keys():
    assert secret_key("POSTGRES_PASSWORD") and secret_key("CRON_SECRET_KEY")
    assert secret_key("dspace__P__mail__P__server__P__password")
    assert not secret_key("DSPACE_PUBLIC_URL") and not secret_key("dspace__P__mail__P__server")


def test_diff_masks_secrets_and_shows_text(project, site, history):
    snap = history.snapshot("web")
    _set_env(project, "POSTGRES_PASSWORD", "new-secret")
    (site / "texts" / "privacy.en.html").write_text("<p>New privacy</p>\n")
    (site / "branding" / "logo.png").write_bytes(b"\x89PNG\0binary")
    diffs = {d.name: d for d in history.diff(snap)}
    assert "new-secret" not in diffs[".env"].diff and "POSTGRES_PASSWORD=" + MASK in diffs[".env"].diff
    assert "-<p>Old privacy</p>" in diffs["site/texts/privacy.en.html"].diff
    assert diffs["site/branding/logo.png"].status == "added" and diffs["site/branding/logo.png"].binary


def test_restore_round_trip(project, site, history):
    (site / "texts" / "privacy.en.html").chmod(0o640)
    snap = history.snapshot("web")
    original = {p: p.read_bytes() for p in (project / ".env", site / "branding" / "logo.svg")}
    _set_env(project, "DSPACE_PUBLIC_URL", "https://changed.example.org")
    (site / "branding" / "logo.svg").write_text("<svg>new</svg>")
    (site / "texts" / "privacy.en.html").unlink()
    (site / "css").mkdir()
    (site / "css" / "added.css").write_text("body{}")
    (project / "postgres" / "postgresql.local.env").unlink()
    history.finish(snap)

    workspace = Workspace(project, None)
    result = history.restore(snap, "restore", workspace.compose)
    for path, data in original.items():
        assert path.read_bytes() == data
    assert (site / "texts" / "privacy.en.html").read_text() == "<p>Old privacy</p>\n"
    assert mode(site / "texts" / "privacy.en.html") == 0o640
    assert mode(project / ".env") == 0o600
    assert not (site / "css").exists()  # the added file and its now empty directory
    assert (project / "postgres" / "postgresql.local.env").read_text() == "POSTGRESQL_CONF_work_mem=8MB\n"
    assert history.compare(snap).empty
    # the state before the restore is a snapshot of its own, so the restore can be undone
    assert result.before.label == "before-restore"
    assert result.before.read("site/css/added.css") == b"body{}"
    assert result.summary.site_removed == ["site/css/added.css"]
    assert "db" in result.recreate
    history.restore(history.get(result.before.id), "restore")
    assert (site / "css" / "added.css").read_text() == "body{}"


def test_restore_never_touches_the_generated_postgres_file(project, history):
    (project / "postgres" / "postgresql.env").write_text("old\n")
    snap = history.snapshot("web")
    (project / "postgres" / "postgresql.env").write_text("new from make db-autotune\n")
    history.restore(snap, "restore")
    assert (project / "postgres" / "postgresql.env").read_text() == "new from make db-autotune\n"


def test_damaged_snapshot_changes_nothing(project, history):
    snap = history.snapshot("web")
    manifest = json.loads((snap.path / "manifest.json").read_text())
    manifest["files"][".env"]["sha256"] = "0" * 64
    (snap.path / "manifest.json").write_text(json.dumps(manifest))
    _set_env(project, "DSPACE_PUBLIC_URL", "https://keep.example.org")
    with pytest.raises(HistoryError, match="checksum"):
        history.restore(history.get(snap.id), "restore")
    assert "https://keep.example.org" in (project / ".env").read_text()


def test_retention_keeps_the_newest(project, site, history, monkeypatch):
    monkeypatch.setenv("CONFIG_HISTORY_KEEP", "2")  # below the minimum: KEEP_MIN applies
    small = History(project, site)
    assert small.keep == KEEP_MIN
    ids = []
    for n in range(KEEP_MIN + 3):
        snap = small.snapshot("web")
        _set_env(project, "DSPACE_PUBLIC_URL", f"https://{n}.example.org")
        ids.append(small.finish(snap).id)
    assert [s.id for s in small.snapshots()] == list(reversed(ids))[:KEEP_MIN]
    monkeypatch.setenv("CONFIG_HISTORY_KEEP", "50")
    assert History(project, site).keep == 50


def test_ids_are_unique_and_labelled(history):
    first, second = history.snapshot("web"), history.snapshot("web", label="Before Restore!")
    assert first.id != second.id
    assert second.id.endswith("-before-restore")


@pytest.mark.parametrize(
    "bad",
    ["../../etc", "20261205T101530Z/../../x", "/etc/passwd", "20261205T101530Z-..", "", "x" * 300, ".env"],
)
def test_invalid_ids_are_refused(history, bad):
    with pytest.raises(HistoryError):
        history.get(bad)


def test_cli_snapshot_finish_list_diff_restore(project, site, capsys):
    args = ["history", "--project", str(project)]
    assert main([*args, "snapshot", "--tool", "tui"]) == 0
    snap_id = capsys.readouterr().out.strip()
    _set_env(project, "DSPACE_PUBLIC_URL", "https://cli.example.org")
    (site / "branding" / "logo.svg").write_text("<svg>cli</svg>")
    assert main([*args, "finish", snap_id]) == 0
    assert snap_id in capsys.readouterr().out
    assert main([*args, "list"]) == 0
    listing = capsys.readouterr().out
    assert snap_id in listing and "DSPACE_PUBLIC_URL" in listing and "~branding/logo.svg" in listing
    assert main([*args, "diff", snap_id]) == 0
    assert "+DSPACE_PUBLIC_URL=https://cli.example.org" in capsys.readouterr().out
    assert main([*args, "restore", snap_id]) == 3  # no terminal: needs --yes
    assert main([*args, "restore", snap_id, "--yes"]) == 0
    assert "https://cli.example.org" not in (project / ".env").read_text()
    assert (site / "branding" / "logo.svg").read_text() == "<svg>old</svg>"
    assert (project / APPLY_FILE).read_text().split()  # services to recreate for make
    assert "frontend" in (project / APPLY_FILE).read_text()  # DSPACE_PUBLIC_URL: every service
    assert not (project / RESTART_FILE).exists()
    assert main([*args, "diff", "../x"]) == 2


# --- web ------------------------------------------------------------------------------------


@pytest.fixture
def web(project, site, catalog):
    from starlette.testclient import TestClient

    from dspace_configurator.web.app import create_app

    from .test_web import BASE, TOKEN

    app = create_app(project, catalog, TOKEN)
    with TestClient(app, base_url=BASE, headers={"accept-language": "en"}) as client:
        client.get(f"/?token={TOKEN}")
        yield client, app.state.session


def _csrf(page: str) -> str:
    return page.split('name="csrf" value="', 1)[1].split('"', 1)[0]


def test_web_history_list_view_and_restore(project, site, web):
    client, session = web
    history = History(project, site)
    assert "No snapshots yet" in client.get("/history").text
    snap = history.snapshot("tui", user="bob")
    _set_env(project, "POSTGRES_PASSWORD", "new-secret")
    (site / "css").mkdir()
    (site / "css" / "added.css").write_text("body{}")
    history.finish(snap)
    session.workspace.reload()

    page = client.get("/history").text
    assert snap.id in page and "POSTGRES_PASSWORD" in page and "bob" in page
    view = client.get(f"/history/view?id={snap.id}").text
    assert "new-secret" not in view and MASK in view
    assert "site/css/added.css" in view  # will be removed
    # no CSRF token: refused, nothing restored
    assert client.post("/history/restore", data={"id": snap.id, "confirm": "1"}).status_code == 403
    assert (site / "css" / "added.css").exists()
    # not confirmed: nothing restored
    client.post("/history/restore", data={"csrf": _csrf(view), "id": snap.id})
    assert (site / "css" / "added.css").exists()
    response = client.post("/history/restore", data={"csrf": _csrf(view), "id": snap.id, "confirm": "1"})
    assert response.status_code == 200 and response.url.path == "/summary"
    assert not (site / "css" / "added.css").exists()
    assert "new-secret" not in (project / ".env").read_text()
    assert "Restored the configuration" in response.text
    recreate, restart = session.pending()
    assert "db" in recreate and "frontend" in restart  # POSTGRES_PASSWORD; site/css
    # the state before the restore is listed too
    assert "saved before a restore" in client.get("/history").text


@pytest.mark.parametrize("bad", ["../../etc/passwd", "x", "20261205T101530Z/../.."])
def test_web_history_rejects_bad_ids(web, bad):
    client, session = web
    assert client.get("/history/view", params={"id": bad}).status_code == 404
    assert client.post("/history/restore", data={"csrf": session.csrf, "id": bad, "confirm": "1"}).status_code == 404


@pytest.mark.parametrize("lang", ["pl", "fr", "ja", "zh-Hans"])
def test_web_history_page_translated(web, lang):
    from dspace_configurator import i18n

    client, _ = web
    page = client.get(f"/history?lang={lang}").text
    assert i18n.CATALOGS[lang]["history.title"] in page
