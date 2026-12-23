"""Running as a plain "docker run": privileges, the project directory, init, the Host check
with the published port, the session's snapshot and the end of a session by signal."""

import errno
import http.cookiejar
import os
import re
import signal
import socket
import stat
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from types import SimpleNamespace

import pytest
from starlette.testclient import TestClient

from dspace_configurator import container
from dspace_configurator.cli import main
from dspace_configurator.core.bootstrap import SECRETS, BootstrapError, fill_secrets, init_project
from dspace_configurator.core.catalog import build_catalog, save_catalog
from dspace_configurator.core.history import History
from dspace_configurator.web.app import create_app

from .conftest import ENV_EXAMPLE, FIXTURES
from .test_web import BASE, TOKEN


def mode(path: Path) -> int:
    return stat.S_IMODE(path.stat().st_mode)


# --- privileges -----------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("euid", "owner", "expected"),
    [
        (0, (1000, 1000), (1000, 1000)),  # root in the container, a user's directory: become the user
        (0, (501, 20), (501, 20)),  # macOS-like ids pass through as they are
        (0, (0, 0), None),  # root-owned directory (Docker Desktop, rootless Docker, /opt/...): stay root
        (1000, (1000, 1000), None),  # started with --user: nothing to do
        (1000, (2000, 2000), None),  # --user someone else: not ours to change
    ],
)
def test_drop_target(euid, owner, expected):
    assert container.drop_target(euid, *owner) == expected


class FakeOs:
    """The calls drop_privileges makes, recorded instead of done."""

    def __init__(self, euid=0, owner=(1000, 1001), fail=None):
        self.euid, self.owner, self.fail, self.calls = euid, owner, fail, []

    def stat(self, path):
        if not Path(path).exists():
            raise FileNotFoundError(errno.ENOENT, "No such file or directory", str(path))
        return SimpleNamespace(st_uid=self.owner[0], st_gid=self.owner[1])

    def geteuid(self):
        return self.euid

    def _call(self, name, *args):
        if name == self.fail:
            raise PermissionError(errno.EPERM, "Operation not permitted")
        self.calls.append((name, *args))

    def setgroups(self, groups):
        self._call("setgroups", groups)

    def setresgid(self, *gids):
        self._call("setresgid", *gids)

    def setresuid(self, *uids):
        self._call("setresuid", *uids)


def test_drop_privileges_becomes_the_owner(tmp_path):
    ops = FakeOs(owner=(1000, 1001))
    assert container.drop_privileges(tmp_path, ops) == container.Dropped(1000, 1001)
    # Supplementary groups first, then the group, the user last (afterwards we could not change the rest).
    assert ops.calls == [("setgroups", []), ("setresgid", 1001, 1001, 1001), ("setresuid", 1000, 1000, 1000)]


@pytest.mark.parametrize("ops", [FakeOs(euid=1000), FakeOs(owner=(0, 0))])
def test_drop_privileges_nothing_to_do(tmp_path, ops):
    assert container.drop_privileges(tmp_path, ops) is None
    assert ops.calls == []


def test_drop_privileges_without_a_directory(tmp_path):
    ops = FakeOs()
    assert container.drop_privileges(tmp_path / "missing", ops) is None
    assert ops.calls == []


@pytest.mark.parametrize("fail", ["setgroups", "setresgid", "setresuid"])
def test_drop_privileges_without_the_capabilities(tmp_path, fail):
    with pytest.raises(container.PrivilegeError, match="--cap-add SETUID --cap-add SETGID"):
        container.drop_privileges(tmp_path, FakeOs(owner=(1000, 1000), fail=fail))


def test_cli_reports_a_failed_drop(project, monkeypatch, capsys):
    def refuse(path, ops=os):
        raise container.PrivilegeError("cannot switch to uid 1000")

    monkeypatch.setattr(container, "drop_privileges", refuse)
    assert main(["init", "--project", str(project)]) == 1
    assert "cannot switch to uid 1000" in capsys.readouterr().err


# --- the project directory --------------------------------------------------------------------


def test_empty_directory_says_what_to_do(tmp_path, capsys):
    assert main(["web", "--project", str(tmp_path)]) == 2
    err = capsys.readouterr().err
    assert "is empty" in err and "git clone https://github.com/iplweb/dspace-iplweb.git" in err
    assert '-v "$PWD:/project"' in err and "${PWD}:/project" in err and "%cd%:/project" in err


def test_not_a_checkout(tmp_path, capsys):
    (tmp_path / "holiday.jpg").write_bytes(b"\xff\xd8")
    assert main(["tui", "--project", str(tmp_path)]) == 2
    assert "does not look like a dspace-iplweb directory" in capsys.readouterr().err


@pytest.mark.parametrize("name", ["docker-compose.yml", ".env", ".env.example"])
def test_checkout_recognised(tmp_path, name):
    (tmp_path / name).write_text("")
    assert container.check_project(tmp_path) is None


def test_tui_without_env_points_to_init(tmp_path, capsys):
    (tmp_path / "docker-compose.yml").write_text("services: {}\n")
    assert main(["tui", "--project", str(tmp_path)]) == 1
    assert " init" in capsys.readouterr().err


# --- what is printed ------------------------------------------------------------------------


def test_banner():
    text = container.banner(8765, "abc", None)
    assert "http://127.0.0.1:8765/?token=abc" in text
    assert "ssh -L 8765:127.0.0.1:8765 you@your-server" in text
    assert "PUBLIC_PORT" in text  # the host port is unknown: say what to do with another one


def test_banner_with_public_port_and_ssh_host():
    text = container.banner(8765, "abc", 9000, "repo.example.edu.pl")
    assert "http://127.0.0.1:9000/?token=abc" in text
    assert "ssh -L 9000:127.0.0.1:9000 repo.example.edu.pl" in text
    assert "PUBLIC_PORT" not in text


def test_apply_commands_and_text(monkeypatch):
    assert container.apply_commands(["backend", "frontend"], ["proxy"]) == [
        "docker compose up -d --no-deps backend frontend",
        "docker compose restart proxy",
    ]
    assert container.apply_commands([], []) == []
    monkeypatch.delenv("CONFIGURATOR_WRAPPER", raising=False)
    assert container.apply_text([], []) == "Nothing to apply."
    text = container.apply_text(["backend"], ["frontend"])
    assert "    docker compose up -d --no-deps backend\n    docker compose restart frontend" in text
    monkeypatch.setenv("CONFIGURATOR_WRAPPER", "make")
    assert "make asks next" in container.apply_text(["backend"], [])


@pytest.mark.parametrize(("value", "expected"), [("", 8765), ("9000", 9000), (" 80 ", 80)])
def test_env_port(monkeypatch, value, expected):
    monkeypatch.setenv("PORT", value)
    assert container.env_port("PORT", 8765) == expected


@pytest.mark.parametrize("value", ["http", "0", "70000"])
def test_env_port_wrong(monkeypatch, value):
    monkeypatch.setenv("PORT", value)
    with pytest.raises(SystemExit, match="not a port number"):
        container.env_port("PORT", 8765)


# --- init (make init without make) ------------------------------------------------------------


def _checkout(tmp_path: Path) -> Path:
    (tmp_path / "docker-compose.yml").write_text("services: {}\n")
    (tmp_path / ".env.example").write_text(
        "DSPACE_PUBLIC_URL=https://repo.example.edu.pl\nPOSTGRES_PASSWORD=\nCRON_ADMIN_PASSWORD=\n"
        "CRON_SECRET_KEY=\nMCP_SECRET_KEY=\nTWO_FACTOR_KEY=\n# MCP_SECRET_KEY=keep-commented\n"
    )
    example = tmp_path / "site.example" / "texts"
    example.mkdir(parents=True)
    (example / "privacy.en.html").write_text("<p>Privacy</p>\n")
    return tmp_path


def test_fill_secrets_like_make_init():
    text, filled = fill_secrets("POSTGRES_PASSWORD=\nCRON_SECRET_KEY=set\n# MCP_SECRET_KEY=\nMCP_SECRET_KEY=\n")
    assert filled == ["POSTGRES_PASSWORD", "MCP_SECRET_KEY"]
    values = dict(line.split("=", 1) for line in text.splitlines() if not line.startswith("#"))
    assert re.fullmatch(r"[0-9a-f]{48}", values["POSTGRES_PASSWORD"])
    assert re.fullmatch(r"[0-9a-f]{64}", values["MCP_SECRET_KEY"])
    assert values["CRON_SECRET_KEY"] == "set"
    assert "# MCP_SECRET_KEY=\n" in text


def test_init_project(tmp_path):
    project = _checkout(tmp_path)
    old = os.umask(0)  # mode 600 whatever the umask
    try:
        created = init_project(project, bundled=tmp_path / "no-image")
    finally:
        os.umask(old)
    env = (project / ".env").read_text()
    assert mode(project / ".env") == 0o600
    assert sorted(created.secrets) == sorted(SECRETS) and not created.bundled
    for name, size in SECRETS.items():
        assert re.search(rf"^{name}=[0-9a-f]{{{2 * size}}}$", env, re.MULTILINE)
    assert "# MCP_SECRET_KEY=keep-commented" in env
    assert (project / "site" / "texts" / "privacy.en.html").read_text() == "<p>Privacy</p>\n"
    with pytest.raises(BootstrapError, match="already exists"):
        init_project(project)


def test_init_keeps_site_and_uses_the_bundled_example(tmp_path):
    project = tmp_path / "project"
    (project / "site").mkdir(parents=True)
    (project / "docker-compose.yml").write_text("services: {}\n")
    (project / "site" / "mine.txt").write_text("mine")
    bundled = tmp_path / "image"
    (bundled / "site.example").mkdir(parents=True)
    (bundled / ".env.example").write_text("POSTGRES_PASSWORD=\n")
    created = init_project(project, bundled=bundled)
    assert created.bundled and created.site is None
    assert sorted(p.name for p in (project / "site").iterdir()) == ["mine.txt"]


def test_init_without_any_example(tmp_path):
    (tmp_path / "docker-compose.yml").write_text("services: {}\n")
    with pytest.raises(BootstrapError, match="no .env.example"):
        init_project(tmp_path, bundled=tmp_path / "no-image")


def test_init_command(tmp_path, capsys):
    project = _checkout(tmp_path)
    assert main(["init", "--project", str(project)]) == 0
    assert "Created .env with generated" in capsys.readouterr().out
    assert mode(project / ".env") == 0o600
    assert main(["init", "--project", str(project)]) == 1


# --- the web version without a .env -----------------------------------------------------------


@pytest.fixture
def fresh(tmp_path, catalog):
    project = _checkout(tmp_path)
    (project / ".env.example").write_text(ENV_EXAMPLE.replace("CRON_SECRET_KEY=", "CRON_SECRET_KEY=\nMCP_SECRET_KEY="))
    app = create_app(project, catalog, TOKEN, history_tool="web")
    with TestClient(app, base_url=BASE, headers={"accept-language": "en"}) as client:
        client.get(f"/?token={TOKEN}", follow_redirects=False)
        yield project, app, client


def test_every_page_leads_to_init(fresh):
    _, app, client = fresh
    assert app.state.session is None
    response = client.get("/start", follow_redirects=False)
    assert response.status_code == 303 and response.headers["location"] == "/init"
    page = client.get("/init")
    assert page.status_code == 200 and "Create .env" in page.text
    assert "POSTGRES_PASSWORD" in page.text and "site.example/" in page.text
    assert client.get("/static/app.css").status_code == 200


def test_init_page_creates_env_and_starts_the_session(fresh):
    project, app, client = fresh
    page = client.get("/init").text
    csrf = re.search(r'name="csrf" value="([^"]+)"', page).group(1)
    assert client.post("/init", data={"csrf": "wrong"}).status_code == 403
    assert not (project / ".env").exists()
    response = client.post("/init", data={"csrf": csrf}, follow_redirects=False)
    assert response.status_code == 303 and response.headers["location"] == "/start"
    assert mode(project / ".env") == 0o600
    assert re.search(r"^CRON_SECRET_KEY=[0-9a-f]{64}$", (project / ".env").read_text(), re.MULTILINE)
    assert (project / "site" / "texts" / "privacy.en.html").exists()
    start = client.get("/start")
    assert start.status_code == 200 and "Created .env with generated" in start.text
    assert client.get("/init", follow_redirects=False).headers["location"] == "/start"
    # The session (and its snapshot) starts with the new .env.
    session = app.state.session
    assert session is not None and session.snapshot is not None


def test_init_page_without_any_example(tmp_path, catalog, monkeypatch):
    monkeypatch.setattr("dspace_configurator.core.bootstrap.BUNDLED", tmp_path / "no-image")
    (tmp_path / "docker-compose.yml").write_text("services: {}\n")
    app = create_app(tmp_path, catalog, TOKEN)
    with TestClient(app, base_url=BASE, headers={"accept-language": "en"}) as client:
        client.get(f"/?token={TOKEN}")
        page = client.get("/init")
    assert "git clone https://github.com/iplweb/dspace-iplweb.git" in page.text
    assert "Create .env" not in page.text


# --- the Host check with the published port ---------------------------------------------------


@pytest.fixture
def published(project, catalog):
    (project / "postgres").mkdir()
    app = create_app(project, catalog, TOKEN, public_port=8765)
    with TestClient(app, base_url="http://127.0.0.1:8765", headers={"accept-language": "en"}) as client:
        assert client.get(f"/?token={TOKEN}", follow_redirects=False).status_code == 303
        yield client


@pytest.mark.parametrize("host", ["127.0.0.1:8765", "localhost:8765", "[::1]:8765", "LOCALHOST:8765"])
def test_published_port_allowed(published, host):
    assert published.get("/start", headers={"host": host}).status_code == 200


@pytest.mark.parametrize("host", ["127.0.0.1:9000", "localhost", "[::1]", "127.0.0.1:x", "evil.example.com:8765"])
def test_other_port_refused(published, host):
    response = published.get("/start", headers={"host": host})
    assert response.status_code == 403 and "published port" in response.text


def test_origin_on_another_port_refused(published, project):
    csrf = re.search(r'name="csrf" value="([^"]+)"', published.get("/summary").text).group(1)
    data = {"csrf": csrf, "scope": "backend", "key": "dspace.name", "value": "Other port"}
    assert published.post("/settings/set", data=data, headers={"origin": "http://127.0.0.1:9000"}).status_code == 403
    assert "Other port" not in (project / ".env").read_text()
    same = published.post(
        "/settings/set", data=data, headers={"origin": "http://127.0.0.1:8765"}, follow_redirects=False
    )
    assert same.status_code == 303


# --- the session's snapshot ----------------------------------------------------------------


def _snapshots(project: Path):
    return History(project, project / "site").snapshots()


def test_session_snapshot_kept_when_changed(project, catalog):
    (project / "postgres").mkdir()
    app = create_app(project, catalog, TOKEN, history_tool="web")
    with TestClient(app, base_url=BASE, headers={"accept-language": "en"}) as client:
        client.get(f"/?token={TOKEN}")
        assert [s.open for s in _snapshots(project)] == [True]
        csrf = re.search(r'name="csrf" value="([^"]+)"', client.get("/summary").text).group(1)
        client.post("/settings/set", data={"csrf": csrf, "scope": "backend", "key": "dspace.name", "value": "Repo"})
        page = client.post("/finish", data={"csrf": csrf}).text
    (snap,) = _snapshots(project)
    assert not snap.open and snap.tool == "web"
    assert f"saved as snapshot {snap.id}" in page


def test_session_snapshot_dropped_when_unchanged(project, catalog):
    (project / "postgres").mkdir()
    app = create_app(project, catalog, TOKEN, history_tool="web")
    with TestClient(app, base_url=BASE):
        assert len(_snapshots(project)) == 1
    # Leaving the TestClient runs the shutdown (as Ctrl-C does): the session is finished.
    assert _snapshots(project) == []
    assert app.state.session.finished


# --- the real server, ended by a signal ---------------------------------------------------------


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _wait_for_port(port: int, timeout: float = 20) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            socket.create_connection(("127.0.0.1", port), timeout=1).close()
            return
        except ConnectionRefusedError:
            time.sleep(0.1)
    raise AssertionError(f"nothing listens on port {port}")


def _wait_for(proc: subprocess.Popen, text: str, timeout: float = 20) -> str:
    seen = ""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        line = proc.stdout.readline()
        if not line:
            break
        seen += line
        if text in line:
            return seen
    proc.kill()
    raise AssertionError(f"no {text!r} in the output:\n{seen}")


@pytest.mark.parametrize("signum", [signal.SIGINT, signal.SIGTERM], ids=["ctrl-c", "docker-stop"])
def test_signal_finishes_the_session(project, tmp_path, signum):
    (project / "postgres").mkdir()
    catalog = tmp_path / "catalog.json"
    save_catalog(
        build_catalog(
            FIXTURES / "config",
            FIXTURES / "ui" / "config.example.yml",
            "10.1",
            "0.1.0",
            FIXTURES / "ui" / "defaults.json",
        ),
        catalog,
    )
    port = _free_port()
    env = {
        **os.environ,
        "CONFIGURATOR_TOKEN": TOKEN,
        "PORT": str(port),
        "PUBLIC_PORT": "",
        "CONFIGURATOR_HOST": "127.0.0.1",
        "CONFIGURATOR_WRAPPER": "",
        "PYTHONUNBUFFERED": "1",
    }
    proc = subprocess.Popen(
        [sys.executable, "-m", "dspace_configurator.cli", "web", "--project", str(project), "--catalog", str(catalog)],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        env=env,
    )
    try:
        banner = _wait_for(proc, "Web configurator running")
        assert f"http://127.0.0.1:{port}/?token={TOKEN}" in banner
        _wait_for_port(port)
        opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        start = opener.open(f"http://127.0.0.1:{port}/?token={TOKEN}", timeout=10).read().decode()
        csrf = re.search(r'name="csrf" value="([^"]+)"', start).group(1)
        body = f"csrf={csrf}&scope=backend&key=solr.client.maxPerRoute&value=30".encode()
        opener.open(f"http://127.0.0.1:{port}/settings/set", data=body, timeout=10).read()
        assert [s.open for s in _snapshots(project)] == [True]
        proc.send_signal(signum)
        out, _ = proc.communicate(timeout=20)
    finally:
        if proc.poll() is None:
            proc.kill()
    assert proc.returncode == 0, out
    (snap,) = _snapshots(project)
    assert not snap.open
    assert f"saved as snapshot {snap.id}" in out
    assert "docker compose up -d --no-deps backend" in out
    assert (project / ".configure-apply").read_text().startswith("backend")
