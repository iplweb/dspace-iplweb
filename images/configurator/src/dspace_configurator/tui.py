"""Textual UI over core.workspace.Workspace."""

from pathlib import Path

from rich.text import Text
from textual import on
from textual.app import App, ComposeResult
from textual.binding import Binding
from textual.containers import Horizontal, Vertical, VerticalScroll
from textual.screen import ModalScreen
from textual.widgets import Button, DataTable, Footer, Header, Input, Label, Select, Static, Tab, Tabs

from . import i18n
from .core.bootstrap import host_is_arm64
from .core.catalog import Catalog
from .core.groups import featured_for, group_label
from .core.model import BACKEND, FRONTEND, STACK, Setting
from .core.workspace import CHANGED, DEFAULT, SAME, Workspace

SCOPE_LABELS = {STACK: "Stack (.env.example)", BACKEND: "DSpace backend", FRONTEND: "Frontend (UI)"}
FILTERS = [("All settings", "all"), ("Set in .env", "set"), ("Differs from default", "changed")]
MARKS = {DEFAULT: "", SAME: "=", CHANGED: "*"}


def _short(value: str | None, width: int = 48) -> str:
    if value is None:
        return ""
    value = value.replace("\n", "⏎")
    return value if len(value) <= width else value[: width - 1] + "…"


class EditScreen(ModalScreen):
    """Edit one value. Dismisses with True if something changed."""

    BINDINGS = [Binding("escape", "cancel", "Cancel")]
    DEFAULT_CSS = """
    EditScreen { align: center middle; }
    #dialog { width: 90; height: auto; max-height: 90%; border: thick $accent; background: $surface; padding: 1 2; }
    #dialog Input { margin: 1 0; }
    #error { color: $error; height: auto; }
    #buttons { height: auto; align-horizontal: right; }
    #buttons Button { margin-left: 1; }
    """

    def __init__(self, workspace: Workspace, setting: Setting):
        super().__init__()
        self.workspace = workspace
        self.setting = setting

    def compose(self) -> ComposeResult:
        s = self.setting
        current = self.workspace.current(s)
        hint = {
            "boolean": "true or false",
            "integer": "integer",
            "url": "http(s):// URL",
            "email": "e-mail address",
            "dsn": "Sentry DSN, https://<key>@<host>/<project number>",
            "fraction": "number from 0 to 1",
        }
        default = "(none)" if s.default is None else (repr(s.default) if s.default == "" else s.default)
        featured = featured_for(s.scope, s.key)
        with Vertical(id="dialog"):
            yield Label(Text.assemble((s.key, "bold"), "  ", (s.env, "dim")))
            yield Label(f"Default: {default}" + (" (commented-out example)" if s.example else ""))
            value = current if current is not None else (s.default or "")
            if featured is not None and featured.choices:
                # A choice (e.g. FRONTEND): the values with their labels and help, as on the web.
                t = i18n.Translator("en")
                yield Label(Text(t.featured_label(featured), style="bold"))
                if t.featured_help(featured):
                    yield Static(t.featured_help(featured), classes="hint")
                options = [(t.choice_label(featured, c) or repr(c), c) for c in featured.choices]
                if value not in featured.choices:
                    options.insert(0, (f"Other value: {value}" if value else "(not set)", value))
                yield Select(options, value=value, allow_blank=False, id="choice")
            else:
                if hint.get(s.type):
                    yield Label(f"Expected: {hint[s.type]}", classes="hint")
                yield Input(value=value, id="value")
            yield Static("", id="error")
            with Horizontal(id="buttons"):
                yield Button("Set", variant="primary", id="set")
                yield Button("Unset (use default)", id="unset", disabled=current is None)
                yield Button("Cancel", id="cancel")

    @on(Input.Submitted)
    @on(Button.Pressed, "#set")
    def do_set(self) -> None:
        choice = self.query(Select)
        value = str(choice.first().value) if choice else self.query_one("#value", Input).value
        error = self.workspace.set(self.setting, value)
        if error:
            self.query_one("#error", Static).update(error)
        else:
            self.dismiss(True)

    @on(Button.Pressed, "#unset")
    def do_unset(self) -> None:
        error = self.workspace.unset(self.setting)
        if error:
            self.query_one("#error", Static).update(error)
        else:
            self.dismiss(True)

    @on(Button.Pressed, "#cancel")
    def action_cancel(self) -> None:
        self.dismiss(False)


class QuitScreen(ModalScreen):
    """Unsaved changes on quit: dismisses with "save", "discard" or None (stay)."""

    DEFAULT_CSS = """
    QuitScreen { align: center middle; }
    #dialog { width: 70; height: auto; border: thick $warning; background: $surface; padding: 1 2; }
    #buttons { height: auto; margin-top: 1; }
    #buttons Button { margin-right: 1; }
    """

    def __init__(self, keys: list[str]):
        super().__init__()
        self.keys = keys

    def compose(self) -> ComposeResult:
        with Vertical(id="dialog"):
            yield Label("Unsaved changes: " + ", ".join(self.keys))
            with Horizontal(id="buttons"):
                yield Button("Save and quit", variant="primary", id="save")
                yield Button("Discard and quit", variant="error", id="discard")
                yield Button("Cancel", id="cancel")

    @on(Button.Pressed)
    def pressed(self, event: Button.Pressed) -> None:
        self.dismiss(None if event.button.id == "cancel" else event.button.id)


class ConfiguratorApp(App):
    TITLE = "dspace-iplweb configurator"
    CSS = """
    #bar { height: auto; }
    #search { width: 1fr; }
    #filter { width: 30; }
    #main { height: 1fr; }
    #table { width: 3fr; }
    #detail { width: 2fr; border-left: solid $accent; padding: 0 1; }
    """
    BINDINGS = [
        Binding("slash", "focus_search", "Search"),
        Binding("e", "edit", "Edit"),
        Binding("u", "unset", "Unset"),
        Binding("c", "cycle_filter", "Filter"),
        Binding("ctrl+s", "save", "Save", priority=True),
        Binding("q", "quit", "Quit"),
    ]

    def __init__(self, workspace: Workspace):
        super().__init__()
        self.workspace = workspace
        self.scope = STACK
        self.rows: list[Setting] = []
        if workspace.catalog and workspace.catalog.dspace_version:
            self.sub_title = f"DSpace {workspace.catalog.dspace_version}"

    def compose(self) -> ComposeResult:
        yield Header()
        yield Tabs(*(Tab(label, id=scope) for scope, label in SCOPE_LABELS.items()), id="tabs")
        with Horizontal(id="bar"):
            yield Input(placeholder="Search key, variable or description ( / )", id="search")
            yield Select(FILTERS, value="all", allow_blank=False, id="filter")
        with Horizontal(id="main"):
            yield DataTable(id="table", cursor_type="row", zebra_stripes=True)
            with VerticalScroll(id="detail"):
                yield Static(id="detail-text")
        yield Footer()

    def on_mount(self) -> None:
        table = self.query_one(DataTable)
        table.add_column(" ", key="mark", width=1)
        table.add_column("Key", key="key")
        table.add_column("Value (dim: default)", key="value")
        table.add_column("Topic", key="group")
        self.refresh_table()
        table.focus()
        frontend = next((s for s in self.workspace.settings[STACK] if s.key == "FRONTEND"), None)
        if frontend is not None and self.workspace.current(frontend) == "plain" and host_is_arm64():
            self.notify(
                "This server is arm64: dspace-plain has no arm64 image. Set FRONTEND to angular (Stack tab).",
                severity="warning",
                timeout=30,
            )
        elif frontend is not None and self.workspace.current(frontend) is None:
            # An installation from before the choice runs Angular: say that dspace-plain exists.
            self.notify(
                "FRONTEND is not set: this installation runs the Angular frontend. "
                "For dspace-plain, edit FRONTEND (Stack tab), save, then make up.",
                timeout=15,
            )

    # --- table -----------------------------------------------------------------

    def refresh_table(self, keep: Setting | None = None) -> None:
        ws = self.workspace
        text = self.query_one("#search", Input).value
        mode = self.query_one("#filter", Select).value
        rows = ws.search(self.scope, text, changed_only=mode != "all")
        if mode == "changed":
            rows = [s for s in rows if ws.status(s) == CHANGED]
        self.rows = rows
        table = self.query_one(DataTable)
        table.clear()
        for index, s in enumerate(rows):
            current = ws.current(s)
            status = ws.status(s)
            mark = "-" if not s.settable else MARKS[status]
            value = Text(_short(current)) if current is not None else Text(_short(s.default), style="dim")
            key = Text(s.key, style="bold" if status == CHANGED else "")
            table.add_row(mark, key, value, group_label(s), key=str(index))
        if keep is not None and keep in rows:
            table.move_cursor(row=rows.index(keep))
        self.update_detail()
        dirty = ws.changed_keys()
        self.title = "dspace-iplweb configurator" + (f" — {len(dirty)} unsaved" if dirty else "")

    def selected(self) -> Setting | None:
        table = self.query_one(DataTable)
        if not self.rows or table.cursor_row is None or table.cursor_row >= len(self.rows):
            return None
        return self.rows[table.cursor_row]

    def update_detail(self) -> None:
        s = self.selected()
        widget = self.query_one("#detail-text", Static)
        if s is None:
            widget.update("No matching settings.")
            return
        ws = self.workspace
        current = ws.current(s)
        text = Text()
        text.append(s.key + "\n", style="bold")
        text.append(f"Variable: {s.env}\n")
        text.append(f"Topic: {group_label(s)}\n")
        text.append(f"{'File' if s.scope == BACKEND else 'Section'}: {s.group}\n")
        if s.section and s.section != s.group:
            text.append(f"Section: {s.section}\n")
        text.append(f"Type: {s.type}\n")
        if s.default is None:
            text.append("Default: (none)\n")
        else:
            label = "Example (commented out in the release)" if s.example else "Default"
            text.append(f"{label}: {s.default!r}\n" if s.default == "" else f"{label}: {s.default}\n")
        if current is None:
            text.append("Current: not set in .env (default applies)\n", style="dim")
        else:
            text.append(f"Current: {current}\n", style="bold")
        if s.required:
            text.append("Required by docker-compose.yml\n", style="yellow")
        if s.note:
            text.append(s.note + "\n", style="yellow")
        warning = i18n.Translator("en").setting_warning(s)
        if warning:
            text.append(warning + "\n", style="yellow")
        text.append("Recreates: " + ", ".join(ws.services_to_recreate([s.env])) + "\n", style="dim")
        if s.description:
            text.append("\n" + s.description + "\n")
        widget.update(text)

    @on(DataTable.RowHighlighted)
    def row_highlighted(self) -> None:
        self.update_detail()

    @on(DataTable.RowSelected)
    def row_selected(self) -> None:
        self.action_edit()

    @on(Tabs.TabActivated)
    def tab_activated(self, event: Tabs.TabActivated) -> None:
        if event.tab.id and event.tab.id != self.scope:
            self.scope = event.tab.id
            self.refresh_table()

    @on(Input.Changed, "#search")
    def search_changed(self) -> None:
        self.refresh_table()

    @on(Input.Submitted, "#search")
    def search_submitted(self) -> None:
        self.query_one(DataTable).focus()

    @on(Select.Changed, "#filter")
    def filter_changed(self) -> None:
        self.refresh_table()

    # --- actions ---------------------------------------------------------------

    def action_focus_search(self) -> None:
        self.query_one("#search", Input).focus()

    def action_cycle_filter(self) -> None:
        select = self.query_one("#filter", Select)
        values = [v for _, v in FILTERS]
        select.value = values[(values.index(select.value) + 1) % len(values)]

    def action_edit(self) -> None:
        setting = self.selected()
        if setting is None:
            return
        if not setting.settable:
            self.notify(setting.note or "Not settable through .env", severity="warning")
            return

        def done(changed: bool | None) -> None:
            if changed:
                self.refresh_table(keep=setting)
            self.query_one(DataTable).focus()

        self.push_screen(EditScreen(self.workspace, setting), done)

    def action_unset(self) -> None:
        setting = self.selected()
        if setting is None or self.workspace.current(setting) is None:
            return
        error = self.workspace.unset(setting)
        if error:
            self.notify(error, severity="error")
        else:
            self.refresh_table(keep=setting)

    def action_save(self) -> None:
        changed = self.workspace.save()
        if changed:
            self.notify(f"Saved {len(changed)} change(s) to .env (previous version: .env.bak)")
        else:
            self.notify("Nothing to save")
        self.refresh_table(keep=self.selected())

    async def action_quit(self) -> None:
        dirty = sorted(self.workspace.changed_keys())
        if not dirty:
            self.finish()
            return

        def done(choice: str | None) -> None:
            if choice == "save":
                self.workspace.save()
            if choice in ("save", "discard"):
                self.finish()

        self.push_screen(QuitScreen(dirty), done)

    def finish(self) -> None:
        self.exit(self.workspace.write_apply_file())


def run(project: Path, catalog: Catalog | None, history: bool = True) -> int:
    """history: snapshot the configuration first and finish the snapshot at the end
    (also after docker stop: SIGTERM quits the editor like q does)."""
    import signal

    from . import container
    from .history_cli import open_history

    workspace = Workspace(project, catalog)
    hist = open_history(Path(project)) if history else None
    snapshot = hist.snapshot("tui") if hist else None
    app = ConfiguratorApp(workspace)
    previous = signal.signal(signal.SIGTERM, lambda signum, frame: app.finish())
    try:
        app.run()
    finally:
        signal.signal(signal.SIGTERM, previous)
        kept = hist.finish(snapshot) if hist and snapshot else None
    if workspace.saved_changes:
        print("Changed in .env: " + ", ".join(sorted(workspace.saved_changes)))
    if kept is not None:
        print(f"The configuration before this session is saved as snapshot {kept.id}.")
    recreate = workspace.services_to_recreate()
    print(container.apply_text(recreate, []))
    return 0
