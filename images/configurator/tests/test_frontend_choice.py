"""FRONTEND: which web interface runs, Angular or dspace-plain (docs/frontend.md).

A new installation gets FRONTEND=plain from .env.example; an .env without the
variable keeps Angular (docker-compose.yml's default), and the configurator
shows it as such. Both configurators offer the two values with their labels.
"""

import re
import shutil

import pytest
from starlette.testclient import TestClient
from textual.widgets import Select

from dspace_configurator import i18n
from dspace_configurator.core import bootstrap
from dspace_configurator.core.bootstrap import host_is_arm64, init_project
from dspace_configurator.core.groups import GROUPS_BY_ID, Index, classify, featured_for
from dspace_configurator.core.model import STACK
from dspace_configurator.core.workspace import DEFAULT, Workspace
from dspace_configurator.tui import ConfiguratorApp, EditScreen
from dspace_configurator.web.app import create_app

from .conftest import REPO

TOKEN = "t0ken-for-tests"
BASE = "http://127.0.0.1:8123"


@pytest.fixture
def stack(tmp_path):
    """A project with the repository's compose files and .env.example, and no .env yet."""
    for name in ("docker-compose.yml", "frontend-choice.yml", ".env.example"):
        shutil.copy(REPO / name, tmp_path / name)
    return tmp_path


@pytest.fixture
def old_env(stack):
    """An installation from before the choice: .env without FRONTEND."""
    init_project(stack, bundled=stack)
    env = stack / ".env"
    env.write_text(re.sub(r"^FRONTEND=.*\n", "", env.read_text(), flags=re.M))
    return stack


def _frontend(ws):
    return next(s for s in ws.settings[STACK] if s.key == "FRONTEND")


@pytest.fixture
def amd64(monkeypatch):
    monkeypatch.setattr(bootstrap.platform, "machine", lambda: "x86_64")


@pytest.fixture
def arm64(monkeypatch):
    monkeypatch.setattr(bootstrap.platform, "machine", lambda: "aarch64")


def test_new_installation_gets_plain(stack, catalog, amd64):
    init_project(stack, bundled=stack)
    assert re.search(r"^FRONTEND=plain$", (stack / ".env").read_text(), re.M)
    ws = Workspace(stack, catalog)
    assert ws.current(_frontend(ws)) == "plain"


def test_missing_variable_means_angular(old_env, catalog):
    ws = Workspace(old_env, catalog)
    s = _frontend(ws)
    assert ws.current(s) is None and ws.status(s) == DEFAULT
    # docker-compose.yml's ${FRONTEND:-angular} wins over the example value of .env.example
    assert s.default == "angular" and not s.example
    assert "plain" in s.note


def test_featured_choice_in_general_group(old_env, catalog):
    ws = Workspace(old_env, catalog)
    index = Index(ws.settings)
    for key in ("FRONTEND", "PLAIN_THEME", "PLAIN_IMAGE", "PLAIN_PLUGINS"):
        assert classify(index.get(STACK, key)) == "general", key
    assert featured_for(STACK, "FRONTEND").choices == ("plain", "angular")
    assert featured_for(STACK, "FRONTEND") in GROUPS_BY_ID["general"].featured
    for code in i18n.LANGUAGES:
        t = i18n.Translator(code)
        for key in ("FRONTEND", "PLAIN_THEME"):
            f = featured_for(STACK, key)
            assert t.featured_label(f) and t.featured_help(f), (code, key)
            for value in f.choices:
                assert t.choice_label(f, value), (code, key, value)
        assert t("start.section.frontend") and t("service.plain"), code


def test_switching_recreates_both_frontends(old_env, catalog):
    ws = Workspace(old_env, catalog)
    assert ws.set(_frontend(ws), "plain") is None
    assert ws.save() == ["FRONTEND"]
    assert re.search(r"^FRONTEND=plain$", (old_env / ".env").read_text(), re.M)
    # up -d --no-deps frontend plain: the chosen one starts, the other is removed
    assert ws.services_to_recreate() == ["frontend", "plain"]


def test_web_start_page_asks(old_env, catalog):
    (old_env / "postgres").mkdir()
    app = create_app(old_env, catalog, TOKEN)
    with TestClient(app, base_url=BASE, headers={"accept-language": "en"}) as client:
        client.get(f"/?token={TOKEN}", follow_redirects=False)
        page = client.get("/start").text
        assert "Web interface" in page
        select = re.search(r'<select id="[^"]*" name="v:stack:FRONTEND".*?</select>', page, re.S).group(0)
        assert re.search(r'<option value="angular" selected>Angular', select)
        assert '<option value="plain" >dspace-plain' in select
        csrf = re.search(r'name="csrf" value="([^"]+)"', page).group(1)

        # saving the page unchanged does not write FRONTEND: the installation stays on Angular
        client.post("/settings/save", data={"csrf": csrf, "view": "start", "v:stack:FRONTEND": "angular"})
        assert not re.search(r"^FRONTEND=", (old_env / ".env").read_text(), re.M)

        client.post("/settings/save", data={"csrf": csrf, "view": "start", "v:stack:FRONTEND": "plain"})
        assert re.search(r"^FRONTEND=plain$", (old_env / ".env").read_text(), re.M)


async def test_tui_offers_the_choice(old_env, catalog):
    ws = Workspace(old_env, catalog)
    app = ConfiguratorApp(ws)
    async with app.run_test(size=(160, 50)) as pilot:
        await pilot.pause()
        assert any("Angular" in n.message for n in app._notifications)
        app.push_screen(EditScreen(ws, _frontend(ws)))
        await pilot.pause()
        select = app.screen.query_one("#choice", Select)
        assert select.value == "angular"
        select.value = "plain"
        await pilot.click("#set")
        await pilot.pause()
        assert not isinstance(app.screen, EditScreen)
        await pilot.press("ctrl+s")
        await pilot.pause()
        await pilot.press("q")
    assert re.search(r"^FRONTEND=plain$", (old_env / ".env").read_text(), re.M)
    assert app.return_value == ["frontend", "plain"]


def test_host_architecture():
    assert host_is_arm64("aarch64") and host_is_arm64("arm64") and host_is_arm64("AARCH64")
    assert not host_is_arm64("x86_64") and not host_is_arm64("amd64")


def test_new_installation_on_arm64_gets_angular(stack, catalog, arm64):
    # dspace-plain-frontend is published for amd64 only
    created = init_project(stack, bundled=stack)
    assert created.angular_on_arm64
    env = (stack / ".env").read_text()
    assert re.findall(r"(?m)^FRONTEND=.*$", env) == ["FRONTEND=angular"]
    for code in i18n.LANGUAGES:
        t = i18n.Translator(code)
        assert t("init.arm64") != "init.arm64" and t("frontend.arm64") != "frontend.arm64", code


def test_web_warns_about_plain_on_arm64(stack, catalog, arm64):
    (stack / "postgres").mkdir()
    app = create_app(stack, catalog, TOKEN)
    with TestClient(app, base_url=BASE, headers={"accept-language": "en"}) as client:
        client.get(f"/?token={TOKEN}", follow_redirects=False)
        page = client.get("/init").text
        csrf = re.search(r'name="csrf" value="([^"]+)"', page).group(1)
        page = client.post("/init", data={"csrf": csrf}).text
        assert "FRONTEND=angular was written instead of plain" in page
        assert 'data-test="frontend-arm64"' not in page
        csrf = re.search(r'name="csrf" value="([^"]+)"', page).group(1)
        client.post("/settings/save", data={"csrf": csrf, "view": "start", "v:stack:FRONTEND": "plain"})
        page = client.get("/start").text
        assert 'data-test="frontend-arm64"' in page and "no arm64 image" in page


def test_web_no_warning_on_amd64(old_env, catalog, amd64):
    (old_env / "postgres").mkdir()
    ws = Workspace(old_env, catalog)
    ws.set(_frontend(ws), "plain")
    ws.save()
    app = create_app(old_env, catalog, TOKEN)
    with TestClient(app, base_url=BASE, headers={"accept-language": "en"}) as client:
        client.get(f"/?token={TOKEN}", follow_redirects=False)
        assert 'data-test="frontend-arm64"' not in client.get("/start").text


async def test_tui_warns_about_plain_on_arm64(old_env, catalog, arm64):
    ws = Workspace(old_env, catalog)
    ws.set(_frontend(ws), "plain")
    ws.save()
    app = ConfiguratorApp(Workspace(old_env, catalog))
    async with app.run_test(size=(160, 50)) as pilot:
        await pilot.pause()
        assert any("arm64" in n.message for n in app._notifications)
        await pilot.press("q")
