from textual.widgets import DataTable, Input

from dspace_configurator.core.workspace import Workspace
from dspace_configurator.tui import ConfiguratorApp, EditScreen, QuitScreen


async def test_search_edit_save_quit(project, catalog):
    ws = Workspace(project, catalog)
    app = ConfiguratorApp(ws)
    async with app.run_test(size=(160, 50)) as pilot:
        app.query_one("#tabs").active = "backend"
        await pilot.pause()
        assert app.scope == "backend"

        await pilot.press("slash")
        await pilot.press(*"per solr instance")
        await pilot.pause()
        assert [s.key for s in app.rows] == ["solr.client.maxPerRoute"]
        await pilot.press("enter")  # search -> table
        await pilot.press("enter")  # table row -> edit dialog
        await pilot.pause()
        assert isinstance(app.screen, EditScreen)
        field = app.screen.query_one("#value", Input)
        assert field.value == "15"  # default prefilled
        field.value = "many"
        await pilot.press("enter")
        await pilot.pause()
        assert isinstance(app.screen, EditScreen)  # validation error keeps it open
        assert "integer" in str(app.screen.query_one("#error").render())
        field.value = "25"
        await pilot.press("enter")
        await pilot.pause()
        assert not isinstance(app.screen, EditScreen)
        assert "1 unsaved" in app.title

        await pilot.press("ctrl+s")
        await pilot.pause()
        assert "solr__P__client__P__maxPerRoute=25\n" in (project / ".env").read_text()

        # an unsaved change asks on quit; discard it
        app.query_one("#search", Input).value = "Name of the site"
        await pilot.pause()
        app.query_one(DataTable).focus()
        await pilot.press("u")  # unset dspace.name (set in .env)
        await pilot.pause()
        await pilot.press("q")
        await pilot.pause()
        assert isinstance(app.screen, QuitScreen)
        await pilot.click("#discard")
        await pilot.pause()

    assert app.return_value == ["backend", "cron"]
    assert (project / ".configure-apply").read_text() == "backend cron\n"
    assert "dspace__P__name=Repozytorium\n" in (project / ".env").read_text()  # discarded


async def test_filter_changed_only(project, catalog):
    app = ConfiguratorApp(Workspace(project, catalog))
    async with app.run_test(size=(160, 50)) as pilot:
        await pilot.press("c")
        await pilot.pause()
        keys = {s.key for s in app.rows}
        assert "POSTGRES_PASSWORD" in keys and "HTTP_PORT" not in keys
        await pilot.press("c")  # differs from default
        await pilot.pause()
        assert "TZ" not in {s.key for s in app.rows}  # same as default
        await pilot.press("q")
    assert app.return_value == []
